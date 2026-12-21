import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearLocalRepoRemoteSlugCache,
  expandHomePath,
  findLinkedRepoPath,
  isGitHubDiffTooLargeError,
  parseGitHubRemoteSlug,
  resolveLocalRepoPathForPr,
  WorktreeManager,
} from './worktree.js';

const execFile = promisify(nodeExecFile);

async function gitCmd(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFile('git', ['-C', cwd, ...args]);
  return stdout.trim();
}

async function initRepoWithCommits(repoDir: string): Promise<{
  c1: string;
  c2: string;
}> {
  await fs.mkdir(repoDir, { recursive: true });
  await execFile('git', ['init', '-b', 'main', repoDir]);
  await gitCmd(repoDir, ['config', 'user.email', 'test@example.com']);
  await gitCmd(repoDir, ['config', 'user.name', 'Test User']);

  await fs.writeFile(path.join(repoDir, 'app.ts'), 'export const v = 1;\n');
  await gitCmd(repoDir, ['add', '.']);
  await gitCmd(repoDir, ['commit', '-m', 'commit 1']);
  const c1 = await gitCmd(repoDir, ['rev-parse', 'HEAD']);

  await fs.writeFile(path.join(repoDir, 'app.ts'), 'export const v = 2;\n');
  await gitCmd(repoDir, ['add', '.']);
  await gitCmd(repoDir, ['commit', '-m', 'commit 2']);
  const c2 = await gitCmd(repoDir, ['rev-parse', 'HEAD']);

  return { c1, c2 };
}

describe('WorktreeManager', () => {
  let tmpRoot: string;
  let homeDir: string;
  let userRepo: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-wt-'));
    homeDir = path.join(tmpRoot, 'review-hub-home');
    userRepo = path.join(tmpRoot, 'user-repo');
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('checks out detached PR worktrees from a dirty local repo without mutating it', async () => {
    const { c1, c2 } = await initRepoWithCommits(userRepo);

    // Leave uncommitted changes in the user's active working tree.
    await fs.writeFile(
      path.join(userRepo, 'app.ts'),
      'export const v = 999; // dirty local edit\n',
    );
    await fs.writeFile(path.join(userRepo, 'untracked.txt'), 'keep me\n');

    const manager = new WorktreeManager({ homeDir });
    const res1 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 42,
      headSha: c1,
      localRepoPath: userRepo,
    });

    expect(res1.reused).toBe(false);
    expect(res1.source).toBe('local');
    expect(await gitCmd(res1.worktreePath, ['rev-parse', 'HEAD'])).toBe(c1);
    expect(
      await fs.readFile(path.join(res1.worktreePath, 'app.ts'), 'utf8'),
    ).toBe('export const v = 1;\n');

    // User's repo remains untouched
    expect(await gitCmd(userRepo, ['rev-parse', 'HEAD'])).toBe(c2);
    expect(await fs.readFile(path.join(userRepo, 'app.ts'), 'utf8')).toContain(
      'dirty local edit',
    );
    expect(
      await fs.readFile(path.join(userRepo, 'untracked.txt'), 'utf8'),
    ).toBe('keep me\n');

    // Second call on same SHA (including 7-char short SHA) reuses existing worktree
    const resReused = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 42,
      headSha: c1.slice(0, 7),
      localRepoPath: userRepo,
    });
    expect(resReused.reused).toBe(true);
    expect(resReused.source).toBe('existing');
    expect(resReused.headSha).toBe(c1);

    // Updating to c2 moves the detached worktree cleanly
    const resUpdated = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 42,
      headSha: c2,
      localRepoPath: userRepo,
    });
    expect(resUpdated.reused).toBe(false);
    expect(
      await fs.readFile(path.join(resUpdated.worktreePath, 'app.ts'), 'utf8'),
    ).toBe('export const v = 2;\n');
  });

  it('fetches from remote mirror, lists worktrees, and runs GC', async () => {
    const originRepo = path.join(tmpRoot, 'origin-source');
    const { c1, c2 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    const wt1 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 1,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    const wt2 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 2,
      headSha: c2,
      remoteUrl: bareRemote,
    });

    const listed = await manager.listWorktrees();
    expect(listed).toHaveLength(2);

    // Make wt1 older than wt2 so maxCount=1 removes wt1 and keeps wt2
    const older = new Date(Date.now() - 100_000);
    await fs.utimes(wt1.worktreePath, older, older);

    const gc = await manager.gcWorktrees({ maxCount: 1 });
    expect(gc.removedPaths).toEqual([wt1.worktreePath]);
    expect(gc.keptCount).toBe(1);

    const afterGc = await manager.listWorktrees();
    expect(afterGc.map((w) => w.path)).toEqual([wt2.worktreePath]);
  });

  it('never evicts worktrees listed in protectedPaths during age or count GC', async () => {
    const originRepo = path.join(tmpRoot, 'origin-source-gc');
    const { c1, c2 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote-gc.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    const wt1 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 1,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    const wt2 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 2,
      headSha: c2,
      remoteUrl: bareRemote,
    });
    const wt3 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 3,
      headSha: c2,
      remoteUrl: bareRemote,
    });

    const now = Date.now();
    await fs.utimes(wt1.worktreePath, new Date(now - 900_000), new Date(now - 900_000));
    await fs.utimes(wt2.worktreePath, new Date(now - 500_000), new Date(now - 500_000));
    await fs.utimes(wt3.worktreePath, new Date(now - 10_000), new Date(now - 10_000));

    // wt1 is oldest (would be evicted by both maxAgeMs and maxCount), but protected.
    const gc = await manager.gcWorktrees({
      maxAgeMs: 100_000,
      maxCount: 1,
      nowMs: now,
      protectedPaths: new Set([wt1.worktreePath]),
    });

    expect(gc.removedPaths).toEqual([wt2.worktreePath]);
    expect(gc.keptCount).toBe(2);
    const remaining = await manager.listWorktrees();
    expect(remaining.map((w) => w.path).sort()).toEqual(
      [wt1.worktreePath, wt3.worktreePath].sort(),
    );
  });

  it('re-checks isProtectedPath right before removal to avoid async GC races', async () => {
    const originRepo = path.join(tmpRoot, 'origin-source-race');
    const { c1, c2 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote-race.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    const wt1 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 1,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    const wt2 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 2,
      headSha: c2,
      remoteUrl: bareRemote,
    });

    const now = Date.now();
    await fs.utimes(wt1.worktreePath, new Date(now - 900_000), new Date(now - 900_000));
    await fs.utimes(wt2.worktreePath, new Date(now - 900_000), new Date(now - 900_000));

    let wt1BecameActive = false;
    const origList = manager.listWorktrees.bind(manager);
    manager.listWorktrees = async () => {
      const items = await origList();
      // Simulate a job starting for wt1 while listWorktrees() was running.
      wt1BecameActive = true;
      return items;
    };

    const gc = await manager.gcWorktrees({
      maxAgeMs: 100_000,
      nowMs: now,
      isProtectedPath: (p) =>
        wt1BecameActive && path.resolve(p) === path.resolve(wt1.worktreePath),
    });

    expect(gc.removedPaths).toEqual([wt2.worktreePath]);
    expect(gc.keptCount).toBe(1);
    const remaining = await manager.listWorktrees();
    expect(remaining.map((w) => w.path)).toEqual([wt1.worktreePath]);
  });

  it('re-checks protection inside bareRepoLocks + worktreeLocks to close the lock-wait TOCTOU window', async () => {
    const originRepo = path.join(tmpRoot, 'origin-source-toctou');
    const { c1 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote-toctou.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    const wt1 = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo',
      prNumber: 1,
      headSha: c1,
      remoteUrl: bareRemote,
    });

    const stale = new Date(Date.now() - 900_000);
    await fs.utimes(wt1.worktreePath, stale, stale);

    // Hold the bare repo lock while gcWorktrees() starts and waits on it.
    const bareRepoLocks = (
      manager as unknown as { bareRepoLocks: Map<string, Promise<void>> }
    ).bareRepoLocks;
    let releaseLock!: () => void;
    const heldLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const bareKey = path.resolve(manager.getBareRepoPath('acme', 'demo'));
    bareRepoLocks.set(bareKey, heldLock);

    let becameProtected = false;
    const gcPromise = manager.gcWorktrees({
      maxAgeMs: 100_000,
      nowMs: Date.now(),
      isProtectedPath: (p) =>
        becameProtected && path.resolve(p) === path.resolve(wt1.worktreePath),
    });

    // Wait until gcWorktrees() has passed listWorktrees() and the pre-lock isProtected() check
    // and is now blocked awaiting bareRepoLocks.
    await new Promise((r) => setTimeout(r, 30));
    becameProtected = true;
    releaseLock();

    const gc = await gcPromise;
    expect(gc.removedPaths).toEqual([]);
    expect(gc.keptCount).toBe(1);
    const remaining = await manager.listWorktrees();
    expect(remaining.map((w) => w.path)).toEqual([wt1.worktreePath]);
  });

  it('reports cache source after removal and skips auth token lookup for non-HTTP remotes', async () => {
    const originRepo = path.join(tmpRoot, 'origin-source-2');
    const { c1 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote-2.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    let tokenLookups = 0;
    const manager = new WorktreeManager({
      homeDir,
      getAuthToken: async () => {
        tokenLookups += 1;
        return 'secret-token';
      },
    });

    const first = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo2',
      prNumber: 3,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    expect(first.source).toBe('remote');
    expect(tokenLookups).toBe(0);

    await manager.removePrWorktree('acme', 'demo2', 3);

    const fromCache = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'demo2',
      prNumber: 3,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    expect(fromCache.reused).toBe(false);
    expect(fromCache.source).toBe('cache');
  });

  it('serializes concurrent ensurePrWorktree calls and protects in-flight checkouts from GC', async () => {
    const originRepo = path.join(tmpRoot, 'origin-concurrent');
    const { c1, c2 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'remote-concurrent.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    const [r1, r2] = await Promise.all([
      manager.ensurePrWorktree({
        owner: 'acme',
        repo: 'concurrent',
        prNumber: 7,
        headSha: c1,
        remoteUrl: bareRemote,
      }),
      manager.ensurePrWorktree({
        owner: 'acme',
        repo: 'concurrent',
        prNumber: 7,
        headSha: c2,
        remoteUrl: bareRemote,
      }),
    ]);

    expect(r1.worktreePath).toBe(r2.worktreePath);
    const head = await gitCmd(r2.worktreePath, ['rev-parse', 'HEAD']);
    expect([c1, c2]).toContain(head);

    // Simulate broken checkout by replacing .git marker file with garbage and ensuring recreation
    const gitMarker = path.join(r2.worktreePath, '.git');
    await fs.writeFile(gitMarker, 'gitdir: /nonexistent/broken/gitdir\n');
    const recovered = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'concurrent',
      prNumber: 7,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    expect(await gitCmd(recovered.worktreePath, ['rev-parse', 'HEAD'])).toBe(c1);

    // Verify in-place checkout bumps mtime
    const stale = new Date(Date.now() - 600_000);
    await fs.utimes(recovered.worktreePath, stale, stale);
    const updated = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'concurrent',
      prNumber: 7,
      headSha: c2,
      remoteUrl: bareRemote,
    });
    const stat = await fs.stat(updated.worktreePath);
    expect(Date.now() - stat.mtimeMs).toBeLessThan(30_000);

    // Verify internal active tracking prevents GC from deleting an in-flight worktree
    await fs.utimes(updated.worktreePath, stale, stale);
    let gcDuringCheckout!: Promise<{ removedPaths: string[]; keptCount: number }>;
    let releaseGit!: () => void;
    let markHasCommitEntered!: () => void;
    const hasCommitEntered = new Promise<void>((resolve) => {
      markHasCommitEntered = resolve;
    });
    const gitBlocked = new Promise<void>((resolve) => {
      releaseGit = resolve;
    });
    const origHasCommit = (manager as unknown as { hasCommit: (r: string, s: string) => Promise<boolean> }).hasCommit.bind(manager);
    let blockedOnce = false;
    (manager as unknown as { hasCommit: (r: string, s: string) => Promise<boolean> }).hasCommit = async (r, s) => {
      if (!blockedOnce) {
        blockedOnce = true;
        gcDuringCheckout = manager.gcWorktrees({ maxAgeMs: 1000, nowMs: Date.now() });
        markHasCommitEntered();
        await gitBlocked;
      }
      return origHasCommit(r, s);
    };

    const inFlight = manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'concurrent',
      prNumber: 7,
      headSha: c1,
      remoteUrl: bareRemote,
    });
    await hasCommitEntered;
    await new Promise((r) => setTimeout(r, 20));
    releaseGit();
    const [, gcRes] = await Promise.all([inFlight, gcDuringCheckout]);
    expect(gcRes.removedPaths).toEqual([]);
  });

  it('falls through on local mirror fetch failure and passes --unshallow for shallow bare repos', async () => {
    const calls: string[][] = [];
    const bareRepoDir = path.join(homeDir, 'repos', 'acme--shallow.git');
    await fs.mkdir(bareRepoDir, { recursive: true });
    await fs.writeFile(path.join(bareRepoDir, 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(path.join(bareRepoDir, 'shallow'), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n');

    const sha = '1111111111111111111111111111111111111111';
    let remoteUnshallowSeen = false;
    let commitReady = false;
    const manager = new WorktreeManager({
      homeDir,
      execFileFn: async (_file, args) => {
        calls.push(args);
        if (args.includes('cat-file')) {
          if (args.includes(localRepoPath) || commitReady) {
            return { stdout: '', stderr: '' };
          }
          throw new Error('missing commit');
        }
        if (args.includes('fetch') && args.includes('refs/local-mirror/*')) {
          throw new Error('unborn local mirror conflict');
        }
        if (args.includes('fetch') && args.includes('--unshallow')) {
          remoteUnshallowSeen = true;
          commitReady = true;
          return { stdout: '', stderr: '' };
        }
        if (args.includes('fetch')) {
          throw new Error('shallow fetch incomplete');
        }
        return { stdout: '', stderr: '' };
      },
    });
    const localRepoPath = '/mock/local/repo';

    await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'shallow',
      prNumber: 9,
      headSha: sha,
      localRepoPath,
    });
    expect(remoteUnshallowSeen).toBe(true);
    expect(calls.some((a) => a.includes('worktree') && a.includes('add'))).toBe(true);
  });

  it('expands leading ~/ safely and resolves linkedRepos case-insensitively', () => {
    const fakeHome = '/Users/reviewer';
    expect(expandHomePath('~', fakeHome)).toBe(fakeHome);
    expect(expandHomePath('~/code/repo', fakeHome)).toBe(
      path.join(fakeHome, 'code/repo'),
    );
    expect(expandHomePath('~other/repo', fakeHome)).toBe('~other/repo');
    expect(expandHomePath('/abs/~/repo', fakeHome)).toBe('/abs/~/repo');

    const linked = {
      'Acme/Demo': '  ~/repos/demo  ',
      'org/empty': '   ',
    };
    expect(findLinkedRepoPath(linked, 'acme', 'demo', fakeHome)).toBe(
      path.join(fakeHome, 'repos/demo'),
    );
    expect(findLinkedRepoPath(linked, 'ACME', 'DEMO', fakeHome)).toBe(
      path.join(fakeHome, 'repos/demo'),
    );
    expect(findLinkedRepoPath(linked, 'org', 'empty', fakeHome)).toBeUndefined();
    expect(findLinkedRepoPath(linked, 'acme', 'missing', fakeHome)).toBeUndefined();
  });

  it('reuses an existing detached worktree at matching HEAD without waiting on bareRepoLocks', async () => {
    const { c1 } = await initRepoWithCommits(userRepo);
    const manager = new WorktreeManager({ homeDir });
    const created = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'fastpath',
      prNumber: 12,
      headSha: c1,
      localRepoPath: userRepo,
    });

    const bareRepoLocks = (
      manager as unknown as { bareRepoLocks: Map<string, Promise<void>> }
    ).bareRepoLocks;
    let releaseLock!: () => void;
    const heldLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const bareKey = path.resolve(manager.getBareRepoPath('acme', 'fastpath'));
    bareRepoLocks.set(bareKey, heldLock);

    try {
      const reused = await manager.ensurePrWorktree({
        owner: 'acme',
        repo: 'fastpath',
        prNumber: 12,
        headSha: c1,
      });
      expect(reused.reused).toBe(true);
      expect(reused.source).toBe('existing');
      expect(reused.worktreePath).toBe(created.worktreePath);
    } finally {
      releaseLock();
      bareRepoLocks.delete(bareKey);
    }
  });

  it('passes explicit timeout to git fetch calls', async () => {
    const fetchTimeouts: Array<number | undefined> = [];
    const sha = '2222222222222222222222222222222222222222';
    let commitReady = false;
    const manager = new WorktreeManager({
      homeDir,
      execFileFn: async (_file, args, options) => {
        if (args.includes('cat-file')) {
          if (commitReady) {
            return { stdout: '', stderr: '' };
          }
          throw new Error('missing commit');
        }
        if (args.includes('fetch')) {
          fetchTimeouts.push(options?.timeout);
          commitReady = true;
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'timeout-repo',
      prNumber: 3,
      headSha: sha,
    });
    expect(fetchTimeouts).toEqual([120_000]);
  });

  it('parses canonical GitHub remote slugs and rejects non-GitHub or malformed URLs', () => {
    expect(parseGitHubRemoteSlug('https://github.com/Acme/Web-App.git')).toBe(
      'Acme/Web-App',
    );
    expect(parseGitHubRemoteSlug('https://github.com/acme/web.app')).toBe(
      'acme/web.app',
    );
    expect(parseGitHubRemoteSlug('https://github.com/acme/web-app/')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('https://github.com/acme/web-app.git/')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('git@github.com:acme/web-app.git')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('git@github.com:acme/web-app')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('git@github.com:acme/web-app/')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('ssh://git@github.com/acme/web-app.git')).toBe(
      'acme/web-app',
    );
    expect(parseGitHubRemoteSlug('ssh://git@github.com:22/acme/web-app')).toBe(
      'acme/web-app',
    );

    // Non-GitHub or malformed URLs
    expect(parseGitHubRemoteSlug('')).toBeNull();
    expect(parseGitHubRemoteSlug('https://gitlab.com/acme/web-app.git')).toBeNull();
    expect(parseGitHubRemoteSlug('git@bitbucket.org:acme/web-app.git')).toBeNull();
    expect(parseGitHubRemoteSlug('https://github.com.evil.com/acme/web-app.git')).toBeNull();
    expect(parseGitHubRemoteSlug('https://evil-github.com/acme/web-app.git')).toBeNull();
    expect(parseGitHubRemoteSlug('https://github.com/acme/web-app/tree/main')).toBeNull();
    expect(parseGitHubRemoteSlug('https://github.com/acme')).toBeNull();
    expect(parseGitHubRemoteSlug('https://github.com/acme/web-app?tab=readme')).toBeNull();
    expect(parseGitHubRemoteSlug('file:///github.com/acme/web-app.git')).toBeNull();
    expect(parseGitHubRemoteSlug('/local/path/to/repo')).toBeNull();
    expect(parseGitHubRemoteSlug('https://github.com/../web-app')).toBeNull();
  });

  it('resolves localRepos via origin remote with caching and respects linkedRepos precedence', async () => {
    clearLocalRepoRemoteSlugCache();
    const fakeHome = path.join(tmpRoot, 'home');
    const repoA = path.join(fakeHome, 'code', 'repo-a');
    const repoB = path.join(fakeHome, 'code', 'repo-b');
    const missingDir = path.join(fakeHome, 'code', 'deleted-repo');

    let gitCalls = 0;
    const mockExecFile = async (
      _file: string,
      args: string[],
      opts?: { timeout?: number },
    ) => {
      gitCalls += 1;
      expect(opts?.timeout).toBe(3_000);
      const dir = args[1];
      if (dir === path.resolve(missingDir)) {
        throw new Error('ENOENT');
      }
      if (dir === path.resolve(repoA)) {
        return { stdout: 'https://gitlab.com/acme/demo.git\n', stderr: '' };
      }
      if (dir === path.resolve(repoB)) {
        return { stdout: 'git@github.com:Acme/Demo.git\n', stderr: '' };
      }
      throw new Error(`unexpected dir ${dir}`);
    };

    // 1. Explicit linkedRepos wins without running git
    const linkedWin = await resolveLocalRepoPathForPr(
      { 'acme/demo': '~/linked/demo' },
      ['~/code/repo-b'],
      'acme',
      'demo',
      fakeHome,
      { execFileFn: mockExecFile, nowMs: 1_000 },
    );
    expect(linkedWin).toBe(path.join(fakeHome, 'linked/demo'));
    expect(gitCalls).toBe(0);

    // 2. Falls back to localRepos, skips missing & non-GitHub repos, matches case-insensitively
    const matched1 = await resolveLocalRepoPathForPr(
      {},
      ['~/code/deleted-repo', '~/code/repo-a', '~/code/repo-b', '~/code/repo-b/'],
      'acme',
      'demo',
      fakeHome,
      { execFileFn: mockExecFile, nowMs: 1_000, cacheTtlMs: 30_000 },
    );
    expect(matched1).toBe(repoB);
    expect(gitCalls).toBe(3);

    // 3. Cached within TTL: repo-a and repo-b do not re-run git; deleted-repo was not cached on error
    gitCalls = 0;
    const matched2 = await resolveLocalRepoPathForPr(
      {},
      ['~/code/repo-a', '~/code/repo-b'],
      'ACME',
      'DEMO',
      fakeHome,
      { execFileFn: mockExecFile, nowMs: 10_000, cacheTtlMs: 30_000 },
    );
    expect(matched2).toBe(repoB);
    expect(gitCalls).toBe(0);

    // 4. Expired TTL re-runs git inspection
    const matched3 = await resolveLocalRepoPathForPr(
      {},
      ['~/code/repo-b'],
      'acme',
      'demo',
      fakeHome,
      { execFileFn: mockExecFile, nowMs: 40_000, cacheTtlMs: 30_000 },
    );
    expect(matched3).toBe(repoB);
    expect(gitCalls).toBe(1);

    // 5. Real git repo with origin remote works end-to-end
    clearLocalRepoRemoteSlugCache();
    await initRepoWithCommits(userRepo);
    await gitCmd(userRepo, [
      'remote',
      'add',
      'origin',
      'ssh://git@github.com/acme/real-repo.git',
    ]);
    const realMatch = await resolveLocalRepoPathForPr(
      {},
      [userRepo],
      'acme',
      'real-repo',
    );
    expect(realMatch).toBe(userRepo);
  });

  it('identifies GitHub 406 diff-too-large errors without matching 401/403/404/500', () => {
    expect(
      isGitHubDiffTooLargeError(
        new Error(
          'GitHub REST HTTP 406 for /repos/acme/app/pulls/12: {"message":"Sorry, the diff exceeded the maximum number of lines (20000).","errors":[{"resource":"PullRequest","field":"diff","code":"too_large"}]}',
        ),
      ),
    ).toBe(true);
    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 406 for /repos/acme/app/pulls/12: Not Acceptable'),
      ),
    ).toBe(true);
    expect(
      isGitHubDiffTooLargeError(
        new Error('Sorry, the diff exceeded the maximum number of files (300).'),
      ),
    ).toBe(true);
    expect(isGitHubDiffTooLargeError({ status: 406, message: 'Not Acceptable' })).toBe(true);

    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 401 for /repos/acme/app/pulls/12: Bad credentials'),
      ),
    ).toBe(false);
    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 403 for /repos/acme/app/pulls/12: Rate limit exceeded'),
      ),
    ).toBe(false);
    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 404 for /repos/acme/app/pulls/12: Not Found'),
      ),
    ).toBe(false);
    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 500 for /repos/acme/app/pulls/12: Internal Server Error'),
      ),
    ).toBe(false);
    expect(
      isGitHubDiffTooLargeError(
        new Error('GitHub REST HTTP 422 for /repos/acme/app/pulls/12: too_large'),
      ),
    ).toBe(false);
    expect(isGitHubDiffTooLargeError({ status: 403, message: 'too_large' })).toBe(false);
    expect(isGitHubDiffTooLargeError(null)).toBe(false);
    expect(isGitHubDiffTooLargeError(undefined)).toBe(false);
  });

  it('computes unified PR diff locally from worktree including missing baseSha fetch and unrelated-history two-dot fallback', async () => {
    const originRepo = path.join(tmpRoot, 'diff-origin');
    const { c1, c2 } = await initRepoWithCommits(originRepo);
    const bareRemote = path.join(tmpRoot, 'diff-remote.git');
    await execFile('git', ['clone', '--bare', originRepo, bareRemote]);

    const manager = new WorktreeManager({ homeDir });
    // Ensure only headSha (c2) via shallow fetch or remote, then compute diff from c1..c2
    const wt = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'big-pr',
      prNumber: 77,
      headSha: c2,
      remoteUrl: bareRemote,
    });

    const diff = await manager.getPrDiffFromWorktree({
      owner: 'acme',
      repo: 'big-pr',
      prNumber: 77,
      baseSha: c1,
      headSha: c2,
      remoteUrl: bareRemote,
      existingWorktreePath: wt.worktreePath,
    });

    expect(diff.prId).toBe('github:acme/big-pr#77');
    expect(diff.baseSha).toBe(c1);
    expect(diff.headSha).toBe(c2);
    expect(diff.rawDiff).toContain('diff --git a/app.ts b/app.ts');
    expect(diff.rawDiff).toContain('+export const v = 2;');
    expect(diff.files).toHaveLength(1);
    expect(diff.files[0]?.path).toBe('app.ts');
    expect(diff.files[0]?.additions).toBe(1);
    expect(diff.files[0]?.deletions).toBe(1);

    // Unrelated histories (orphan branch) falls back cleanly to two-dot diff
    await gitCmd(originRepo, ['checkout', '--orphan', 'orphan-base']);
    await gitCmd(originRepo, ['rm', '-rf', '.']);
    await fs.writeFile(path.join(originRepo, 'orphan.ts'), 'export const o = 0;\n');
    await gitCmd(originRepo, ['add', '.']);
    await gitCmd(originRepo, ['commit', '-m', 'orphan commit']);
    const orphanSha = await gitCmd(originRepo, ['rev-parse', 'HEAD']);
    await gitCmd(originRepo, ['push', bareRemote, 'orphan-base']);

    const orphanDiff = await manager.getPrDiffFromWorktree({
      owner: 'acme',
      repo: 'big-pr',
      prNumber: 77,
      baseSha: orphanSha,
      headSha: c2,
      remoteUrl: bareRemote,
      existingWorktreePath: wt.worktreePath,
    });
    expect(orphanDiff.files.map((f) => f.path).sort()).toEqual(['app.ts', 'orphan.ts']);
  });

  it('unshallows a shallow bare cache via localRepoPath without falling through to remote fetch', async () => {
    // Build a diverging branch history (base + feat with a common ancestor)
    const { c1 } = await initRepoWithCommits(userRepo);
    // c1 is ancestor, c2 is on main; add c3 on main and a diverged feat commit from c1
    await fs.writeFile(path.join(userRepo, 'main-only.ts'), 'export const m = 1;\n');
    await gitCmd(userRepo, ['add', '.']);
    await gitCmd(userRepo, ['commit', '-m', 'main commit 3']);
    const mainTip = await gitCmd(userRepo, ['rev-parse', 'HEAD']);

    await gitCmd(userRepo, ['checkout', '-b', 'feat/pr-88', c1]);
    await fs.writeFile(path.join(userRepo, 'feat.ts'), 'export const f = 1;\n');
    await gitCmd(userRepo, ['add', '.']);
    await gitCmd(userRepo, ['commit', '-m', 'feat commit 1']);
    await fs.writeFile(path.join(userRepo, 'feat.ts'), 'export const f = 2;\n');
    await gitCmd(userRepo, ['add', '.']);
    await gitCmd(userRepo, ['commit', '-m', 'feat commit 2']);
    const featTip = await gitCmd(userRepo, ['rev-parse', 'HEAD']);

    const gitCalls: string[][] = [];
    const manager = new WorktreeManager({
      homeDir,
      execFileFn: async (file, args, options) => {
        gitCalls.push(args);
        const res = await execFile(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 20 * 1024 * 1024,
          timeout: options?.timeout,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      },
    });

    // Seed a genuinely shallow bare repo containing ONLY depth=1 snapshots of mainTip and featTip
    // (no shared ancestor c1, so three-dot `mainTip...featTip` fails with `no merge base` until unshallowed!)
    const bareRepoPath = manager.getBareRepoPath('acme', 'shallow-local');
    await fs.mkdir(path.dirname(bareRepoPath), { recursive: true });
    await execFile('git', ['init', '--bare', bareRepoPath]);
    const fileUrl = `file://${userRepo}`;
    await execFile('git', [
      '-C',
      bareRepoPath,
      'fetch',
      '--depth=1',
      fileUrl,
      'refs/heads/main:refs/remotes/origin/main',
    ]);
    await execFile('git', [
      '-C',
      bareRepoPath,
      'fetch',
      '--depth=1',
      fileUrl,
      'refs/heads/feat/pr-88:refs/remotes/pr/88',
    ]);

    // Verify shallow marker exists before getPrDiffFromWorktree
    await expect(fs.access(path.join(bareRepoPath, 'shallow'))).resolves.toBeUndefined();

    const wt = await manager.ensurePrWorktree({
      owner: 'acme',
      repo: 'shallow-local',
      prNumber: 88,
      headSha: featTip,
      localRepoPath: userRepo,
    });
    gitCalls.length = 0;

    const unreachableRemote = 'https://invalid.example.test/acme/shallow-local.git';
    const diff = await manager.getPrDiffFromWorktree({
      owner: 'acme',
      repo: 'shallow-local',
      prNumber: 88,
      baseSha: mainTip,
      headSha: featTip,
      localRepoPath: userRepo,
      remoteUrl: unreachableRemote,
      existingWorktreePath: wt.worktreePath,
    });

    // Three-dot diff against merge-base c1 should include ONLY feat.ts (NOT main-only.ts!)
    expect(diff.files.map((f) => f.path)).toEqual(['feat.ts']);
    // Shallow file should be gone after local unshallow
    await expect(fs.access(path.join(bareRepoPath, 'shallow'))).rejects.toThrow();
    // Remote URL must NEVER have been fetched once localRepoPath unshallowed the bare repo
    expect(gitCalls.some((args) => args.includes(unreachableRemote))).toBe(false);
  });
});
