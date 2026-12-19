import { describe, expect, it } from 'vitest';
import {
  containsCjk,
  countCjkItems,
  initialPublishBody,
} from './publish-guardrails.js';

describe('publish-guardrails', () => {
  it('detects CJK text in summary body and draft comments', () => {
    expect(containsCjk('Looks good!')).toBe(false);
    expect(containsCjk('这里可能有空指针')).toBe(true);

    expect(
      countCjkItems('LGTM', [{ body: 'Check null' }, { body: '缺少边界检查' }]),
    ).toEqual({
      bodyHasCjk: false,
      draftCjkCount: 1,
      total: 1,
    });

    expect(countCjkItems('整体不错', [{ body: '这里需修改' }])).toEqual({
      bodyHasCjk: true,
      draftCjkCount: 1,
      total: 2,
    });
  });

  it('clears default AI summary body only for publish APPROVE', () => {
    expect(initialPublishBody('publish', 'APPROVE', 'AI summary')).toBe('');
    expect(initialPublishBody('publish', 'COMMENT', 'AI summary')).toBe(
      'AI summary',
    );
    expect(
      initialPublishBody('publish', 'REQUEST_CHANGES', 'AI summary'),
    ).toBe('AI summary');
    expect(initialPublishBody('pending', 'APPROVE', 'AI summary')).toBe(
      'AI summary',
    );
  });
});
