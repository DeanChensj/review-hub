import { describe, expect, it } from 'vitest';
import {
  containsCjk,
  countCjkItems,
  getStaleReportInfo,
  initialPublishBody,
  parsePublishConflict,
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

  it('parses structured 409 publish conflicts and ignores non-conflict errors', () => {
    expect(
      parsePublishConflict({
        status: 409,
        message: 'PR head moved',
        data: {
          code: 'HEAD_SHA_MISMATCH',
          expectedHeadSha: 'aaaa111',
          currentHeadSha: 'bbbb222',
        },
      }),
    ).toEqual({
      kind: 'head_sha_mismatch',
      expectedHeadSha: 'aaaa111',
      currentHeadSha: 'bbbb222',
      message: 'PR head moved',
    });

    expect(
      parsePublishConflict({
        status: 409,
        message: 'Existing pending review',
        data: {
          code: 'PENDING_REVIEW_EXISTS',
          pendingReview: {
            id: 'REV_1',
            commentCount: 2,
            url: 'https://github.com/acme/app/pull/1#review-1',
            bodyPreview: 'Old draft',
          },
        },
      }),
    ).toEqual({
      kind: 'pending_review_exists',
      pendingReview: {
        id: 'REV_1',
        commentCount: 2,
        url: 'https://github.com/acme/app/pull/1#review-1',
        bodyPreview: 'Old draft',
      },
      message: 'Existing pending review',
    });

    expect(
      parsePublishConflict({ status: 400, message: 'Bad request', data: {} }),
    ).toBeNull();
    expect(parsePublishConflict(new Error('Network error'))).toBeNull();
    expect(parsePublishConflict(null)).toBeNull();
  });

  it('detects stale reports accurately across session, deltaInfo, and empty states', () => {
    expect(
      getStaleReportInfo({
        hasReportBody: false,
        session: { headSha: 'aaaa111', status: 'completed' },
        currentHeadSha: 'bbbb222',
      }),
    ).toBeNull();

    expect(
      getStaleReportInfo({
        hasReportBody: true,
        session: { headSha: 'aaaa111', status: 'completed' },
        deltaInfo: {
          available: true,
          lastReviewedSha: 'aaaa111',
          headSha: 'bbbb222',
        },
        currentHeadSha: 'bbbb222',
      }),
    ).toEqual({
      reviewedSha: 'aaaa111',
      currentHeadSha: 'bbbb222',
    });

    expect(
      getStaleReportInfo({
        hasReportBody: true,
        session: { headSha: 'BBBB222', status: 'completed' },
        deltaInfo: {
          available: true,
          lastReviewedSha: 'aaaa111',
          headSha: 'bbbb222',
        },
        currentHeadSha: 'bbbb222',
      }),
    ).toBeNull();

    expect(
      getStaleReportInfo({
        hasReportBody: true,
        session: null,
        deltaInfo: {
          available: true,
          lastReviewedSha: 'aaaa111',
          headSha: 'bbbb222',
        },
        currentHeadSha: 'bbbb222',
      }),
    ).toEqual({
      reviewedSha: 'aaaa111',
      currentHeadSha: 'bbbb222',
    });
  });
});
