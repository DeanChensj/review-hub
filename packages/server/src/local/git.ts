import { execFile as nodeExecFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  LocalDiffMode,
  LocalWorkspaceTarget,
  PullRequestDiff,
} from '@review-hub/shared';
import { getReviewHubHome } from '../config.js';
import { parseUnifiedDiff } from '../forge/diff-parser.js';
import type { ExecFileFn } from '../forge/github.js';

const execFileAsync = promisify(nodeExecFile);

const UNBORN_SHA = '0000000000000000000000000000000000000000';
const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_UNTRACKED_BYTES = 512 * 1024;
const BINARY_SNIFF_BYTES = 8 * 1024;
const MAX_MTIME_STAT_FILES = 200;
const MTIME_STAT_CONCURRENCY = 16;
const VALID_GIT_REF_REGEX = /^[A-Za-z0-9._/@-]+$/;

export interface LocalGitSourceOptions {
  execFileFn?: ExecFileFn;
  excludeDirPrefixes?: string[];
  homeDir?: string;
}

export interface DiscoverLocalTargetsOptions {
  seedPaths: string[];
  pinnedPaths?: string[];
  excludeDirPrefixes?: string[];
  includeClean?: boolean;
}

export interface InspectWorktreeOptions {
  mode?: LocalDiffMode;
  baseRef?: string;
}

export interface InspectWorktreeResult {
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
}

export interface ParsedGitStatus {
  dirtyFileCount: number;
  untrackedFiles: string[];
}

export interface ParsedGitNumstat {
  additions: number;
  deletions: number;
  trackedFiles: number;
}

export function parseGitNumstat(stdout: string): ParsedGitNumstat {
  let additions = 0;
  let deletions = 0;
  let trackedFiles = 0;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    trackedFiles += 1;
    const addRaw = parts[0];
    const delRaw = parts[1];
    if (addRaw && addRaw !== '-') {
      const addNum = Number(addRaw);
      if (Number.isFinite(addNum) && addNum > 0) additions += addNum;
    }
    if (delRaw && delRaw !== '-') {
      const delNum = Number(delRaw);
      if (Number.isFinite(delNum) && delNum > 0) deletions += delNum;
    }
  }

  return { additions, deletions, trackedFiles };
}

export function assertValidGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed) {
    throw new Error('Git ref must not be empty');
  }
  if (trimmed.length > 200) {
    throw new Error('Git ref exceeds maximum length of 200 characters');
  }
  if (trimmed.startsWith('-')) {
    throw new Error(`Invalid git ref '${trimmed}': must not start with '-'`);
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    trimmed.includes('//') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    !VALID_GIT_REF_REGEX.test(trimmed)
  ) {
    throw new Error(`Invalid git ref '${trimmed}'`);
  }
  return trimmed;
}

export function expandHomePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === '~') {
    return os.homedir();
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function computeWorkspaceId(canonicalRepoPath: string): string {
  return sha256Hex(canonicalRepoPath).slice(0, 12);
}

export function computeLocalTargetId(
  workspaceId: string,
  branch: string,
): string {
  return `local:${workspaceId}:${sha256Hex(branch).slice(0, 8)}`;
}

interface DetailedParsedGitStatus {
  status: ParsedGitStatus;
  dirtyPaths: string[];
  stagedPaths: string[];
}

function parseGitStatusPorcelainZDetailed(
  stdout: string,
): DetailedParsedGitStatus {
  const tokens = stdout.split('\0');
  let dirtyFileCount = 0;
  const untrackedFiles: string[] = [];
  const dirtyPaths: string[] = [];
  const stagedPaths: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry || entry.length < 3) {
      continue;
    }
    const x = entry[0] ?? ' ';
    const y = entry[1] ?? ' ';
    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3);

    if (xy === '??') {
      if (filePath) {
        untrackedFiles.push(filePath);
      }
      continue;
    }

    if (xy === '!!') {
      continue;
    }

    dirtyFileCount += 1;
    if (filePath) {
      dirtyPaths.push(filePath);
      if (x !== ' ' && x !== '?') {
        stagedPaths.push(filePath);
      }
    }

    // Renamed / copied entries emit a second NUL-terminated path token (original path).
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      i += 1;
    }
  }

  return {
    status: { dirtyFileCount, untrackedFiles },
    dirtyPaths,
    stagedPaths,
  };
}

export function parseGitStatusPorcelainZ(stdout: string): ParsedGitStatus {
  return parseGitStatusPorcelainZDetailed(stdout).status;
}

export function parseWorktreeListPorcelain(stdout: string): string[] {
  const paths: string[] = [];
  let currentPath: string | null = null;
  let isBare = false;

  const flush = () => {
    if (currentPath && !isBare) {
      paths.push(currentPath);
    }
    currentPath = null;
    isBare = false;
  };

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) {
      flush();
      continue;
    }
    if (line.startsWith('worktree ')) {
      flush();
      currentPath = line.slice('worktree '.length);
    } else if (line === 'bare') {
      isBare = true;
    }
  }
  flush();

  return paths;
}

async function normalizePrefixPaths(prefixes: string[]): Promise<string[]> {
  const normalized: string[] = [];
  for (const prefix of prefixes) {
    const resolved = path.resolve(prefix);
    normalized.push(resolved);
    try {
      const real = await fs.realpath(resolved);
      if (real !== resolved) {
        normalized.push(real);
      }
    } catch {
      // Directory may not exist yet; keep resolved form
    }
  }
  return normalized;
}

function isUnderExcludedPrefix(
  candidatePath: string,
  excludePrefixes: string[],
): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  for (const prefix of excludePrefixes) {
    const resolvedPrefix = path.resolve(prefix);
    const withSep = resolvedPrefix.endsWith(path.sep)
      ? resolvedPrefix
      : `${resolvedPrefix}${path.sep}`;
    if (
      resolvedCandidate === resolvedPrefix ||
      resolvedCandidate.startsWith(withSep)
    ) {
      return true;
    }
  }
  return false;
}

function formatDiffGitPath(prefix: 'a' | 'b', relPath: string): string {
  const normalized = relPath.split(path.sep).join('/');
  if (/[\\"\n\r\t]/.test(normalized)) {
    const escaped = normalized
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t');
    return `"${prefix}/${escaped}"`;
  }
  return `${prefix}/${normalized}`;
}

export class LocalGitSource {
  private readonly execFileFn: ExecFileFn;
  private readonly excludeDirPrefixes: string[];

  constructor(opts: LocalGitSourceOptions = {}) {
    const defaultWorktreesDir = path.join(
      getReviewHubHome(opts.homeDir),
      'worktrees',
    );
    this.excludeDirPrefixes = opts.excludeDirPrefixes ?? [defaultWorktreesDir];
    this.execFileFn =
      opts.execFileFn ??
      (async (file, args, options) => {
        const res = await execFileAsync(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 20 * 1024 * 1024,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
  }

  private async git(
    repoPath: string,
    args: string[],
  ): Promise<{ stdout: string; stderr: string }> {
    return this.execFileFn(
      'git',
      ['-c', 'core.quotepath=false', '-C', repoPath, ...args],
      {
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
        },
        maxBuffer: 20 * 1024 * 1024,
      },
    );
  }

  private async gitTry(repoPath: string, args: string[]): Promise<string | null> {
    try {
      const { stdout } = await this.git(repoPath, args);
      return stdout;
    } catch {
      return null;
    }
  }

  async resolveGitRepoRoot(inputPath: string): Promise<string> {
    const expanded = expandHomePath(inputPath);
    if (!expanded) {
      throw new Error('Repository path must not be empty');
    }
    const resolved = path.resolve(expanded);
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(resolved);
    } catch {
      throw new Error(`Directory does not exist: ${resolved}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${resolved}`);
    }

    let topLevelRaw: string;
    try {
      const res = await this.git(resolved, ['rev-parse', '--show-toplevel']);
      topLevelRaw = res.stdout.trim();
    } catch {
      throw new Error(`Not a git repository: ${resolved}`);
    }
    if (!topLevelRaw) {
      throw new Error(`Not a git repository: ${resolved}`);
    }

    return fs.realpath(topLevelRaw);
  }

  private async resolveGitDirPath(
    canonicalPath: string,
    flag: '--git-dir' | '--git-common-dir',
  ): Promise<string> {
    const absoluteOut = await this.gitTry(canonicalPath, [
      'rev-parse',
      '--path-format=absolute',
      flag,
    ]);
    if (absoluteOut?.trim()) {
      const p = absoluteOut.trim();
      return fs.realpath(p).catch(() => path.resolve(p));
    }

    const fallbackOut = await this.gitTry(canonicalPath, ['rev-parse', flag]);
    if (!fallbackOut?.trim()) {
      return path.join(canonicalPath, '.git');
    }
    const raw = fallbackOut.trim();
    const resolved = path.isAbsolute(raw) ? raw : path.resolve(canonicalPath, raw);
    return fs.realpath(resolved).catch(() => resolved);
  }

  private async verifyCommitRef(repoPath: string, ref: string): Promise<boolean> {
    const out = await this.gitTry(repoPath, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${ref}^{commit}`,
    ]);
    return Boolean(out?.trim());
  }

  private async resolveBaseRef(
    repoPath: string,
    unborn: boolean,
    explicitBaseRef?: string,
  ): Promise<string> {
    if (explicitBaseRef !== undefined && explicitBaseRef.trim().length > 0) {
      const validated = assertValidGitRef(explicitBaseRef);
      if (unborn) {
        throw new Error(
          `Cannot resolve base ref '${validated}' in an unborn repository with no commits`,
        );
      }
      const ok = await this.verifyCommitRef(repoPath, validated);
      if (!ok) {
        throw new Error(`Base ref '${validated}' does not exist in repository`);
      }
      return validated;
    }

    if (unborn) {
      return 'UNBORN';
    }

    const originHeadRaw = await this.gitTry(repoPath, [
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD',
    ]);
    if (originHeadRaw?.trim()) {
      const candidate = originHeadRaw.trim();
      if (await this.verifyCommitRef(repoPath, candidate)) {
        return candidate;
      }
    }

    for (const candidate of ['origin/main', 'main', 'origin/master', 'master']) {
      if (await this.verifyCommitRef(repoPath, candidate)) {
        return candidate;
      }
    }

    return 'HEAD';
  }

  private async buildUntrackedPatch(
    repoPath: string,
    relPath: string,
  ): Promise<string | null> {
    const fullPath = path.resolve(repoPath, relPath);
    const rootWithSep = repoPath.endsWith(path.sep)
      ? repoPath
      : `${repoPath}${path.sep}`;
    if (!fullPath.startsWith(rootWithSep)) {
      return null;
    }

    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(fullPath);
    } catch {
      return null;
    }
    if (!stat.isFile()) {
      return null;
    }

    const aPath = formatDiffGitPath('a', relPath);
    const bPath = formatDiffGitPath('b', relPath);

    if (stat.size > MAX_UNTRACKED_BYTES) {
      return [
        `diff --git ${aPath} ${bPath}`,
        'new file mode 100644',
        `Binary files /dev/null and ${bPath} differ`,
      ].join('\n');
    }

    let buf: Buffer;
    try {
      buf = await fs.readFile(fullPath);
    } catch {
      return null;
    }

    const sniffLen = Math.min(buf.length, BINARY_SNIFF_BYTES);
    for (let i = 0; i < sniffLen; i++) {
      if (buf[i] === 0) {
        return [
          `diff --git ${aPath} ${bPath}`,
          'new file mode 100644',
          `Binary files /dev/null and ${bPath} differ`,
        ].join('\n');
      }
    }

    if (buf.length === 0) {
      return [`diff --git ${aPath} ${bPath}`, 'new file mode 100644'].join('\n');
    }

    let text = buf.toString('utf8');
    const hadTrailingNewline = /\r?\n$/.test(text);
    if (hadTrailingNewline) {
      text = text.replace(/\r?\n$/, '');
    }
    const lines = text.split(/\r?\n/);
    const hunkLines = lines.map((line) => `+${line}`);
    if (!hadTrailingNewline) {
      hunkLines.push('\\ No newline at end of file');
    }

    return [
      `diff --git ${aPath} ${bPath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ ${bPath}`,
      `@@ -0,0 +1,${lines.length} @@`,
      ...hunkLines,
    ].join('\n');
  }

  private async resolveWorktreeUpdatedAt(
    canonicalPath: string,
    gitDir: string,
    unborn: boolean,
    relPaths: string[],
  ): Promise<string> {
    const rootWithSep = canonicalPath.endsWith(path.sep)
      ? canonicalPath
      : `${canonicalPath}${path.sep}`;
    const uniquePaths = Array.from(new Set(relPaths)).slice(
      0,
      MAX_MTIME_STAT_FILES,
    );

    const statMaxPromise = (async (): Promise<number | null> => {
      let maxMs: number | null = null;
      for (let i = 0; i < uniquePaths.length; i += MTIME_STAT_CONCURRENCY) {
        const batch = uniquePaths.slice(i, i + MTIME_STAT_CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (relPath) => {
            const fullPath = path.resolve(canonicalPath, relPath);
            if (!fullPath.startsWith(rootWithSep)) {
              return null;
            }
            try {
              const stat = await fs.lstat(fullPath);
              return Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : null;
            } catch (err) {
              if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                return null;
              }
              const dirPath = path.dirname(fullPath);
              if (dirPath !== canonicalPath && !dirPath.startsWith(rootWithSep)) {
                return null;
              }
              try {
                const dirStat = await fs.lstat(dirPath);
                return Number.isFinite(dirStat.mtimeMs)
                  ? dirStat.mtimeMs
                  : null;
              } catch {
                return null;
              }
            }
          }),
        );
        for (const ms of results) {
          if (ms !== null && (maxMs === null || ms > maxMs)) {
            maxMs = ms;
          }
        }
      }
      return maxMs;
    })();

    const commitMsPromise = unborn
      ? Promise.resolve<number | null>(null)
      : this.gitTry(canonicalPath, ['log', '-1', '--format=%cI']).then((raw) => {
          const trimmed = raw?.trim();
          if (!trimmed) return null;
          const parsed = Date.parse(trimmed);
          return Number.isFinite(parsed) ? parsed : null;
        });

    const [maxMtimeMs, commitMs] = await Promise.all([
      statMaxPromise,
      commitMsPromise,
    ]);

    let bestMs: number | null = null;
    if (maxMtimeMs !== null) {
      bestMs = maxMtimeMs;
    }
    if (commitMs !== null && (bestMs === null || commitMs > bestMs)) {
      bestMs = commitMs;
    }

    if (bestMs !== null) {
      return new Date(bestMs).toISOString();
    }

    // Avoid fluctuating timestamps on empty unborn repos (prevents sticky hasNewChanges).
    for (const fallbackPath of [path.join(gitDir, 'HEAD'), canonicalPath]) {
      try {
        const stat = await fs.lstat(fallbackPath);
        if (Number.isFinite(stat.mtimeMs)) {
          return new Date(stat.mtimeMs).toISOString();
        }
      } catch {
        // Try next fallback
      }
    }

    return new Date().toISOString();
  }

  private async inspectWorktreeMeta(
    repoPath: string,
    opts: InspectWorktreeOptions = {},
  ): Promise<{
    canonicalPath: string;
    gitDir: string;
    repoName: string;
    isWorktree: boolean;
    branch: string;
    headSha: string;
    unborn: boolean;
    baseRef: string;
    isDefaultBranch: boolean;
    baseSha: string;
    aheadCount: number;
    status: ParsedGitStatus;
    dirtyPaths: string[];
    stagedPaths: string[];
    availableDiffModes: LocalDiffMode[];
    effectiveMode: LocalDiffMode;
    workspaceId: string;
    id: string;
  }> {
    const canonicalPath = await this.resolveGitRepoRoot(repoPath);
    const [gitDir, commonDir, headShaRaw, statusOut] = await Promise.all([
      this.resolveGitDirPath(canonicalPath, '--git-dir'),
      this.resolveGitDirPath(canonicalPath, '--git-common-dir'),
      this.gitTry(canonicalPath, ['rev-parse', 'HEAD']),
      this.git(canonicalPath, ['status', '--porcelain=v1', '-z', '-uall']).then(
        (r) => r.stdout,
      ),
    ]);

    const repoName =
      path.basename(commonDir) === '.git'
        ? path.basename(path.dirname(commonDir))
        : path.basename(canonicalPath);
    const isWorktree = gitDir !== commonDir;

    const headShaTrimmed = headShaRaw?.trim() ?? '';
    const unborn = !headShaTrimmed;
    const headSha = unborn ? UNBORN_SHA : headShaTrimmed;

    const symBranch = (
      await this.gitTry(canonicalPath, ['symbolic-ref', '--short', 'HEAD'])
    )?.trim();
    const branch = symBranch
      ? symBranch
      : unborn
        ? 'main'
        : `detached@${headSha.slice(0, 7)}`;

    const baseRef = await this.resolveBaseRef(canonicalPath, unborn, opts.baseRef);
    const hasExplicitBaseRef = Boolean(opts.baseRef?.trim());
    const isDefaultBranch =
      unborn ||
      baseRef === 'HEAD' ||
      branch === baseRef ||
      (!hasExplicitBaseRef && `origin/${branch}` === baseRef);

    let baseSha = headSha;
    if (!isDefaultBranch && !unborn) {
      const mergeBaseRaw = await this.gitTry(canonicalPath, [
        'merge-base',
        baseRef,
        'HEAD',
      ]);
      if (mergeBaseRaw?.trim()) {
        baseSha = mergeBaseRaw.trim();
      } else {
        const refShaRaw = await this.gitTry(canonicalPath, [
          'rev-parse',
          '--end-of-options',
          baseRef,
        ]);
        baseSha = refShaRaw?.trim() || headSha;
      }
    }

    let aheadCount = 0;
    if (!isDefaultBranch && !unborn && baseSha !== headSha) {
      const countRaw = await this.gitTry(canonicalPath, [
        'rev-list',
        '--count',
        `${baseSha}..HEAD`,
      ]);
      const parsedCount = Number(countRaw?.trim() ?? '0');
      aheadCount = Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 0;
    }

    const { status, dirtyPaths, stagedPaths } =
      parseGitStatusPorcelainZDetailed(statusOut);
    const availableDiffModes: LocalDiffMode[] =
      !isDefaultBranch && aheadCount > 0
        ? ['branch', 'uncommitted']
        : ['uncommitted'];

    let effectiveMode: LocalDiffMode;
    if (opts.mode === 'staged') {
      effectiveMode = 'staged';
    } else if (opts.mode && availableDiffModes.includes(opts.mode)) {
      effectiveMode = opts.mode;
    } else {
      effectiveMode = availableDiffModes[0] ?? 'uncommitted';
    }

    const workspaceId = computeWorkspaceId(canonicalPath);
    const id = computeLocalTargetId(workspaceId, branch);

    return {
      canonicalPath,
      gitDir,
      repoName,
      isWorktree,
      branch,
      headSha,
      unborn,
      baseRef,
      isDefaultBranch,
      baseSha,
      aheadCount,
      status,
      dirtyPaths,
      stagedPaths,
      availableDiffModes,
      effectiveMode,
      workspaceId,
      id,
    };
  }

  /**
   * L1 lightweight summary scan for sidebar discovery.
   * Uses `git diff --numstat` instead of generating full unified diffs or reading untracked files.
   */
  async inspectWorktreeSummary(
    repoPath: string,
    opts: InspectWorktreeOptions = {},
  ): Promise<LocalWorkspaceTarget> {
    const meta = await this.inspectWorktreeMeta(repoPath, opts);
    let numstatArgs: string[];
    if (meta.effectiveMode === 'branch') {
      numstatArgs = ['diff', '--no-color', '--no-ext-diff', '--numstat', '-M', meta.baseSha, '--'];
    } else if (meta.effectiveMode === 'uncommitted') {
      numstatArgs = meta.unborn
        ? ['diff', '--no-color', '--no-ext-diff', '--numstat', '-M', EMPTY_TREE_SHA, '--']
        : ['diff', '--no-color', '--no-ext-diff', '--numstat', '-M', 'HEAD', '--'];
    } else {
      numstatArgs = ['diff', '--no-color', '--no-ext-diff', '--numstat', '-M', '--cached', '--'];
    }

    const mtimeCandidates =
      meta.effectiveMode === 'staged'
        ? meta.stagedPaths
        : [...meta.dirtyPaths, ...meta.status.untrackedFiles];
    const [numstatRawRaw, updatedAt] = await Promise.all([
      this.gitTry(meta.canonicalPath, numstatArgs),
      this.resolveWorktreeUpdatedAt(
        meta.canonicalPath,
        meta.gitDir,
        meta.unborn,
        mtimeCandidates,
      ),
    ]);
    const numstatRaw = numstatRawRaw ?? '';
    const numstat = parseGitNumstat(numstatRaw);
    const untrackedInScope =
      meta.effectiveMode === 'staged' ? 0 : meta.status.untrackedFiles.length;

    return {
      id: meta.id,
      workspaceId: meta.workspaceId,
      repoName: meta.repoName,
      repoPath: meta.canonicalPath,
      isWorktree: meta.isWorktree,
      branch: meta.branch,
      baseRef: meta.baseRef,
      baseSha: meta.baseSha,
      headSha: meta.headSha,
      snapshotId: '',
      diffMode: meta.effectiveMode,
      availableDiffModes: meta.availableDiffModes,
      aheadCount: meta.aheadCount,
      dirtyFileCount: meta.status.dirtyFileCount,
      untrackedFileCount: meta.status.untrackedFiles.length,
      additions: numstat.additions,
      deletions: numstat.deletions,
      changedFiles: numstat.trackedFiles + untrackedInScope,
      isDefaultBranch: meta.isDefaultBranch,
      updatedAt,
    };
  }

  /**
   * L3 on-demand base ref listing for the Toolbar popover.
   */
  async listBaseRefCandidates(
    repoPath: string,
  ): Promise<{ refs: string[]; currentBaseRef: string }> {
    const canonicalPath = await this.resolveGitRepoRoot(repoPath);
    const headShaRaw = await this.gitTry(canonicalPath, ['rev-parse', 'HEAD']);
    const unborn = !headShaRaw?.trim();
    const symBranch = (
      await this.gitTry(canonicalPath, ['symbolic-ref', '--short', 'HEAD'])
    )?.trim();
    const currentBaseRef = await this.resolveBaseRef(canonicalPath, unborn);

    if (unborn) {
      return { refs: [], currentBaseRef };
    }

    const raw =
      (await this.gitTry(canonicalPath, [
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname:short)',
        'refs/heads',
        'refs/remotes/origin',
      ])) ?? '';

    const seen = new Set<string>();
    const refs: string[] = [];
    const addCandidate = (ref: string) => {
      const trimmed = ref.trim();
      if (!trimmed) return;
      if (trimmed === 'origin/HEAD' || trimmed === 'origin') return;
      if (symBranch && trimmed === symBranch && trimmed !== currentBaseRef) return;
      if (seen.has(trimmed)) return;
      seen.add(trimmed);
      refs.push(trimmed);
    };

    if (currentBaseRef !== 'HEAD' && currentBaseRef !== 'UNBORN') {
      addCandidate(currentBaseRef);
    }
    for (const line of raw.split(/\r?\n/)) {
      addCandidate(line);
      if (refs.length >= 40) break;
    }

    return { refs, currentBaseRef };
  }

  async inspectWorktree(
    repoPath: string,
    opts: InspectWorktreeOptions = {},
  ): Promise<InspectWorktreeResult> {
    const meta = await this.inspectWorktreeMeta(repoPath, opts);
    const {
      canonicalPath,
      gitDir,
      repoName,
      isWorktree,
      branch,
      headSha,
      unborn,
      baseRef,
      isDefaultBranch,
      baseSha,
      aheadCount,
      status,
      dirtyPaths,
      stagedPaths,
      availableDiffModes,
      effectiveMode,
      workspaceId,
      id,
    } = meta;

    const mtimeCandidates =
      effectiveMode === 'staged'
        ? stagedPaths
        : [...dirtyPaths, ...status.untrackedFiles];
    const updatedAtPromise = this.resolveWorktreeUpdatedAt(
      canonicalPath,
      gitDir,
      unborn,
      mtimeCandidates,
    );

    let trackedDiff = '';
    if (effectiveMode === 'branch') {
      const res = await this.git(canonicalPath, [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '-M',
        baseSha,
        '--',
      ]);
      trackedDiff = res.stdout;
    } else if (effectiveMode === 'uncommitted') {
      const args = unborn
        ? ['diff', '--no-color', '--no-ext-diff', '-M', EMPTY_TREE_SHA, '--']
        : ['diff', '--no-color', '--no-ext-diff', '-M', 'HEAD', '--'];
      const res = await this.git(canonicalPath, args);
      trackedDiff = res.stdout;
    } else {
      const res = await this.git(canonicalPath, [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '-M',
        '--cached',
        '--',
      ]);
      trackedDiff = res.stdout;
    }

    const untrackedPatches: string[] = [];
    if (effectiveMode !== 'staged' && status.untrackedFiles.length > 0) {
      for (const relPath of status.untrackedFiles) {
        const patch = await this.buildUntrackedPatch(canonicalPath, relPath);
        if (patch) {
          untrackedPatches.push(patch);
        }
      }
    }

    const sections: string[] = [];
    if (trackedDiff.trim()) {
      sections.push(trackedDiff.trimEnd());
    }
    if (untrackedPatches.length > 0) {
      sections.push(...untrackedPatches);
    }
    const rawDiff = sections.join('\n');

    const files = parseUnifiedDiff(rawDiff);
    let additions = 0;
    let deletions = 0;
    for (const file of files) {
      additions += file.additions;
      deletions += file.deletions;
    }

    const snapshotId = sha256Hex(
      `${effectiveMode}\0${baseSha}\0${headSha}\0${rawDiff}`,
    ).slice(0, 16);

    const updatedAt = await updatedAtPromise;
    const target: LocalWorkspaceTarget = {
      id,
      workspaceId,
      repoName,
      repoPath: canonicalPath,
      isWorktree,
      branch,
      baseRef,
      baseSha,
      headSha,
      snapshotId,
      diffMode: effectiveMode,
      availableDiffModes,
      aheadCount,
      dirtyFileCount: status.dirtyFileCount,
      untrackedFileCount: status.untrackedFiles.length,
      additions,
      deletions,
      changedFiles: files.length,
      isDefaultBranch,
      updatedAt,
    };

    const diff: PullRequestDiff = {
      prId: id,
      baseSha,
      headSha: snapshotId,
      rawDiff,
      files,
    };

    return { target, diff };
  }

  async discoverTargets(
    opts: DiscoverLocalTargetsOptions,
  ): Promise<LocalWorkspaceTarget[]> {
    const excludePrefixes = await normalizePrefixPaths(
      opts.excludeDirPrefixes ?? this.excludeDirPrefixes,
    );
    const includeClean = opts.includeClean ?? false;
    const discoveredCanonicalPaths = new Set<string>();
    const allSeedPaths = [...opts.seedPaths, ...(opts.pinnedPaths ?? [])];

    for (const rawSeed of allSeedPaths) {
      let seedRoot: string;
      try {
        seedRoot = await this.resolveGitRepoRoot(rawSeed);
      } catch {
        // Silently skip non-git cwd or invalid path during passive discovery.
        continue;
      }

      if (isUnderExcludedPrefix(seedRoot, excludePrefixes)) {
        continue;
      }

      if (discoveredCanonicalPaths.has(seedRoot)) {
        continue;
      }
      discoveredCanonicalPaths.add(seedRoot);

      const listOut = await this.gitTry(seedRoot, [
        'worktree',
        'list',
        '--porcelain',
      ]);
      if (!listOut) {
        continue;
      }

      for (const wtPath of parseWorktreeListPorcelain(listOut)) {
        let canonicalWt: string;
        try {
          canonicalWt = await fs.realpath(wtPath);
        } catch {
          continue;
        }
        if (isUnderExcludedPrefix(canonicalWt, excludePrefixes)) {
          continue;
        }
        discoveredCanonicalPaths.add(canonicalWt);
      }
    }

    const candidatePaths = Array.from(discoveredCanonicalPaths);
    const targets: LocalWorkspaceTarget[] = [];
    const concurrency = 4;
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < candidatePaths.length) {
        const wtPath = candidatePaths[cursor++];
        if (!wtPath) break;
        try {
          const target = await this.inspectWorktreeSummary(wtPath);
          if (includeClean || target.changedFiles > 0) {
            targets.push(target);
          }
        } catch {
          // Skip unreadable or broken worktrees cleanly.
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, candidatePaths.length) }, () =>
        worker(),
      ),
    );

    // Order: active/dirty targets first, then main repos before sibling worktrees, then alpha.
    targets.sort((a, b) => {
      const aActive =
        a.changedFiles > 0 || a.dirtyFileCount > 0 || a.untrackedFileCount > 0 || a.aheadCount > 0;
      const bActive =
        b.changedFiles > 0 || b.dirtyFileCount > 0 || b.untrackedFileCount > 0 || b.aheadCount > 0;
      if (aActive !== bActive) return aActive ? -1 : 1;
      if (a.repoName !== b.repoName) return a.repoName.localeCompare(b.repoName);
      if (a.isWorktree !== b.isWorktree) return a.isWorktree ? 1 : -1;
      return a.branch.localeCompare(b.branch);
    });

    return targets;
  }
}
