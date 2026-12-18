import { describe, expect, it } from 'vitest';
import {
  addOrReplaceQuote,
  composeQuotedPrompt,
  formatQuoteLocation,
  isLineQuoted,
  MAX_DIFF_QUOTES,
} from './diff-quotes.js';

describe('diff-quotes helpers', () => {
  it('formats single, range, and deleted-line quote locations', () => {
    expect(
      formatQuoteLocation({
        file: 'src/pay.ts',
        side: 'RIGHT',
        startLine: 42,
        endLine: 42,
      }),
    ).toBe('src/pay.ts:L42');

    expect(
      formatQuoteLocation({
        file: 'src/pay.ts',
        side: 'RIGHT',
        startLine: 48,
        endLine: 42,
      }),
    ).toBe('src/pay.ts:L42-48');

    expect(
      formatQuoteLocation({
        file: 'src/pay.ts',
        side: 'LEFT',
        startLine: 17,
        endLine: 19,
      }),
    ).toBe('src/pay.ts:L17-19 (-)');
  });

  it('deduplicates identical quotes, caps max quotes, and detects quoted lines', () => {
    let seq = 0;
    const nextId = () => `q-${++seq}`;
    let quotes = addOrReplaceQuote(
      [],
      {
        file: 'a.ts',
        side: 'RIGHT',
        startLine: 10,
        endLine: 12,
        snippet: '+line1\n+line2\n+line3',
      },
      nextId,
    );
    expect(quotes).toHaveLength(1);
    expect(isLineQuoted(quotes, 'a.ts', 'RIGHT', 11)).toBe(true);
    expect(isLineQuoted(quotes, 'a.ts', 'LEFT', 11)).toBe(false);

    // Duplicate range updates snippet instead of appending
    quotes = addOrReplaceQuote(
      quotes,
      {
        file: 'a.ts',
        side: 'RIGHT',
        startLine: 12,
        endLine: 10,
        snippet: '+updated',
      },
      nextId,
    );
    expect(quotes).toHaveLength(1);
    expect(quotes[0]?.snippet).toBe('+updated');

    for (let i = 0; i < MAX_DIFF_QUOTES + 3; i++) {
      quotes = addOrReplaceQuote(
        quotes,
        {
          file: `f${i}.ts`,
          side: 'RIGHT',
          startLine: 1,
          endLine: 1,
          snippet: `+${i}`,
        },
        nextId,
      );
    }
    expect(quotes).toHaveLength(MAX_DIFF_QUOTES);
  });

  it('composes numbered #1/#2 prompts with draft context and per-quote questions', () => {
    const prompt = composeQuotedPrompt(
      [
        {
          id: 'q1',
          file: 'src/pay.ts',
          side: 'LEFT',
          startLine: 12,
          endLine: 12,
          snippet: '-if (!token) throw new Error();',
          question: 'Does removing this break legacy callers?',
        },
        {
          id: 'q2',
          file: 'src/pay.ts',
          side: 'RIGHT',
          startLine: 25,
          endLine: 26,
          snippet: '+return charge(req);',
          draftBody: 'Missing idempotency check',
          question: '',
        },
      ],
      'Summarize the risk across both.',
    );

    expect(prompt).toContain('### #1 src/pay.ts:L12 (-)\n```diff\n-if (!token) throw new Error();\n```');
    expect(prompt).toContain('Question for #1: Does removing this break legacy callers?');
    expect(prompt).toContain('### #2 src/pay.ts:L25-26');
    expect(prompt).toContain('> Draft comment: Missing idempotency check');
    expect(prompt).toContain('Summarize the risk across both.');

    const defaultPrompt = composeQuotedPrompt(
      [
        {
          id: 'q1',
          file: 'src/a.ts',
          side: 'RIGHT',
          startLine: 3,
          endLine: 3,
          snippet: '+foo()',
          question: '',
        },
      ],
      '',
    );
    expect(defaultPrompt).toContain(
      'Please inspect and explain the quoted diff context above.',
    );
  });
});
