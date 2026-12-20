import type {
  DiffFile,
  DraftComment,
  PublishReviewAction,
  ReviewThread,
  ViewerPendingReviewInfo,
} from '@review-hub/shared';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Languages,
  Lock,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { analyzeDraftPlacements, MAX_SNAP_DISTANCE } from '../lib/diff.js';
import { sanitizeUrl } from '../lib/markdown.js';
import {
  countCjkItems,
  initialPublishBody,
  parsePublishConflict,
  type StaleReportInfo,
} from '../lib/publish-guardrails.js';

interface PublishModalProps {
  mode: 'pending' | 'publish';
  prTitle: string;
  headSha?: string;
  hasPriorReview?: boolean;
  staleReportInfo?: StaleReportInfo | null;
  existingPendingReview?: ViewerPendingReviewInfo | null;
  drafts: DraftComment[];
  diffFiles?: DiffFile[];
  threads: ReviewThread[];
  suggestedResolveThreadIds?: string[];
  defaultBody?: string;
  canApprove?: boolean;
  defaultAction?: Exclude<PublishReviewAction, 'PENDING'>;
  onRefreshPr?: () => Promise<void>;
  onVerifyFixes?: (opts?: { baseSha?: string }) => Promise<void>;
  onUpdateDraft?: (
    draftId: string,
    patch: Partial<
      Pick<
        DraftComment,
        'body' | 'isNit' | 'enabled' | 'severity' | 'line' | 'side'
      >
    >,
  ) => Promise<void>;
  onConfirmPending: (
    body: string,
    draftIds: string[],
    opts?: { replaceExistingPending?: boolean },
  ) => Promise<void>;
  onConfirmPublish: (input: {
    action: Exclude<PublishReviewAction, 'PENDING'>;
    body: string;
    draftIds: string[];
    resolveThreadIds: string[];
    replaceExistingPending?: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export const PublishModal: React.FC<PublishModalProps> = ({
  mode,
  prTitle,
  headSha,
  hasPriorReview = false,
  staleReportInfo = null,
  existingPendingReview = null,
  drafts,
  diffFiles = [],
  threads,
  suggestedResolveThreadIds = [],
  defaultBody = '',
  canApprove = true,
  defaultAction = 'COMMENT',
  onRefreshPr,
  onVerifyFixes,
  onUpdateDraft,
  onConfirmPending,
  onConfirmPublish,
  onClose,
}) => {
  const enabledDrafts = useMemo(
    () => drafts.filter((d) => d.enabled),
    [drafts],
  );
  const unresolvedThreads = threads.filter((t) => !t.isResolved);
  const suggestedSet = new Set(suggestedResolveThreadIds);

  const initialAction: Exclude<PublishReviewAction, 'PENDING'> =
    !canApprove && defaultAction === 'APPROVE' ? 'COMMENT' : defaultAction;
  const [action, setAction] =
    useState<Exclude<PublishReviewAction, 'PENDING'>>(initialAction);
  const bodyTouchedRef = useRef(false);
  const [body, setBody] = useState(() =>
    initialPublishBody(mode, initialAction, defaultBody),
  );
  const [resolveIds, setResolveIds] = useState<string[]>(() =>
    unresolvedThreads.filter((t) => suggestedSet.has(t.id)).map((t) => t.id),
  );
  const [ackBlockingApprove, setAckBlockingApprove] = useState(false);
  const [detectedPendingReview, setDetectedPendingReview] =
    useState<ViewerPendingReviewInfo | null>(existingPendingReview);
  const [ackReplacePending, setAckReplacePending] = useState(false);
  const [headMismatch, setHeadMismatch] = useState<{
    expectedHeadSha: string;
    currentHeadSha: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [dismissedCjkWarning, setDismissedCjkWarning] = useState(false);
  const [snappingId, setSnappingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const placements = useMemo(
    () => analyzeDraftPlacements(enabledDrafts, diffFiles, MAX_SNAP_DISTANCE),
    [enabledDrafts, diffFiles],
  );
  const outOfHunkDrafts = useMemo(
    () => enabledDrafts.filter((d) => placements.get(d.id)?.inHunk === false),
    [enabledDrafts, placements],
  );
  const snappableDrafts = useMemo(
    () =>
      outOfHunkDrafts.filter(
        (d) => placements.get(d.id)?.nearestLine !== undefined,
      ),
    [outOfHunkDrafts, placements],
  );

  const blockingDrafts = useMemo(
    () => enabledDrafts.filter((d) => d.severity === 'blocking'),
    [enabledDrafts],
  );
  const requiresBlockingAck =
    mode === 'publish' && action === 'APPROVE' && blockingDrafts.length > 0;
  const requiresPendingReplaceAck = Boolean(detectedPendingReview);
  const pendingDraftSafeUrl = detectedPendingReview?.url
    ? sanitizeUrl(detectedPendingReview.url)
    : undefined;

  const cjkInfo = useMemo(
    () => countCjkItems(body, enabledDrafts),
    [body, enabledDrafts],
  );

  const toggleThread = (id: string) => {
    setResolveIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSelectAction = (
    opt: Exclude<PublishReviewAction, 'PENDING'>,
  ) => {
    setAction(opt);
    setAckBlockingApprove(false);
    if (!bodyTouchedRef.current) {
      setBody(initialPublishBody(mode, opt, defaultBody));
    }
  };

  const handleSnapDraft = async (draft: DraftComment) => {
    if (!onUpdateDraft) return;
    const placement = placements.get(draft.id);
    if (!placement?.nearestLine) return;
    setSnappingId(draft.id);
    setError(null);
    try {
      await onUpdateDraft(draft.id, {
        line: placement.nearestLine,
        side: placement.nearestSide ?? draft.side,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnappingId(null);
    }
  };

  const handleSnapAll = async () => {
    if (!onUpdateDraft || snappableDrafts.length === 0) return;
    setSnappingId('__all__');
    setError(null);
    try {
      for (const draft of snappableDrafts) {
        const placement = placements.get(draft.id);
        if (!placement?.nearestLine) continue;
        await onUpdateDraft(draft.id, {
          line: placement.nearestLine,
          side: placement.nearestSide ?? draft.side,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnappingId(null);
    }
  };

  const handleDisableDraft = async (draftId: string) => {
    if (!onUpdateDraft) return;
    setSnappingId(draftId);
    setError(null);
    try {
      await onUpdateDraft(draftId, { enabled: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnappingId(null);
    }
  };

  const handleRefreshAfterMismatch = async (alsoVerify: boolean) => {
    setRefreshing(true);
    setError(null);
    const mismatchExpectedSha = headMismatch?.expectedHeadSha;
    try {
      await onRefreshPr?.();
      onClose();
      if (alsoVerify) {
        void onVerifyFixes?.(
          !hasPriorReview && mismatchExpectedSha
            ? { baseSha: mismatchExpectedSha }
            : undefined,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleConfirm = async () => {
    if (headMismatch) return;
    if (requiresBlockingAck && !ackBlockingApprove) return;
    if (requiresPendingReplaceAck && !ackReplacePending) return;
    setSubmitting(true);
    setError(null);
    try {
      const draftIds = enabledDrafts.map((d) => d.id);
      const replaceExistingPending = ackReplacePending || undefined;
      if (mode === 'pending') {
        await onConfirmPending(body, draftIds, { replaceExistingPending });
      } else {
        await onConfirmPublish({
          action,
          body,
          draftIds,
          resolveThreadIds: resolveIds,
          replaceExistingPending,
        });
      }
      onClose();
    } catch (err) {
      const conflict = parsePublishConflict(err);
      if (conflict?.kind === 'pending_review_exists') {
        setDetectedPendingReview(conflict.pendingReview);
        setAckReplacePending(false);
        setError(null);
      } else if (conflict?.kind === 'head_sha_mismatch') {
        setHeadMismatch({
          expectedHeadSha: conflict.expectedHeadSha,
          currentHeadSha: conflict.currentHeadSha,
        });
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const cjkWhere =
    cjkInfo.bodyHasCjk && cjkInfo.draftCjkCount > 0
      ? `review body and ${cjkInfo.draftCjkCount} comment(s)`
      : cjkInfo.bodyHasCjk
        ? 'review body'
        : `${cjkInfo.draftCjkCount} comment(s)`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          mode === 'pending'
            ? 'Save Private GitHub Pending Review'
            : 'Publish GitHub Review'
        }
        className="rh-popover-in flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-5 shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--rh-border)] pb-3">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
            {mode === 'pending' ? (
              <>
                <Lock className="h-4 w-4 text-amber-500" />
                Save Private GitHub Pending Review
              </>
            ) : (
              <>
                <Send className="h-4 w-4 text-[var(--rh-accent)]" />
                Publish GitHub Review
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3.5 min-h-0 flex-1 space-y-3.5 overflow-y-auto pr-1 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--rh-muted)]">
            <span className="min-w-0">
              Target PR: <strong className="text-[var(--rh-text)]">{prTitle}</strong>
            </span>
            {headSha && (
              <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--rh-text-secondary)]">
                @{headSha.slice(0, 7)}
              </span>
            )}
          </div>

          {headMismatch && (
            <div className="space-y-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-rose-700 dark:text-rose-300">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  New commits were pushed to this PR (
                  <code className="font-mono">{headMismatch.expectedHeadSha.slice(0, 7)}</code>{' '}
                  →{' '}
                  <code className="font-mono">{headMismatch.currentHeadSha.slice(0, 7)}</code>
                  ). Submission was blocked so you don&apos;t publish against unreviewed code.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-5">
                {onRefreshPr && (
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleRefreshAfterMismatch(false)}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-[var(--rh-bg)] px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                    Refresh PR
                  </button>
                )}
                {onRefreshPr && onVerifyFixes && (
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleRefreshAfterMismatch(true)}
                    className="inline-flex items-center gap-1 rounded bg-[var(--rh-btn-primary-bg)] px-2 py-1 text-[11px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-50"
                  >
                    Refresh &amp; Verify Fixes
                  </button>
                )}
              </div>
            </div>
          )}

          {staleReportInfo && !headMismatch && (
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-200">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Your latest review report is from{' '}
                  <code className="font-mono">
                    {staleReportInfo.reviewedSha
                      ? staleReportInfo.reviewedSha.slice(0, 7)
                      : 'an earlier commit'}
                  </code>
                  , while PR head is now{' '}
                  <code className="font-mono">
                    {staleReportInfo.currentHeadSha.slice(0, 7)}
                  </code>
                  . Consider verifying the latest commits before posting.
                </span>
              </div>
              {onVerifyFixes && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    void onVerifyFixes();
                  }}
                  className="shrink-0 rounded border border-amber-500/40 bg-[var(--rh-bg)] px-2 py-1 text-[11px] font-medium text-amber-800 transition hover:bg-amber-500/15 dark:text-amber-200"
                >
                  Verify Fixes
                </button>
              )}
            </div>
          )}

          {detectedPendingReview && (
            <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div>
                    You already have a GitHub <code>PENDING</code> review draft on this PR with{' '}
                    <strong className="tabular-nums">
                      {detectedPendingReview.commentCount}
                    </strong>{' '}
                    comment(s). GitHub allows only one pending review per reviewer, so continuing will delete and replace it.
                  </div>
                  {detectedPendingReview.bodyPreview && (
                    <div className="truncate rounded bg-[var(--rh-bg)]/70 px-2 py-1 font-mono text-[10.5px] text-[var(--rh-text-secondary)]">
                      {detectedPendingReview.bodyPreview}
                    </div>
                  )}
                  {pendingDraftSafeUrl && (
                    <a
                      href={pendingDraftSafeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--rh-accent)] hover:underline"
                    >
                      <span>Open draft on GitHub</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 pl-5 text-[11px] font-medium">
                <input
                  type="checkbox"
                  checked={ackReplacePending}
                  onChange={(e) => setAckReplacePending(e.target.checked)}
                  className="accent-amber-600"
                />
                Delete and replace my existing GitHub PENDING review draft
              </label>
            </div>
          )}

          {mode === 'pending' ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Saves a private <code>PENDING</code> review on GitHub with{' '}
                <strong className="tabular-nums">{enabledDrafts.length}</strong> inline comment(s). Not visible to the PR author until you submit on GitHub.
              </span>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-start gap-2 rounded-lg bg-[var(--rh-surface-2)]/70 p-2.5 text-[var(--rh-muted)]">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span>
                  Local only until now — confirming below posts this review and{' '}
                  <strong className="tabular-nums text-[var(--rh-text)]">{enabledDrafts.length}</strong>{' '}
                  selected comment(s) to GitHub.
                </span>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-[var(--rh-text-secondary)]">
                  Review Verdict
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const).map((opt) => {
                    const selected = action === opt;
                    const disabled = opt === 'APPROVE' && !canApprove;
                    const activeCls =
                      opt === 'APPROVE'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : opt === 'REQUEST_CHANGES'
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]';
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={disabled}
                        title={
                          disabled
                            ? 'GitHub does not allow approving your own pull request'
                            : undefined
                        }
                        onClick={() => {
                          if (!disabled) handleSelectAction(opt);
                        }}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          selected
                            ? activeCls
                            : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                        }`}
                      >
                        {opt === 'REQUEST_CHANGES' ? 'Request Changes' : opt}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {requiresBlockingAck && (
            <div className="space-y-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-rose-700 dark:text-rose-300">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  You have{' '}
                  <strong className="tabular-nums">{blockingDrafts.length}</strong>{' '}
                  enabled <strong>blocking</strong> comment(s). Approving a PR with
                  blocking issues is usually unintended.
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-5">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
                  <input
                    type="checkbox"
                    checked={ackBlockingApprove}
                    onChange={(e) => setAckBlockingApprove(e.target.checked)}
                    className="accent-rose-600"
                  />
                  Approve anyway with blocking comments
                </label>
                <button
                  type="button"
                  onClick={() => handleSelectAction('REQUEST_CHANGES')}
                  className="rounded border border-rose-500/40 bg-[var(--rh-bg)] px-2 py-0.5 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/10 dark:text-rose-300"
                >
                  Switch to Request Changes
                </button>
              </div>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-[var(--rh-text-secondary)]">
                Review Summary Body
              </label>
              {mode === 'publish' &&
                action === 'APPROVE' &&
                !body.trim() &&
                defaultBody.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      bodyTouchedRef.current = true;
                      setBody(defaultBody);
                    }}
                    className="text-[10.5px] font-medium text-[var(--rh-accent)] hover:underline"
                  >
                    Insert AI summary
                  </button>
                )}
            </div>
            <textarea
              value={body}
              onChange={(e) => {
                bodyTouchedRef.current = true;
                setBody(e.target.value);
              }}
              rows={3}
              placeholder={
                mode === 'publish' && action === 'APPROVE'
                  ? 'Optional approval note (left blank by default)...'
                  : 'Optional summary comment...'
              }
              className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2.5 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
            />
          </div>

          {cjkInfo.total > 0 && !dismissedCjkWarning && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Languages className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Contains CJK text in {cjkWhere} — verify this repository&apos;s review language before posting.
                </span>
              </span>
              <button
                type="button"
                onClick={() => setDismissedCjkWarning(true)}
                aria-label="Dismiss language notice"
                className="shrink-0 rounded p-0.5 hover:bg-amber-500/15"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="text-[11px] font-medium tabular-nums text-[var(--rh-text-secondary)]">
                Enabled Inline Comments ({enabledDrafts.length})
              </div>
              {outOfHunkDrafts.length > 0 && (
                <span className="text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                  {outOfHunkDrafts.length} outside diff
                </span>
              )}
            </div>

            {outOfHunkDrafts.length > 0 && (
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                <span>
                  {outOfHunkDrafts.length} comment(s) target lines outside diff hunks.
                  Snap nearby lines (±{MAX_SNAP_DISTANCE}) or confirm to automatically merge them into the Review Summary Body.
                </span>
                {snappableDrafts.length > 0 && onUpdateDraft && (
                  <button
                    type="button"
                    disabled={snappingId !== null}
                    onClick={() => void handleSnapAll()}
                    className="shrink-0 rounded border border-amber-500/40 bg-[var(--rh-bg)] px-2 py-0.5 text-[10.5px] font-medium text-amber-800 transition hover:bg-amber-500/15 disabled:opacity-50 dark:text-amber-200"
                  >
                    {snappingId === '__all__'
                      ? 'Snapping...'
                      : `Snap all (${snappableDrafts.length})`}
                  </button>
                )}
              </div>
            )}

            <div className="max-h-36 divide-y divide-[var(--rh-border)] overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)]">
              {enabledDrafts.length === 0 ? (
                <div className="p-2.5 text-[var(--rh-muted)]">
                  No inline comments selected.
                </div>
              ) : (
                enabledDrafts.map((d) => {
                  const placement = placements.get(d.id);
                  const isOut = placement?.inHunk === false;
                  const canSnap =
                    isOut && placement?.nearestLine !== undefined && Boolean(onUpdateDraft);
                  const snapPreview = placement?.nearestLineContent?.trim()
                    ? `L${placement.nearestLine}: ${placement.nearestLineContent.trim()}`
                    : `Snap to line ${placement?.nearestLine}`;
                  return (
                    <div
                      key={d.id}
                      className={`flex flex-wrap items-center gap-2 px-2.5 py-1.5 ${
                        isOut ? 'bg-rose-500/8' : ''
                      }`}
                    >
                      <span
                        className={`shrink-0 font-mono text-[11px] tabular-nums ${
                          isOut
                            ? 'font-semibold text-rose-600 dark:text-rose-400'
                            : 'text-[var(--rh-accent)]'
                        }`}
                      >
                        {d.file}:{d.line}
                      </span>
                      {isOut && (
                        <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700 dark:text-rose-300">
                          {placement?.reason === 'file_not_in_diff'
                            ? 'File not in diff'
                            : 'Outside hunk → body'}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-[var(--rh-text-secondary)]">
                        {d.body}
                      </span>
                      {isOut && onUpdateDraft && (
                        <div className="flex shrink-0 items-center gap-1">
                          {canSnap && (
                            <button
                              type="button"
                              disabled={snappingId !== null}
                              title={snapPreview}
                              onClick={() => void handleSnapDraft(d)}
                              className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-200"
                            >
                              Snap → L{placement.nearestLine}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={snappingId !== null}
                            onClick={() => void handleDisableDraft(d.id)}
                            className="rounded border border-[var(--rh-border-strong)] px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
                          >
                            Disable
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {mode === 'publish' && unresolvedThreads.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-medium tabular-nums text-[var(--rh-text-secondary)]">
                Resolve Existing Threads ({resolveIds.length}/{unresolvedThreads.length})
              </div>
              <div className="max-h-24 space-y-1 overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2">
                {unresolvedThreads.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={resolveIds.includes(t.id)}
                      onChange={() => toggleThread(t.id)}
                      className="accent-[var(--rh-accent)]"
                    />
                    <span className="font-mono tabular-nums">{t.path}:{t.line ?? t.originalLine ?? '?'}</span>
                    {suggestedSet.has(t.id) && (
                      <span className="shrink-0 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        AI verified fixed
                      </span>
                    )}
                    <span className="truncate text-[var(--rh-muted)]">
                      {t.comments[0]?.body ?? ''}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
        </div>

        <div className="mt-4 flex shrink-0 justify-end gap-2 border-t border-[var(--rh-border)] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--rh-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              submitting ||
              refreshing ||
              snappingId !== null ||
              Boolean(headMismatch) ||
              (requiresBlockingAck && !ackBlockingApprove) ||
              (requiresPendingReplaceAck && !ackReplacePending)
            }
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition active:translate-y-[0.5px] disabled:opacity-40 ${
              mode === 'publish'
                ? 'bg-[var(--rh-btn-publish-bg)] text-[var(--rh-btn-publish-text)] hover:bg-[var(--rh-btn-publish-hover)]'
                : 'bg-[var(--rh-btn-primary-bg)] text-[var(--rh-btn-primary-text)] hover:bg-[var(--rh-btn-primary-hover)]'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {submitting
              ? 'Syncing...'
              : mode === 'pending'
                ? 'Confirm Save Pending'
                : action === 'APPROVE'
                  ? 'Confirm Approve'
                  : action === 'REQUEST_CHANGES'
                    ? 'Confirm Request Changes'
                    : 'Confirm Publish'}
          </button>
        </div>
      </div>
    </div>
  );
};
