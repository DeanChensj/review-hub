import { describe, expect, it } from 'vitest';
import {
  degradeSuggestionBlocks,
  formatDraftLineRange,
  hasSuggestionBlock,
  inferFenceLangFromPath,
  parseSuggestionSegments,
} from './suggestion.js';

describe('suggestion utilities', () => {
  it('parses a single-line suggestion preserving surrounding prose and exact indentation', () => {
    const body = [
      'Guard against null before dereferencing:',
      '```suggestion',
      '    return user?.name ?? "";  ',
      '```',
      'This prevents a crash for anonymous visitors.',
    ].join('\n');

    expect(hasSuggestionBlock(body)).toBe(true);
    expect(parseSuggestionSegments(body)).toEqual([
      { kind: 'text', text: 'Guard against null before dereferencing:' },
      { kind: 'suggestion', code: '    return user?.name ?? "";  ', fenceLength: 3 },
      { kind: 'text', text: 'This prevents a crash for anonymous visitors.' },
    ]);
  });

  it('parses multi-line and empty (line-deletion) suggestion blocks', () => {
    const multi = [
      'Replace block:',
      '```suggestion',
      '  if (!ok) {',
      '    return null;',
      '  }',
      '```',
    ].join('\n');
    expect(parseSuggestionSegments(multi)).toEqual([
      { kind: 'text', text: 'Replace block:' },
      {
        kind: 'suggestion',
        code: '  if (!ok) {\n    return null;\n  }',
        fenceLength: 3,
      },
    ]);

    const del = 'Remove dead line:\n```suggestion\n```';
    expect(parseSuggestionSegments(del)).toEqual([
      { kind: 'text', text: 'Remove dead line:' },
      { kind: 'suggestion', code: '', fenceLength: 3 },
    ]);
  });

  it('handles multiple suggestion blocks and 4-backtick outer fences containing triple backticks', () => {
    const body = [
      'First:',
      '````suggestion',
      'const doc = ```hi```;',
      '````',
      'Second:',
      '```suggestion',
      'const x = 1;',
      '```',
    ].join('\n');

    expect(parseSuggestionSegments(body)).toEqual([
      { kind: 'text', text: 'First:' },
      { kind: 'suggestion', code: 'const doc = ```hi```;', fenceLength: 4 },
      { kind: 'text', text: 'Second:' },
      { kind: 'suggestion', code: 'const x = 1;', fenceLength: 3 },
    ]);
  });

  it('treats unclosed suggestion fences safely as plain text', () => {
    const unclosed = 'Oops:\n```suggestion\nconst x = 1;';
    expect(hasSuggestionBlock(unclosed)).toBe(false);
    expect(parseSuggestionSegments(unclosed)).toEqual([
      { kind: 'text', text: unclosed },
    ]);
  });

  it('degrades suggestion blocks to language-tagged code fences preserving indentation and fence length', () => {
    const body = [
      'Fix guard:',
      '````suggestion',
      '  const md = ```ok```;',
      '````',
    ].join('\n');

    expect(degradeSuggestionBlocks(body, 'src/util/format.ts')).toBe(
      ['Fix guard:', '````ts', '  const md = ```ok```;', '````'].join('\n'),
    );
    expect(degradeSuggestionBlocks(body, 'Makefile')).toBe(
      ['Fix guard:', '````', '  const md = ```ok```;', '````'].join('\n'),
    );
    expect(inferFenceLangFromPath('foo/bar.tsx')).toBe('tsx');
    expect(inferFenceLangFromPath('foo/bar.py')).toBe('python');
    expect(inferFenceLangFromPath('README')).toBe('');
  });

  it('formats single-line and multi-line draft ranges', () => {
    expect(formatDraftLineRange(42)).toBe('L42');
    expect(formatDraftLineRange(42, 42)).toBe('L42');
    expect(formatDraftLineRange(42, 45)).toBe('L42');
    expect(formatDraftLineRange(42, 39)).toBe('L39–L42');
  });
});
