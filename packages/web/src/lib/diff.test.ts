import type { DiffFile } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildSplitRows,
  computeDefaultCollapsedFiles,
  computeWordDiff,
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
});
