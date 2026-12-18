import { describe, expect, it } from 'vitest';
import {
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
    expect(cfg.customAcpHarnesses).toEqual([]);
    expect(cfg.rubricGlobs).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      '.github/review*.md',
    ]);

    const ev = StreamEventSchema.parse({
      type: 'text_delta',
      sessionId: 'sess-1',
      delta: 'Checking callers...',
    });
    expect(ev.type).toBe('text_delta');
  });
});
