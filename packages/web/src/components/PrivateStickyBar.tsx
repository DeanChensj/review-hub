import { Lock, Send } from 'lucide-react';
import React from 'react';

interface PrivateStickyBarProps {
  enabledCount: number;
  totalCount: number;
  onSavePending: () => void;
  onPublish: () => void;
}

export const PrivateStickyBar: React.FC<PrivateStickyBarProps> = ({
  enabledCount,
  totalCount,
  onSavePending,
  onPublish,
}) => {
  return (
    <footer className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-[var(--rh-border)] bg-[var(--rh-surface)] px-4">
      <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--rh-muted)]">
        <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        <span className="truncate font-mono text-[11px] tabular-nums">
          {totalCount > 0
            ? `${enabledCount}/${totalCount} local drafts · private until published`
            : '0 local drafts · private until published'}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onSavePending}
          className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-3 py-1 text-xs font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)] active:translate-y-[0.5px]"
        >
          Save Pending Review
        </button>
        <button
          type="button"
          onClick={onPublish}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rh-btn-publish-bg)] px-3 py-1 text-xs font-medium text-[var(--rh-btn-publish-text)] transition hover:bg-[var(--rh-btn-publish-hover)] active:translate-y-[0.5px]"
        >
          <Send className="h-3 w-3" />
          Publish Review
        </button>
      </div>
    </footer>
  );
};
