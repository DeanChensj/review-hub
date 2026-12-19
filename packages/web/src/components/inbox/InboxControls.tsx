import type { InboxScope } from '@review-hub/shared';
import {
  Check,
  ChevronDown,
  Play,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { InboxPullRequest } from '../../lib/api.js';
import type {
  InboxGroupBy,
  InboxRepoOption,
  InboxSortBy,
  InboxStatusFilter,
} from '../../lib/inbox-view.js';
import { WatchedReposPanel } from './WatchedReposPanel.js';

const SCOPE_OPTIONS: Array<{ value: InboxScope; label: string }> = [
  { value: 'all', label: 'Scope: All' },
  { value: 'requested', label: 'Requested' },
  { value: 'my_repos', label: 'My Repos' },
  { value: 'authored', label: 'My PRs' },
];

const GROUP_OPTIONS: Array<{ value: InboxGroupBy; label: string }> = [
  { value: 'repo', label: 'Repo' },
  { value: 'status', label: 'Status' },
  { value: 'none', label: 'None' },
];

const SORT_OPTIONS: Array<{ value: InboxSortBy; label: string }> = [
  { value: 'updated', label: 'Updated' },
  { value: 'priority', label: 'Priority' },
  { value: 'smallest', label: 'Smallest' },
  { value: 'largest', label: 'Largest' },
];

interface InboxControlsProps {
  totalPrCount: number;
  search: string;
  onChangeSearch: (v: string) => void;
  searchRefKind: 'pr' | 'repo' | 'local' | null;
  searchAlreadyWatched: boolean;
  filteredCount: number;
  resolvingRef: boolean;
  openBoxVisible: boolean;
  refError: string | null;
  onSubmitSearchRef: () => void;
  scope: InboxScope;
  onChangeScope: (scope: InboxScope) => void;
  filter: InboxStatusFilter;
  onChangeFilter: (f: InboxStatusFilter) => void;
  availableFilters: InboxStatusFilter[];
  filterCounts: Record<InboxStatusFilter, number>;
  groupBy: InboxGroupBy;
  onChangeGroupBy: (g: InboxGroupBy) => void;
  sortBy: InboxSortBy;
  onChangeSortBy: (s: InboxSortBy) => void;
  repoOptions: InboxRepoOption[];
  effectiveRepoFilter: string | null;
  repoLabelBySlug: Map<string, string>;
  onChangeRepoFilter: (slug: string | null) => void;
  hideDrafts: boolean;
  onChangeHideDrafts: (hide: boolean) => void;
  draftCount: number;
  hasCustomView: boolean;
  onResetView: () => void;
  watchedRepos: string[];
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  unreviewedFilteredCount: number;
  unreviewedTop: InboxPullRequest[];
  topN: number;
  onChangeTopN: (n: number) => void;
  batchRunning: boolean;
  onBatchReviewTopN: (prs: InboxPullRequest[]) => Promise<void>;
}

export const InboxControls: React.FC<InboxControlsProps> = ({
  totalPrCount,
  search,
  onChangeSearch,
  searchRefKind,
  searchAlreadyWatched,
  filteredCount,
  resolvingRef,
  openBoxVisible,
  refError,
  onSubmitSearchRef,
  scope,
  onChangeScope,
  filter,
  onChangeFilter,
  availableFilters,
  filterCounts,
  groupBy,
  onChangeGroupBy,
  sortBy,
  onChangeSortBy,
  repoOptions,
  effectiveRepoFilter,
  repoLabelBySlug,
  onChangeRepoFilter,
  hideDrafts,
  onChangeHideDrafts,
  draftCount,
  hasCustomView,
  onResetView,
  watchedRepos,
  onRemoveWatchedRepo,
  unreviewedFilteredCount,
  unreviewedTop,
  topN,
  onChangeTopN,
  batchRunning,
  onBatchReviewTopN,
}) => {
  const [openDropdown, setOpenDropdown] = useState<
    'scope' | 'status' | 'view' | null
  >(null);
  const dropdownBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openDropdown) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        dropdownBarRef.current &&
        e.target instanceof Node &&
        !dropdownBarRef.current.contains(e.target)
      ) {
        setOpenDropdown(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDropdown(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openDropdown]);

  const activeScopeLabel =
    SCOPE_OPTIONS.find((opt) => opt.value === scope)?.label ?? 'Scope: All';
  const activeFilterLabel =
    filter === 'Starred'
      ? `★ Deep Dive (${filterCounts[filter]})`
      : `${filter} (${filterCounts[filter]})`;

  return (
    <div className="space-y-2 border-b border-[var(--rh-border)] p-2.5">
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--rh-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => onChangeSearch(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                (searchRefKind === 'pr' ||
                  searchRefKind === 'local' ||
                  (searchRefKind === 'repo' &&
                    !searchAlreadyWatched &&
                    filteredCount === 0))
              ) {
                e.preventDefault();
                onSubmitSearchRef();
              }
            }}
            placeholder="Filter, PR URL, owner/repo, or path..."
            className={`w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] py-1 pl-8 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] transition focus:border-[var(--rh-accent)] focus:bg-[var(--rh-surface)] ${
              search ? 'pr-7' : 'pr-2.5'
            }`}
          />
          {search && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {(searchRefKind === 'pr' ||
          searchRefKind === 'local' ||
          (searchRefKind === 'repo' && !searchAlreadyWatched)) && (
          <button
            type="button"
            disabled={resolvingRef}
            onClick={onSubmitSearchRef}
            className="shrink-0 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
          >
            {searchRefKind === 'repo'
              ? 'Watch'
              : searchRefKind === 'local'
                ? 'Add'
                : 'Open'}
          </button>
        )}
      </div>
      {!openBoxVisible && refError && (
        <p className="truncate text-[11px] text-rose-500">{refError}</p>
      )}

      <div ref={dropdownBarRef} className="relative flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() =>
              setOpenDropdown((cur) => (cur === 'scope' ? null : 'scope'))
            }
            aria-label="Inbox repository scope"
            aria-haspopup="listbox"
            aria-expanded={openDropdown === 'scope'}
            className={`flex w-full items-center justify-between gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              openDropdown === 'scope'
                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-surface)] text-[var(--rh-text)]'
                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
            }`}
          >
            <span className="truncate">{activeScopeLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
          </button>
          {openDropdown === 'scope' && (
            <div
              role="listbox"
              aria-label="Inbox repository scope"
              className="rh-popover-in absolute left-0 top-full z-30 mt-1 w-40 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
            >
              {SCOPE_OPTIONS.map((opt) => {
                const active = scope === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChangeScope(opt.value);
                      setOpenDropdown(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] transition ${
                      active
                        ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                        : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="h-3 w-3 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() =>
              setOpenDropdown((cur) => (cur === 'status' ? null : 'status'))
            }
            aria-label="Filter PRs by review status"
            aria-haspopup="listbox"
            aria-expanded={openDropdown === 'status'}
            className={`flex w-full items-center justify-between gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              openDropdown === 'status'
                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-surface)] text-[var(--rh-text)]'
                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
            }`}
          >
            <span className="truncate tabular-nums">{activeFilterLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
          </button>
          {openDropdown === 'status' && (
            <div
              role="listbox"
              aria-label="Filter PRs by review status"
              className="rh-popover-in absolute right-0 top-full z-30 mt-1 w-48 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
            >
              {availableFilters.map((f) => {
                const active = filter === f;
                return (
                  <button
                    key={f}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChangeFilter(f);
                      setOpenDropdown(null);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11px] transition ${
                      active
                        ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                        : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <span className="truncate">
                      {f === 'Starred' ? '★ Deep Dive' : f}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                      <span>{filterCounts[f]}</span>
                      {active && (
                        <Check className="h-3 w-3 shrink-0 text-[var(--rh-accent)]" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            setOpenDropdown((cur) => (cur === 'view' ? null : 'view'))
          }
          aria-label="Sort, filter, and group options"
          aria-expanded={openDropdown === 'view'}
          title="Sort, filter, and group options"
          className={`relative inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border transition ${
            openDropdown === 'view' || hasCustomView
              ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
              : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {hasCustomView && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--rh-accent)]"
            />
          )}
        </button>

        {openDropdown === 'view' && (
          <div className="rh-popover-in absolute right-0 top-full z-30 mt-1.5 w-60 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Group by
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
                  {GROUP_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeGroupBy(opt.value)}
                      className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                        groupBy === opt.value
                          ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
                          : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Sort by
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeSortBy(opt.value)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                        sortBy === opt.value
                          ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                          : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {repoOptions.length > 1 && (
                <div>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Repository
                  </div>
                  <div className="max-h-32 space-y-0.5 overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-1">
                    <button
                      type="button"
                      onClick={() => onChangeRepoFilter(null)}
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                        effectiveRepoFilter === null
                          ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                          : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)]'
                      }`}
                    >
                      <span>All repos</span>
                      <span className="font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                        {totalPrCount}
                      </span>
                    </button>
                    {repoOptions.map((opt) => {
                      const active =
                        effectiveRepoFilter?.toLowerCase() ===
                        opt.slug.toLowerCase();
                      return (
                        <button
                          key={opt.slug}
                          type="button"
                          onClick={() => onChangeRepoFilter(opt.slug)}
                          className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] transition ${
                            active
                              ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                              : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)]'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                            {opt.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-center justify-between gap-2 pt-0.5 text-[11px] text-[var(--rh-text-secondary)]">
                <span>
                  Hide draft PRs
                  {draftCount > 0 ? (
                    <span className="ml-1 font-mono tabular-nums text-[var(--rh-muted)]">
                      ({draftCount})
                    </span>
                  ) : null}
                </span>
                <input
                  type="checkbox"
                  checked={hideDrafts}
                  onChange={(e) => onChangeHideDrafts(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                />
              </label>

              {hasCustomView && (
                <button
                  type="button"
                  onClick={onResetView}
                  className="w-full rounded-md border border-[var(--rh-border)] py-1 text-[11px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  Reset view
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <WatchedReposPanel
        watchedRepos={watchedRepos}
        hasCustomView={hasCustomView}
        effectiveRepoFilter={effectiveRepoFilter}
        repoLabelBySlug={repoLabelBySlug}
        hideDrafts={hideDrafts}
        sortBy={sortBy}
        groupBy={groupBy}
        onRemoveWatchedRepo={onRemoveWatchedRepo}
        onClearRepoFilter={() => onChangeRepoFilter(null)}
        onClearHideDrafts={() => onChangeHideDrafts(false)}
        onResetSort={() => onChangeSortBy('updated')}
        onResetGroup={() => onChangeGroupBy('repo')}
      />

      {unreviewedFilteredCount > 1 && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1 text-[11px] text-[var(--rh-muted)]">
            <span>Top</span>
            <input
              type="number"
              min={1}
              max={10}
              value={topN}
              onChange={(e) => onChangeTopN(Number(e.target.value) || 3)}
              className="w-10 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-1 py-0.5 text-center font-mono text-[11px]"
            />
          </div>
          <button
            type="button"
            disabled={batchRunning}
            onClick={() => void onBatchReviewTopN(unreviewedTop)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface-2)] px-2.5 py-1 text-xs font-medium tabular-nums text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-active)] active:translate-y-[0.5px] disabled:opacity-40"
          >
            <Play className="h-3 w-3 text-[var(--rh-muted)]" />
            {batchRunning
              ? 'Batch Running...'
              : `AI Review Top ${unreviewedTop.length}`}
          </button>
        </div>
      )}
    </div>
  );
};
