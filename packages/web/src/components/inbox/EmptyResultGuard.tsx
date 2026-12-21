import type { InboxScope } from '@review-hub/shared';
import { FilterX, Inbox, RefreshCw } from 'lucide-react';
import React from 'react';
import { describeEmptyInboxState } from '../../lib/empty-guard.js';
import type { PrSizeTier } from '../../lib/format-meta.js';
import type {
  InboxAiVerdictFilter,
  InboxStatusFilter,
} from '../../lib/inbox-view.js';

interface EmptyResultGuardProps {
  loading: boolean;
  totalPrCount: number;
  scope: InboxScope;
  search: string;
  statusFilter: InboxStatusFilter;
  repoFilter: string | null;
  hideDrafts: boolean;
  hideBots?: boolean;
  sizeFilter: PrSizeTier | null;
  aiVerdictFilter: InboxAiVerdictFilter | null;
  compact?: boolean;
  onResetAllFilters: () => void;
  onSwitchToAllScope?: () => void;
  onRefresh?: () => void;
}

export const EmptyResultGuard: React.FC<EmptyResultGuardProps> = ({
  loading,
  totalPrCount,
  scope,
  search,
  statusFilter,
  repoFilter,
  hideDrafts,
  hideBots = false,
  sizeFilter,
  aiVerdictFilter,
  compact = false,
  onResetAllFilters,
  onSwitchToAllScope,
  onRefresh,
}) => {
  const guidance = describeEmptyInboxState({
    loading,
    totalPrCount,
    scope,
    search,
    statusFilter,
    repoFilter,
    hideDrafts,
    hideBots,
    sizeFilter,
    aiVerdictFilter,
  });

  if (guidance.kind === 'loading') {
    return (
      <div className="p-5 text-center text-xs text-[var(--rh-muted)]">
        {guidance.title}
      </div>
    );
  }

  if (compact) {
    if (
      !guidance.canResetFilters &&
      !(guidance.canSwitchToAll && onSwitchToAllScope)
    ) {
      return null;
    }
    return (
      <div className="space-y-2 p-3 text-center text-[11px] text-[var(--rh-muted)]">
        <p className="font-medium text-[var(--rh-text-secondary)]">
          {guidance.title}
        </p>
        {guidance.description && <p>{guidance.description}</p>}
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {guidance.canResetFilters && (
            <button
              type="button"
              onClick={onResetAllFilters}
              className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
            >
              Reset PR filters
            </button>
          )}
          {guidance.canSwitchToAll && onSwitchToAllScope && (
            <button
              type="button"
              onClick={onSwitchToAllScope}
              className="rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-accent)] transition hover:opacity-90"
            >
              Switch to All
            </button>
          )}
        </div>
      </div>
    );
  }

  const Icon = guidance.kind === 'filtered_out' ? FilterX : Inbox;

  return (
    <div className="flex flex-col items-center gap-2.5 px-5 py-8 text-center">
      <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)] text-[var(--rh-muted)]">
        <Icon className="h-4 w-4" />
      </div>
      <div className="space-y-1">
        <p className="text-xs font-semibold text-[var(--rh-text)]">
          {guidance.title}
        </p>
        {guidance.description && (
          <p className="text-[11px] leading-relaxed text-[var(--rh-muted)]">
            {guidance.description}
          </p>
        )}
      </div>
      {guidance.kind === 'filtered_out' && guidance.activeFilters.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1">
          {guidance.activeFilters.map((label) => (
            <span
              key={label}
              className="max-w-[200px] truncate rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-text-secondary)]"
              title={label}
            >
              {label}
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
        {guidance.canResetFilters && (
          <button
            type="button"
            onClick={onResetAllFilters}
            className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
          >
            Reset filters
          </button>
        )}
        {guidance.canSwitchToAll && onSwitchToAllScope && (
          <button
            type="button"
            onClick={onSwitchToAllScope}
            className="rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-accent)] transition hover:opacity-90"
          >
            Switch to All
          </button>
        )}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Refresh</span>
          </button>
        )}
      </div>
    </div>
  );
};
