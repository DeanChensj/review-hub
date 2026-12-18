import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverRepoRules } from './rules.js';

describe('discoverRepoRules', () => {
  let tmpRoot: string;
  let worktreePath: string;
  let outsideFile: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-rules-'));
    worktreePath = path.join(tmpRoot, 'wt');
    outsideFile = path.join(tmpRoot, 'secret.md');
    await fs.mkdir(path.join(worktreePath, '.github'), { recursive: true });
    await fs.mkdir(path.join(worktreePath, 'packages/api/src'), {
      recursive: true,
    });
    await fs.writeFile(outsideFile, '# Secret outside worktree\n');
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('discovers root, glob, and nested ancestor rules while blocking symlink escapes', async () => {
    await fs.writeFile(path.join(worktreePath, 'AGENTS.md'), 'Root agent rules');
    await fs.writeFile(
      path.join(worktreePath, '.github/review-checklist.md'),
      'Check auth boundaries',
    );
    await fs.writeFile(
      path.join(worktreePath, 'packages/api/AGENTS.md'),
      'API package rules',
    );
    // Symlink pointing outside worktree should be skipped
    await fs.symlink(outsideFile, path.join(worktreePath, 'CLAUDE.md'));

    const result = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/handler.ts'],
    });

    expect(result.files.map((f) => f.relativePath)).toEqual([
      'AGENTS.md',
      '.github/review-checklist.md',
      'packages/api/AGENTS.md',
    ]);
    expect(result.combinedPromptSection).toContain('Root agent rules');
    expect(result.combinedPromptSection).toContain('API package rules');
    expect(result.combinedPromptSection).not.toContain('Secret outside');
  });

  it('truncates cleanly when rules exceed maxTotalBytes', async () => {
    await fs.writeFile(
      path.join(worktreePath, 'AGENTS.md'),
      'A'.repeat(200),
    );
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 64,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.truncated).toBe(true);
    expect(result.files[0]?.content).toContain('Truncated due to 64-byte');
  });

  it('does not split multi-byte UTF-8 characters when truncating', async () => {
    await fs.writeFile(
      path.join(worktreePath, 'AGENTS.md'),
      '中文审查规范'.repeat(10),
    );
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 7,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.content).not.toContain('\uFFFD');
    expect(result.files[0]?.content.startsWith('中文')).toBe(true);
  });
});
