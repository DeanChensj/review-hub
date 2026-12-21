import type { DraftComment, ReviewThread } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildFixPrompt,
  countFixPromptItems,
  selectUnresolvedThreads,
} from './fix-prompt.js';

function makeDraft(overrides: Partial<DraftComment>): DraftComment {
  return {
    id: overrides.id ?? 'd1',
    prId: 'local:abc:def',
    sessionId: 's1',
    file: overrides.file ?? 'src/a.ts',
    line: overrides.line ?? 10,
    ...(overrides.startLine !== undefined ? { startLine: overrides.startLine } : {}),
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

  it('formats unresolved GitHub threads only, skipping resolved and empty threads', () => {
    const threads: ReviewThread[] = [
      {
        id: 't-resolved',
        path: 'src/a.ts',
        line: 5,
        originalLine: null,
        side: 'RIGHT',
        isResolved: true,
        isOutdated: false,
        comments: [
          {
            id: 'c1',
            author: 'bob',
            body: 'Already fixed',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      {
        id: 't-empty',
        path: 'src/b.ts',
        line: 10,
        originalLine: null,
        side: 'RIGHT',
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: 'c2',
            author: 'bob',
            body: '   ',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      {
        id: 't-z',
        path: 'src/z.ts',
        line: 30,
        originalLine: null,
        side: 'RIGHT',
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: 'c3',
            author: 'alice',
            body: 'Check timeout handling',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'c4',
            author: 'carol',
            body: 'Also abort the fetch\non unmount.',
            createdAt: '2026-01-01T01:00:00.000Z',
          },
        ],
      },
      {
        id: 't-a',
        path: 'src/a.ts',
        line: null,
        originalLine: 12,
        side: 'LEFT',
        isResolved: false,
        isOutdated: true,
        comments: [
          {
            id: 'c5',
            author: 'dave',
            body: 'Validate input slug',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ];

    expect(selectUnresolvedThreads(threads).map((t) => t.id)).toEqual([
      't-a',
      't-z',
    ]);
    expect(countFixPromptItems([], threads)).toEqual({
      enabledDraftCount: 0,
      unresolvedThreadCount: 2,
      totalCount: 2,
    });

    const prompt = buildFixPrompt({
      title: 'acme/app#42 — Add retries',
      contextLine: 'feat/retries -> main',
      drafts: [],
      threads,
    });

    expect(prompt).toContain(
      'Please address the following unresolved GitHub review threads for acme/app#42 — Add retries (feat/retries -> main):',
    );
    expect(prompt).not.toContain('Already fixed');
    expect(prompt).toContain('1. `src/a.ts:12` (LEFT) [outdated] — @dave');
    expect(prompt).toContain('   Validate input slug');
    expect(prompt).toContain('2. `src/z.ts:30` (RIGHT) — @alice');
    expect(prompt).toContain('   - @carol:');
    expect(prompt).toContain('     Also abort the fetch\n     on unmount.');
  });

  it('combines enabled drafts and unresolved GitHub threads with separate sections', () => {
    const drafts = [
      makeDraft({
        id: 'd1',
        severity: 'blocking',
        file: 'src/core.ts',
        line: 8,
        body: 'Guard null state',
      }),
    ];
    const threads: ReviewThread[] = [
      {
        id: 't1',
        path: 'src/api.ts',
        line: 22,
        originalLine: null,
        side: 'RIGHT',
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: 'c1',
            author: 'reviewer',
            body: 'Return 400 on bad query param',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ];

    expect(countFixPromptItems(drafts, threads)).toEqual({
      enabledDraftCount: 1,
      unresolvedThreadCount: 1,
      totalCount: 2,
    });

    const prompt = buildFixPrompt({
      title: 'acme/app#7 — Fix API',
      drafts,
      threads,
    });

    expect(prompt).toContain(
      'Please fix the following code review findings and unresolved GitHub review threads for acme/app#7 — Fix API:',
    );
    expect(prompt).toContain('### Local Review Findings');
    expect(prompt).toContain('**[blocking]** `src/core.ts:8` (RIGHT)');
    expect(prompt).toContain('### Unresolved GitHub Review Threads');
    expect(prompt).toContain('1. `src/api.ts:22` (RIGHT) — @reviewer');
  });

  it('includes startLine range for multi-line drafts', () => {
    const prompt = buildFixPrompt({
      title: 'acme/app#8',
      drafts: [
        makeDraft({
          id: 'd-ml',
          file: 'src/multi.ts',
          startLine: 10,
          line: 13,
          body: '```suggestion\nreturn null;\n```',
        }),
      ],
    });
    expect(prompt).toContain('1. **[nit]** `src/multi.ts:10-13` (RIGHT)');
  });
});
