import {
  hasSuggestionBlock,
  type DiffFile,
  type DraftComment,
  type PublishReviewAction,
  type ReviewThread,
  type ViewerPendingReviewInfo,
} from '@review-hub/shared';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Languages,
  Lock,
  Plus,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeDraftPlacements, MAX_SNAP_DISTANCE } from '../lib/diff.js';
import { sanitizeUrl } from '../lib/markdown.js';
import {
  countCjkItems,
  countUnpublishedAiDrafts,
  parsePublishConflict,
  requiresReviewNote,
} from '../lib/publish-guardrails.js';

interface PublishModalProps {
  mode: 'pending' | 'publish';
  prTitle: string;
  headSha?: string;
  existingPendingReview?: ViewerPendingReviewInfo | null;
  drafts: DraftComment[];
  diffFiles?: DiffFile[];
  threads: ReviewThread[];
  suggestedResolveThreadIds?: string[];
  canApprove?: boolean;
  defaultAction?: Exclude<PublishReviewAction, 'PENDING'>;
  onRefreshPr?: () => Promise<void>;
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
    keepUnpublishedDrafts?: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export const PublishModal: React.FC<PublishModalProps> = ({
  mode,
  prTitle,
  headSha,
  existingPendingReview = null,
  drafts,
  diffFiles = [],
  threads,
  suggestedResolveThreadIds = [],
  canApprove = true,
  defaultAction = 'COMMENT',
  onRefreshPr,
  onUpdateDraft,
  onConfirmPending,
  onConfirmPublish,
  onClose,
}) => {
  const [initialEnabledIds] = useState<Set<string>>(
    () => new Set(drafts.filter((d) => d.enabled).map((d) => d.id)),
  );
  const enabledDrafts = useMemo(
    () => drafts.filter((d) => d.enabled),
    [drafts],
  );
  const modalDrafts = useMemo(
    () => drafts.filter((d) => d.enabled || initialEnabledIds.has(d.id)),
    [drafts, initialEnabledIds],
  );
  const [expandedDraftIds, setExpandedDraftIds] = useState<Set<string>>(
    () => new Set(),
  );
  const unresolvedThreads = threads.filter((t) => !t.isResolved);
  const suggestedSet = new Set(suggestedResolveThreadIds);

  const initialAction: Exclude<PublishReviewAction, 'PENDING'> =
    !canApprove && defaultAction === 'APPROVE' ? 'COMMENT' : defaultAction;
  const [action, setAction] =
    useState<Exclude<PublishReviewAction, 'PENDING'>>(initialAction);
  const [body, setBody] = useState('');
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [resolveIds, setResolveIds] = useState<string[]>(() =>
    unresolvedThreads.filter((t) => suggestedSet.has(t.id)).map((t) => t.id),
  );
  const [ackBlockingApprove, setAckBlockingApprove] = useState(false);
  const [detectedPendingReview, setDetectedPendingReview] =
    useState<ViewerPendingReviewInfo | null>(existingPendingReview);
  const [ackReplacePending, setAckReplacePending] = useState(false);
  const [keepUnpublishedDrafts, setKeepUnpublishedDrafts] = useState(false);
  const [headMismatch, setHeadMismatch] = useState<{
    expectedHeadSha: string;
    currentHeadSha: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [dismissedCjkWarning, setDismissedCjkWarning] = useState(false);
  const [snappingId, setSnappingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmActionRef = useRef<{ disabled: boolean; submit: () => Promise<void> }>({
    disabled: true,
    submit: async () => {},
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        if (!submitting && !refreshing) {
          onClose();
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.key === 'Enter' &&
        !e.isComposing &&
        !e.defaultPrevented
      ) {
        if (!confirmActionRef.current.disabled) {
          e.preventDefault();
          void confirmActionRef.current.submit();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [submitting, refreshing, onClose]);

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

  const unpublishedAiDraftCount = useMemo(
    () => countUnpublishedAiDrafts(drafts),
    [drafts],
  );

  useEffect(() => {
    setKeepUnpublishedDrafts(false);
  }, [mode, prTitle]);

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

  const noteRequired = requiresReviewNote(mode, action, enabledDrafts.length);
  const showNoteInput = noteRequired || noteExpanded || body.trim().length > 0;
  const missingRequiredNote = noteRequired && !body.trim();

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

  const toggleExpandDraft = (id: string) => {
    setExpandedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleToggleDraftEnabled = async (draft: DraftComment) => {
    if (!onUpdateDraft) return;
    setSnappingId(draft.id);
    setError(null);
    try {
      await onUpdateDraft(draft.id, { enabled: !draft.enabled });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnappingId(null);
    }
  };

  const handleRefreshAfterMismatch = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await onRefreshPr?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const confirmDisabled =
    submitting ||
    refreshing ||
    snappingId !== null ||
    Boolean(headMismatch) ||
    missingRequiredNote ||
    (requiresBlockingAck && !ackBlockingApprove) ||
    (requiresPendingReplaceAck && !ackReplacePending);

  const handleConfirm = async () => {
    if (confirmDisabled) return;
    setSubmitting(true);
    setError(null);
    try {
      const draftIds = enabledDrafts.map((d) => d.id);
      const replaceExistingPending = ackReplacePending || undefined;
      const trimmedBody = body.trim();
      if (mode === 'pending') {
        await onConfirmPending(trimmedBody, draftIds, { replaceExistingPending });
      } else {
        await onConfirmPublish({
          action,
          body: trimmedBody,
          draftIds,
          resolveThreadIds: resolveIds,
          replaceExistingPending,
          ...(keepUnpublishedDrafts && unpublishedAiDraftCount > 0
            ? { keepUnpublishedDrafts: true }
            : {}),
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

  confirmActionRef.current = { disabled: confirmDisabled, submit: handleConfirm };

  const cjkWhere =
    cjkInfo.bodyHasCjk && cjkInfo.draftCjkCount > 0
      ? `review body and ${cjkInfo.draftCjkCount} comment(s)`
      : cjkInfo.bodyHasCjk
        ? 'review body'
        : `${cjkInfo.draftCjkCount} comment(s)`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!submitting && !refreshing) {
          onClose();
        }
      }}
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
          <div className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
            {mode === 'pending' ? (
              <>
                <Lock className="h-4 w-4 shrink-0 text-amber-500" />
                <span>Save Private GitHub Pending Review</span>
              </>
            ) : (
              <>
                <Send className="h-4 w-4 shrink-0 text-[var(--rh-accent)]" />
                <span>Publish GitHub Review</span>
              </>
            )}
            {headSha && (
              <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10.5px] font-normal text-[var(--rh-text-secondary)]">
                @{headSha.slice(0, 7)}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={submitting || refreshing}
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3.5 min-h-0 flex-1 space-y-3.5 overflow-y-auto pr-1 text-xs">
          <div className="text-[var(--rh-muted)]">
            Target PR: <strong className="text-[var(--rh-text)]">{prTitle}</strong>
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
              {onRefreshPr && (
                <div className="pl-5">
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleRefreshAfterMismatch()}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-[var(--rh-bg)] px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                    Refresh PR
                  </button>
                </div>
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
            !detectedPendingReview && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Saves a private <code>PENDING</code> review on GitHub with{' '}
                  <strong className="tabular-nums">{enabledDrafts.length}</strong> inline comment(s). Not visible to the PR author until you submit on GitHub.
                </span>
              </div>
            )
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
                        {opt === 'APPROVE'
                          ? 'Approve'
                          : opt === 'REQUEST_CHANGES'
                            ? 'Request Changes'
                            : 'Comment'}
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
              <div className="text-[11px] font-medium tabular-nums text-[var(--rh-text-secondary)]">
                {modalDrafts.length > 0 && enabledDrafts.length !== modalDrafts.length
                  ? `Inline Comments (${enabledDrafts.length}/${modalDrafts.length})`
                  : `Inline Comments (${enabledDrafts.length})`}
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
                  Snap nearby lines (±{MAX_SNAP_DISTANCE}) or confirm to automatically include them in the review body.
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

            <div className="max-h-48 divide-y divide-[var(--rh-border)] overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)]">
              {modalDrafts.length === 0 ? (
                <div className="p-2.5 text-[var(--rh-muted)]">
                  No inline comments selected.
                </div>
              ) : (
                modalDrafts.map((d) => {
                  const placement = d.enabled ? placements.get(d.id) : undefined;
                  const isOut = placement?.inHunk === false;
                  const isSuggestion = hasSuggestionBlock(d.body);
                  const willDegradeSuggestion =
                    isSuggestion &&
                    (isOut || d.side === 'LEFT' || Boolean(placement?.rangeInvalid));
                  const lineSuffix =
                    typeof d.startLine === 'number' && d.startLine < d.line
                      ? `${d.startLine}-${d.line}`
                      : `${d.line}`;
                  const canSnap =
                    isOut && placement?.nearestLine !== undefined && Boolean(onUpdateDraft);
                  const isExpanded = expandedDraftIds.has(d.id);
                  const snapPreview = placement?.nearestLineContent?.trim()
                    ? `L${placement.nearestLine}: ${placement.nearestLineContent.trim()}`
                    : `Snap to line ${placement?.nearestLine}`;
                  return (
                    <div
                      key={d.id}
                      className={`flex items-start gap-2 px-2.5 py-2 transition-opacity ${
                        isOut ? 'bg-rose-500/8' : ''
                      } ${!d.enabled ? 'opacity-55' : ''}`}
                    >
                      {onUpdateDraft && (
                        <input
                          type="checkbox"
                          checked={d.enabled}
                          disabled={snappingId !== null}
                          onChange={() => void handleToggleDraftEnabled(d)}
                          aria-label={`Include comment at ${d.file}:${d.line}`}
                          className="mt-0.5 shrink-0 cursor-pointer accent-[var(--rh-accent)]"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => toggleExpandDraft(d.id)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                      >
                        {isExpanded ? (
                          <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                        ) : (
                          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              title={`${d.file}:${lineSuffix}`}
                              className={`font-mono text-[11px] tabular-nums ${
                                isExpanded
                                  ? 'min-w-0 break-all'
                                  : 'max-w-[60%] shrink-0 truncate'
                              } ${
                                isOut
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-[var(--rh-accent)]'
                              }`}
                            >
                              {d.file}:{lineSuffix}
                            </span>
                            {isSuggestion && (
                              <span
                                title={
                                  willDegradeSuggestion
                                    ? 'Will publish as a plain code block instead of a commit suggestion'
                                    : 'Contains a GitHub commit suggestion block'
                                }
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                  willDegradeSuggestion
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {willDegradeSuggestion
                                  ? 'Suggestion → code block'
                                  : 'Suggestion'}
                              </span>
                            )}
                            {isOut && (
                              <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700 dark:text-rose-300">
                                {placement?.reason === 'file_not_in_diff'
                                  ? 'File not in diff'
                                  : 'Outside hunk → body'}
                              </span>
                            )}
                            {!isExpanded && (
                              <span className="min-w-0 flex-1 truncate text-[var(--rh-text-secondary)]">
                                {d.body}
                              </span>
                            )}
                          </div>
                          {isExpanded && (
                            <div className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-[var(--rh-text-secondary)]">
                              {d.body}
                            </div>
                          )}
                        </div>
                      </button>
                      {canSnap && (
                        <button
                          type="button"
                          disabled={snappingId !== null}
                          title={snapPreview}
                          onClick={() => void handleSnapDraft(d)}
                          className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-200"
                        >
                          Snap → L{placement.nearestLine}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {mode === 'publish' && unpublishedAiDraftCount > 0 && (
              <label
                title="Keep unchecked AI drafts in local SQLite for a later pass instead of dropping them as rejected."
                className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--rh-text-secondary)]"
              >
                <input
                  type="checkbox"
                  checked={keepUnpublishedDrafts}
                  onChange={(e) => setKeepUnpublishedDrafts(e.target.checked)}
                  className="shrink-0 cursor-pointer accent-[var(--rh-accent)]"
                />
                <span>
                  Keep{' '}
                  <span className="tabular-nums">{unpublishedAiDraftCount}</span>{' '}
                  unchecked AI draft(s) locally
                </span>
              </label>
            )}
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

          {!showNoteInput ? (
            <div>
              <button
                type="button"
                onClick={() => setNoteExpanded(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-bg)]/50 px-3 py-2 text-[11px] font-medium text-[var(--rh-muted)] transition hover:border-[var(--rh-accent-border)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add overall note (optional)</span>
              </button>
            </div>
          ) : (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-[var(--rh-text-secondary)]">
                  Review Note{' '}
                  <span className="font-normal text-[var(--rh-muted)]">
                    {noteRequired
                      ? '(required without inline comments)'
                      : '(optional)'}
                  </span>
                </label>
                {body.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBody('');
                      if (!noteRequired) setNoteExpanded(false);
                    }}
                    className="text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
                  >
                    Clear
                  </button>
                ) : (
                  !noteRequired && (
                    <button
                      type="button"
                      onClick={() => {
                        setBody('');
                        setNoteExpanded(false);
                      }}
                      className="text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
                    >
                      Hide
                    </button>
                  )
                )}
              </div>
              <textarea
                value={body}
                onChange={(e) => {
                  setNoteExpanded(true);
                  setBody(e.target.value);
                }}
                rows={noteRequired ? 3 : 2}
                autoFocus={noteExpanded && !noteRequired}
                placeholder={
                  noteRequired
                    ? 'Write a review note (required without inline comments)...'
                    : mode === 'publish' && action === 'APPROVE'
                      ? 'Optional approval note...'
                      : 'Optional overall note...'
                }
                className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2.5 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
              />
            </div>
          )}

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

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
        </div>

        <div className="mt-4 flex shrink-0 justify-end gap-2 border-t border-[var(--rh-border)] pt-3.5">
          <button
            type="button"
            disabled={submitting || refreshing}
            onClick={onClose}
            className="rounded-md border border-[var(--rh-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={confirmDisabled}
            title={
              missingRequiredNote
                ? 'Add a review note or select an inline comment to publish'
                : 'Submit (⌘Enter / Ctrl+Enter)'
            }
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition active:translate-y-[0.5px] disabled:opacity-40 ${
              mode === 'publish' && action === 'APPROVE'
                ? 'bg-[var(--rh-btn-publish-bg)] text-[var(--rh-btn-publish-text)] hover:bg-[var(--rh-btn-publish-hover)]'
                : mode === 'publish' && action === 'REQUEST_CHANGES'
                  ? 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500'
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
