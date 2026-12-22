import {
  ArrowUpDown,
  Check,
  ChevronDown,
  Filter,
  Layers,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { InboxPullRequest } from '../../lib/api.js';
import { PR_SIZE_TIERS, type PrSizeTier } from '../../lib/format-meta.js';
import {
  formatInboxGroupLabel,
  formatInboxSortLabel,
  type InboxAiVerdictFilter,
  type InboxGroupBy,
  type InboxRepoOption,
  type InboxSortBy,
  type InboxStatusFilter,
  toggleInboxStatusFilter,
  toggleSizeSort,
} from '../../lib/inbox-view.js';

const GROUP_OPTIONS: Array<{ value: InboxGroupBy; label: string }> = [
  { value: 'repo', label: 'Repo' },
  { value: 'status', label: 'Status' },
  { value: 'none', label: 'None (Flat)' },
];

const BASE_SORT_OPTIONS: Array<{
  value: Exclude<InboxSortBy, 'smallest' | 'largest'>;
  label: string;
}> = [
  { value: 'updated', label: 'Updated' },
  { value: 'priority', label: 'Priority' },
  { value: 'ai_verdict', label: 'AI Verdict' },
];

const AI_VERDICT_OPTIONS: Array<{
  value: InboxAiVerdictFilter;
  label: string;
  shortLabel: string;
  dotClass: string;
}> = [
  {
    value: 'Needs Work',
    label: 'Needs Work',
    shortLabel: 'Needs Work',
    dotClass: 'bg-rose-500',
  },
  {
    value: 'LGTM with Nits',
    label: 'LGTM with Nits',
    shortLabel: 'Nits',
    dotClass: 'bg-amber-500',
  },
  {
    value: 'LGTM',
    label: 'LGTM',
    shortLabel: 'LGTM',
    dotClass: 'bg-emerald-500',
  },
  {
    value: 'Unreviewed',
    label: 'Unreviewed',
    shortLabel: 'Unreviewed',
    dotClass: 'bg-[var(--rh-muted)]',
  },
];

function statusPillMeta(
  f: Exclude<InboxStatusFilter, 'All'>,
): { label: string; dotClass?: string } {
  switch (f) {
    case 'Needs Review':
      return { label: 'Needs Review', dotClass: 'bg-orange-500' };
    case 'Waiting':
      return { label: 'Waiting', dotClass: 'bg-sky-500' };
    case 'Approved':
      return { label: 'Approved', dotClass: 'bg-emerald-500' };
    case 'Starred':
      return { label: '★' };
  }
}

interface InboxTriageBarProps {
  totalPrCount: number;
  loading: boolean;
  batchRunning: boolean;
  batchProgress?: {
    completed: number;
    failed: number;
    skipped?: number;
    total: number;
  } | null;
  selectedHarnessId: string;
  onRefresh: () => void;
  filter: InboxStatusFilter;
  onChangeFilter: (f: InboxStatusFilter) => void;
  statusToggleFilters: Array<Exclude<InboxStatusFilter, 'All'>>;
  filterCounts: Record<InboxStatusFilter, number>;
  search: string;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onChangeSearch: (v: string) => void;
  searchRefKind: 'pr' | 'repo' | 'local' | null;
  searchAlreadyWatched: boolean;
  filteredCount: number;
  onSubmitSearchRef: () => void;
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
  hideBots: boolean;
  onChangeHideBots: (hide: boolean) => void;
  botCount: number;
  sizeFilter: PrSizeTier | null;
  onChangeSizeFilter: (size: PrSizeTier | null) => void;
  aiVerdictFilter: InboxAiVerdictFilter | null;
  onChangeAiVerdictFilter: (v: InboxAiVerdictFilter | null) => void;
  draftCount: number;
  activeFilterCount: number;
  onResetFilters: () => void;
  unreviewedFilteredCount: number;
  unreviewedTop: InboxPullRequest[];
  onBatchReviewTopN: (prs: InboxPullRequest[]) => Promise<void>;
  openBoxVisible: boolean;
  resolvingRef: boolean;
  refError: string | null;
  onClearRefError: () => void;
}

export const InboxTriageBar: React.FC<InboxTriageBarProps> = ({
  totalPrCount,
  loading,
  batchRunning,
  batchProgress = null,
  selectedHarnessId,
  onRefresh,
  filter,
  onChangeFilter,
  statusToggleFilters,
  filterCounts,
  search,
  searchInputRef,
  onChangeSearch,
  searchRefKind,
  searchAlreadyWatched,
  filteredCount,
  onSubmitSearchRef,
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
  hideBots,
  onChangeHideBots,
  botCount,
  sizeFilter,
  onChangeSizeFilter,
  aiVerdictFilter,
  onChangeAiVerdictFilter,
  draftCount,
  activeFilterCount,
  onResetFilters,
  unreviewedFilteredCount,
  unreviewedTop,
  onBatchReviewTopN,
  openBoxVisible,
  resolvingRef,
  refError,
  onClearRefError,
}) => {
  const [openDropdown, setOpenDropdown] = useState<
    'group' | 'sort' | 'filter' | 'batch' | null
  >(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openDropdown) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        actionsRef.current &&
        e.target instanceof Node &&
        !actionsRef.current.contains(e.target)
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

  useEffect(() => {
    if (batchRunning && openDropdown === 'batch') {
      setOpenDropdown(null);
    }
  }, [batchRunning, openDropdown]);

  const showSearchAction =
    searchRefKind === 'pr' ||
    searchRefKind === 'local' ||
    (searchRefKind === 'repo' && !searchAlreadyWatched);
  const batchSkipped = batchProgress?.skipped ?? 0;
  const batchDone = batchProgress
    ? batchProgress.completed + batchProgress.failed + batchSkipped
    : 0;
  const isSizeSorted = sortBy === 'smallest' || sortBy === 'largest';

  return (
    <div className="flex shrink-0 flex-col border-b border-[var(--rh-border)] bg-[var(--rh-surface)]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5">
        {/* Left: Toggleable Turn-Status Pills aligned with sidebar */}
        <div
          role="group"
          aria-label="Filter PRs by review status"
          className="flex flex-wrap items-center gap-0.5 lg:min-w-[276px]"
        >
          {statusToggleFilters.map((f) => {
            const active = filter === f;
            const meta = statusPillMeta(f);
            return (
              <button
                key={f}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeFilter(toggleInboxStatusFilter(filter, f))}
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium tabular-nums transition ${
                  active
                    ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                    : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                }`}
              >
                {meta.dotClass && (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
                  />
                )}
                <span>{meta.label}</span>
                <span className="font-mono text-[10px] opacity-70">
                  {filterCounts[f]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Middle: Wide Structured Search with `/` shortcut hint */}
        <div className="flex min-w-[180px] max-w-md flex-1 items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--rh-muted)]" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => {
                onChangeSearch(e.target.value);
                if (refError) onClearRefError();
              }}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  !resolvingRef &&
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
              placeholder="#PR, author:, repo:, is:delta, -is:bot"
              className="h-[27px] w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] pl-8 pr-7 text-[11.5px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] transition focus:border-[var(--rh-accent)] focus:bg-[var(--rh-surface)]"
            />
            {search ? (
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <X className="h-3 w-3" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="rh-kbd pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] opacity-65"
              >
                /
              </kbd>
            )}
          </div>
          {showSearchAction && (
            <button
              type="button"
              disabled={resolvingRef}
              onClick={onSubmitSearchRef}
              className="h-[27px] shrink-0 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 text-[11px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
            >
              {searchRefKind === 'repo'
                ? 'Watch'
                : searchRefKind === 'local'
                  ? 'Add'
                  : 'Open'}
            </button>
          )}
        </div>

        {/* Right: Lightweight Group/Sort + Pure Filter + Batch Preview + Refresh */}
        <div
          ref={actionsRef}
          className="relative flex shrink-0 items-center gap-1"
        >
          {/* 1. Group By ghost trigger */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((cur) => (cur === 'group' ? null : 'group'))
              }
              aria-haspopup="listbox"
              aria-expanded={openDropdown === 'group'}
              title="Group inbox PRs"
              className={`inline-flex h-[27px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${
                openDropdown === 'group'
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <Layers className="h-3 w-3 opacity-75" />
              <span>{formatInboxGroupLabel(groupBy)}</span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
            {openDropdown === 'group' && (
              <div
                role="listbox"
                aria-label="Group PRs by"
                className="rh-popover-in absolute right-0 top-full z-40 mt-1 w-36 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Group by
                </div>
                {GROUP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={groupBy === opt.value}
                    onClick={() => {
                      onChangeGroupBy(opt.value);
                      setOpenDropdown(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] transition ${
                      groupBy === opt.value
                        ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                        : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {groupBy === opt.value && (
                      <Check className="h-3 w-3 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span
            aria-hidden="true"
            className="text-[11px] text-[var(--rh-muted)]/60"
          >
            ·
          </span>

          {/* 2. Sort By ghost trigger */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((cur) => (cur === 'sort' ? null : 'sort'))
              }
              aria-haspopup="listbox"
              aria-expanded={openDropdown === 'sort'}
              title="Sort inbox PRs"
              className={`inline-flex h-[27px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${
                openDropdown === 'sort'
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <ArrowUpDown className="h-3 w-3 opacity-75" />
              <span>{formatInboxSortLabel(sortBy)}</span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
            {openDropdown === 'sort' && (
              <div
                role="listbox"
                aria-label="Sort PRs by"
                className="rh-popover-in absolute right-0 top-full z-40 mt-1 w-44 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Sort by
                </div>
                {BASE_SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={sortBy === opt.value}
                    onClick={() => {
                      onChangeSortBy(opt.value);
                      setOpenDropdown(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] transition ${
                      sortBy === opt.value
                        ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                        : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {sortBy === opt.value && (
                      <Check className="h-3 w-3 shrink-0" />
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  role="option"
                  aria-selected={isSizeSorted}
                  onClick={() => {
                    const next = toggleSizeSort(sortBy);
                    onChangeSortBy(next);
                    if (!isSizeSorted) {
                      setOpenDropdown(null);
                    }
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] transition ${
                    isSizeSorted
                      ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                      : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                  }`}
                >
                  <span>
                    {sortBy === 'largest'
                      ? 'Size (Largest first ↓)'
                      : 'Size (Smallest first ↑)'}
                  </span>
                  {isSizeSorted && (
                    <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                  )}
                </button>
              </div>
            )}
          </div>

          <span
            aria-hidden="true"
            className="mx-0.5 h-4 w-px bg-[var(--rh-border)]"
          />

          {/* 3. Pure Filter funnel button & popover */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((cur) => (cur === 'filter' ? null : 'filter'))
              }
              aria-label={
                activeFilterCount > 0
                  ? `Filters (${activeFilterCount} active)`
                  : 'Filters'
              }
              aria-expanded={openDropdown === 'filter'}
              title="Filter by AI verdict, size, repository, drafts, or bots"
              className={`inline-flex h-[27px] shrink-0 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-medium tabular-nums transition ${
                openDropdown === 'filter' || activeFilterCount > 0
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              {activeFilterCount > 0 && (
                <span className="font-mono text-[10.5px] font-semibold">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {openDropdown === 'filter' && (
              <div className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                      Filters
                    </span>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={onResetFilters}
                        className="text-[11px] font-medium text-[var(--rh-accent)] hover:underline"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                      AI Verdict
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {AI_VERDICT_OPTIONS.map((opt) => {
                        const active = aiVerdictFilter === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              onChangeAiVerdictFilter(active ? null : opt.value)
                            }
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                              active
                                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:text-[var(--rh-text)]'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${opt.dotClass}`}
                            />
                            <span>{opt.shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                      Size
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {PR_SIZE_TIERS.map((tier) => {
                        const active = sizeFilter === tier;
                        return (
                          <button
                            key={tier}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              onChangeSizeFilter(active ? null : tier)
                            }
                            className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition ${
                              active
                                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:text-[var(--rh-text)]'
                            }`}
                          >
                            {tier}
                          </button>
                        );
                      })}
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

                  <div className="space-y-1.5 border-t border-[var(--rh-border)] pt-2">
                    <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-[var(--rh-text-secondary)]">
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

                    <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-[var(--rh-text-secondary)]">
                      <span>
                        Hide bot PRs
                        {botCount > 0 ? (
                          <span className="ml-1 font-mono tabular-nums text-[var(--rh-muted)]">
                            ({botCount})
                          </span>
                        ) : null}
                      </span>
                      <input
                        type="checkbox"
                        checked={hideBots}
                        onChange={(e) => onChangeHideBots(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. Batch Review trigger with preview confirmation */}
          {(batchRunning || unreviewedFilteredCount > 1) && (
            <div className="relative shrink-0">
              <button
                type="button"
                disabled={batchRunning}
                aria-expanded={!batchRunning && openDropdown === 'batch'}
                onClick={() => {
                  if (batchRunning) return;
                  setOpenDropdown((cur) => (cur === 'batch' ? null : 'batch'));
                }}
                title={
                  batchRunning && batchProgress
                    ? `Batch review progress: ${batchProgress.completed} succeeded${
                        batchSkipped > 0 ? `, ${batchSkipped} skipped` : ''
                      }, ${batchProgress.failed} failed of ${batchProgress.total}`
                    : `Preview and AI review top ${unreviewedTop.length} unreviewed PRs`
                }
                className={`inline-flex h-[27px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium tabular-nums transition disabled:opacity-70 ${
                  openDropdown === 'batch'
                    ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                    : 'border-[var(--rh-border)] bg-[var(--rh-surface-2)] text-[var(--rh-text)] hover:bg-[var(--rh-surface-active)]'
                }`}
              >
                <Play className="h-2.5 w-2.5 opacity-75" />
                <span>
                  {batchRunning
                    ? batchProgress
                      ? `Reviewing ${batchDone}/${batchProgress.total}...`
                      : 'Running...'
                    : `${unreviewedTop.length}`}
                </span>
              </button>

              {openDropdown === 'batch' && !batchRunning && (
                <div className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[var(--rh-text)]">
                      Batch AI Review ({unreviewedTop.length})
                    </span>
                    <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                      {selectedHarnessId}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--rh-muted)]">
                    Runs sequentially in isolated read-only worktrees:
                  </p>
                  <ul className="mt-2 space-y-1">
                    {unreviewedTop.map((pr) => (
                      <li
                        key={pr.id}
                        className="truncate rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] text-[var(--rh-text-secondary)]"
                        title={`${pr.owner}/${pr.repo}#${pr.number} — ${pr.title}`}
                      >
                        <span className="mr-1.5 font-mono text-[var(--rh-accent)]">
                          #{pr.number}
                        </span>
                        <span>{pr.title}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOpenDropdown(null)}
                      className="rounded-md border border-[var(--rh-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenDropdown(null);
                        void onBatchReviewTopN(unreviewedTop);
                      }}
                      className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)]"
                    >
                      Start Review
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. Refresh */}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh Review Inbox"
            aria-label="Refresh Review Inbox"
            className="inline-flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dynamic Active Secondary Filter Chips */}
      {activeFilterCount > 0 && (
        <div
          aria-label="Active inbox filters"
          className="flex flex-wrap items-center gap-1 border-t border-[var(--rh-border)] bg-[var(--rh-surface-2)]/20 px-3 py-1"
        >
          {aiVerdictFilter && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-accent)]">
              <span>
                Verdict:{' '}
                {AI_VERDICT_OPTIONS.find((o) => o.value === aiVerdictFilter)
                  ?.shortLabel ?? aiVerdictFilter}
              </span>
              <button
                type="button"
                onClick={() => onChangeAiVerdictFilter(null)}
                aria-label="Clear verdict filter"
                className="hover:opacity-75"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          {sizeFilter && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-accent)]">
              <span>Size: {sizeFilter}</span>
              <button
                type="button"
                onClick={() => onChangeSizeFilter(null)}
                aria-label="Clear size filter"
                className="hover:opacity-75"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          {effectiveRepoFilter && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-text-secondary)]">
              <span className="max-w-[160px] truncate" title={effectiveRepoFilter}>
                {repoLabelBySlug.get(effectiveRepoFilter.toLowerCase()) ??
                  effectiveRepoFilter}
              </span>
              <button
                type="button"
                onClick={() => onChangeRepoFilter(null)}
                aria-label="Clear repository filter"
                className="text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          {hideDrafts && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-text-secondary)]">
              <span>No drafts</span>
              <button
                type="button"
                onClick={() => onChangeHideDrafts(false)}
                aria-label="Show draft PRs"
                className="text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          {hideBots && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-text-secondary)]">
              <span>No bots</span>
              <button
                type="button"
                onClick={() => onChangeHideBots(false)}
                aria-label="Show bot PRs"
                className="text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={onResetFilters}
            className="ml-1 text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
          >
            Clear
          </button>
        </div>
      )}

      {!openBoxVisible && refError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-t border-rose-500/20 bg-rose-500/8 px-3 py-1 text-[11px] text-rose-600 dark:text-rose-400"
        >
          <span className="min-w-0 break-words">{refError}</span>
          <button
            type="button"
            onClick={onClearRefError}
            aria-label="Dismiss error"
            className="shrink-0 rounded p-0.5 hover:bg-rose-500/15"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
};
