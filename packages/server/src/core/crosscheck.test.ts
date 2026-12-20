import { describe, expect, it } from 'vitest';
import {
  areFindingsSimilar,
  clusterCrossCheckFindings,
  computeFindingSimilarity,
  tokenizeFindingMessage,
} from './crosscheck.js';

describe('crosscheck similarity clustering', () => {
  it('tokenizes meaningfully and ignores generic stopwords', () => {
    const tokens = tokenizeFindingMessage(
      'nit: You should add a null guard for the input file here.',
    );
    expect(tokens.has('null')).toBe(true);
    expect(tokens.has('guard')).toBe(true);
    expect(tokens.has('input')).toBe(true);
    expect(tokens.has('should')).toBe(false);
    expect(tokens.has('nit')).toBe(false);
    expect(tokens.has('file')).toBe(false);
  });

  it('merges semantically similar findings within +/-3 lines and preserves originals', () => {
    const result = clusterCrossCheckFindings([
      {
        harnessId: 'agy',
        comments: [
          {
            file: 'src/auth.ts',
            line: 10,
            side: 'RIGHT',
            severity: 'nit',
            message: 'Add null guard on token input before parsing.',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/auth.ts',
            line: 12,
            side: 'RIGHT',
            severity: 'blocking',
            message: 'Null token input throws TypeError during parsing.',
          },
        ],
      },
    ]);

    expect(result.consensusFindings).toHaveLength(1);
    expect(result.singleHarnessFindings).toHaveLength(0);
    expect(result.consensusFindings[0]).toMatchObject({
      file: 'src/auth.ts',
      severity: 'blocking',
      consensus: true,
      harnessIds: ['agy', 'codex'],
      perHarnessMessages: {
        agy: 'Add null guard on token input before parsing.',
        codex: 'Null token input throws TypeError during parsing.',
      },
    });
  });

  it('keeps unrelated findings on the same or adjacent lines separate', () => {
    const sim = computeFindingSimilarity(
      'SQL injection vulnerability when interpolating userId into query string.',
      'nit: rename temporary variable tmp to formattedLabel for clarity.',
    );
    expect(sim.intersection).toBe(0);

    const result = clusterCrossCheckFindings([
      {
        harnessId: 'claude',
        comments: [
          {
            file: 'src/db.ts',
            line: 42,
            side: 'RIGHT',
            severity: 'blocking',
            message:
              'SQL injection vulnerability when interpolating userId into query string.',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/db.ts',
            line: 42,
            side: 'RIGHT',
            severity: 'style',
            message:
              'nit: rename temporary variable tmp to formattedLabel for clarity.',
          },
        ],
      },
    ]);

    expect(result.consensusFindings).toHaveLength(0);
    expect(result.singleHarnessFindings).toHaveLength(2);
  });

  it('picks the highest-similarity cluster when multiple clusters exist within +/-3 lines', () => {
    const result = clusterCrossCheckFindings([
      {
        harnessId: 'agy',
        comments: [
          {
            file: 'src/api.ts',
            line: 20,
            side: 'RIGHT',
            severity: 'blocking',
            message: 'Missing timeout option on external fetch request.',
          },
          {
            file: 'src/api.ts',
            line: 21,
            side: 'RIGHT',
            severity: 'nit',
            message: 'Response status is not checked before JSON parsing.',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/api.ts',
            line: 22,
            side: 'RIGHT',
            severity: 'nit',
            message: 'Verify HTTP response status before calling JSON parsing.',
          },
        ],
      },
    ]);

    expect(result.consensusFindings).toHaveLength(1);
    expect(result.singleHarnessFindings).toHaveLength(1);
    expect(result.consensusFindings[0]?.harnessIds).toEqual(['agy', 'codex']);
    expect(result.consensusFindings[0]?.message).toContain('Response status');
    expect(result.singleHarnessFindings[0]?.message).toContain('timeout');
  });

  it('clusters exact duplicates even when composed of stopwords or short text', () => {
    expect(
      areFindingsSimilar(
        { line: 5, message: 'fix this' },
        { line: 5, message: 'Fix this' },
      ),
    ).toEqual({ matched: true, score: 1 });
  });

  it('clusters semantically similar Chinese review comments using CJK bigrams and separates unrelated ones', () => {
    const similar = clusterCrossCheckFindings([
      {
        harnessId: 'agy',
        comments: [
          {
            file: 'src/user.ts',
            line: 18,
            side: 'RIGHT',
            severity: 'nit',
            message: '缺少空值检查，可能导致空指针异常',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/user.ts',
            line: 19,
            side: 'RIGHT',
            severity: 'blocking',
            message: '这里未做空值校验，会触发空指针异常',
          },
        ],
      },
    ]);

    expect(similar.consensusFindings).toHaveLength(1);
    expect(similar.singleHarnessFindings).toHaveLength(0);
    expect(similar.consensusFindings[0]?.harnessIds).toEqual(['agy', 'codex']);
    expect(similar.consensusFindings[0]?.severity).toBe('blocking');

    const unrelated = clusterCrossCheckFindings([
      {
        harnessId: 'claude',
        comments: [
          {
            file: 'src/db.ts',
            line: 30,
            side: 'RIGHT',
            severity: 'blocking',
            message: '存在 SQL 注入风险，请改用参数化查询',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/db.ts',
            line: 30,
            side: 'RIGHT',
            severity: 'style',
            message: '建议把临时变量名改得更具可读性',
          },
        ],
      },
    ]);

    expect(unrelated.consensusFindings).toHaveLength(0);
    expect(unrelated.singleHarnessFindings).toHaveLength(2);
  });

  it('propagates the highest confidence across clustered findings', () => {
    const result = clusterCrossCheckFindings([
      {
        harnessId: 'agy',
        comments: [
          {
            file: 'src/auth.ts',
            line: 10,
            side: 'RIGHT',
            severity: 'blocking',
            confidence: 84,
            message: 'Missing null guard on token before parsing.',
          },
        ],
      },
      {
        harnessId: 'codex',
        comments: [
          {
            file: 'src/auth.ts',
            line: 11,
            side: 'RIGHT',
            severity: 'blocking',
            confidence: 96,
            message: 'Null token throws TypeError before parsing.',
          },
        ],
      },
    ]);

    expect(result.consensusFindings).toHaveLength(1);
    expect(result.consensusFindings[0]?.confidence).toBe(96);
  });
});
