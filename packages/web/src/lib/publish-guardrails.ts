import type {
  DraftComment,
  PublishReviewAction,
  ReviewSession,
  ViewerPendingReviewInfo,
} from '@review-hub/shared';

const CJK_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]/;

/**
 * Returns true if the input contains CJK Unified Ideographs.
 */
export function containsCjk(text: string): boolean {
  return CJK_REGEX.test(text);
}

/**
 * Counts CJK occurrences across the review summary body and enabled draft comments.
 */
export function countCjkItems(
  body: string,
  drafts: readonly Pick<DraftComment, 'body'>[],
): { bodyHasCjk: boolean; draftCjkCount: number; total: number } {
  const bodyHasCjk = containsCjk(body);
  let draftCjkCount = 0;
  for (const d of drafts) {
    if (containsCjk(d.body)) {
      draftCjkCount += 1;
    }
  }
  return {
    bodyHasCjk,
    draftCjkCount,
    total: (bodyHasCjk ? 1 : 0) + draftCjkCount,
  };
}

/**
 * Counts unchecked AI/consensus working drafts (excluding human drafts) that
 * would be dropped on final publish unless kept locally.
 */
export function countUnpublishedAiDrafts(
  drafts: readonly Pick<DraftComment, 'source' | 'enabled'>[],
): number {
  let count = 0;
  for (const d of drafts) {
    if (d.source !== 'human' && !d.enabled) {
      count += 1;
    }
  }
  return count;
}

/**
 * Returns true when GitHub requires a non-empty review body because the user is
 * publishing a COMMENT or REQUEST_CHANGES review with no inline comments.
 */
export function requiresReviewNote(
  mode: 'pending' | 'publish',
  action: Exclude<PublishReviewAction, 'PENDING'>,
  enabledDraftCount: number,
): boolean {
  return (
    mode === 'publish' &&
    (action === 'COMMENT' || action === 'REQUEST_CHANGES') &&
    enabledDraftCount === 0
  );
}

export type PublishConflict =
  | {
      kind: 'head_sha_mismatch';
      expectedHeadSha: string;
      currentHeadSha: string;
      message: string;
    }
  | {
      kind: 'pending_review_exists';
      pendingReview: ViewerPendingReviewInfo;
      message: string;
    };

/**
 * Parses a structured 409 conflict returned by `/pending-review` or `/publish-review`.
 */
export function parsePublishConflict(err: unknown): PublishConflict | null {
  if (typeof err !== 'object' || err === null) return null;
  const candidate = err as {
    status?: unknown;
    message?: unknown;
    data?: unknown;
  };
  if (candidate.status !== 409) return null;
  if (typeof candidate.data !== 'object' || candidate.data === null) return null;

  const data = candidate.data as Record<string, unknown>;
  const message =
    typeof candidate.message === 'string' && candidate.message.trim()
      ? candidate.message
      : typeof data.error === 'string'
        ? data.error
        : 'Publish conflict';

  if (
    data.code === 'HEAD_SHA_MISMATCH' &&
    typeof data.expectedHeadSha === 'string' &&
    typeof data.currentHeadSha === 'string'
  ) {
    return {
      kind: 'head_sha_mismatch',
      expectedHeadSha: data.expectedHeadSha,
      currentHeadSha: data.currentHeadSha,
      message,
    };
  }

  if (
    data.code === 'PENDING_REVIEW_EXISTS' &&
    typeof data.pendingReview === 'object' &&
    data.pendingReview !== null
  ) {
    const raw = data.pendingReview as Record<string, unknown>;
    if (typeof raw.id === 'string' && typeof raw.commentCount === 'number') {
      return {
        kind: 'pending_review_exists',
        pendingReview: {
          id: raw.id,
          commentCount: raw.commentCount,
          ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
          ...(typeof raw.bodyPreview === 'string'
            ? { bodyPreview: raw.bodyPreview }
            : {}),
        },
        message,
      };
    }
  }

  return null;
}

export interface StaleReportInfo {
  reviewedSha: string | null;
  currentHeadSha: string;
}

/**
 * Determines whether the currently displayed review report was generated against
 * an older commit/snapshot than the target's current head.
 */
export function getStaleReportInfo(input: {
  hasReportBody: boolean;
  session?: Pick<ReviewSession, 'headSha' | 'status'> | null;
  deltaInfo?: {
    available: boolean;
    lastReviewedSha: string | null;
    headSha: string;
  } | null;
  currentHeadSha?: string | null;
}): StaleReportInfo | null {
  if (!input.hasReportBody || !input.currentHeadSha) {
    return null;
  }
  if (input.session && input.session.status === 'completed') {
    if (
      input.session.headSha.toLowerCase() !== input.currentHeadSha.toLowerCase()
    ) {
      return {
        reviewedSha: input.session.headSha,
        currentHeadSha: input.currentHeadSha,
      };
    }
    return null;
  }
  if (input.deltaInfo?.available) {
    return {
      reviewedSha: input.deltaInfo.lastReviewedSha,
      currentHeadSha: input.currentHeadSha,
    };
  }
  return null;
}
