import type { ReviewCapabilities, ReviewVerdict } from '@review-hub/shared';
import { CheckCircle2, Copy, Lock, Send } from 'lucide-react';
import React from 'react';

interface PrivateStickyBarProps {
  variant?: 'footer' | 'inline';
  containerClassName?: string;
  className?: string;
  enabledCount: number;
  totalCount: number;
  verdict: ReviewVerdict | null;
  capabilities?: ReviewCapabilities;
  unresolvedThreadCount?: number;
  includeThreadsInFixPrompt?: boolean;
  onToggleIncludeThreadsInFixPrompt?: (include: boolean) => void;
  onSavePending: () => void;
  onPublish: () => void;
  onCopyFixPrompt: () => void;
}

const DEFAULT_CAPABILITIES: ReviewCapabilities = {
  canPublishToForge: true,
  canResolveThreads: true,
  canRefreshDiff: false,
  canApprove: true,
  defaultPerspective: 'peer',
};

export const PrivateStickyBar: React.FC<PrivateStickyBarProps> = ({
  variant = 'footer',
  containerClassName,
  className,
  enabledCount,
  totalCount,
  verdict,
  capabilities = DEFAULT_CAPABILITIES,
  unresolvedThreadCount = 0,
  includeThreadsInFixPrompt = true,
  onToggleIncludeThreadsInFixPrompt,
  onSavePending,
  onPublish,
  onCopyFixPrompt,
}) => {
  const isLocal = !capabilities.canPublishToForge;
  const isSelfReview = capabilities.defaultPerspective === 'self';
  const canCopyFixPrompt =
    enabledCount > 0 ||
    (isSelfReview && includeThreadsInFixPrompt && unresolvedThreadCount > 0);
  const isLgtmApprove =
    enabledCount === 0 && verdict === 'LGTM' && capabilities.canApprove;
  const isInline = variant === 'inline';
  const btnHeightClass = isInline ? 'h-[34px] px-3' : 'py-1 px-2.5';

  const statusLabel = isLocal
    ? `${enabledCount}/${totalCount} findings · read-only local review`
    : isSelfReview && unresolvedThreadCount > 0
      ? `${enabledCount}/${totalCount} local drafts · ${unresolvedThreadCount} open GH thread${unresolvedThreadCount === 1 ? '' : 's'}`
      : totalCount > 0
        ? `${enabledCount}/${totalCount} local drafts · private until published`
        : '0 local drafts · private until published';

  const compactStatusLabel = isLocal
    ? `${enabledCount}/${totalCount} findings`
    : isSelfReview && unresolvedThreadCount > 0
      ? `${enabledCount}/${totalCount} · ${unresolvedThreadCount} GH`
      : `${enabledCount}/${totalCount} drafts`;

  const actionButtons = (
    <div className="flex shrink-0 items-center gap-2">
      {isLocal ? (
        <button
          type="button"
          disabled={enabledCount === 0}
          onClick={onCopyFixPrompt}
          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--rh-btn-primary-bg)] text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:opacity-40 ${btnHeightClass}`}
        >
          <Copy className="h-3 w-3" />
          Copy Fix Prompt
        </button>
      ) : (
        <>
          {isSelfReview && (
            <>
              {unresolvedThreadCount > 0 && onToggleIncludeThreadsInFixPrompt && (
                <label
                  title="Include unresolved GitHub reviewer threads in copied Fix Prompt"
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border text-[11px] font-medium tabular-nums transition ${
                    isInline ? 'h-[34px] px-2.5' : 'px-2 py-1'
                  } ${
                    includeThreadsInFixPrompt
                      ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                      : 'border-[var(--rh-border)] bg-[var(--rh-surface)] text-[var(--rh-muted)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={includeThreadsInFixPrompt}
                    onChange={(e) =>
                      onToggleIncludeThreadsInFixPrompt(e.target.checked)
                    }
                    className="h-3 w-3 accent-[var(--rh-accent)]"
                  />
                  <span>
                    +{unresolvedThreadCount} GH thread
                    {unresolvedThreadCount === 1 ? '' : 's'}
                  </span>
                </label>
              )}
              <button
                type="button"
                disabled={!canCopyFixPrompt}
                onClick={onCopyFixPrompt}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] text-xs font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)] active:translate-y-[0.5px] disabled:opacity-40 ${btnHeightClass}`}
              >
                <Copy className="h-3 w-3" />
                Copy Fix Prompt
              </button>
            </>
          )}
          {enabledCount > 0 && (
            <button
              type="button"
              onClick={onSavePending}
              className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] text-xs font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)] active:translate-y-[0.5px] ${btnHeightClass}`}
            >
              Save Pending Review
            </button>
          )}
          <button
            type="button"
            onClick={onPublish}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--rh-btn-publish-bg)] text-xs font-medium text-[var(--rh-btn-publish-text)] transition hover:bg-[var(--rh-btn-publish-hover)] active:translate-y-[0.5px] ${btnHeightClass}`}
          >
            {isLgtmApprove ? (
              <>
                <CheckCircle2 className={isInline ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
                Approve PR
              </>
            ) : (
              <>
                <Send className="h-3 w-3" />
                Publish Review
              </>
            )}
          </button>
        </>
      )}
    </div>
  );

  if (isInline) {
    return (
      <div className={className ?? 'flex shrink-0 items-center gap-2'}>
        <span
          title={statusLabel}
          className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 font-mono text-[11px] tabular-nums text-[var(--rh-muted)]"
        >
          <Lock className="h-3 w-3 shrink-0 text-amber-500" />
          <span>{compactStatusLabel}</span>
        </span>
        {actionButtons}
      </div>
    );
  }

  return (
    <footer
      className={`h-10 shrink-0 border-t border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 @[1100px]:px-6 ${className ?? ''}`}
    >
      <div
        className={`flex h-full items-center justify-between gap-3 ${containerClassName ?? 'w-full'}`}
      >
        <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--rh-muted)]">
          <Lock className="h-3 w-3 shrink-0 text-amber-500" />
          <span className="truncate font-mono text-[11px] tabular-nums">
            {statusLabel}
          </span>
        </div>

        {actionButtons}
      </div>
    </footer>
  );
};
