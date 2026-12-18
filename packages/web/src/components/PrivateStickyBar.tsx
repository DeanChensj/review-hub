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
    <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-1.5">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--rh-muted)]">
        <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        <span className="truncate font-mono">
          {totalCount > 0
            ? `${enabledCount}/${totalCount} local drafts`
            : '0 local drafts'}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onSavePending}
          className="rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-3 py-1 text-xs font-medium text-[var(--rh-text)] hover:border-[var(--rh-accent)]"
        >
          Save Pending
        </button>
        <button
          type="button"
          onClick={onPublish}
          className="inline-flex items-center gap-1.5 rounded bg-[var(--rh-accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90"
        >
          <Send className="h-3 w-3" />
          Publish
        </button>
      </div>
    </footer>
  );
};
