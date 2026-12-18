import type { InboxScope } from '@review-hub/shared';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock,
  Filter,
  PanelLeftClose,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { InboxPullRequest } from '../lib/api.js';
import {
  filterInboxPrs,
  groupInboxPrs,
  type InboxGroupBy,
  type InboxSortBy,
  type InboxStatusFilter,
  listRepoOptions,
  sortInboxPrs,
} from '../lib/inbox-view.js';

export type InboxFilter = InboxStatusFilter;

interface ReviewInboxProps {
  prs: InboxPullRequest[];
  selectedPrId: string | null;
  loading: boolean;
  batchRunning: boolean;
  scope: InboxScope;
  onChangeScope: (scope: InboxScope) => void;
  watchedRepos: string[];
  onAddWatchedRepo: (ref: string) => Promise<void>;
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  onSelectPr: (pr: InboxPullRequest) => void;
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

const SCOPE_OPTIONS: Array<{ value: InboxScope; label: string }> = [
  { value: 'all', label: 'Scope: All' },
  { value: 'requested', label: 'Requested' },
  { value: 'my_repos', label: 'My Repos' },
  { value: 'authored', label: 'My PRs' },
];

function classifyRef(input: string): 'pr' | 'repo' | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (PR_REF_PATTERN.test(trimmed)) return 'pr';
  if (REPO_REF_PATTERN.test(trimmed)) return 'repo';
  return null;
}

function verdictBadgeStyle(verdict: string | null | undefined): {
  pillClass: string;
  dotClass: string;
} | null {
  switch (verdict) {
    case 'LGTM':
      return {
        pillClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
        dotClass: 'bg-emerald-500',
      };
    case 'LGTM with Nits':
      return {
        pillClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
        dotClass: 'bg-amber-500',
      };
    case 'Needs Work':
      return {
        pillClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
        dotClass: 'bg-rose-500',
      };
    default:
      return null;
  }
}

function CiDot({ status }: { status: InboxPullRequest['ciStatus'] }) {
  if (status === 'SUCCESS') {
    return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-label="CI Passed" />;
  }
  if (status === 'FAILURE') {
    return <XCircle className="h-3.5 w-3.5 text-rose-500" aria-label="CI Failed" />;
  }
  if (status === 'PENDING') {
    return <Clock className="h-3.5 w-3.5 text-amber-500" aria-label="CI Pending" />;
  }
  return <CircleDot className="h-3.5 w-3.5 text-[var(--rh-muted)]" aria-label="CI Unknown" />;
}

const FILTERS: InboxFilter[] = [
  'All',
  'Needs Work',
  'LGTM with Nits',
  'LGTM',
  'Unreviewed',
  'Starred',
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

const SORT_LABELS: Record<InboxSortBy, string> = {
  updated: 'Updated',
  priority: 'Priority',
  smallest: 'Smallest',
  largest: 'Largest',
};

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
    // Ignore storage access errors
  }
  return fallback;
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // Ignore storage access errors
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
    // Ignore storage access errors
  }
  return [];
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage access errors
  }
}

export const ReviewInbox: React.FC<ReviewInboxProps> = ({
  prs,
  selectedPrId,
  loading,
  batchRunning,
  scope,
  onChangeScope,
  watchedRepos,
  onAddWatchedRepo,
  onRemoveWatchedRepo,
  onSelectPr,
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
  const [openDropdown, setOpenDropdown] = useState<'scope' | 'status' | 'view' | null>(null);
  const dropdownBarRef = useRef<HTMLDivElement | null>(null);

  const [openBoxVisible, setOpenBoxVisible] = useState(false);
  const [prRefInput, setPrRefInput] = useState('');
  const [resolvingRef, setResolvingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [topN, setTopN] = useState(3);

  useEffect(() => {
    setRepoFilter(null);
  }, [scope]);

  useEffect(() => {
    writeStored('rh-inbox-group-by', groupBy);
  }, [groupBy]);

  useEffect(() => {
    writeStored('rh-inbox-sort-by', sortBy);
  }, [sortBy]);

  useEffect(() => {
    writeStored('rh-inbox-hide-drafts', String(hideDrafts));
  }, [hideDrafts]);

  useEffect(() => {
    writeStored(
      'rh-inbox-collapsed-groups',
      JSON.stringify(Array.from(collapsedGroups)),
    );
  }, [collapsedGroups]);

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

  const repoOptions = useMemo(() => listRepoOptions(prs), [prs]);
  const repoLabelBySlug = useMemo(
    () => new Map(repoOptions.map((o) => [o.slug.toLowerCase(), o.label])),
    [repoOptions],
  );

  const effectiveRepoFilter = useMemo(() => {
    if (!repoFilter) return null;
    const lower = repoFilter.toLowerCase();
    const matched = repoOptions.find((o) => o.slug.toLowerCase() === lower);
    return matched ? matched.slug : null;
  }, [repoFilter, repoOptions]);

  const draftCount = useMemo(() => {
    const repoLower = effectiveRepoFilter?.toLowerCase() ?? null;
    return prs.reduce((acc, pr) => {
      if (repoLower && `${pr.owner}/${pr.repo}`.toLowerCase() !== repoLower) {
        return acc;
      }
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

  const groups = useMemo(
    () => groupInboxPrs(filteredSorted, groupBy),
    [filteredSorted, groupBy],
  );

  const isRepoGrouped =
    groupBy === 'repo' &&
    groups.length > 0 &&
    groups[0]?.key !== '__flat__';
  const showRepoEyebrow = !isRepoGrouped && repoOptions.length > 1;

  const hasCustomView =
    groupBy !== 'repo' ||
    sortBy !== 'updated' ||
    hideDrafts ||
    effectiveRepoFilter !== null;

  const hasAnyFilter =
    Boolean(search.trim()) ||
    filter !== 'All' ||
    hideDrafts ||
    effectiveRepoFilter !== null;

  const resetView = () => {
    setGroupBy('repo');
    setSortBy('updated');
    setHideDrafts(false);
    setRepoFilter(null);
  };

  const resetAllFilters = () => {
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
    () => unreviewedFiltered.slice(0, Math.max(1, topN)),
    [unreviewedFiltered, topN],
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
      if (kind === 'repo') {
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

  const activeScopeLabel =
    SCOPE_OPTIONS.find((opt) => opt.value === scope)?.label ?? 'Scope: All';

  const activeFilterLabel =
    filter === 'Starred'
      ? `★ Deep Dive (${filterCounts[filter]})`
      : `${filter} (${filterCounts[filter]})`;

  return (
    <aside className="flex h-full w-[292px] shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)]">
      {/* Header with + Open PR toggle, Refresh, Collapse */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--rh-border)] px-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
            Review Inbox
          </span>
          <span className="rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--rh-muted)]">
            {prs.length}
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

      {/* On-demand Open PR or Watch Repo input */}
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
              placeholder="owner/repo#123, owner/repo, or URL..."
              className="min-w-0 flex-1 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2 py-1 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
            />
            <button
              type="submit"
              disabled={resolvingRef || !prRefInput.trim()}
              className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
            >
              {inputRefKind === 'repo' ? 'Watch' : 'Open'}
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

      {/* Unified Search + Custom Hairline Dropdowns + Conditional Batch */}
      <div className="space-y-2 border-b border-[var(--rh-border)] p-2.5">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--rh-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (refError) setRefError(null);
              }}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  (searchRefKind === 'pr' ||
                    (searchRefKind === 'repo' &&
                      !searchAlreadyWatched &&
                      filteredSorted.length === 0))
                ) {
                  e.preventDefault();
                  void submitRef(search, true);
                }
              }}
              placeholder="Filter, PR URL, or owner/repo..."
              className={`w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] py-1 pl-8 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] transition focus:border-[var(--rh-accent)] focus:bg-[var(--rh-surface)] ${
                search ? 'pr-7' : 'pr-2.5'
              }`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          {(searchRefKind === 'pr' ||
            (searchRefKind === 'repo' && !searchAlreadyWatched)) && (
            <button
              type="button"
              disabled={resolvingRef}
              onClick={() => void submitRef(search, true)}
              className="shrink-0 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
            >
              {searchRefKind === 'repo' ? 'Watch' : 'Open'}
            </button>
          )}
        </div>
        {!openBoxVisible && refError && (
          <p className="truncate text-[11px] text-rose-500">{refError}</p>
        )}

        <div ref={dropdownBarRef} className="relative flex items-center gap-1.5">
          {/* Custom Scope Dropdown */}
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

          {/* Custom Status Filter Dropdown */}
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
                        setFilter(f);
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
                        onClick={() => setGroupBy(opt.value)}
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
                        onClick={() => setSortBy(opt.value)}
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
                        onClick={() => setRepoFilter(null)}
                        className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                          effectiveRepoFilter === null
                            ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                            : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)]'
                        }`}
                      >
                        <span>All repos</span>
                        <span className="font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                          {prs.length}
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
                            onClick={() => setRepoFilter(opt.slug)}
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
                    onChange={(e) => setHideDrafts(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                  />
                </label>

                {hasCustomView && (
                  <button
                    type="button"
                    onClick={resetView}
                    className="w-full rounded-md border border-[var(--rh-border)] py-1 text-[11px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                  >
                    Reset view
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {(watchedRepos.length > 0 || hasCustomView) && (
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
            {effectiveRepoFilter && (
              <span className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--rh-accent)]">
                <span className="max-w-[150px] truncate" title={effectiveRepoFilter}>
                  repo: {repoLabelBySlug.get(effectiveRepoFilter.toLowerCase()) ?? effectiveRepoFilter}
                </span>
                <button
                  type="button"
                  onClick={() => setRepoFilter(null)}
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
                  onClick={() => setHideDrafts(false)}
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
                  onClick={() => setSortBy('updated')}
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
                  onClick={() => setGroupBy('repo')}
                  aria-label="Reset grouping to Repo"
                  className="rounded hover:opacity-75"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            )}
          </div>
        )}

        {/* Batch Review shown only when > 1 unreviewed PR exists */}
        {unreviewedFiltered.length > 1 && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1 text-[11px] text-[var(--rh-muted)]">
              <span>Top</span>
              <input
                type="number"
                min={1}
                max={10}
                value={topN}
                onChange={(e) => setTopN(Number(e.target.value) || 3)}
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

      {/* Grouped / Denoised PR List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--rh-border)]">
        {filteredSorted.length === 0 ? (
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
          groups.map((group) => {
            const isFlat = group.key === '__flat__';
            const isCollapsed = !isFlat && collapsedGroups.has(group.key);

            const cards = group.prs.map((pr) => {
              const selected = pr.id === selectedPrId;
              const verdict = pr.localState?.latestVerdict ?? null;
              const verdictStyle = verdictBadgeStyle(verdict);
              const starred = pr.localState?.starred ?? false;
              const repoShortLabel =
                repoLabelBySlug.get(`${pr.owner}/${pr.repo}`.toLowerCase()) ??
                pr.repo;

              return (
                <div
                  key={pr.id}
                  onClick={() => onSelectPr(pr)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectPr(pr);
                    }
                  }}
                  className={`relative cursor-pointer px-3 py-2.5 transition ${
                    selected
                      ? 'bg-[var(--rh-surface-active)] before:absolute before:inset-y-1.5 before:left-0 before:w-[2px] before:rounded-r before:bg-[var(--rh-accent)]'
                      : 'hover:bg-[var(--rh-surface-hover)]'
                  }`}
                >
                  {showRepoEyebrow && (
                    <div
                      className="mb-0.5 truncate font-mono text-[10px] text-[var(--rh-muted)]"
                      title={`${pr.owner}/${pr.repo}`}
                    >
                      {repoShortLabel}
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 line-clamp-2 text-[12.5px] font-medium leading-[1.35] tracking-[-0.01em] text-[var(--rh-text)]">
                      {pr.isDraft && (
                        <span className="mr-1.5 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 text-[9.5px] font-semibold tracking-wide text-[var(--rh-muted)]">
                          DRAFT
                        </span>
                      )}
                      {pr.title}
                    </div>
                    <div className="flex shrink-0 items-center gap-1 pt-0.5">
                      <CiDot status={pr.ciStatus} />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStar(pr, !starred);
                        }}
                        title="Toggle Deep Dive Star (s)"
                        aria-label="Toggle Deep Dive Star"
                        className="rounded p-0.5 transition hover:bg-[var(--rh-surface-hover)]"
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${
                            starred
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-[var(--rh-muted)]'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-[11px] tabular-nums text-[var(--rh-muted)]">
                      <span
                        className="shrink-0 font-mono"
                        title={`${pr.owner}/${pr.repo}#${pr.number}`}
                      >
                        #{pr.number}
                      </span>
                      <span className="shrink-0 opacity-50">·</span>
                      <span className="min-w-0 truncate">@{pr.author.login}</span>
                      <span className="shrink-0 opacity-50">·</span>
                      <span className="shrink-0 font-mono text-emerald-600 dark:text-emerald-400">
                        +{pr.additions}
                      </span>
                      <span className="shrink-0 font-mono text-rose-600 dark:text-rose-400">
                        -{pr.deletions}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {pr.hasNewCommits && (
                        <span
                          title="New commits pushed since last review"
                          className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300"
                        >
                          Delta
                        </span>
                      )}
                      {verdictStyle ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${verdictStyle.pillClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${verdictStyle.dotClass}`}
                          />
                          {verdict}
                        </span>
                      ) : (
                        <span className="text-[10px] text-[var(--rh-muted)]">
                          Unreviewed
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            });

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
