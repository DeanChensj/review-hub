import type { ReviewCapabilities, ReviewVerdict } from '@review-hub/shared';
import { CheckCircle2, Copy, Lock, Send } from 'lucide-react';
import React from 'react';

interface PrivateStickyBarProps {
  enabledCount: number;
  totalCount: number;
  verdict: ReviewVerdict | null;
  capabilities?: ReviewCapabilities;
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
  enabledCount,
  totalCount,
  verdict,
  capabilities = DEFAULT_CAPABILITIES,
  onSavePending,
  onPublish,
  onCopyFixPrompt,
}) => {
  const isLocal = !capabilities.canPublishToForge;
  const isSelfReview = capabilities.defaultPerspective === 'self';
  const isLgtmApprove =
    enabledCount === 0 && verdict === 'LGTM' && capabilities.canApprove;

  return (
    <footer className="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-[var(--rh-border)] bg-[var(--rh-surface)] px-3.5">
      <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--rh-muted)]">
        <Lock className="h-3 w-3 shrink-0 text-amber-500" />
        <span className="truncate font-mono text-[11px] tabular-nums">
          {isLocal
            ? `${enabledCount}/${totalCount} findings · read-only local review`
            : totalCount > 0
              ? `${enabledCount}/${totalCount} local drafts · private until published`
              : '0 local drafts · private until published'}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {isLocal ? (
          <button
            type="button"
            disabled={enabledCount === 0}
            onClick={onCopyFixPrompt}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:opacity-40"
          >
            <Copy className="h-3 w-3" />
            Copy Fix Prompt
          </button>
        ) : (
          <>
            {isSelfReview && (
              <button
                type="button"
                disabled={enabledCount === 0}
                onClick={onCopyFixPrompt}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-xs font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)] active:translate-y-[0.5px] disabled:opacity-40"
              >
                <Copy className="h-3 w-3" />
                Copy Fix Prompt
              </button>
            )}
            {enabledCount > 0 && (
              <button
                type="button"
                onClick={onSavePending}
                className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-xs font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)] active:translate-y-[0.5px]"
              >
                Save Pending Review
              </button>
            )}
            <button
              type="button"
              onClick={onPublish}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rh-btn-publish-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-publish-text)] transition hover:bg-[var(--rh-btn-publish-hover)] active:translate-y-[0.5px]"
            >
              {isLgtmApprove ? (
                <>
                  <CheckCircle2 className="h-3 w-3" />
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
    </footer>
  );
};
