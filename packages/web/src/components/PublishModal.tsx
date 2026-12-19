import type {
  DraftComment,
  PublishReviewAction,
  ReviewThread,
} from '@review-hub/shared';
import { AlertTriangle, CheckCircle2, Lock, Send, X } from 'lucide-react';
import React, { useState } from 'react';

interface PublishModalProps {
  mode: 'pending' | 'publish';
  prTitle: string;
  drafts: DraftComment[];
  threads: ReviewThread[];
  suggestedResolveThreadIds?: string[];
  defaultBody?: string;
  canApprove?: boolean;
  defaultAction?: Exclude<PublishReviewAction, 'PENDING'>;
  onConfirmPending: (body: string, draftIds: string[]) => Promise<void>;
  onConfirmPublish: (input: {
    action: Exclude<PublishReviewAction, 'PENDING'>;
    body: string;
    draftIds: string[];
    resolveThreadIds: string[];
  }) => Promise<void>;
  onClose: () => void;
}

export const PublishModal: React.FC<PublishModalProps> = ({
  mode,
  prTitle,
  drafts,
  threads,
  suggestedResolveThreadIds = [],
  defaultBody = '',
  canApprove = true,
  defaultAction = 'COMMENT',
  onConfirmPending,
  onConfirmPublish,
  onClose,
}) => {
  const enabledDrafts = drafts.filter((d) => d.enabled);
  const unresolvedThreads = threads.filter((t) => !t.isResolved);
  const suggestedSet = new Set(suggestedResolveThreadIds);

  const [action, setAction] = useState<Exclude<PublishReviewAction, 'PENDING'>>(
    !canApprove && defaultAction === 'APPROVE' ? 'COMMENT' : defaultAction,
  );
  const [body, setBody] = useState(defaultBody);
  const [resolveIds, setResolveIds] = useState<string[]>(() =>
    unresolvedThreads.filter((t) => suggestedSet.has(t.id)).map((t) => t.id),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleThread = (id: string) => {
    setResolveIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const draftIds = enabledDrafts.map((d) => d.id);
      if (mode === 'pending') {
        await onConfirmPending(body, draftIds);
      } else {
        await onConfirmPublish({
          action,
          body,
          draftIds,
          resolveThreadIds: resolveIds,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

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
        className="rh-popover-in w-full max-w-lg rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-5 shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--rh-border)] pb-3">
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

        <div className="mt-3.5 space-y-3.5 text-xs">
          <div className="text-[var(--rh-muted)]">
            Target PR: <strong className="text-[var(--rh-text)]">{prTitle}</strong>
          </div>

          {mode === 'pending' ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Creates or replaces your private <code>PENDING</code> review on GitHub with{' '}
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
                          if (!disabled) setAction(opt);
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

          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-[var(--rh-text-secondary)]">
              Review Summary Body
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              placeholder="Optional summary comment..."
              className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2.5 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
            />
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-medium tabular-nums text-[var(--rh-text-secondary)]">
              Enabled Inline Comments ({enabledDrafts.length})
            </div>
            <div className="max-h-32 divide-y divide-[var(--rh-border)] overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)]">
              {enabledDrafts.length === 0 ? (
                <div className="p-2.5 text-[var(--rh-muted)]">
                  No inline comments selected.
                </div>
              ) : (
                enabledDrafts.map((d) => (
                  <div key={d.id} className="flex items-center gap-2 px-2.5 py-1.5">
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--rh-accent)]">
                      {d.file}:{d.line}
                    </span>
                    <span className="truncate text-[var(--rh-text-secondary)]">{d.body}</span>
                  </div>
                ))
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

        <div className="mt-4 flex justify-end gap-2 border-t border-[var(--rh-border)] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--rh-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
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
