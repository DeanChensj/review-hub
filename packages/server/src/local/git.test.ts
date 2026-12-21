import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertValidGitRef,
  LocalGitSource,
  parseGitNumstat,
  parseGitStatusPorcelainZ,
  parseWorktreeListPorcelain,
} from './git.js';

const execFile = promisify(nodeExecFile);

async function initTempRepo(root: string, name = 'demo-repo'): Promise<string> {
  const repoDir = path.join(root, name);
  await fs.mkdir(repoDir, { recursive: true });
  await execFile('git', ['init', '-b', 'main', repoDir]);
  await execFile('git', ['-C', repoDir, 'config', 'user.email', 't@example.com']);
  await execFile('git', ['-C', repoDir, 'config', 'user.name', 'Tester']);
  await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const x = 1;\n');
  await execFile('git', ['-C', repoDir, 'add', '.']);
  await execFile('git', ['-C', repoDir, 'commit', '-m', 'init']);
  return repoDir;
}

describe('LocalGitSource', () => {
  let tmpRoot: string;
  let source: LocalGitSource;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rh-local-git-'));
    source = new LocalGitSource({ homeDir: path.join(tmpRoot, 'rh-home') });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('validates git refs and rejects injection/unsafe refs', () => {
    expect(assertValidGitRef('origin/main')).toBe('origin/main');
    expect(assertValidGitRef('feat/self-review_1')).toBe('feat/self-review_1');
    expect(() => assertValidGitRef('')).toThrow();
    expect(() => assertValidGitRef('--exec=id')).toThrow();
    expect(() => assertValidGitRef('main..HEAD')).toThrow();
    expect(() => assertValidGitRef('HEAD@{1}')).toThrow();
    expect(() => assertValidGitRef('bad ref')).toThrow();
    expect(() => assertValidGitRef('foo.lock')).toThrow();
  });

  it('parses NUL-delimited git status including renames and untracked files', () => {
    const stdout = [
      'M  src/a.ts',
      'R  src/new-name.ts',
      'src/old-name.ts',
      '?? src/untracked.ts',
      '!! dist/out.js',
      '',
    ].join('\0');
    expect(parseGitStatusPorcelainZ(stdout)).toEqual({
      dirtyFileCount: 2,
      untrackedFiles: ['src/untracked.ts'],
    });
  });

  it('parses worktree list porcelain and excludes bare entries', () => {
    const stdout = [
      'worktree /tmp/bare.git',
      'bare',
      '',
      'worktree /tmp/main',
      'HEAD abcdef1',
      'branch refs/heads/main',
      '',
      'worktree /tmp/wt-feat',
      'HEAD abcdef2',
      'branch refs/heads/feat/a',
      '',
    ].join('\n');
    expect(parseWorktreeListPorcelain(stdout)).toEqual([
      '/tmp/main',
      '/tmp/wt-feat',
    ]);
  });

  it('inspects default branch uncommitted & untracked text/binary files', async () => {
    const repoDir = await initTempRepo(tmpRoot);
    await fs.writeFile(
      path.join(repoDir, 'index.ts'),
      'export const x = 2;\nexport const y = 3;\n',
    );
    await fs.writeFile(path.join(repoDir, 'new.ts'), 'export const z = 4;\n');
    await fs.writeFile(
      path.join(repoDir, 'blob.bin'),
      Buffer.from([0x00, 0x01, 0x02, 0x03]),
    );

    const { target, diff } = await source.inspectWorktree(repoDir);
    expect(target.repoName).toBe('demo-repo');
    expect(target.branch).toBe('main');
    expect(target.isDefaultBranch).toBe(true);
    expect(target.diffMode).toBe('uncommitted');
    expect(target.availableDiffModes).toEqual(['uncommitted']);
    expect(target.dirtyFileCount).toBe(1);
    expect(target.untrackedFileCount).toBe(2);
    expect(target.changedFiles).toBe(3);

    const newFile = diff.files.find((f) => f.path === 'new.ts');
    expect(newFile?.status).toBe('added');
    expect(newFile?.additions).toBe(1);
    expect(newFile?.isBinary).toBe(false);

    const binFile = diff.files.find((f) => f.path === 'blob.bin');
    expect(binFile?.status).toBe('added');
    expect(binFile?.isBinary).toBe(true);
  });

  it('supports branch, uncommitted, and staged modes and updates snapshotId on edits', async () => {
    const repoDir = await initTempRepo(tmpRoot);
    await execFile('git', ['-C', repoDir, 'checkout', '-b', 'feat/local']);
    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const x = 10;\n');
    await execFile('git', ['-C', repoDir, 'add', 'index.ts']);
    await execFile('git', ['-C', repoDir, 'commit', '-m', 'branch change']);

    // Add staged + unstaged + untracked changes
    await fs.writeFile(path.join(repoDir, 'staged.ts'), 'export const s = 1;\n');
    await execFile('git', ['-C', repoDir, 'add', 'staged.ts']);
    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const x = 20;\n');
    await fs.writeFile(path.join(repoDir, 'extra.ts'), 'export const e = 2;\n');

    const branchRes = await source.inspectWorktree(repoDir);
    expect(branchRes.target.diffMode).toBe('branch');
    expect(branchRes.target.availableDiffModes).toEqual([
      'branch',
      'uncommitted',
    ]);
    expect(branchRes.target.aheadCount).toBe(1);
    expect(branchRes.diff.files.map((f) => f.path).sort()).toEqual([
      'extra.ts',
      'index.ts',
      'staged.ts',
    ]);

    const uncommittedRes = await source.inspectWorktree(repoDir, {
      mode: 'uncommitted',
    });
    expect(uncommittedRes.target.diffMode).toBe('uncommitted');
    expect(uncommittedRes.diff.files.map((f) => f.path).sort()).toEqual([
      'extra.ts',
      'index.ts',
      'staged.ts',
    ]);

    const stagedRes = await source.inspectWorktree(repoDir, { mode: 'staged' });
    expect(stagedRes.target.diffMode).toBe('staged');
    expect(stagedRes.diff.files.map((f) => f.path)).toEqual(['staged.ts']);

    // Mutate file and verify snapshotId changes
    await fs.writeFile(path.join(repoDir, 'extra.ts'), 'export const e = 999;\n');
    const branchRes2 = await source.inspectWorktree(repoDir);
    expect(branchRes2.target.snapshotId).not.toBe(branchRes.target.snapshotId);
  });

  it('discovers active linked git worktrees automatically and excludes configured prefixes', async () => {
    const repoDir = await initTempRepo(tmpRoot, 'multi-repo');
    const wtActive = path.join(tmpRoot, 'wt-active');
    const wtCleanBranch = path.join(tmpRoot, 'wt-clean-branch');
    const wtExcluded = path.join(tmpRoot, 'rh-home', 'worktrees', 'wt-internal');

    await execFile('git', [
      '-C',
      repoDir,
      'worktree',
      'add',
      '-b',
      'feat/active',
      wtActive,
    ]);
    await fs.writeFile(path.join(wtActive, 'index.ts'), 'export const x = 42;\n');

    await execFile('git', [
      '-C',
      repoDir,
      'worktree',
      'add',
      '-b',
      'feat/clean-branch',
      wtCleanBranch,
    ]);

    await execFile('git', [
      '-C',
      repoDir,
      'worktree',
      'add',
      '-b',
      'feat/internal',
      wtExcluded,
    ]);

    const targets = await source.discoverTargets({ seedPaths: [repoDir] });
    expect(targets.map((t) => t.branch).sort()).toEqual(['feat/active']);
    const activeTarget = targets.find((t) => t.branch === 'feat/active');
    expect(activeTarget?.isWorktree).toBe(true);
    expect(activeTarget?.repoName).toBe('multi-repo');
    expect(activeTarget?.dirtyFileCount).toBe(1);

    const allTargets = await source.discoverTargets({
      seedPaths: [repoDir],
      includeClean: true,
    });
    expect(allTargets.map((t) => t.branch).sort()).toEqual([
      'feat/active',
      'feat/clean-branch',
      'main',
    ]);
  });

  it('handles unborn repositories without crashing', async () => {
    const unbornDir = path.join(tmpRoot, 'unborn');
    await fs.mkdir(unbornDir, { recursive: true });
    await execFile('git', ['init', '-b', 'main', unbornDir]);
    await fs.writeFile(path.join(unbornDir, 'hello.ts'), 'export const hi = 1;\n');

    const { target, diff } = await source.inspectWorktree(unbornDir);
    expect(target.isDefaultBranch).toBe(true);
    expect(target.diffMode).toBe('uncommitted');
    expect(target.untrackedFileCount).toBe(1);
    expect(diff.files.map((f) => f.path)).toEqual(['hello.ts']);
  });

  it('parses git diff --numstat including binary rows', () => {
    const out = ['12\t3\tsrc/app.ts', '-\t-\tassets/logo.png', '4\t0\tREADME.md', ''].join('\n');
    expect(parseGitNumstat(out)).toEqual({
      additions: 16,
      deletions: 3,
      trackedFiles: 3,
    });
  });

  it('performs lightweight L1 summary scan and L3 base ref listing', async () => {
    const repoDir = await initTempRepo(tmpRoot, 'progressive-repo');
    await execFile('git', ['-C', repoDir, 'branch', 'release/v1']);
    await execFile('git', ['-C', repoDir, 'checkout', '-b', 'feat/progressive']);
    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const x = 9;\n');
    await execFile('git', ['-C', repoDir, 'add', 'index.ts']);
    await execFile('git', ['-C', repoDir, 'commit', '-m', 'update x']);
    await fs.writeFile(path.join(repoDir, 'untracked.txt'), 'secret body not read in L1\n');

    const summary = await source.inspectWorktreeSummary(repoDir);
    expect(summary.snapshotId).toBe('');
    expect(summary.diffMode).toBe('branch');
    expect(summary.additions).toBe(1);
    expect(summary.deletions).toBe(1);
    expect(summary.untrackedFileCount).toBe(1);
    expect(summary.changedFiles).toBe(2);

    const refsRes = await source.listBaseRefCandidates(repoDir);
    expect(refsRes.currentBaseRef).toBe('main');
    expect(refsRes.refs[0]).toBe('main');
    expect(refsRes.refs).toContain('release/v1');
    expect(refsRes.refs).not.toContain('feat/progressive');
  });

  it('handles quoted untracked paths, CRLF trailing newlines, unborn staged diffs, and explicit origin/<branch> baseRef', async () => {
    const repoDir = await initTempRepo(tmpRoot, 'special-repo');
    await fs.writeFile(path.join(repoDir, 'crlf.txt'), 'line1\r\nline2\r\n');
    await fs.writeFile(path.join(repoDir, 'quote"name.txt'), 'hello\n');
    const specialRes = await source.inspectWorktree(repoDir);
    const crlfFile = specialRes.diff.files.find((f) => f.path === 'crlf.txt');
    expect(crlfFile?.additions).toBe(2);
    expect(crlfFile?.patch).not.toContain('\r');
    const quoteFile = specialRes.diff.files.find((f) => f.path === 'quote"name.txt');
    expect(quoteFile?.status).toBe('added');
    expect(quoteFile?.additions).toBe(1);

    // Explicit --base origin/main while on branch main should not mark isDefaultBranch=true
    const headSha = (await execFile('git', ['-C', repoDir, 'rev-parse', 'HEAD'])).stdout.trim();
    await execFile('git', ['-C', repoDir, 'update-ref', 'refs/remotes/origin/main', headSha]);
    const explicitBaseRes = await source.inspectWorktree(repoDir, { baseRef: 'origin/main' });
    expect(explicitBaseRes.target.isDefaultBranch).toBe(false);

    // Unborn repository with staged file uses empty tree SHA for uncommitted mode
    const unbornDir = path.join(tmpRoot, 'unborn-staged');
    await fs.mkdir(unbornDir, { recursive: true });
    await execFile('git', ['init', '-b', 'main', unbornDir]);
    await fs.writeFile(path.join(unbornDir, 'staged.ts'), 'export const s = 1;\n');
    await execFile('git', ['-C', unbornDir, 'add', 'staged.ts']);
    const unbornRes = await source.inspectWorktree(unbornDir, { mode: 'uncommitted' });
    expect(unbornRes.diff.files.map((f) => f.path)).toEqual(['staged.ts']);
    const unbornSummary = await source.inspectWorktreeSummary(unbornDir, { mode: 'uncommitted' });
    expect(unbornSummary.changedFiles).toBe(1);
    expect(unbornSummary.additions).toBe(1);
  });
});
