import { describe, expect, it } from 'vitest';
import {
  CustomAcpHarnessConfigSchema,
  HarnessInfoSchema,
  HarnessModelOptionSchema,
  InboxScopeSchema,
  makePrId,
  parsePrId,
  ReviewActionPlanSchema,
  ReviewHubConfigSchema,
  StreamEventSchema,
} from './types.js';

describe('shared schemas & PR ID helpers', () => {
  it('round-trips PR IDs cleanly and rejects malformed IDs', () => {
    const id = makePrId('acme-org', 'web.app', 42);
    expect(id).toBe('github:acme-org/web.app#42');
    expect(parsePrId(id)).toEqual({
      forge: 'github',
      owner: 'acme-org',
      repo: 'web.app',
      number: 42,
    });

    expect(parsePrId('gitlab:acme/repo#1')).toBeNull();
    expect(parsePrId('github:acme/repo#0')).toBeNull();
    expect(parsePrId('github:acme/repo#abc')).toBeNull();
    expect(parsePrId('github:../etc/passwd#1')).toBeNull();
  });

  it('validates ReviewActionPlanSchema with defaults', () => {
    const parsed = ReviewActionPlanSchema.parse({
      verdict: 'LGTM with Nits',
      risk: 'Medium',
      summary: 'Adds retry backoff to the GitHub client.',
      draft_comments: [
        {
          file: 'packages/server/src/forge/github.ts',
          line: 42,
          message: 'nit: cap maximum delay at 10s.',
        },
      ],
    });

    expect(parsed.resolve_thread_ids).toEqual([]);
    expect(parsed.draft_comments[0]?.side).toBe('RIGHT');
    expect(parsed.draft_comments[0]?.severity).toBe('nit');
  });

  it('validates ReviewHubConfigSchema defaults and StreamEventSchema union', () => {
    const cfg = ReviewHubConfigSchema.parse({});
    expect(cfg.linkedRepos).toEqual({});
    expect(cfg.watchedRepos).toEqual([]);
    expect(cfg.customAcpHarnesses).toEqual([]);
    expect(cfg.rubricGlobs).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      '.github/review*.md',
    ]);

    expect(InboxScopeSchema.parse('all')).toBe('all');
    expect(InboxScopeSchema.parse('my_repos')).toBe('my_repos');
    expect(() => InboxScopeSchema.parse('invalid')).toThrow();

    const ev = StreamEventSchema.parse({
      type: 'text_delta',
      sessionId: 'sess-1',
      delta: 'Checking callers...',
    });
    expect(ev.type).toBe('text_delta');

    const harness = HarnessInfoSchema.parse({
      id: 'codex',
      label: 'OpenAI Codex CLI',
      kind: 'codex',
      available: false,
      authenticated: false,
      version: 'codex-cli 0.169.0',
      reason: 'Not signed in',
    });
    expect(harness.authenticated).toBe(false);

    const cfgWithCommands = ReviewHubConfigSchema.parse({
      harnessCommands: { codex: '  /custom/bin/codex  ' },
    });
    expect(cfgWithCommands.harnessCommands).toEqual({
      codex: '/custom/bin/codex',
    });
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessCommands: { codex: '' } }),
    ).toThrow();
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessCommands: { codex: '   ' } }),
    ).toThrow();

    const modelOption = HarnessModelOptionSchema.parse({
      id: 'gemini-4-neon-high',
      label: 'Gemini Neon (High)',
      description: 'High reasoning depth',
    });
    expect(modelOption.id).toBe('gemini-4-neon-high');
    expect(() => HarnessModelOptionSchema.parse({ id: '', label: 'X' })).toThrow();

    const customAcp = CustomAcpHarnessConfigSchema.parse({
      id: 'my-acp',
      label: 'My ACP',
      command: 'my-acp-bin',
      models: ['  model-a  ', 'model-b'],
    });
    expect(customAcp.models).toEqual(['model-a', 'model-b']);
    expect(() =>
      CustomAcpHarnessConfigSchema.parse({
        id: 'my-acp',
        label: 'My ACP',
        command: 'my-acp-bin',
        models: ['   '],
      }),
    ).toThrow();

    const cfgWithModels = ReviewHubConfigSchema.parse({
      harnessModels: { agy: ['  custom-model  '], codex: ['o3'] },
    });
    expect(cfgWithModels.harnessModels).toEqual({
      agy: ['custom-model'],
      codex: ['o3'],
    });
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessModels: { agy: [''] } }),
    ).toThrow();
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessModels: { agy: ['   '] } }),
    ).toThrow();
  });
});
