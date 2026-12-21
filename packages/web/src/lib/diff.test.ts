import type { DiffFile, DraftComment } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  analyzeDraftPlacements,
  buildSplitRows,
  computeDefaultCollapsedFiles,
  computeUnifiedWordDiffs,
  computeWordDiff,
  filterDiffFiles,
  getOriginalDiffLines,
  parsePatchHunks,
  sortDiffFilesByDrafts,
} from './diff.js';

describe('web diff utilities', () => {
  it('parses unified patch hunks with accurate left/right line numbers', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -10,3 +10,4 @@ function test()',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      ' return a + b;',
    ].join('\n');

    const hunks = parsePatchHunks(patch);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines).toEqual([
      { type: 'context', leftLine: 10, rightLine: 10, content: 'const a = 1;' },
      { type: 'del', leftLine: 11, rightLine: null, content: 'const b = 2;' },
      { type: 'add', leftLine: null, rightLine: 11, content: 'const b = 3;' },
      { type: 'add', leftLine: null, rightLine: 12, content: 'const c = 4;' },
      { type: 'context', leftLine: 12, rightLine: 13, content: 'return a + b;' },
    ]);
  });

  it('aligns side-by-side rows and computes word-level intraline highlights', () => {
    const hunks = parsePatchHunks(
      [
        '@@ -1,2 +1,2 @@',
        ' const x = 1;',
        '-const value = foo(bar);',
        '+const value = baz(bar);',
      ].join('\n'),
    );

    const rows = buildSplitRows(hunks[0]!.lines);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.left?.content).toBe('const x = 1;');
    expect(rows[0]?.right?.content).toBe('const x = 1;');
    expect(rows[1]?.leftWords?.some((w) => w.changed && w.text === 'foo')).toBe(
      true,
    );
    expect(rows[1]?.rightWords?.some((w) => w.changed && w.text === 'baz')).toBe(
      true,
    );

    const same = computeWordDiff('abc', 'abc');
    expect(same.left).toEqual([{ text: 'abc', changed: false }]);
  });

  it('computes unified intraline word-diff highlights for paired del/add blocks', () => {
    const hunks = parsePatchHunks(
      [
        '@@ -1,3 +1,4 @@',
        ' const header = true;',
        '-const value = foo(bar);',
        '-const oldOne = 1;',
        '+const value = baz(bar);',
        '+const newOne = 2;',
        '+const extra = 3;',
        ' return value;',
      ].join('\n'),
    );

    const diffs = computeUnifiedWordDiffs(hunks[0]!.lines);
    // Index 0 (context) and 6 (context) omitted; index 5 (unpaired extra add) omitted
    expect(diffs.has(0)).toBe(false);
    expect(diffs.has(5)).toBe(false);
    expect(diffs.has(6)).toBe(false);

    expect(diffs.get(1)?.some((w) => w.changed && w.text === 'foo')).toBe(true);
    expect(diffs.get(3)?.some((w) => w.changed && w.text === 'baz')).toBe(true);
    expect(diffs.get(2)?.some((w) => w.changed && w.text === 'oldOne')).toBe(true);
    expect(diffs.get(4)?.some((w) => w.changed && w.text === 'newOne')).toBe(true);

    // Standalone context / add / del blocks produce an empty map
    const contextOnly = parsePatchHunks(['@@ -1,1 +1,1 @@', ' const a = 1;'].join('\n'));
    expect(computeUnifiedWordDiffs(contextOnly[0]!.lines).size).toBe(0);

    const addOnly = parsePatchHunks(['@@ -1,0 +1,2 @@', '+const a = 1;', '+const b = 2;'].join('\n'));
    expect(computeUnifiedWordDiffs(addOnly[0]!.lines).size).toBe(0);

    const delOnly = parsePatchHunks(['@@ -1,2 +1,0 @@', '-const a = 1;', '-const b = 2;'].join('\n'));
    expect(computeUnifiedWordDiffs(delOnly[0]!.lines).size).toBe(0);
  });

  it('sorts drafted files first stably and computes default collapsed state', () => {
    const makeFile = (path: string): DiffFile => ({
      path,
      status: 'modified',
      additions: 1,
      deletions: 0,
      patch: '',
      isBinary: false,
    });

    const files = [
      makeFile('a.ts'),
      makeFile('b.ts'),
      makeFile('c.ts'),
      makeFile('d.ts'),
      makeFile('e.ts'),
    ];
    const drafts = new Map<string, number>([
      ['d.ts', 2],
      ['b.ts', 1],
    ]);

    const sorted = sortDiffFilesByDrafts(files, drafts);
    expect(sorted.map((f) => f.path)).toEqual([
      'b.ts',
      'd.ts',
      'a.ts',
      'c.ts',
      'e.ts',
    ]);

    // With drafts: drafted expanded, others collapsed
    expect(computeDefaultCollapsedFiles(sorted, drafts)).toEqual({
      'b.ts': false,
      'd.ts': false,
      'a.ts': true,
      'c.ts': true,
      'e.ts': true,
    });

    // Without drafts & <= 4 files: all expanded
    const fourFiles = files.slice(0, 4);
    expect(computeDefaultCollapsedFiles(fourFiles, new Map())).toEqual({
      'a.ts': false,
      'b.ts': false,
      'c.ts': false,
      'd.ts': false,
    });

    // Without drafts & > 4 files: only first expanded
    expect(computeDefaultCollapsedFiles(files, new Map())).toEqual({
      'a.ts': false,
      'b.ts': true,
      'c.ts': true,
      'd.ts': true,
      'e.ts': true,
    });
  });

  it('auto-collapses generated/lockfile diffs unless they have drafts or review threads', () => {
    const makeFile = (path: string): DiffFile => ({
      path,
      status: 'modified',
      additions: 10,
      deletions: 2,
      patch: '',
      isBinary: false,
    });

    // <= 4 files with 0 drafts: source file expanded, lockfile/generated auto-collapsed
    const smallPr = [
      makeFile('package-lock.json'),
      makeFile('src/app.ts'),
      makeFile('dist/bundle.min.js'),
    ];
    expect(computeDefaultCollapsedFiles(smallPr, new Map())).toEqual({
      'package-lock.json': true,
      'src/app.ts': false,
      'dist/bundle.min.js': true,
    });

    // Generated file with an active draft is NEVER auto-collapsed
    const withDraftOnLock = new Map<string, number>([['package-lock.json', 1]]);
    expect(computeDefaultCollapsedFiles(smallPr, withDraftOnLock)).toEqual({
      'package-lock.json': false,
      'src/app.ts': true,
      'dist/bundle.min.js': true,
    });

    // Generated file with a review thread is NEVER auto-collapsed
    const withThreadOnGenerated = new Map<string, number>([
      ['dist/bundle.min.js', 2],
    ]);
    expect(
      computeDefaultCollapsedFiles(smallPr, new Map(), withThreadOnGenerated),
    ).toEqual({
      'package-lock.json': true,
      'src/app.ts': false,
      'dist/bundle.min.js': false,
    });

    // > 4 files where index 0 is a lockfile: lockfile stays collapsed and first real source file expands
    const largerPr = [
      makeFile('yarn.lock'),
      makeFile('src/first.ts'),
      makeFile('src/second.ts'),
      makeFile('src/third.ts'),
      makeFile('src/fourth.ts'),
    ];
    expect(computeDefaultCollapsedFiles(largerPr, new Map())).toEqual({
      'yarn.lock': true,
      'src/first.ts': false,
      'src/second.ts': true,
      'src/third.ts': true,
      'src/fourth.ts': true,
    });
  });

  it('filters diff files case-insensitively by substring match on file path', () => {
    const files = [
      { path: 'packages/web/src/components/DiffViewer.tsx' },
      { path: 'packages/web/src/components/diff/DiffToolbar.tsx' },
      { path: 'packages/server/src/server.ts' },
    ];

    expect(filterDiffFiles(files, '').map((f) => f.path)).toEqual([
      'packages/web/src/components/DiffViewer.tsx',
      'packages/web/src/components/diff/DiffToolbar.tsx',
      'packages/server/src/server.ts',
    ]);
    expect(filterDiffFiles(files, '  diff  ').map((f) => f.path)).toEqual([
      'packages/web/src/components/DiffViewer.tsx',
      'packages/web/src/components/diff/DiffToolbar.tsx',
    ]);
    expect(filterDiffFiles(files, 'SERVER.TS').map((f) => f.path)).toEqual([
      'packages/server/src/server.ts',
    ]);
    expect(filterDiffFiles(files, 'nonexistent')).toEqual([]);
  });

  it('analyzes draft placements and computes nearest snap targets within distance', () => {
    const patch = [
      '@@ -10,3 +10,4 @@',
      ' const a = 1;',
      '-const oldB = 2;',
      '+const newB = 2;',
      '+const c = 3;',
      ' return a;',
    ].join('\n');

    const files: DiffFile[] = [
      {
        path: 'src/new.ts',
        oldPath: 'src/old.ts',
        status: 'renamed',
        additions: 2,
        deletions: 1,
        patch,
        isBinary: false,
      },
      {
        path: 'assets/logo.png',
        status: 'modified',
        additions: 0,
        deletions: 0,
        patch: '',
        isBinary: true,
      },
    ];

    const makeDraft = (
      id: string,
      file: string,
      line: number,
      side: 'LEFT' | 'RIGHT',
    ): DraftComment => ({
      id,
      prId: 'github:acme/app#1',
      sessionId: null,
      file,
      line,
      side,
      severity: 'nit',
      body: 'comment',
      originalBody: 'comment',
      isNit: true,
      enabled: true,
      source: 'ai',
      harnessIds: ['agy'],
      status: 'active',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    });

    const placements = analyzeDraftPlacements(
      [
        makeDraft('in-right', 'src/new.ts', 12, 'RIGHT'),
        makeDraft('in-left', 'src/old.ts', 11, 'LEFT'),
        makeDraft('near', 'src/new.ts', 16, 'RIGHT'),
        makeDraft('far', 'src/new.ts', 30, 'RIGHT'),
        makeDraft('missing', 'src/missing.ts', 1, 'RIGHT'),
        makeDraft('binary', 'assets/logo.png', 1, 'RIGHT'),
      ],
      files,
    );

    expect(placements.get('in-right')).toEqual({
      draftId: 'in-right',
      inHunk: true,
    });
    expect(placements.get('in-left')).toEqual({
      draftId: 'in-left',
      inHunk: true,
    });
    expect(placements.get('near')).toEqual({
      draftId: 'near',
      inHunk: false,
      reason: 'line_outside_hunk',
      nearestLine: 13,
      nearestSide: 'RIGHT',
      nearestDistance: 3,
      nearestLineContent: 'return a;',
    });
    expect(placements.get('far')).toEqual({
      draftId: 'far',
      inHunk: false,
      reason: 'line_outside_hunk',
    });
    expect(placements.get('missing')).toEqual({
      draftId: 'missing',
      inHunk: false,
      reason: 'file_not_in_diff',
    });
    expect(placements.get('binary')).toEqual({
      draftId: 'binary',
      inHunk: false,
      reason: 'file_not_in_diff',
    });
  });

  it('does not let a renamed file oldPath overwrite an existing file entry', () => {
    const existingPatch = [
      '@@ -1,2 +1,2 @@',
      '-const oldVal = 1;',
      '+const newVal = 2;',
      ' const keep = true;',
    ].join('\n');
    const replacementPatch = [
      '@@ -50,1 +50,1 @@',
      '-const unrelated = true;',
      '+const unrelated = false;',
    ].join('\n');

    const files: DiffFile[] = [
      {
        path: 'src/a.ts',
        status: 'modified',
        additions: 1,
        deletions: 1,
        patch: existingPatch,
        isBinary: false,
      },
      {
        path: 'src/a-renamed.ts',
        oldPath: 'src/a.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        patch: replacementPatch,
        isBinary: false,
      },
    ];

    const draft: DraftComment = {
      id: 'd-existing',
      prId: 'github:acme/app#1',
      sessionId: null,
      file: 'src/a.ts',
      line: 1,
      side: 'RIGHT',
      severity: 'nit',
      body: 'comment',
      originalBody: 'comment',
      isNit: true,
      enabled: true,
      source: 'ai',
      harnessIds: ['agy'],
      status: 'active',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    };

    const placements = analyzeDraftPlacements([draft], files);
    expect(placements.get('d-existing')).toEqual({
      draftId: 'd-existing',
      inHunk: true,
    });
  });

  it('does not let a renamed file oldPath alias onto a newly added empty or binary file', () => {
    const files: DiffFile[] = [
      {
        path: 'src/a.ts',
        status: 'added',
        additions: 0,
        deletions: 0,
        patch: '',
        isBinary: true,
      },
      {
        path: 'src/b.ts',
        oldPath: 'src/a.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        patch: ['@@ -1,1 +1,1 @@', '-old', '+new'].join('\n'),
        isBinary: false,
      },
    ];

    const draft: DraftComment = {
      id: 'd-binary',
      prId: 'github:acme/app#1',
      sessionId: null,
      file: 'src/a.ts',
      line: 1,
      side: 'LEFT',
      severity: 'nit',
      body: 'comment',
      originalBody: 'comment',
      isNit: true,
      enabled: true,
      source: 'ai',
      harnessIds: ['agy'],
      status: 'active',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    };

    const placements = analyzeDraftPlacements([draft], files);
    expect(placements.get('d-binary')).toEqual({
      draftId: 'd-binary',
      inHunk: false,
      reason: 'file_not_in_diff',
    });
  });

  it('extracts original diff lines for suggestions and flags cross-hunk startLine ranges', () => {
    const files: DiffFile[] = [
      {
        path: 'src/util.ts',
        status: 'modified',
        additions: 2,
        deletions: 0,
        isBinary: false,
        patch: [
          '@@ -10,2 +10,3 @@',
          ' const a = 1;',
          '+const b = 2;',
          ' const c = 3;',
          '@@ -40,1 +41,2 @@',
          ' const y = 4;',
          '+const z = 5;',
        ].join('\n'),
      },
    ];

    expect(getOriginalDiffLines(files, 'src/util.ts', 'RIGHT', 12, 10)).toEqual([
      'const a = 1;',
      'const b = 2;',
      'const c = 3;',
    ]);
    expect(getOriginalDiffLines(files, 'src/util.ts', 'RIGHT', 42, 11)).toBeUndefined();

    const baseDraft: DraftComment = {
      id: 'd-range',
      prId: 'github:acme/app#1',
      sessionId: null,
      file: 'src/util.ts',
      startLine: 11,
      line: 42,
      side: 'RIGHT',
      severity: 'nit',
      body: '```suggestion\nconst z = 6;\n```',
      originalBody: '```suggestion\nconst z = 6;\n```',
      isNit: true,
      enabled: true,
      source: 'ai',
      harnessIds: ['codex'],
      status: 'active',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    };
    expect(analyzeDraftPlacements([baseDraft], files).get('d-range')).toEqual({
      draftId: 'd-range',
      inHunk: true,
      rangeInvalid: true,
    });
  });
});
