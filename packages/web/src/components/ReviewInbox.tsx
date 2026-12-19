import type { InboxScope } from '@review-hub/shared';
import {
  ChevronDown,
  ChevronRight,
  Filter,
  PanelLeftClose,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { InboxLocalTarget, InboxPullRequest } from '../lib/api.js';
import {
  filterInboxPrs,
  groupInboxPrs,
  type InboxGroupBy,
  type InboxSortBy,
  type InboxStatusFilter,
  listRepoOptions,
  sortInboxPrs,
} from '../lib/inbox-view.js';
import { InboxControls } from './inbox/InboxControls.js';
import { InboxLocalCard } from './inbox/InboxLocalCard.js';
import { InboxPrCard } from './inbox/InboxPrCard.js';

export type InboxFilter = InboxStatusFilter;

interface ReviewInboxProps {
  prs: InboxPullRequest[];
  localTargets?: InboxLocalTarget[];
  selectedPrId: string | null;
  loading: boolean;
  batchRunning: boolean;
  scope: InboxScope;
  onChangeScope: (scope: InboxScope) => void;
  watchedRepos: string[];
  onAddWatchedRepo: (ref: string) => Promise<void>;
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  onSelectPr: (pr: InboxPullRequest) => void;
  onSelectLocalTarget?: (target: InboxLocalTarget) => void;
  onToggleLocalStar?: (target: InboxLocalTarget, starred: boolean) => void;
  onAddLocalRepo?: (path: string) => Promise<void>;
  onRemoveLocalRepo?: (target: InboxLocalTarget) => Promise<void>;
  onRefresh: () => void;
  onToggleStar: (pr: InboxPullRequest, starred: boolean) => void;
  onOpenPrRef: (ref: string) => Promise<void>;
  onBatchReviewTopN: (prs: InboxPullRequest[]) => Promise<void>;
  onCollapse?: () => void;
}

const PR_REF_PATTERN =
  /^(?:https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+(?:[/?#].*)?|[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#\d+)$/i;

const REPO_REF_PATTERN =
  /^(?:https?:\/\/[^/]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?(?:\.git)?(?:\/pulls)?\/?(?:\?[^#]*)?|[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?)$/i;

const FILTERS: InboxFilter[] = [
  'All',
  'Needs Work',
  'LGTM with Nits',
  'LGTM',
  'Unreviewed',
  'Starred',
];

const LOCAL_PATH_PATTERN = /^(?:\/|~\/|\.\.?\/|[A-Za-z]:[\\/])/;

function classifyRef(input: string): 'pr' | 'repo' | 'local' | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (LOCAL_PATH_PATTERN.test(trimmed)) return 'local';
  if (PR_REF_PATTERN.test(trimmed)) return 'pr';
  if (REPO_REF_PATTERN.test(trimmed)) return 'repo';
  return null;
}

function readStoredValue<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  try {
    const val = localStorage.getItem(key);
    if (val && (allowed as readonly string[]).includes(val)) {
      return val as T;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // ignore
  }
  return fallback;
}

function readStoredStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

export const ReviewInbox: React.FC<ReviewInboxProps> = ({
  prs,
  localTargets = [],
  selectedPrId,
  loading,
  batchRunning,
  scope,
  onChangeScope,
  watchedRepos,
  onAddWatchedRepo,
  onRemoveWatchedRepo,
  onSelectPr,
  onSelectLocalTarget,
  onToggleLocalStar,
  onAddLocalRepo,
  onRemoveLocalRepo,
  onRefresh,
  onToggleStar,
  onOpenPrRef,
  onBatchReviewTopN,
  onCollapse,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('All');
  const [groupBy, setGroupBy] = useState<InboxGroupBy>(() =>
    readStoredValue('rh-inbox-group-by', ['repo', 'status', 'none'], 'repo'),
  );
  const [sortBy, setSortBy] = useState<InboxSortBy>(() =>
    readStoredValue(
      'rh-inbox-sort-by',
      ['updated', 'priority', 'smallest', 'largest'],
      'updated',
    ),
  );
  const [hideDrafts, setHideDrafts] = useState<boolean>(() =>
    readStoredBool('rh-inbox-hide-drafts', false),
  );
  const [repoFilter, setRepoFilter] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(readStoredStringArray('rh-inbox-collapsed-groups')),
  );
  const [openBoxVisible, setOpenBoxVisible] = useState(false);
  const [prRefInput, setPrRefInput] = useState('');
  const [resolvingRef, setResolvingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);

  useEffect(() => {
    setRepoFilter(null);
  }, [scope]);
  useEffect(() => writeStored('rh-inbox-group-by', groupBy), [groupBy]);
  useEffect(() => writeStored('rh-inbox-sort-by', sortBy), [sortBy]);
  useEffect(() => writeStored('rh-inbox-hide-drafts', String(hideDrafts)), [hideDrafts]);
  useEffect(
    () => writeStored('rh-inbox-collapsed-groups', JSON.stringify(Array.from(collapsedGroups))),
    [collapsedGroups],
  );

  const repoOptions = useMemo(() => listRepoOptions(prs), [prs]);
  const repoLabelBySlug = useMemo(
    () => new Map(repoOptions.map((o) => [o.slug.toLowerCase(), o.label])),
    [repoOptions],
  );

  const effectiveRepoFilter = useMemo(() => {
    if (!repoFilter) return null;
    const lower = repoFilter.toLowerCase();
    return repoOptions.find((o) => o.slug.toLowerCase() === lower)?.slug ?? null;
  }, [repoFilter, repoOptions]);

  const draftCount = useMemo(() => {
    const repoLower = effectiveRepoFilter?.toLowerCase() ?? null;
    return prs.reduce((acc, pr) => {
      if (repoLower && `${pr.owner}/${pr.repo}`.toLowerCase() !== repoLower) return acc;
      return acc + (pr.isDraft ? 1 : 0);
    }, 0);
  }, [prs, effectiveRepoFilter]);

  const basePrsForStatusCounts = useMemo(
    () =>
      filterInboxPrs(prs, {
        search: '',
        statusFilter: 'All',
        repoFilter: effectiveRepoFilter,
        hideDrafts,
      }),
    [prs, effectiveRepoFilter, hideDrafts],
  );

  const filterCounts = useMemo(() => {
    const counts: Record<InboxFilter, number> = {
      All: basePrsForStatusCounts.length,
      'Needs Work': 0,
      'LGTM with Nits': 0,
      LGTM: 0,
      Unreviewed: 0,
      Starred: 0,
    };
    for (const pr of basePrsForStatusCounts) {
      const verdict = pr.localState?.latestVerdict ?? null;
      if (verdict === null) counts.Unreviewed += 1;
      else if (verdict in counts) counts[verdict] += 1;
      if (pr.localState?.starred) counts.Starred += 1;
    }
    return counts;
  }, [basePrsForStatusCounts]);

  const availableFilters = useMemo(
    () => FILTERS.filter((f) => f === 'All' || f === filter || filterCounts[f] > 0),
    [filter, filterCounts],
  );

  const filteredSorted = useMemo(() => {
    const matched = filterInboxPrs(prs, {
      search,
      statusFilter: filter,
      repoFilter: effectiveRepoFilter,
      hideDrafts,
    });
    return sortInboxPrs(matched, sortBy);
  }, [prs, search, filter, effectiveRepoFilter, hideDrafts, sortBy]);

  const filteredLocalTargets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localTargets.filter((target) => {
      if (q) {
        const hay =
          `${target.repoName} ${target.branch} ${target.baseRef} ${target.repoPath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'Starred') {
        return Boolean(target.localState?.starred);
      }
      if (filter === 'Unreviewed') {
        return !target.localState?.latestVerdict;
      }
      if (filter !== 'All') {
        return target.localState?.latestVerdict === filter;
      }
      return true;
    });
  }, [localTargets, search, filter]);

  const groups = useMemo(
    () => groupInboxPrs(filteredSorted, groupBy),
    [filteredSorted, groupBy],
  );

  const isRepoGrouped =
    groupBy === 'repo' && groups.length > 0 && groups[0]?.key !== '__flat__';
  const showRepoEyebrow = !isRepoGrouped && repoOptions.length > 1;
  const hasCustomView =
    scope !== 'all' ||
    groupBy !== 'repo' ||
    sortBy !== 'updated' ||
    hideDrafts ||
    effectiveRepoFilter !== null;
  const hasAnyFilter =
    scope !== 'all' ||
    Boolean(search.trim()) ||
    filter !== 'All' ||
    hideDrafts ||
    effectiveRepoFilter !== null;

  const resetView = () => {
    onChangeScope('all');
    setGroupBy('repo');
    setSortBy('updated');
    setHideDrafts(false);
    setRepoFilter(null);
  };

  const resetAllFilters = () => {
    onChangeScope('all');
    setSearch('');
    setFilter('All');
    setHideDrafts(false);
    setRepoFilter(null);
  };

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const unreviewedFiltered = useMemo(
    () => filteredSorted.filter((p) => !p.localState?.latestVerdict),
    [filteredSorted],
  );
  const unreviewedTop = useMemo(
    () => unreviewedFiltered.slice(0, 3),
    [unreviewedFiltered],
  );

  const inputRefKind = classifyRef(prRefInput);
  const searchRefKind = classifyRef(search);
  const searchAlreadyWatched = useMemo(() => {
    if (searchRefKind !== 'repo') return false;
    const normalized = search
      .trim()
      .replace(/[?#].*$/, '')
      .replace(/^https?:\/\/[^/]+\//i, '')
      .replace(/\/pulls\/?$/i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '')
      .toLowerCase();
    return watchedRepos.some((r) => r.toLowerCase() === normalized);
  }, [search, searchRefKind, watchedRepos]);

  const submitRef = async (rawRef: string, fromSearch = false) => {
    const val = rawRef.trim();
    if (!val) return;
    const kind = classifyRef(val);
    setResolvingRef(true);
    setRefError(null);
    try {
      if (kind === 'local' && onAddLocalRepo) {
        await onAddLocalRepo(val);
      } else if (kind === 'repo') {
        await onAddWatchedRepo(val);
      } else {
        await onOpenPrRef(val);
      }
      if (fromSearch) {
        setSearch('');
      } else {
        setPrRefInput('');
        setOpenBoxVisible(false);
      }
    } catch (err) {
      setRefError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingRef(false);
    }
  };

  return (
    <aside className="flex h-full w-[292px] shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)]">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--rh-border)] px-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
            Review Inbox
          </span>
          <span className="rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--rh-muted)]">
            {prs.length + localTargets.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setRefError(null);
              setOpenBoxVisible((v) => !v);
            }}
            title="Open PR or watch repository"
            aria-label="Open PR or watch repository"
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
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
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse PR Queue"
              aria-label="Collapse PR Queue"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {openBoxVisible && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitRef(prRefInput);
          }}
          className="border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/60 p-2"
        >
          <div className="flex gap-1">
            <input
              type="text"
              value={prRefInput}
              autoFocus
              onChange={(e) => setPrRefInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setOpenBoxVisible(false);
                  setRefError(null);
                }
              }}
              placeholder="PR URL, owner/repo, or local path..."
              className="min-w-0 flex-1 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2 py-1 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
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
            <button
              type="button"
              onClick={() => {
                setOpenBoxVisible(false);
                setRefError(null);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              title="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {refError && (
            <p className="mt-1 truncate text-[11px] text-rose-500">{refError}</p>
          )}
        </form>
      )}

      <InboxControls
        totalPrCount={prs.length}
        search={search}
        onChangeSearch={(v) => {
          setSearch(v);
          if (refError) setRefError(null);
        }}
        searchRefKind={searchRefKind}
        searchAlreadyWatched={searchAlreadyWatched}
        filteredCount={filteredSorted.length}
        resolvingRef={resolvingRef}
        openBoxVisible={openBoxVisible}
        refError={refError}
        onSubmitSearchRef={() => void submitRef(search, true)}
        scope={scope}
        onChangeScope={onChangeScope}
        filter={filter}
        onChangeFilter={setFilter}
        availableFilters={availableFilters}
        filterCounts={filterCounts}
        groupBy={groupBy}
        onChangeGroupBy={setGroupBy}
        sortBy={sortBy}
        onChangeSortBy={setSortBy}
        repoOptions={repoOptions}
        effectiveRepoFilter={effectiveRepoFilter}
        repoLabelBySlug={repoLabelBySlug}
        onChangeRepoFilter={setRepoFilter}
        hideDrafts={hideDrafts}
        onChangeHideDrafts={setHideDrafts}
        draftCount={draftCount}
        hasCustomView={hasCustomView}
        onResetView={resetView}
        watchedRepos={watchedRepos}
        onRemoveWatchedRepo={onRemoveWatchedRepo}
        unreviewedFilteredCount={unreviewedFiltered.length}
        unreviewedTop={unreviewedTop}
        batchRunning={batchRunning}
        onBatchReviewTopN={onBatchReviewTopN}
      />

      <div className="flex-1 overflow-y-auto divide-y divide-[var(--rh-border)]">
        {filteredLocalTargets.length > 0 && onSelectLocalTarget && (
          <div className="divide-y divide-[var(--rh-border)]">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-1 bg-[var(--rh-surface)]/92 px-2.5 py-1.5 backdrop-blur-md">
              <button
                type="button"
                onClick={() => toggleGroupCollapsed('__local__')}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {collapsedGroups.has('__local__') ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                )}
                <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--rh-text)]">
                  Local
                </span>
                <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                  {filteredLocalTargets.length}
                </span>
              </button>
            </div>
            {!collapsedGroups.has('__local__') &&
              filteredLocalTargets.map((target) => (
                <InboxLocalCard
                  key={target.id}
                  target={target}
                  selected={target.id === selectedPrId}
                  onSelect={onSelectLocalTarget}
                  onToggleStar={
                    onToggleLocalStar ?? (() => undefined)
                  }
                  onRemovePinned={
                    target.pinned && onRemoveLocalRepo
                      ? (t) => void onRemoveLocalRepo(t)
                      : undefined
                  }
                />
              ))}
          </div>
        )}
        {filteredSorted.length === 0 ? (
          filteredLocalTargets.length === 0 ? (
            <div className="space-y-2 p-5 text-center text-xs text-[var(--rh-muted)]">
              <p>{loading ? 'Loading PR inbox...' : 'No matching pull requests.'}</p>
              {!loading && hasAnyFilter && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            !loading &&
            hasAnyFilter && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
                >
                  Reset PR filters
                </button>
              </div>
            )
          )
        ) : (
          groups.map((group) => {
            const isFlat = group.key === '__flat__';
            const isCollapsed = !isFlat && collapsedGroups.has(group.key);
            const cards = group.prs.map((pr) => (
              <InboxPrCard
                key={pr.id}
                pr={pr}
                selected={pr.id === selectedPrId}
                showRepoEyebrow={showRepoEyebrow}
                repoShortLabel={
                  repoLabelBySlug.get(`${pr.owner}/${pr.repo}`.toLowerCase()) ??
                  pr.repo
                }
                onSelect={onSelectPr}
                onToggleStar={onToggleStar}
              />
            ));

            if (isFlat) {
              return <React.Fragment key={group.key}>{cards}</React.Fragment>;
            }

            return (
              <div key={group.key} className="divide-y divide-[var(--rh-border)]">
                <div className="group sticky top-0 z-10 flex items-center justify-between gap-1 bg-[var(--rh-surface)]/92 px-2.5 py-1.5 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(group.key)}
                    title={group.fullLabel ?? group.label}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                    )}
                    <span className="truncate font-mono text-[11px] font-semibold text-[var(--rh-text)]">
                      {group.label}
                    </span>
                    <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                      {group.prs.length}
                    </span>
                  </button>
                  {group.repoSlug && (
                    <button
                      type="button"
                      onClick={() => {
                        const slug = group.repoSlug!;
                        setRepoFilter((cur) =>
                          cur?.toLowerCase() === slug.toLowerCase() ? null : slug,
                        );
                      }}
                      title={
                        effectiveRepoFilter?.toLowerCase() ===
                        group.repoSlug.toLowerCase()
                          ? 'Show all repos'
                          : `Only show ${group.fullLabel ?? group.label}`
                      }
                      aria-label={`Filter to ${group.fullLabel ?? group.label}`}
                      className={`rounded p-0.5 transition ${
                        effectiveRepoFilter?.toLowerCase() ===
                        group.repoSlug.toLowerCase()
                          ? 'text-[var(--rh-accent)]'
                          : 'text-[var(--rh-muted)] opacity-0 hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] focus-visible:opacity-100 group-hover:opacity-100'
                      }`}
                    >
                      <Filter className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {!isCollapsed && cards}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
