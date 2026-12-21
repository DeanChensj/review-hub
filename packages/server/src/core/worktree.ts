import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { makePrId, PullRequestDiff } from '@review-hub/shared';
import { getReviewHubHome } from '../config.js';
import { parseUnifiedDiff } from '../forge/diff-parser.js';
import {
  assertValidPrNumber,
  assertValidSha,
  assertValidSlug,
  ExecFileFn,
} from '../forge/github.js';

const execFileAsync = promisify(nodeExecFile);
const GIT_FETCH_TIMEOUT_MS = 120_000;
const GIT_DIFF_TIMEOUT_MS = 60_000;
const GIT_DIFF_MAX_BUFFER = 25 * 1024 * 1024;
const GIT_REMOTE_INSPECT_TIMEOUT_MS = 3_000;
const LOCAL_REPO_REMOTE_CACHE_TTL_MS = 60_000;
const LOCAL_REPO_REMOTE_CACHE_MAX_SIZE = 500;
const SLUG_SEGMENT_REGEX = /^[A-Za-z0-9._-]+$/;

/**
 * Matches GitHub REST 406 / diff-too-large errors without catching unrelated
 * HTTP errors such as 401/403/404/500.
 */
export function isGitHubDiffTooLargeError(err: unknown): boolean {
  if (!err) {
    return false;
  }
  if (typeof err === 'object') {
    const status = (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    if (status === 406) {
      return true;
    }
    if (typeof status === 'number' && status !== 406) {
      return false;
    }
  }

  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : typeof (err as { message?: unknown })?.message === 'string'
          ? (err as { message: string }).message
          : '';
  if (!message) {
    return false;
  }

  if (/\bHTTP\s+406\b/i.test(message)) {
    return true;
  }
  if (/\bHTTP\s+(?!406\b)\d{3}\b/i.test(message)) {
    return false;
  }

  return (
    /\btoo_large\b/i.test(message) ||
    /diff\s+exceeded\s+the\s+maximum/i.test(message) ||
    /diff\s+is\s+too\s+large/i.test(message) ||
    /maximum\s+number\s+of\s+(?:lines|files)\b/i.test(message)
  );
}

function isUnrelatedHistoriesDiffError(err: unknown): boolean {
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
  }
  if (err && typeof err === 'object') {
    const stderr = (err as { stderr?: unknown }).stderr;
    if (typeof stderr === 'string') {
      parts.push(stderr);
    }
  }
  const combined = parts.join('\n');
  return /no merge base|unrelated histories|not something we can merge/i.test(
    combined,
  );
}

interface LocalRepoRemoteCacheEntry {
  slug: string | null;
  expiresAt: number;
}

const localRepoRemoteSlugCache = new Map<string, LocalRepoRemoteCacheEntry>();

export function clearLocalRepoRemoteSlugCache(): void {
  localRepoRemoteSlugCache.clear();
}

export function parseGitHubRemoteSlug(
  remoteUrl: string,
  host = 'github.com',
): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) {
    return null;
  }

  const expectedHost = host.trim().toLowerCase();
  if (!expectedHost) {
    return null;
  }

  let rawPath: string | null = null;

  // SCP-like SSH syntax: git@github.com:owner/repo(.git)
  const scpMatch = /^[A-Za-z0-9._-]+@([^:/\s]+):(.+)$/.exec(trimmed);
  if (scpMatch && !trimmed.includes('://')) {
    const scpHost = scpMatch[1]?.toLowerCase();
    if (scpHost !== expectedHost) {
      return null;
    }
    rawPath = scpMatch[2] ?? null;
  } else {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') {
        return null;
      }
      if (parsed.hostname.toLowerCase() !== expectedHost) {
        return null;
      }
      if (parsed.search || parsed.hash) {
        return null;
      }
      rawPath = parsed.pathname;
    } catch {
      return null;
    }
  }

  if (!rawPath) {
    return null;
  }

  const cleaned = rawPath.replace(/^\/+/, '').replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length !== 2) {
    return null;
  }

  const owner = parts[0] ?? '';
  const repo = (parts[1] ?? '').replace(/\.git$/i, '');
  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !SLUG_SEGMENT_REGEX.test(owner) ||
    !SLUG_SEGMENT_REGEX.test(repo)
  ) {
    return null;
  }

  return `${owner}/${repo}`;
}

export interface ResolveLocalRepoPathOptions {
  execFileFn?: ExecFileFn;
  cacheTtlMs?: number;
  nowMs?: number;
  host?: string;
}

export async function resolveLocalRepoPathForPr(
  linkedRepos: Record<string, string>,
  localRepos: readonly string[] | undefined,
  owner: string,
  repo: string,
  homeDir = os.homedir(),
  options: ResolveLocalRepoPathOptions = {},
): Promise<string | undefined> {
  const explicit = findLinkedRepoPath(linkedRepos, owner, repo, homeDir);
  if (explicit) {
    return explicit;
  }

  if (!localRepos || localRepos.length === 0) {
    return undefined;
  }

  const target = `${owner}/${repo}`.toLowerCase();
  const ttlMs = options.cacheTtlMs ?? LOCAL_REPO_REMOTE_CACHE_TTL_MS;
  const nowMs = options.nowMs ?? Date.now();
  const host = options.host ?? 'github.com';
  const execFn: ExecFileFn =
    options.execFileFn ??
    (async (file, args, execOpts) => {
      const res = await execFileAsync(file, args, {
        env: execOpts?.env,
        maxBuffer: execOpts?.maxBuffer ?? 1024 * 1024,
        timeout: execOpts?.timeout,
      });
      return { stdout: res.stdout, stderr: res.stderr };
    });

  const seenDirs = new Set<string>();
  for (const rawDir of localRepos) {
    const trimmed = rawDir.trim();
    if (!trimmed) {
      continue;
    }
    const expanded = expandHomePath(trimmed, homeDir);
    const resolvedDir = path.resolve(expanded);
    if (seenDirs.has(resolvedDir)) {
      continue;
    }
    seenDirs.add(resolvedDir);

    const cacheKey = `${host.toLowerCase()}::${resolvedDir}`;
    const cached = localRepoRemoteSlugCache.get(cacheKey);
    let remoteSlug: string | null;

    if (cached && cached.expiresAt > nowMs) {
      remoteSlug = cached.slug;
    } else {
      try {
        const { stdout } = await execFn(
          'git',
          ['-C', resolvedDir, 'remote', 'get-url', 'origin'],
          {
            timeout: GIT_REMOTE_INSPECT_TIMEOUT_MS,
            env: {
              ...process.env,
              GIT_TERMINAL_PROMPT: '0',
            },
          },
        );
        const parsed = parseGitHubRemoteSlug(stdout.trim(), host);
        remoteSlug = parsed ? parsed.toLowerCase() : null;
        if (localRepoRemoteSlugCache.size >= LOCAL_REPO_REMOTE_CACHE_MAX_SIZE) {
          const oldestKey = localRepoRemoteSlugCache.keys().next().value;
          if (oldestKey !== undefined) {
            localRepoRemoteSlugCache.delete(oldestKey);
          }
        }
        localRepoRemoteSlugCache.set(cacheKey, {
          slug: remoteSlug,
          expiresAt: nowMs + ttlMs,
        });
      } catch {
        localRepoRemoteSlugCache.delete(cacheKey);
        continue;
      }
    }

    if (remoteSlug === target) {
      return expanded;
    }
  }

  return undefined;
}

export function expandHomePath(
  filePath: string,
  homeDir = os.homedir(),
): string {
  if (filePath === '~') {
    return homeDir;
  }
  if (filePath.startsWith('~/')) {
    return path.join(homeDir, filePath.slice(2));
  }
  return filePath;
}

export function findLinkedRepoPath(
  linkedRepos: Record<string, string>,
  owner: string,
  repo: string,
  homeDir = os.homedir(),
): string | undefined {
  const target = `${owner}/${repo}`.toLowerCase();
  for (const [slug, rawPath] of Object.entries(linkedRepos)) {
    if (slug.toLowerCase() === target) {
      const trimmed = rawPath.trim();
      if (trimmed) {
        return expandHomePath(trimmed, homeDir);
      }
    }
  }
  return undefined;
}

export interface WorktreeManagerOptions {
  homeDir?: string;
  host?: string;
  execFileFn?: ExecFileFn;
  getAuthToken?: () => Promise<string | null>;
}

export interface EnsurePrWorktreeInput {
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
  localRepoPath?: string;
  remoteUrl?: string;
}

export interface EnsurePrWorktreeResult {
  worktreePath: string;
  bareRepoPath: string;
  headSha: string;
  reused: boolean;
  source: 'existing' | 'cache' | 'local' | 'remote';
}

export interface GetPrDiffFromWorktreeInput {
  owner: string;
  repo: string;
  prNumber: number;
  baseSha: string;
  headSha: string;
  localRepoPath?: string;
  remoteUrl?: string;
  existingWorktreePath?: string;
}

export interface ManagedWorktreeInfo {
  owner: string;
  repo: string;
  prNumber: number;
  path: string;
  headSha: string | null;
  mtimeMs: number;
}

export interface GcWorktreesOptions {
  maxAgeMs?: number;
  maxCount?: number;
  nowMs?: number;
  protectedPaths?: ReadonlySet<string>;
  isProtectedPath?: (worktreePath: string) => boolean;
}

export interface GcWorktreesResult {
  removedPaths: string[];
  keptCount: number;
}

function defaultRemoteOrigin(host: string): string {
  return `https://${host}`;
}

export class WorktreeManager {
  readonly homeDir: string;
  readonly reposDir: string;
  readonly worktreesDir: string;
  private readonly host: string;
  private readonly execFileFn: ExecFileFn;
  private readonly getAuthToken?: () => Promise<string | null>;
  private readonly bareRepoLocks = new Map<string, Promise<void>>();
  private readonly worktreeLocks = new Map<string, Promise<void>>();
  private readonly activeWorktreeOps = new Map<string, number>();

  private async withLock<T>(
    lockMap: Map<string, Promise<void>>,
    key: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const resolvedKey = path.resolve(key);
    const prev = lockMap.get(resolvedKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current);
    lockMap.set(resolvedKey, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (lockMap.get(resolvedKey) === tail) {
        lockMap.delete(resolvedKey);
      }
    }
  }

  private markWorktreeActive(worktreePath: string): () => void {
    const resolved = path.resolve(worktreePath);
    this.activeWorktreeOps.set(
      resolved,
      (this.activeWorktreeOps.get(resolved) ?? 0) + 1,
    );
    return () => {
      const next = (this.activeWorktreeOps.get(resolved) ?? 1) - 1;
      if (next <= 0) {
        this.activeWorktreeOps.delete(resolved);
      } else {
        this.activeWorktreeOps.set(resolved, next);
      }
    };
  }

  private isWorktreeActive(worktreePath: string): boolean {
    return (this.activeWorktreeOps.get(path.resolve(worktreePath)) ?? 0) > 0;
  }

  constructor(opts: WorktreeManagerOptions = {}) {
    this.homeDir = getReviewHubHome(opts.homeDir);
    this.reposDir = path.join(this.homeDir, 'repos');
    this.worktreesDir = path.join(this.homeDir, 'worktrees');
    this.host = opts.host ?? 'github.com';
    this.getAuthToken = opts.getAuthToken;
    this.execFileFn =
      opts.execFileFn ??
      (async (file, args, options) => {
        const res = await execFileAsync(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 20 * 1024 * 1024,
          timeout: options?.timeout,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
  }

  getBareRepoPath(owner: string, repo: string): string {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    return path.join(this.reposDir, `${owner}--${repo}.git`);
  }

  getWorktreePath(owner: string, repo: string, prNumber: number): string {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidPrNumber(prNumber);
    return path.join(this.worktreesDir, `${owner}--${repo}`, `pr-${prNumber}`);
  }

  private async git(
    args: string[],
    opts?: {
      withAuth?: boolean;
      remoteUrl?: string;
      timeout?: number;
      maxBuffer?: number;
    },
  ): Promise<{ stdout: string; stderr: string }> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    };

    if (opts?.withAuth && this.getAuthToken) {
      let origin: string | null = null;
      if (opts.remoteUrl) {
        try {
          const parsed = new URL(opts.remoteUrl);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            origin = parsed.origin;
          }
        } catch {
          // Non-URL remote (local path / SSH), skip HTTP auth token lookup
          origin = null;
        }
      } else {
        origin = defaultRemoteOrigin(this.host);
      }

      if (origin) {
        const token = await this.getAuthToken();
        if (token) {
          const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString(
            'base64',
          );
          env.GIT_CONFIG_COUNT = '1';
          env.GIT_CONFIG_KEY_0 = `http.${origin}/.extraheader`;
          env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
        }
      }
    }

    return this.execFileFn('git', args, {
      env,
      ...(opts?.timeout !== undefined ? { timeout: opts.timeout } : {}),
      ...(opts?.maxBuffer !== undefined ? { maxBuffer: opts.maxBuffer } : {}),
    });
  }

  private async pathExists(target: string): Promise<boolean> {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  private async hasCommit(repoPath: string, sha: string): Promise<boolean> {
    try {
      await this.git(['-C', repoPath, 'cat-file', '-e', `${sha}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  private async getCurrentHeadSha(worktreePath: string): Promise<string | null> {
    try {
      const { stdout } = await this.git([
        '-C',
        worktreePath,
        'rev-parse',
        'HEAD',
      ]);
      const sha = stdout.trim();
      return sha || null;
    } catch {
      return null;
    }
  }

  private async ensureBareRepo(bareRepoPath: string): Promise<void> {
    await fs.mkdir(this.reposDir, { recursive: true, mode: 0o700 });
    const headFile = path.join(bareRepoPath, 'HEAD');
    if (!(await this.pathExists(headFile))) {
      await this.git(['init', '--bare', bareRepoPath]);
    }
  }

  private async tryReuseExistingWorktree(
    worktreePath: string,
    bareRepoPath: string,
    headSha: string,
  ): Promise<EnsurePrWorktreeResult | null> {
    if (!(await this.pathExists(worktreePath))) {
      return null;
    }
    const currentSha = await this.getCurrentHeadSha(worktreePath);
    const normalizedTarget = headSha.toLowerCase();
    if (
      currentSha &&
      (currentSha.toLowerCase() === normalizedTarget ||
        currentSha.toLowerCase().startsWith(normalizedTarget))
    ) {
      const now = new Date();
      await fs.utimes(worktreePath, now, now).catch(() => undefined);
      return {
        worktreePath,
        bareRepoPath,
        headSha: currentSha,
        reused: true,
        source: 'existing',
      };
    }
    return null;
  }

  async ensurePrWorktree(
    input: EnsurePrWorktreeInput,
  ): Promise<EnsurePrWorktreeResult> {
    const owner = assertValidSlug(input.owner, 'owner');
    const repo = assertValidSlug(input.repo, 'repo');
    const prNumber = assertValidPrNumber(input.prNumber);
    const headSha = assertValidSha(input.headSha, 'headSha');
    const localRepoPath = input.localRepoPath
      ? expandHomePath(input.localRepoPath.trim())
      : undefined;

    const bareRepoPath = this.getBareRepoPath(owner, repo);
    const worktreePath = this.getWorktreePath(owner, repo, prNumber);
    const releaseActive = this.markWorktreeActive(worktreePath);

    try {
      // Fast path: check existing detached worktree under only its own worktree lock
      // so already-checked-out PRs do not serialize behind another PR's git fetch.
      const fastReused = await this.withLock(
        this.worktreeLocks,
        worktreePath,
        () => this.tryReuseExistingWorktree(worktreePath, bareRepoPath, headSha),
      );
      if (fastReused) {
        return fastReused;
      }

      return await this.withLock(this.bareRepoLocks, bareRepoPath, () =>
        this.withLock(this.worktreeLocks, worktreePath, async () => {
          // Re-check inside both locks in case another caller finished checking out this PR while we waited.
          const lockedReused = await this.tryReuseExistingWorktree(
            worktreePath,
            bareRepoPath,
            headSha,
          );
          if (lockedReused) {
            return lockedReused;
          }

          await this.ensureBareRepo(bareRepoPath);

          let commitReady = await this.hasCommit(bareRepoPath, headSha);
          let source: EnsurePrWorktreeResult['source'] = commitReady
            ? 'cache'
            : 'remote';

          if (!commitReady && localRepoPath) {
            const localHasCommit = await this.hasCommit(
              localRepoPath,
              headSha,
            );
            if (localHasCommit) {
              // Fetch read-only from the user's local repo into our managed bare cache.
              try {
                await this.git(
                  [
                    '-C',
                    bareRepoPath,
                    'fetch',
                    '--no-tags',
                    '--force',
                    localRepoPath,
                    'refs/heads/*:refs/local-mirror/*',
                    'HEAD:refs/local-mirror/HEAD',
                  ],
                  { timeout: GIT_FETCH_TIMEOUT_MS },
                );
              } catch {
                // Unborn HEAD or ref conflict in local mirror should fall through cleanly.
              }
              commitReady = await this.hasCommit(bareRepoPath, headSha);
              if (!commitReady) {
                await this.git(
                  [
                    '-C',
                    bareRepoPath,
                    'fetch',
                    '--no-tags',
                    '--force',
                    localRepoPath,
                    headSha,
                  ],
                  { timeout: GIT_FETCH_TIMEOUT_MS },
                ).catch(() => undefined);
                commitReady = await this.hasCommit(bareRepoPath, headSha);
              }
              if (commitReady) {
                source = 'local';
              }
            }
          }

          if (!commitReady) {
            const remoteUrl =
              input.remoteUrl ?? `https://${this.host}/${owner}/${repo}.git`;
            const prRef = `refs/pull/${prNumber}/head`;
            try {
              await this.git(
                [
                  '-C',
                  bareRepoPath,
                  'fetch',
                  '--no-tags',
                  '--force',
                  '--depth=1',
                  remoteUrl,
                  `${prRef}:refs/remotes/pr/${prNumber}`,
                ],
                { withAuth: true, remoteUrl, timeout: GIT_FETCH_TIMEOUT_MS },
              );
            } catch {
              // Fallback below when remote doesn't expose PR refs or rejects shallow fetch
            }

            commitReady = await this.hasCommit(bareRepoPath, headSha);
            if (!commitReady) {
              const isShallow = await this.pathExists(
                path.join(bareRepoPath, 'shallow'),
              );
              try {
                await this.git(
                  [
                    '-C',
                    bareRepoPath,
                    'fetch',
                    '--no-tags',
                    '--force',
                    ...(isShallow ? ['--unshallow'] : []),
                    remoteUrl,
                    `${prRef}:refs/remotes/pr/${prNumber}`,
                  ],
                  { withAuth: true, remoteUrl, timeout: GIT_FETCH_TIMEOUT_MS },
                );
              } catch {
                // Fallback when remote doesn't expose GitHub PR refs (e.g. local bare mirror or direct SHA fetch).
                await this.git(
                  [
                    '-C',
                    bareRepoPath,
                    'fetch',
                    '--no-tags',
                    '--force',
                    remoteUrl,
                    'refs/heads/*:refs/remotes/origin/*',
                    'HEAD:refs/remotes/origin/HEAD',
                  ],
                  { withAuth: true, remoteUrl, timeout: GIT_FETCH_TIMEOUT_MS },
                ).catch(() => undefined);
              }
              commitReady = await this.hasCommit(bareRepoPath, headSha);
            }

            if (!commitReady) {
              await this.git(
                [
                  '-C',
                  bareRepoPath,
                  'fetch',
                  '--no-tags',
                  '--force',
                  remoteUrl,
                  headSha,
                ],
                { withAuth: true, remoteUrl, timeout: GIT_FETCH_TIMEOUT_MS },
              );
              commitReady = await this.hasCommit(bareRepoPath, headSha);
            }
            source = 'remote';
          }

          if (!commitReady) {
            throw new Error(
              `Commit ${headSha} could not be fetched for ${owner}/${repo}#${prNumber}`,
            );
          }

          await fs.mkdir(path.dirname(worktreePath), {
            recursive: true,
            mode: 0o700,
          });

          const recreateWorktree = async (): Promise<void> => {
            await fs.rm(worktreePath, { recursive: true, force: true });
            await this.git(['-C', bareRepoPath, 'worktree', 'prune']);
            await this.git([
              '-C',
              bareRepoPath,
              'worktree',
              'add',
              '--detach',
              '--force',
              worktreePath,
              headSha,
            ]);
          };

          if (await this.pathExists(worktreePath)) {
            const gitMarker = path.join(worktreePath, '.git');
            if (await this.pathExists(gitMarker)) {
              try {
                await this.git([
                  '-C',
                  worktreePath,
                  'checkout',
                  '--detach',
                  '--force',
                  headSha,
                ]);
                await this.git(['-C', worktreePath, 'clean', '-fdq']);
                const now = new Date();
                await fs.utimes(worktreePath, now, now).catch(() => undefined);
              } catch {
                await recreateWorktree();
              }
            } else {
              await recreateWorktree();
            }
          } else {
            await this.git(['-C', bareRepoPath, 'worktree', 'prune']);
            await this.git([
              '-C',
              bareRepoPath,
              'worktree',
              'add',
              '--detach',
              '--force',
              worktreePath,
              headSha,
            ]);
          }

          return {
            worktreePath,
            bareRepoPath,
            headSha,
            reused: false,
            source,
          };
        }),
      );
    } finally {
      releaseActive();
    }
  }

  private async fetchCommitIntoBareRepo(opts: {
    bareRepoPath: string;
    checkRepoPath: string;
    sha: string;
    localRepoPath?: string;
    remoteUrl: string;
    unshallow?: boolean;
  }): Promise<boolean> {
    await this.ensureBareRepo(opts.bareRepoPath);
    const shallowFile = path.join(opts.bareRepoPath, 'shallow');
    const isReady = async (): Promise<boolean> =>
      (await this.hasCommit(opts.checkRepoPath, opts.sha)) &&
      (!opts.unshallow || !(await this.pathExists(shallowFile)));

    if (opts.localRepoPath) {
      const localHasCommit = await this.hasCommit(opts.localRepoPath, opts.sha);
      if (localHasCommit) {
        const localStillShallow = await this.pathExists(shallowFile);
        await this.git(
          [
            '-C',
            opts.bareRepoPath,
            'fetch',
            '--no-tags',
            '--force',
            ...(localStillShallow ? ['--unshallow'] : []),
            opts.localRepoPath,
            'refs/heads/*:refs/local-mirror/*',
            'HEAD:refs/local-mirror/HEAD',
          ],
          { timeout: GIT_FETCH_TIMEOUT_MS },
        ).catch(() => undefined);

        if (await isReady()) {
          return true;
        }

        const localStillShallowAfterMirror = await this.pathExists(shallowFile);
        await this.git(
          [
            '-C',
            opts.bareRepoPath,
            'fetch',
            '--no-tags',
            '--force',
            ...(localStillShallowAfterMirror ? ['--unshallow'] : []),
            opts.localRepoPath,
            opts.sha,
          ],
          { timeout: GIT_FETCH_TIMEOUT_MS },
        ).catch(() => undefined);

        if (await isReady()) {
          return true;
        }
      }
    }

    const tryRemoteFetch = async (refspecs: string[]): Promise<void> => {
      const stillShallow = await this.pathExists(shallowFile);
      if (stillShallow) {
        try {
          await this.git(
            [
              '-C',
              opts.bareRepoPath,
              'fetch',
              '--no-tags',
              '--force',
              '--unshallow',
              opts.remoteUrl,
              ...refspecs,
            ],
            {
              withAuth: true,
              remoteUrl: opts.remoteUrl,
              timeout: GIT_FETCH_TIMEOUT_MS,
            },
          );
          return;
        } catch {
          // Fall back to regular fetch when remote/repo rejects --unshallow
        }
      }

      await this.git(
        [
          '-C',
          opts.bareRepoPath,
          'fetch',
          '--no-tags',
          '--force',
          opts.remoteUrl,
          ...refspecs,
        ],
        {
          withAuth: true,
          remoteUrl: opts.remoteUrl,
          timeout: GIT_FETCH_TIMEOUT_MS,
        },
      );
    };

    await tryRemoteFetch([opts.sha]).catch(() => undefined);
    if (await isReady()) {
      return true;
    }

    await tryRemoteFetch([
      'refs/heads/*:refs/remotes/origin/*',
      'HEAD:refs/remotes/origin/HEAD',
    ]).catch(() => undefined);

    return this.hasCommit(opts.checkRepoPath, opts.sha);
  }

  /**
   * Computes a PR's unified diff locally from its detached worktree. Used as a
   * fallback when GitHub's REST diff API rejects oversized PRs with HTTP 406.
   */
  async getPrDiffFromWorktree(
    input: GetPrDiffFromWorktreeInput,
  ): Promise<PullRequestDiff> {
    const owner = assertValidSlug(input.owner, 'owner');
    const repo = assertValidSlug(input.repo, 'repo');
    const prNumber = assertValidPrNumber(input.prNumber);
    const baseSha = assertValidSha(input.baseSha, 'baseSha');
    const headSha = assertValidSha(input.headSha, 'headSha');
    const localRepoPath = input.localRepoPath
      ? expandHomePath(input.localRepoPath.trim())
      : undefined;
    const bareRepoPath = this.getBareRepoPath(owner, repo);
    const remoteUrl =
      input.remoteUrl ?? `https://${this.host}/${owner}/${repo}.git`;

    let worktreePath = input.existingWorktreePath?.trim() || '';
    if (worktreePath) {
      const usable =
        (await this.pathExists(worktreePath)) &&
        (await this.hasCommit(worktreePath, headSha));
      if (!usable) {
        worktreePath = '';
      }
    }

    if (!worktreePath) {
      const wt = await this.ensurePrWorktree({
        owner,
        repo,
        prNumber,
        headSha,
        localRepoPath,
        remoteUrl: input.remoteUrl,
      });
      worktreePath = wt.worktreePath;
    }

    const releaseActive = this.markWorktreeActive(worktreePath);
    try {
      if (!(await this.hasCommit(worktreePath, baseSha))) {
        await this.withLock(this.bareRepoLocks, bareRepoPath, async () => {
          if (await this.hasCommit(worktreePath, baseSha)) {
            return;
          }
          const ready = await this.fetchCommitIntoBareRepo({
            bareRepoPath,
            checkRepoPath: worktreePath,
            sha: baseSha,
            localRepoPath,
            remoteUrl,
          });
          if (!ready) {
            throw new Error(
              `Base commit ${baseSha} could not be fetched for ${owner}/${repo}#${prNumber}`,
            );
          }
        });
      }

      const runThreeDotDiff = (): Promise<{ stdout: string; stderr: string }> =>
        this.git(
          [
            '-C',
            worktreePath,
            'diff',
            '--no-color',
            '--unified=3',
            `${baseSha}...${headSha}`,
          ],
          {
            timeout: GIT_DIFF_TIMEOUT_MS,
            maxBuffer: GIT_DIFF_MAX_BUFFER,
          },
        );

      let rawDiff: string;
      try {
        const res = await runThreeDotDiff();
        rawDiff = res.stdout;
      } catch (err) {
        if (!isUnrelatedHistoriesDiffError(err)) {
          throw err;
        }

        // If the bare cache was shallow-cloned (--depth=1), unshallow once and retry three-dot diff.
        const isShallow = await this.pathExists(
          path.join(bareRepoPath, 'shallow'),
        );
        if (isShallow) {
          await this.withLock(this.bareRepoLocks, bareRepoPath, async () => {
            if (await this.pathExists(path.join(bareRepoPath, 'shallow'))) {
              await this.fetchCommitIntoBareRepo({
                bareRepoPath,
                checkRepoPath: worktreePath,
                sha: baseSha,
                localRepoPath,
                remoteUrl,
                unshallow: true,
              });
            }
          });
          try {
            const retried = await runThreeDotDiff();
            rawDiff = retried.stdout;
          } catch (retryErr) {
            if (!isUnrelatedHistoriesDiffError(retryErr)) {
              throw retryErr;
            }
            const fallback = await this.git(
              [
                '-C',
                worktreePath,
                'diff',
                '--no-color',
                '--unified=3',
                baseSha,
                headSha,
              ],
              {
                timeout: GIT_DIFF_TIMEOUT_MS,
                maxBuffer: GIT_DIFF_MAX_BUFFER,
              },
            );
            rawDiff = fallback.stdout;
          }
        } else {
          const fallback = await this.git(
            [
              '-C',
              worktreePath,
              'diff',
              '--no-color',
              '--unified=3',
              baseSha,
              headSha,
            ],
            {
              timeout: GIT_DIFF_TIMEOUT_MS,
              maxBuffer: GIT_DIFF_MAX_BUFFER,
            },
          );
          rawDiff = fallback.stdout;
        }
      }

      return {
        prId: makePrId(owner, repo, prNumber),
        baseSha,
        headSha,
        rawDiff,
        files: parseUnifiedDiff(rawDiff),
      };
    } finally {
      releaseActive();
    }
  }

  async removePrWorktree(
    owner: string,
    repo: string,
    prNumber: number,
    opts?: { shouldSkip?: () => boolean },
  ): Promise<boolean> {
    const bareRepoPath = this.getBareRepoPath(owner, repo);
    const worktreePath = this.getWorktreePath(owner, repo, prNumber);

    return this.withLock(this.bareRepoLocks, bareRepoPath, () =>
      this.withLock(this.worktreeLocks, worktreePath, async () => {
        if (opts?.shouldSkip?.()) {
          return false;
        }
        if (!(await this.pathExists(worktreePath))) {
          return false;
        }

        if (await this.pathExists(bareRepoPath)) {
          await this.git([
            '-C',
            bareRepoPath,
            'worktree',
            'remove',
            '--force',
            worktreePath,
          ]).catch(async () => {
            await fs.rm(worktreePath, { recursive: true, force: true });
          });
          await this.git(['-C', bareRepoPath, 'worktree', 'prune']).catch(
            () => undefined,
          );
        } else {
          await fs.rm(worktreePath, { recursive: true, force: true });
        }

        return true;
      }),
    );
  }

  async listWorktrees(): Promise<ManagedWorktreeInfo[]> {
    if (!(await this.pathExists(this.worktreesDir))) {
      return [];
    }

    const repoDirs = await fs.readdir(this.worktreesDir, {
      withFileTypes: true,
    });
    const results: ManagedWorktreeInfo[] = [];

    for (const repoDir of repoDirs) {
      if (!repoDir.isDirectory()) {
        continue;
      }
      const sepIdx = repoDir.name.indexOf('--');
      if (sepIdx <= 0) {
        continue;
      }
      const owner = repoDir.name.slice(0, sepIdx);
      const repo = repoDir.name.slice(sepIdx + 2);
      const repoParent = path.join(this.worktreesDir, repoDir.name);
      const prDirs = await fs.readdir(repoParent, { withFileTypes: true });

      for (const prDir of prDirs) {
        if (!prDir.isDirectory()) {
          continue;
        }
        const match = /^pr-(\d+)$/.exec(prDir.name);
        if (!match?.[1]) {
          continue;
        }
        const prNumber = Number(match[1]);
        const wtPath = path.join(repoParent, prDir.name);
        const stat = await fs.stat(wtPath);
        const headSha = await this.getCurrentHeadSha(wtPath);
        results.push({
          owner,
          repo,
          prNumber,
          path: wtPath,
          headSha,
          mtimeMs: stat.mtimeMs,
        });
      }
    }

    return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async gcWorktrees(opts: GcWorktreesOptions = {}): Promise<GcWorktreesResult> {
    const nowMs = opts.nowMs ?? Date.now();
    const maxAgeMs = opts.maxAgeMs;
    const maxCount = opts.maxCount;
    const protectedResolved = new Set(
      Array.from(opts.protectedPaths ?? [], (p) => path.resolve(p)),
    );
    const isProtected = (item: ManagedWorktreeInfo): boolean => {
      const resolved = path.resolve(item.path);
      return (
        this.isWorktreeActive(resolved) ||
        protectedResolved.has(resolved) ||
        Boolean(opts.isProtectedPath?.(resolved))
      );
    };

    const all = await this.listWorktrees();
    const toRemove = new Set<ManagedWorktreeInfo>();

    if (maxAgeMs !== undefined) {
      for (const item of all) {
        if (!isProtected(item) && nowMs - item.mtimeMs > maxAgeMs) {
          toRemove.add(item);
        }
      }
    }

    const remaining = all.filter((item) => !toRemove.has(item));
    if (maxCount !== undefined && maxCount >= 0) {
      // `all` is sorted newest-first, so remove oldest unprotected entries beyond maxCount.
      const unprotected = remaining.filter((item) => !isProtected(item));
      if (unprotected.length > maxCount) {
        for (const item of unprotected.slice(maxCount)) {
          toRemove.add(item);
        }
      }
    }

    const removedPaths: string[] = [];
    for (const item of toRemove) {
      // Re-check live protection right before deletion to close the async listWorktrees() race window
      // and again inside bareRepoLocks + worktreeLocks to close the lock-wait TOCTOU window.
      if (isProtected(item)) {
        continue;
      }
      const removed = await this.removePrWorktree(
        item.owner,
        item.repo,
        item.prNumber,
        { shouldSkip: () => isProtected(item) },
      );
      if (removed) {
        removedPaths.push(item.path);
      }
    }

    return {
      removedPaths,
      keptCount: all.length - removedPaths.length,
    };
  }
}
