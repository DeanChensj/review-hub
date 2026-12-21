import { describe, expect, it } from 'vitest';
import {
  appendDegradedThreadsToBody,
  extractValidDiffLines,
  formatDegradedThreadsMarkdown,
  parseUnifiedDiff,
  partitionThreadsAgainstDiff,
  validateThreadsAgainstDiff,
} from './diff-parser.js';

describe('parseUnifiedDiff', () => {
  it('parses added, modified, deleted, renamed, and binary files', () => {
    const sampleDiff = [
      'diff --git a/src/new.ts b/src/new.ts',
      'new file mode 100644',
      'index 0000000..1111111',
      '--- /dev/null',
      '+++ b/src/new.ts',
      '@@ -0,0 +1,2 @@',
      '+export const a = 1;',
      '+export const b = 2;',
      'diff --git a/src/mod.ts b/src/mod.ts',
      'index 2222222..3333333 100644',
      '--- a/src/mod.ts',
      '+++ b/src/mod.ts',
      '@@ -1,3 +1,3 @@',
      ' const x = 1;',
      '-const y = 2;',
      '+const y = 3;',
      '+const z = 4;',
      'diff --git a/src/old.ts b/src/old.ts',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/src/old.ts',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-export const legacy = true;',
      'diff --git a/src/before.ts b/src/after.ts',
      'similarity index 100%',
      'rename from src/before.ts',
      'rename to src/after.ts',
      'diff --git a/assets/logo.png b/assets/logo.png',
      'Binary files a/assets/logo.png and b/assets/logo.png differ',
    ].join('\n');

    const files = parseUnifiedDiff(sampleDiff);
    expect(files).toHaveLength(5);

    expect(files[0]).toMatchObject({
      path: 'src/new.ts',
      status: 'added',
      additions: 2,
      deletions: 0,
      isBinary: false,
    });
    expect(files[1]).toMatchObject({
      path: 'src/mod.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
      isBinary: false,
    });
    expect(files[2]).toMatchObject({
      path: 'src/old.ts',
      status: 'removed',
      additions: 0,
      deletions: 1,
      isBinary: false,
    });
    expect(files[3]).toMatchObject({
      path: 'src/after.ts',
      oldPath: 'src/before.ts',
      status: 'renamed',
      additions: 0,
      deletions: 0,
      isBinary: false,
    });
    expect(files[4]).toMatchObject({
      path: 'assets/logo.png',
      status: 'modified',
      isBinary: true,
    });
  });

  it('returns empty array on blank diff', () => {
    expect(parseUnifiedDiff('   \n')).toEqual([]);
  });

  it('counts added +++ and removed --- lines inside hunks accurately', () => {
    const diff = [
      'diff --git a/doc.md b/doc.md',
      'index 1111111..2222222 100644',
      '--- a/doc.md',
      '+++ b/doc.md',
      '@@ -1,2 +1,2 @@',
      '----',
      '+++counter;',
      ' keep',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: 'doc.md',
      status: 'modified',
      additions: 1,
      deletions: 1,
    });
  });

  it('extracts valid hunk lines and validates inline thread targets', () => {
    const diff = [
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -10,3 +10,4 @@',
      ' const a = 1;',
      '-const oldLine = 2;',
      '+const newLine = 2;',
      '+const extra = 3;',
      ' const b = 4;',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    const valid = extractValidDiffLines(files).get('src/app.ts');
    expect(valid).toBeDefined();
    expect(Array.from(valid?.left ?? [])).toEqual([10, 11, 12]);
    expect(Array.from(valid?.right ?? [])).toEqual([10, 11, 12, 13]);

    expect(() =>
      validateThreadsAgainstDiff(
        [{ path: 'src/app.ts', line: 12, side: 'RIGHT', body: 'ok' }],
        files,
      ),
    ).not.toThrow();

    expect(() =>
      validateThreadsAgainstDiff(
        [{ path: 'src/app.ts', line: 99, side: 'RIGHT', body: 'bad' }],
        files,
      ),
    ).toThrow(/line outside diff hunks/);

    expect(() =>
      validateThreadsAgainstDiff(
        [{ path: 'src/missing.ts', line: 1, side: 'RIGHT', body: 'bad' }],
        files,
      ),
    ).toThrow(/file not in diff/);
  });

  it('partitions valid and out-of-hunk threads and formats degraded body markdown', () => {
    const diff = [
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -10,3 +10,4 @@',
      ' const a = 1;',
      '-const oldLine = 2;',
      '+const newLine = 2;',
      '+const extra = 3;',
      ' const b = 4;',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    const partitioned = partitionThreadsAgainstDiff(
      [
        { path: 'src/app.ts', line: 12, side: 'RIGHT', body: 'Valid inline' },
        {
          path: 'src/app.ts',
          line: 99,
          side: 'RIGHT',
          body: 'First line\nSecond line',
        },
        { path: 'src/missing.ts', line: 1, side: 'LEFT', body: 'Missing file' },
      ],
      files,
    );

    expect(partitioned.valid).toEqual([
      { path: 'src/app.ts', line: 12, side: 'RIGHT', body: 'Valid inline' },
    ]);
    expect(partitioned.invalid).toEqual([
      {
        thread: {
          path: 'src/app.ts',
          line: 99,
          side: 'RIGHT',
          body: 'First line\nSecond line',
        },
        reason: 'line_outside_hunk',
      },
      {
        thread: {
          path: 'src/missing.ts',
          line: 1,
          side: 'LEFT',
          body: 'Missing file',
        },
        reason: 'file_not_in_diff',
      },
    ]);

    expect(formatDegradedThreadsMarkdown([])).toBe('');
    const md = formatDegradedThreadsMarkdown(partitioned.invalid);
    expect(md).toContain('### Additional Comments (outside diff hunks)');
    expect(md).toContain('- **`src/app.ts:99`** (RIGHT): First line\n  Second line');
    expect(md).toContain('- **`src/missing.ts:1`** (LEFT): Missing file');

    expect(appendDegradedThreadsToBody('Summary', [])).toBe('Summary');
    expect(appendDegradedThreadsToBody('', partitioned.invalid)).toBe(md);
    expect(appendDegradedThreadsToBody('Summary', partitioned.invalid)).toBe(
      `Summary\n\n${md}`,
    );
  });

  it('decodes git C-quoted UTF-8 octal paths, escapes, mixed quotes, and quoted ---/+++ headers', () => {
    const diff = [
      'diff --git "a/docs/\\344\\270\\255\\346\\226\\207\\tfile.md" b/docs/renamed.md',
      'similarity index 80%',
      'rename from "docs/\\344\\270\\255\\346\\226\\207\\tfile.md"',
      'rename to docs/renamed.md',
      '--- "a/docs/\\344\\270\\255\\346\\226\\207\\tfile.md"',
      '+++ b/docs/renamed.md',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/plain.ts "b/dir/quote \\"name\\".ts"',
      'new file mode 100644',
      '--- /dev/null',
      '+++ "b/dir/quote \\"name\\".ts"',
      '@@ -0,0 +1 @@',
      '+export const ok = true;',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: 'docs/renamed.md',
      oldPath: 'docs/中文\tfile.md',
      status: 'renamed',
      additions: 1,
      deletions: 1,
    });
    expect(files[1]).toMatchObject({
      path: 'dir/quote "name".ts',
      status: 'added',
      additions: 1,
      deletions: 0,
    });
  });

  it('preserves emoji and astral Unicode surrogate pairs in C-quoted paths', () => {
    const diff = [
      'diff --git "a/dir/\\360\\237\\230\\200.ts" "b/dir/😀\\"name\\".ts"',
      'similarity index 95%',
      'rename from "dir/😀.ts"',
      'rename to "dir/😀\\"name\\".ts"',
      '--- "a/dir/😀.ts"',
      '+++ "b/dir/😀\\"name\\".ts"',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/src.ts "b/dir/\\🚀file.ts"',
      'new file mode 100644',
      '--- /dev/null',
      '+++ "b/dir/\\🚀file.ts"',
      '@@ -0,0 +1 @@',
      '+export const rocket = true;',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      oldPath: 'dir/😀.ts',
      path: 'dir/😀"name".ts',
      status: 'renamed',
    });
    expect(files[0]?.path).not.toContain('\uFFFD');
    expect(files[1]).toMatchObject({
      path: 'dir/🚀file.ts',
      status: 'added',
    });
    expect(files[1]?.path).not.toContain('\uFFFD');
  });

  it('never overwrites an existing file.path with another file oldPath and remaps renamed threads to file.path', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/a.ts',
      '@@ -0,0 +1,2 @@',
      '+new a line 1',
      '+new a line 2',
      'diff --git a/a.ts b/b.ts',
      'similarity index 90%',
      'rename from a.ts',
      'rename to b.ts',
      '--- a/a.ts',
      '+++ b/b.ts',
      '@@ -10,1 +10,1 @@',
      '-old line 10',
      '+new line 10',
      'diff --git a/legacy.ts b/modern.ts',
      'similarity index 90%',
      'rename from legacy.ts',
      'rename to modern.ts',
      '--- a/legacy.ts',
      '+++ b/modern.ts',
      '@@ -1,1 +1,1 @@',
      '-old',
      '+new',
    ].join('\n');

    const files = parseUnifiedDiff(diff);
    const validMap = extractValidDiffLines(files);
    // a.ts must keep its own added hunk lines [1, 2], NOT b.ts's line 10
    expect(Array.from(validMap.get('a.ts')?.right ?? [])).toEqual([1, 2]);
    expect(Array.from(validMap.get('b.ts')?.right ?? [])).toEqual([10]);

    const partitioned = partitionThreadsAgainstDiff(
      [
        { path: 'a.ts', line: 1, side: 'RIGHT', body: 'New a.ts comment' },
        { path: 'legacy.ts', line: 1, side: 'RIGHT', body: 'Comment on old rename path' },
      ],
      files,
    );
    expect(partitioned.invalid).toEqual([]);
    expect(partitioned.valid).toEqual([
      { path: 'a.ts', line: 1, side: 'RIGHT', body: 'New a.ts comment' },
      { path: 'modern.ts', line: 1, side: 'RIGHT', body: 'Comment on old rename path' },
    ]);
  });

  it('does not let renamed oldPath alias onto a newly added binary or empty file and returns remapped threads from validateThreadsAgainstDiff', () => {
    const files: DiffFile[] = [
      {
        path: 'src/a.ts',
        status: 'added',
        additions: 0,
        deletions: 0,
        isBinary: true,
        patch: '',
      },
      {
        path: 'src/b.ts',
        oldPath: 'src/a.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        isBinary: false,
        patch: ['@@ -1,1 +1,1 @@', '-old', '+new'].join('\n'),
      },
      {
        path: 'src/legacy-new.ts',
        oldPath: 'src/legacy-old.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        isBinary: false,
        patch: ['@@ -1,1 +1,1 @@', '-legacy', '+modern'].join('\n'),
      },
    ];

    const part = partitionThreadsAgainstDiff(
      [
        { path: 'src/a.ts', line: 1, side: 'LEFT', body: 'On new binary' },
        { path: 'src/legacy-old.ts', line: 1, side: 'LEFT', body: 'On renamed' },
      ],
      files,
    );
    expect(part.invalid).toHaveLength(1);
    expect(part.invalid[0]?.reason).toBe('file_not_in_diff');
    expect(part.valid).toEqual([
      { path: 'src/legacy-new.ts', line: 1, side: 'LEFT', body: 'On renamed' },
    ]);

    const validated = validateThreadsAgainstDiff(
      [{ path: 'src/legacy-old.ts', line: 1, side: 'LEFT', body: 'On renamed' }],
      files,
    );
    expect(validated).toEqual([
      { path: 'src/legacy-new.ts', line: 1, side: 'LEFT', body: 'On renamed' },
    ]);
  });

  it('validates multi-line startLine ranges and auto-degrades unsafe suggestion blocks', () => {
    const files = [
      {
        path: 'src/app.ts',
        status: 'modified' as const,
        additions: 2,
        deletions: 1,
        isBinary: false,
        patch: [
          '@@ -10,4 +10,4 @@',
          ' const a = 1;',
          '-const b = 2;',
          '+const b = 3;',
          ' const c = 4;',
          '@@ -50,2 +50,2 @@',
          ' const z = 9;',
          '+const y = 10;',
        ].join('\n'),
      },
    ];

    const suggestionBody = 'Fix:\n```suggestion\nconst b = 4;\n```';
    const { valid, invalid } = partitionThreadsAgainstDiff(
      [
        // Valid same-hunk multi-line suggestion on RIGHT
        { path: 'src/app.ts', startLine: 10, line: 12, side: 'RIGHT', body: suggestionBody },
        // Invalid cross-hunk multi-line suggestion: drops range & degrades fence
        { path: 'src/app.ts', startLine: 12, line: 51, side: 'RIGHT', body: suggestionBody },
        // LEFT-side suggestion: degrades fence to code block
        { path: 'src/app.ts', line: 11, side: 'LEFT', body: suggestionBody },
        // Out-of-hunk suggestion: goes to invalid and degrades when formatted into body
        { path: 'src/app.ts', startLine: 30, line: 32, side: 'RIGHT', body: suggestionBody },
      ],
      files,
    );

    expect(valid).toHaveLength(3);
    expect(valid[0]).toMatchObject({
      startLine: 10,
      startSide: 'RIGHT',
      line: 12,
      body: suggestionBody,
    });
    expect(valid[1]?.startLine).toBeUndefined();
    expect(valid[1]?.body).toContain('```ts');
    expect(valid[1]?.body).not.toContain('```suggestion');
    expect(valid[2]?.body).toContain('```ts');
    expect(valid[2]?.body).not.toContain('```suggestion');

    expect(invalid).toHaveLength(1);
    const md = appendDegradedThreadsToBody('Summary', invalid);
    expect(md).toContain('src/app.ts:30-32');
    expect(md).toContain('```ts');
    expect(md).not.toContain('```suggestion');

    const fenceFirstMd = appendDegradedThreadsToBody('Summary', [
      {
        reason: 'line_outside_hunk',
        thread: {
          path: 'src/app.ts',
          line: 99,
          side: 'RIGHT',
          body: '```suggestion\nconst z = 1;\n```',
        },
      },
    ]);
    expect(fenceFirstMd).toContain('- **`src/app.ts:99`** (RIGHT):\n  ```ts\n  const z = 1;\n  ```');
  });
});
