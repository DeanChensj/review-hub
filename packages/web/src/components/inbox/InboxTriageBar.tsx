import type { InboxScope } from '@review-hub/shared';
import {
  Check,
  ChevronDown,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { InboxPullRequest } from '../../lib/api.js';
import { PR_SIZE_TIERS, type PrSizeTier } from '../../lib/format-meta.js';
import {
  buildLoadedRepoCountMap,
  type InboxAiVerdictFilter,
  type InboxGroupBy,
  type InboxRepoOption,
  type InboxSortBy,
  type InboxStatusFilter,
  shouldShowWatchedRepoZeroCount,
} from '../../lib/inbox-view.js';

const ALL_SCOPE_OPTIONS: Array<{ value: InboxScope; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'requested', label: 'To Review' },
  { value: 'authored', label: 'My PRs' },
  { value: 'my_repos', label: 'My Repos' },
];

const GROUP_OPTIONS: Array<{ value: InboxGroupBy; label: string }> = [
  { value: 'repo', label: 'Repo' },
  { value: 'status', label: 'Status' },
  { value: 'none', label: 'None' },
];

const SORT_OPTIONS: Array<{ value: InboxSortBy; label: string }> = [
  { value: 'updated', label: 'Updated' },
  { value: 'priority', label: 'Priority' },
  { value: 'ai_verdict', label: 'AI Verdict' },
  { value: 'smallest', label: 'Smallest' },
  { value: 'largest', label: 'Largest' },
];

const SORT_LABELS: Record<InboxSortBy, string> = {
  updated: 'Updated',
  priority: 'Priority',
  ai_verdict: 'AI Verdict',
  smallest: 'Smallest',
  largest: 'Largest',
};

const AI_VERDICT_OPTIONS: Array<{
  value: InboxAiVerdictFilter;
  label: string;
  shortLabel: string;
  dotClass: string;
}> = [
  { value: 'Needs Work', label: 'Needs Work', shortLabel: 'Needs Work', dotClass: 'bg-rose-500' },
  { value: 'LGTM with Nits', label: 'LGTM with Nits', shortLabel: 'Nits', dotClass: 'bg-amber-500' },
  { value: 'LGTM', label: 'LGTM', shortLabel: 'LGTM', dotClass: 'bg-emerald-500' },
  { value: 'Unreviewed', label: 'Unreviewed', shortLabel: 'Unreviewed', dotClass: 'bg-[var(--rh-muted)]' },
];

function statusPillMeta(
  f: InboxStatusFilter,
): { label: string; dotClass?: string } {
  switch (f) {
    case 'Needs Review':
      return { label: 'Needs Review', dotClass: 'bg-orange-500' };
    case 'Waiting':
      return { label: 'Waiting', dotClass: 'bg-sky-500' };
    case 'Approved':
      return { label: 'Approved', dotClass: 'bg-emerald-500' };
    case 'All':
      return { label: 'All' };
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
  onRefresh: () => void;
  scope: InboxScope;
  onChangeScope: (scope: InboxScope) => void;
  filter: InboxStatusFilter;
  onChangeFilter: (f: InboxStatusFilter) => void;
  availableFilters: InboxStatusFilter[];
  filterCounts: Record<InboxStatusFilter, number>;
  search: string;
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
  hasCustomView: boolean;
  onResetView: () => void;
  watchedRepos: string[];
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  unreviewedFilteredCount: number;
  unreviewedTop: InboxPullRequest[];
  onBatchReviewTopN: (prs: InboxPullRequest[]) => Promise<void>;
  openBoxVisible: boolean;
  onToggleOpenBox: (next: boolean) => void;
  prRefInput: string;
  onChangePrRefInput: (v: string) => void;
  inputRefKind: 'pr' | 'repo' | 'local' | null;
  resolvingRef: boolean;
  refError: string | null;
  onClearRefError: () => void;
  onSubmitOpenBox: () => void;
}

export const InboxTriageBar: React.FC<InboxTriageBarProps> = ({
  totalPrCount,
  loading,
  batchRunning,
  batchProgress = null,
  onRefresh,
  scope,
  onChangeScope,
  filter,
  onChangeFilter,
  availableFilters,
  filterCounts,
  search,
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
  hasCustomView,
  onResetView,
  watchedRepos,
  onRemoveWatchedRepo,
  unreviewedFilteredCount,
  unreviewedTop,
  onBatchReviewTopN,
  openBoxVisible,
  onToggleOpenBox,
  prRefInput,
  onChangePrRefInput,
  inputRefKind,
  resolvingRef,
  refError,
  onClearRefError,
  onSubmitOpenBox,
}) => {
  const [openDropdown, setOpenDropdown] = useState<'ai' | 'size' | 'view' | null>(
    null,
  );
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const loadedRepoCountBySlug = useMemo(
    () => buildLoadedRepoCountMap(repoOptions),
    [repoOptions],
  );
  const showWatchedZeroCount = shouldShowWatchedRepoZeroCount(scope, loading);

  useEffect(() => {
    if (!openDropdown && !openBoxVisible) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        actionsRef.current &&
        e.target instanceof Node &&
        !actionsRef.current.contains(e.target)
      ) {
        setOpenDropdown(null);
        if (openBoxVisible) {
          onToggleOpenBox(false);
          onClearRefError();
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDropdown(null);
        if (openBoxVisible) {
          onToggleOpenBox(false);
          onClearRefError();
        }
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openDropdown, openBoxVisible, onToggleOpenBox, onClearRefError]);

  const showSearchAction =
    searchRefKind === 'pr' ||
    searchRefKind === 'local' ||
    (searchRefKind === 'repo' && !searchAlreadyWatched);
  const hasActiveOverrideChips =
    Boolean(effectiveRepoFilter) ||
    hideDrafts ||
    hideBots ||
    sortBy !== 'updated' ||
    groupBy !== 'repo';
  const batchSkipped = batchProgress?.skipped ?? 0;
  const batchDone = batchProgress
    ? batchProgress.completed + batchProgress.failed + batchSkipped
    : 0;

  return (
    <div className="flex shrink-0 flex-col border-b border-[var(--rh-border)] bg-[var(--rh-surface)]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5">
        {/* Left: Single-line One-Click Status Pills */}
      <div
        role="group"
        aria-label="Filter PRs by review status"
        className="flex flex-wrap items-center gap-0.5"
      >
        {availableFilters.map((f) => {
          const active = filter === f;
          const meta = statusPillMeta(f);
          return (
            <button
              key={f}
              type="button"
              aria-pressed={active}
              onClick={() => onChangeFilter(f)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium tabular-nums transition ${
                active
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              {meta.dotClass && (
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`} />
              )}
              <span>{meta.label}</span>
              <span className="font-mono text-[10px] opacity-70">
                {filterCounts[f]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Middle: Wide Structured Search */}
      <div className="flex min-w-[200px] max-w-md flex-1 items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--rh-muted)]" />
          <input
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
            className={`h-[27px] w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] pl-8 text-[11.5px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] transition focus:border-[var(--rh-accent)] focus:bg-[var(--rh-surface)] ${
              search ? 'pr-6' : 'pr-2.5'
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

      {/* Right: Size + Batch + View/Filter + Open + Refresh */}
      <div ref={actionsRef} className="relative flex shrink-0 items-center gap-1">
        <div className="relative shrink-0">
          {aiVerdictFilter ? (
            <span className="inline-flex h-[27px] items-center overflow-hidden rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[11px] font-medium text-[var(--rh-accent)]">
              <button
                type="button"
                onClick={() => {
                  onToggleOpenBox(false);
                  setOpenDropdown((cur) => (cur === 'ai' ? null : 'ai'));
                }}
                aria-haspopup="listbox"
                aria-expanded={openDropdown === 'ai'}
                className="inline-flex h-full items-center gap-1 pl-2 pr-1 transition hover:bg-[var(--rh-accent)]/10"
              >
                <span>
                  Verdict:{' '}
                  {AI_VERDICT_OPTIONS.find((o) => o.value === aiVerdictFilter)
                    ?.shortLabel ?? aiVerdictFilter}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeAiVerdictFilter(null);
                  setOpenDropdown(null);
                }}
                aria-label="Clear verdict filter"
                className="inline-flex h-full items-center pl-0.5 pr-1.5 transition hover:bg-[var(--rh-accent)]/10 hover:opacity-75"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                onToggleOpenBox(false);
                setOpenDropdown((cur) => (cur === 'ai' ? null : 'ai'));
              }}
              aria-haspopup="listbox"
              aria-expanded={openDropdown === 'ai'}
              className={`inline-flex h-[27px] items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                openDropdown === 'ai'
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <span>Verdict</span>
              <ChevronDown className="h-3 w-3 opacity-65" />
            </button>
          )}
          {openDropdown === 'ai' && (
            <div
              role="listbox"
              aria-label="Filter PRs by AI verdict"
              className="rh-popover-in absolute right-0 top-full z-40 mt-1 w-40 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
            >
              <button
                type="button"
                role="option"
                aria-selected={aiVerdictFilter === null}
                onClick={() => {
                  onChangeAiVerdictFilter(null);
                  setOpenDropdown(null);
                }}
                className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <span>Any verdict</span>
                {aiVerdictFilter === null && (
                  <Check className="h-3 w-3 text-[var(--rh-accent)]" />
                )}
              </button>
              {AI_VERDICT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={aiVerdictFilter === opt.value}
                  onClick={() => {
                    onChangeAiVerdictFilter(opt.value);
                    setOpenDropdown(null);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${opt.dotClass}`} />
                    <span>{opt.label}</span>
                  </span>
                  {aiVerdictFilter === opt.value && (
                    <Check className="h-3 w-3 shrink-0 text-[var(--rh-accent)]" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative shrink-0">
          {sizeFilter ? (
            <span className="inline-flex h-[27px] items-center overflow-hidden rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[11px] font-medium text-[var(--rh-accent)]">
              <button
                type="button"
                onClick={() => {
                  onToggleOpenBox(false);
                  setOpenDropdown((cur) => (cur === 'size' ? null : 'size'));
                }}
                aria-haspopup="listbox"
                aria-expanded={openDropdown === 'size'}
                className="inline-flex h-full items-center gap-1 pl-2 pr-1 transition hover:bg-[var(--rh-accent)]/10"
              >
                <span>Size: {sizeFilter}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeSizeFilter(null);
                  setOpenDropdown(null);
                }}
                aria-label="Clear size filter"
                className="inline-flex h-full items-center pl-0.5 pr-1.5 transition hover:bg-[var(--rh-accent)]/10 hover:opacity-75"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                onToggleOpenBox(false);
                setOpenDropdown((cur) => (cur === 'size' ? null : 'size'));
              }}
              aria-haspopup="listbox"
              aria-expanded={openDropdown === 'size'}
              className={`inline-flex h-[27px] items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                openDropdown === 'size'
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <span>Size</span>
              <ChevronDown className="h-3 w-3 opacity-65" />
            </button>
          )}
          {openDropdown === 'size' && (
            <div
              role="listbox"
              aria-label="Filter PRs by size tier"
              className="rh-popover-in absolute right-0 top-full z-40 mt-1 w-32 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
            >
              <button
                type="button"
                role="option"
                aria-selected={sizeFilter === null}
                onClick={() => {
                  onChangeSizeFilter(null);
                  setOpenDropdown(null);
                }}
                className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <span>Any size</span>
                {sizeFilter === null && <Check className="h-3 w-3 text-[var(--rh-accent)]" />}
              </button>
              {PR_SIZE_TIERS.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  role="option"
                  aria-selected={sizeFilter === tier}
                  onClick={() => {
                    onChangeSizeFilter(tier);
                    setOpenDropdown(null);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[11px] text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  <span>{tier}</span>
                  {sizeFilter === tier && <Check className="h-3 w-3 text-[var(--rh-accent)]" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {(batchRunning || unreviewedFilteredCount > 1) && (
          <button
            type="button"
            disabled={batchRunning}
            onClick={() => void onBatchReviewTopN(unreviewedTop)}
            title={
              batchRunning && batchProgress
                ? `Batch review progress: ${batchProgress.completed} succeeded${
                    batchSkipped > 0 ? `, ${batchSkipped} skipped` : ''
                  }, ${batchProgress.failed} failed of ${batchProgress.total}`
                : `AI review top ${unreviewedTop.length} unreviewed PRs`
            }
            className="inline-flex h-[27px] shrink-0 items-center gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-2 text-[11px] font-medium tabular-nums text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-active)] disabled:opacity-70"
          >
            <Play className="h-2.5 w-2.5 text-[var(--rh-muted)]" />
            <span>
              {batchRunning
                ? batchProgress
                  ? `Reviewing ${batchDone}/${batchProgress.total}...`
                  : 'Running...'
                : `Review ${unreviewedTop.length}`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onToggleOpenBox(false);
            setOpenDropdown((cur) => (cur === 'view' ? null : 'view'));
          }}
          aria-label="Scope, sort, filter, and group options"
          aria-expanded={openDropdown === 'view'}
          title="Scope, watched repos, sort, and group options"
          className={`relative inline-flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-md transition ${
            openDropdown === 'view' || hasCustomView
              ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {hasCustomView && (
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--rh-accent)]"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenDropdown(null);
            onClearRefError();
            onToggleOpenBox(!openBoxVisible);
          }}
          title="Open PR, watch repo, or add local path"
          aria-label="Open PR or watch repository"
          className={`inline-flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-md transition ${
            openBoxVisible
              ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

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

        {openDropdown === 'view' && (
          <div className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Scope
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {ALL_SCOPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeScope(opt.value)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                        scope === opt.value
                          ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                          : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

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

              {watchedRepos.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Watched repos ({watchedRepos.length})
                  </div>
                  <div className="max-h-36 overflow-y-auto pr-0.5">
                    <div className="flex flex-wrap gap-1">
                      {watchedRepos.map((slug) => {
                        const loadedCount =
                          loadedRepoCountBySlug.get(slug.toLowerCase()) ?? 0;
                        return (
                          <span
                            key={slug}
                            className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-text-secondary)]"
                          >
                            <span className="truncate" title={`Watching ${slug}`}>
                              {slug}
                            </span>
                            {showWatchedZeroCount && loadedCount === 0 && (
                              <span
                                title="0 open PRs in current inbox"
                                className="shrink-0 tabular-nums text-[var(--rh-muted)]/75"
                              >
                                0
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => void onRemoveWatchedRepo(slug)}
                              aria-label={`Unwatch ${slug}`}
                              title={`Stop watching ${slug}`}
                              className="shrink-0 rounded text-[var(--rh-muted)] hover:text-rose-500"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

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

        {openBoxVisible && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (resolvingRef || !prRefInput.trim()) return;
              onSubmitOpenBox();
            }}
            className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-80 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-2.5 shadow-[var(--rh-shadow-popover)]"
          >
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Open PR, watch repo, or add local path
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={prRefInput}
                autoFocus
                onChange={(e) => {
                  onChangePrRefInput(e.target.value);
                  if (refError) onClearRefError();
                }}
                placeholder="PR URL, owner/repo, or /path/to/repo"
                className="min-w-0 flex-1 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
              />
              <button
                type="submit"
                disabled={resolvingRef || !prRefInput.trim()}
                className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
              >
                {inputRefKind === 'repo'
                  ? 'Watch'
                  : inputRefKind === 'local'
                    ? 'Add'
                    : 'Open'}
              </button>
            </div>
            {refError && (
              <p
                role="alert"
                className="mt-1.5 break-words text-[11px] leading-snug text-rose-500"
              >
                {refError}
              </p>
            )}
          </form>
        )}
      </div>
      </div>
      {hasActiveOverrideChips && (
        <div
          aria-label="Active inbox filters"
          className="flex flex-wrap items-center gap-1 border-t border-[var(--rh-border)] bg-[var(--rh-surface-2)]/20 px-3 py-1"
        >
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
          {sortBy !== 'updated' && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-text-secondary)]">
              <span>{SORT_LABELS[sortBy]}</span>
              <button
                type="button"
                onClick={() => onChangeSortBy('updated')}
                aria-label="Reset sort to Updated"
                className="text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
          {groupBy !== 'repo' && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--rh-text-secondary)]">
              <span>{groupBy === 'status' ? 'By status' : 'Flat'}</span>
              <button
                type="button"
                onClick={() => onChangeGroupBy('repo')}
                aria-label="Reset grouping to Repo"
                className="text-[var(--rh-muted)] hover:text-[var(--rh-text)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          )}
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
