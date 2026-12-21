import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getReviewHubHome, loadConfig, saveConfig } from './config.js';

describe('config', () => {
  let tmpHome: string;
  const originalEnv = process.env.REVIEW_HUB_HOME;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-cfg-'));
  });

  afterEach(async () => {
    if (originalEnv === undefined) {
      delete process.env.REVIEW_HUB_HOME;
    } else {
      process.env.REVIEW_HUB_HOME = originalEnv;
    }
    await fs.rm(tmpHome, { recursive: true, force: true });
  });

  it('resolves REVIEW_HUB_HOME and overrides cleanly', () => {
    process.env.REVIEW_HUB_HOME = path.join(tmpHome, 'env-home');
    expect(getReviewHubHome()).toBe(path.join(tmpHome, 'env-home'));
    expect(getReviewHubHome(path.join(tmpHome, 'explicit'))).toBe(
      path.join(tmpHome, 'explicit'),
    );
  });

  it('returns default config when config.json does not exist', async () => {
    const cfg = await loadConfig(tmpHome);
    expect(cfg).toEqual({
      linkedRepos: {},
      watchedRepos: [],
      localRepos: [],
      customAcpHarnesses: [],
      rubricGlobs: ['AGENTS.md', 'CLAUDE.md', '.github/review*.md'],
    });
  });

  it('saves atomically and round-trips valid config', async () => {
    const saved = await saveConfig(
      {
        defaultHarness: 'agy',
        harnessCommands: { codex: '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex' },
        linkedRepos: { 'acme/core': '/Users/dev/core' },
        watchedRepos: ['octocat/hello-world'],
        localRepos: ['/Users/dev/local-app'],
        customAcpHarnesses: [
          { id: 'custom-acp', label: 'Custom ACP', command: 'my-agent', args: ['--acp'] },
        ],
        rubricGlobs: ['AGENTS.md'],
      },
      tmpHome,
    );

    const loaded = await loadConfig(tmpHome);
    expect(loaded).toEqual(saved);

    const entries = await fs.readdir(tmpHome);
    expect(entries).toEqual(['config.json']);
  });

  it('rejects invalid config schemas on load and save', async () => {
    await expect(
      saveConfig(
        {
          linkedRepos: {},
          watchedRepos: [],
          localRepos: [],
          customAcpHarnesses: [{ id: '', label: 'Bad', command: 'x', args: [] }],
          rubricGlobs: [],
        },
        tmpHome,
      ),
    ).rejects.toThrow();

    await fs.writeFile(
      path.join(tmpHome, 'config.json'),
      JSON.stringify({ harnessCommands: { codex: '' } }),
    );
    await expect(loadConfig(tmpHome)).rejects.toThrow();

    await fs.writeFile(
      path.join(tmpHome, 'config.json'),
      JSON.stringify({ customAcpHarnesses: 'not-an-array' }),
    );
    await expect(loadConfig(tmpHome)).rejects.toThrow();
  });

  it('uses unique temp files for concurrent saves and cleans up temp file on rename failure', async () => {
    const baseCfg = {
      linkedRepos: {},
      watchedRepos: [] as string[],
      localRepos: [] as string[],
      customAcpHarnesses: [],
      rubricGlobs: ['AGENTS.md'],
    };

    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        saveConfig({ ...baseCfg, watchedRepos: [`acme/repo-${i}`] }, tmpHome),
      ),
    );
    const loaded = await loadConfig(tmpHome);
    expect(loaded.watchedRepos).toHaveLength(1);
    expect(await fs.readdir(tmpHome)).toEqual(['config.json']);

    // Replace config.json with a directory so fs.rename fails and verify temp file cleanup
    const failHome = path.join(tmpHome, 'fail-home');
    await fs.mkdir(path.join(failHome, 'config.json'), { recursive: true });
    await expect(saveConfig(baseCfg, failHome)).rejects.toThrow();
    expect(await fs.readdir(failHome)).toEqual(['config.json']);
  });
});
