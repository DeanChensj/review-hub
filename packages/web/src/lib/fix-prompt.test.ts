import type { DraftComment } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import { buildFixPrompt } from './fix-prompt.js';

function makeDraft(overrides: Partial<DraftComment>): DraftComment {
  return {
    id: overrides.id ?? 'd1',
    prId: 'local:abc:def',
    sessionId: 's1',
    file: overrides.file ?? 'src/a.ts',
    line: overrides.line ?? 10,
    side: overrides.side ?? 'RIGHT',
    severity: overrides.severity ?? 'nit',
    body: overrides.body ?? 'Fix me',
    originalBody: overrides.originalBody ?? overrides.body ?? 'Fix me',
    isNit: overrides.isNit ?? false,
    enabled: overrides.enabled ?? true,
    source: overrides.source ?? 'ai',
    harnessIds: overrides.harnessIds ?? ['claude'],
    status: overrides.status ?? 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('buildFixPrompt', () => {
  it('returns empty string when no drafts are enabled', () => {
    expect(
      buildFixPrompt({
        title: 'my-repo (feat/x)',
        drafts: [makeDraft({ enabled: false })],
      }),
    ).toBe('');
  });

  it('sorts enabled drafts by severity, file, then line and formats markdown', () => {
    const prompt = buildFixPrompt({
      title: 'review-hub (feat/local)',
      contextLine: 'branch diff vs main',
      drafts: [
        makeDraft({
          id: '1',
          severity: 'style',
          file: 'a.ts',
          line: 5,
          body: 'Rename variable',
        }),
        makeDraft({
          id: '2',
          severity: 'blocking',
          file: 'z.ts',
          line: 42,
          body: 'Handle null check\nbefore dereferencing.',
        }),
        makeDraft({
          id: '3',
          severity: 'blocking',
          file: 'a.ts',
          line: 20,
          body: 'Guard empty array',
        }),
        makeDraft({
          id: '4',
          severity: 'nit',
          file: 'm.ts',
          line: 12,
          enabled: false,
          body: 'Should be skipped',
        }),
      ],
    });

    expect(prompt).toContain(
      'Please fix the following code review findings for review-hub (feat/local) (branch diff vs main):',
    );
    expect(prompt).not.toContain('Should be skipped');
    expect(prompt.indexOf('Guard empty array')).toBeLessThan(
      prompt.indexOf('Handle null check'),
    );
    expect(prompt.indexOf('Handle null check')).toBeLessThan(
      prompt.indexOf('Rename variable'),
    );
    expect(prompt).toContain('   before dereferencing.');
  });
});
