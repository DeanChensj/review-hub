import type { InboxScope } from '@review-hub/shared';
import { X } from 'lucide-react';
import React from 'react';
import type { InboxGroupBy, InboxSortBy } from '../../lib/inbox-view.js';

const SCOPE_LABELS: Record<InboxScope, string> = {
  all: 'All',
  requested: 'Requested',
  my_repos: 'My Repos',
  authored: 'My PRs',
};

const SORT_LABELS: Record<InboxSortBy, string> = {
  updated: 'Updated',
  priority: 'Priority',
  smallest: 'Smallest',
  largest: 'Largest',
};

interface WatchedReposPanelProps {
  watchedRepos: string[];
  hasCustomView: boolean;
  scope: InboxScope;
  effectiveRepoFilter: string | null;
  repoLabelBySlug: Map<string, string>;
  hideDrafts: boolean;
  sortBy: InboxSortBy;
  groupBy: InboxGroupBy;
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  onResetScope: () => void;
  onClearRepoFilter: () => void;
  onClearHideDrafts: () => void;
  onResetSort: () => void;
  onResetGroup: () => void;
}

export const WatchedReposPanel: React.FC<WatchedReposPanelProps> = ({
  watchedRepos,
  hasCustomView,
  scope,
  effectiveRepoFilter,
  repoLabelBySlug,
  hideDrafts,
  sortBy,
  groupBy,
  onRemoveWatchedRepo,
  onResetScope,
  onClearRepoFilter,
  onClearHideDrafts,
  onResetSort,
  onResetGroup,
}) => {
  if (watchedRepos.length === 0 && !hasCustomView) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1 pt-0.5">
      {watchedRepos.map((slug) => (
        <span
          key={slug}
          className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]"
        >
          <span className="max-w-[160px] truncate" title={`Watching ${slug}`}>
            {slug}
          </span>
          <button
            type="button"
            onClick={() => void onRemoveWatchedRepo(slug)}
            aria-label={`Unwatch ${slug}`}
            title={`Stop watching ${slug}`}
            className="rounded text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
      {scope !== 'all' && (
        <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
          <span>Scope: {SCOPE_LABELS[scope]}</span>
          <button
            type="button"
            onClick={onResetScope}
            aria-label="Reset scope to All"
            className="rounded hover:opacity-75"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {effectiveRepoFilter && (
        <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
          <span className="max-w-[150px] truncate" title={effectiveRepoFilter}>
            repo:{' '}
            {repoLabelBySlug.get(effectiveRepoFilter.toLowerCase()) ??
              effectiveRepoFilter}
          </span>
          <button
            type="button"
            onClick={onClearRepoFilter}
            aria-label="Clear repository filter"
            className="rounded hover:opacity-75"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {hideDrafts && (
        <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
          <span>No drafts</span>
          <button
            type="button"
            onClick={onClearHideDrafts}
            aria-label="Show draft PRs"
            className="rounded hover:opacity-75"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {sortBy !== 'updated' && (
        <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
          <span>Sort: {SORT_LABELS[sortBy]}</span>
          <button
            type="button"
            onClick={onResetSort}
            aria-label="Reset sort to Updated"
            className="rounded hover:opacity-75"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {groupBy !== 'repo' && (
        <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
          <span>Group: {groupBy === 'status' ? 'Status' : 'Flat'}</span>
          <button
            type="button"
            onClick={onResetGroup}
            aria-label="Reset grouping to Repo"
            className="rounded hover:opacity-75"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
    </div>
  );
};
