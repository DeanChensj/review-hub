import type { DraftComment, PublishReviewAction } from '@review-hub/shared';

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
 * Clears the default AI summary body when publishing an `APPROVE` review so
 * approvals do not inadvertently post boilerplate AI prose.
 */
export function initialPublishBody(
  mode: 'pending' | 'publish',
  action: Exclude<PublishReviewAction, 'PENDING'>,
  defaultBody: string,
): string {
  if (mode === 'publish' && action === 'APPROVE') {
    return '';
  }
  return defaultBody;
}
