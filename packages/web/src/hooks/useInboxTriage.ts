import type { InboxScope } from '@review-hub/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { InboxLocalTarget, InboxPullRequest } from '../lib/api.js';
import type { PrSizeTier } from '../lib/format-meta.js';
import {
  buildVisibleNavTargets,
  classifyPrTurnStatus,
  collectExpandedOrderedPrs,
  computePrStackMap,
  countActiveSecondaryFilters,
  filterInboxPrs,
  groupInboxPrs,
  type InboxAiVerdictFilter,
  type InboxGroupBy,
  type InboxSortBy,
  type InboxStatusFilter,
  isBotPr,
  listRepoOptions,
  sortInboxPrs,
} from '../lib/inbox-view.js';

export type InboxFilter = InboxStatusFilter;

const PR_REF_PATTERN =
  /^(?:https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+(?:[/?#].*)?|[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#\d+)$/i;

const REPO_REF_PATTERN =
  /^(?:https?:\/\/[^/]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?(?:\.git)?(?:\/pulls)?\/?(?:\?[^#]*)?|[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?)$/i;

const LOCAL_PATH_PATTERN = /^(?:\/|~\/|\.\.?\/|[A-Za-z]:[\\/])/;

const FILTERS: InboxFilter[] = [
  'Needs Review',
  'Waiting',
  'Approved',
  'All',
  'Starred',
];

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

export interface UseInboxTriageOptions {
  prs: InboxPullRequest[];
  localTargets: InboxLocalTarget[];
  scope: InboxScope;
  watchedRepos: string[];
  viewerLogin?: string | null;
  onChangeScope: (scope: InboxScope) => void;
  onOpenPrRef: (ref: string) => Promise<void>;
  onAddWatchedRepo: (ref: string) => Promise<void>;
  onAddLocalRepo?: (path: string) => Promise<void>;
}

export function useInboxTriage({
  prs,
  localTargets,
  scope,
  watchedRepos,
  viewerLogin,
  onChangeScope,
  onOpenPrRef,
  onAddWatchedRepo,
  onAddLocalRepo,
}: UseInboxTriageOptions) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>(() =>
    readStoredValue(
      'rh-inbox-status-filter',
      ['All', 'Needs Review', 'Waiting', 'Approved', 'Starred'],
      'All',
    ),
  );
  const [groupBy, setGroupBy] = useState<InboxGroupBy>(() =>
    readStoredValue('rh-inbox-group-by', ['repo', 'status', 'none'], 'repo'),
  );
  const [sortBy, setSortBy] = useState<InboxSortBy>(() =>
    readStoredValue(
      'rh-inbox-sort-by',
      ['updated', 'priority', 'ai_verdict', 'smallest', 'largest'],
      'updated',
    ),
  );
  const [hideDrafts, setHideDrafts] = useState<boolean>(() =>
    readStoredBool('rh-inbox-hide-drafts', false),
  );
  const [hideBots, setHideBots] = useState<boolean>(() =>
    readStoredBool('rh-inbox-hide-bots', false),
  );
  const [sizeFilter, setSizeFilter] = useState<PrSizeTier | null>(null);
  const [aiVerdictFilter, setAiVerdictFilter] =
    useState<InboxAiVerdictFilter | null>(null);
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
  useEffect(
    () => writeStored('rh-inbox-status-filter', filter),
    [filter],
  );
  useEffect(() => writeStored('rh-inbox-group-by', groupBy), [groupBy]);
  useEffect(() => writeStored('rh-inbox-sort-by', sortBy), [sortBy]);
  useEffect(
    () => writeStored('rh-inbox-hide-drafts', String(hideDrafts)),
    [hideDrafts],
  );
  useEffect(
    () => writeStored('rh-inbox-hide-bots', String(hideBots)),
    [hideBots],
  );
  useEffect(
    () =>
      writeStored(
        'rh-inbox-collapsed-groups',
        JSON.stringify(Array.from(collapsedGroups)),
      ),
    [collapsedGroups],
  );

  const toggleGroupCollapsed = useCallback((key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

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
      if (repoLower && `${pr.owner}/${pr.repo}`.toLowerCase() !== repoLower) {
        return acc;
      }
      return acc + (pr.isDraft ? 1 : 0);
    }, 0);
  }, [prs, effectiveRepoFilter]);

  const botCount = useMemo(() => {
    const repoLower = effectiveRepoFilter?.toLowerCase() ?? null;
    return prs.reduce((acc, pr) => {
      if (repoLower && `${pr.owner}/${pr.repo}`.toLowerCase() !== repoLower) {
        return acc;
      }
      return acc + (isBotPr(pr) ? 1 : 0);
    }, 0);
  }, [prs, effectiveRepoFilter]);

  const stackMap = useMemo(() => computePrStackMap(prs), [prs]);

  const basePrsForStatusCounts = useMemo(
    () =>
      filterInboxPrs(prs, {
        search: '',
        statusFilter: 'All',
        repoFilter: effectiveRepoFilter,
        hideDrafts,
        hideBots,
        sizeFilter,
        aiVerdictFilter,
        viewerLogin,
      }),
    [prs, effectiveRepoFilter, hideDrafts, hideBots, sizeFilter, aiVerdictFilter, viewerLogin],
  );

  const filterCounts = useMemo(() => {
    const counts: Record<InboxFilter, number> = {
      'Needs Review': 0,
      Waiting: 0,
      Approved: 0,
      All: basePrsForStatusCounts.length,
      Starred: 0,
    };
    for (const pr of basePrsForStatusCounts) {
      const turnStatus = classifyPrTurnStatus(pr, viewerLogin);
      counts[turnStatus] += 1;
      if (pr.localState?.starred) counts.Starred += 1;
    }
    return counts;
  }, [basePrsForStatusCounts, viewerLogin]);

  const availableFilters = useMemo(
    () =>
      FILTERS.filter(
        (f) =>
          f === 'Needs Review' ||
          f === 'Waiting' ||
          f === 'Approved' ||
          f === 'All' ||
          f === filter ||
          filterCounts[f] > 0,
      ),
    [filter, filterCounts],
  );

  const statusToggleFilters = useMemo(
    () =>
      availableFilters.filter(
        (f): f is Exclude<InboxFilter, 'All'> => f !== 'All',
      ),
    [availableFilters],
  );

  const filteredSorted = useMemo(() => {
    const matched = filterInboxPrs(prs, {
      search,
      statusFilter: filter,
      repoFilter: effectiveRepoFilter,
      hideDrafts,
      hideBots,
      sizeFilter,
      aiVerdictFilter,
      viewerLogin,
    });
    return sortInboxPrs(matched, sortBy, viewerLogin);
  }, [
    prs,
    search,
    filter,
    effectiveRepoFilter,
    hideDrafts,
    hideBots,
    sizeFilter,
    aiVerdictFilter,
    sortBy,
    viewerLogin,
  ]);

  const filteredLocalTargets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localTargets.filter((target) => {
      if (q) {
        const hay =
          `${target.repoName} ${target.branch} ${target.baseRef} ${target.repoPath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (aiVerdictFilter) {
        const normalized = target.localState?.latestVerdict ?? 'Unreviewed';
        if (normalized !== aiVerdictFilter) return false;
      }
      if (filter === 'Starred') {
        return Boolean(target.localState?.starred);
      }
      if (filter === 'Waiting') {
        return false;
      }
      if (filter === 'Approved') {
        return (
          target.localState?.latestVerdict === 'LGTM' && !target.hasNewChanges
        );
      }
      if (filter === 'Needs Review') {
        return (
          !target.localState?.latestVerdict ||
          target.hasNewChanges ||
          target.localState.latestVerdict !== 'LGTM'
        );
      }
      return true;
    });
  }, [localTargets, search, filter, aiVerdictFilter]);

  const groups = useMemo(
    () => groupInboxPrs(filteredSorted, groupBy, viewerLogin),
    [filteredSorted, groupBy, viewerLogin],
  );
  const visibleNavTargets = useMemo(
    () =>
      buildVisibleNavTargets({
        filteredLocalTargets,
        groups,
        collapsedGroups,
      }),
    [filteredLocalTargets, groups, collapsedGroups],
  );
  const autoAdvanceOrderedPrs = useMemo(
    () => collectExpandedOrderedPrs(groups, collapsedGroups),
    [groups, collapsedGroups],
  );

  const isRepoGrouped =
    groupBy === 'repo' && groups.length > 0 && groups[0]?.key !== '__flat__';
  const showRepoEyebrow = !isRepoGrouped && repoOptions.length > 1;

  const unreviewedFiltered = useMemo(
    () => filteredSorted.filter((p) => !p.localState?.latestVerdict),
    [filteredSorted],
  );
  const unreviewedTop = useMemo(
    () => unreviewedFiltered.slice(0, 3),
    [unreviewedFiltered],
  );

  const hasCustomView =
    scope !== 'all' ||
    groupBy !== 'repo' ||
    sortBy !== 'updated' ||
    hideDrafts ||
    hideBots ||
    effectiveRepoFilter !== null;

  const hasAnyFilter =
    scope !== 'all' ||
    Boolean(search.trim()) ||
    filter !== 'All' ||
    hideDrafts ||
    hideBots ||
    sizeFilter !== null ||
    aiVerdictFilter !== null ||
    effectiveRepoFilter !== null;

  const activeSecondaryFilterCount = useMemo(
    () =>
      countActiveSecondaryFilters({
        aiVerdictFilter,
        sizeFilter,
        repoFilter: effectiveRepoFilter,
        hideDrafts,
        hideBots,
      }),
    [aiVerdictFilter, sizeFilter, effectiveRepoFilter, hideDrafts, hideBots],
  );

  const resetSecondaryFilters = useCallback(() => {
    setAiVerdictFilter(null);
    setSizeFilter(null);
    setRepoFilter(null);
    setHideDrafts(false);
    setHideBots(false);
  }, []);

  const resetView = useCallback(() => {
    onChangeScope('all');
    setGroupBy('repo');
    setSortBy('updated');
    setHideDrafts(false);
    setHideBots(false);
    setRepoFilter(null);
  }, [onChangeScope]);

  const resetAllFilters = useCallback(() => {
    onChangeScope('all');
    setSearch('');
    setFilter('All');
    setHideDrafts(false);
    setHideBots(false);
    setSizeFilter(null);
    setAiVerdictFilter(null);
    setRepoFilter(null);
  }, [onChangeScope]);

  const toggleRepoFilter = useCallback((slug: string) => {
    setRepoFilter((cur) =>
      cur?.toLowerCase() === slug.toLowerCase() ? null : slug,
    );
  }, []);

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

  const submitRef = useCallback(
    async (rawRef: string, fromSearch = false) => {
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
    },
    [onAddLocalRepo, onAddWatchedRepo, onOpenPrRef],
  );

  return {
    totalPrCount: prs.length,
    search,
    setSearch,
    filter,
    setFilter,
    groupBy,
    setGroupBy,
    sortBy,
    setSortBy,
    hideDrafts,
    setHideDrafts,
    hideBots,
    setHideBots,
    sizeFilter,
    setSizeFilter,
    aiVerdictFilter,
    setAiVerdictFilter,
    repoFilter,
    setRepoFilter,
    toggleRepoFilter,
    repoOptions,
    repoLabelBySlug,
    effectiveRepoFilter,
    draftCount,
    botCount,
    stackMap,
    filterCounts,
    availableFilters,
    statusToggleFilters,
    filteredSorted,
    filteredLocalTargets,
    groups,
    collapsedGroups,
    toggleGroupCollapsed,
    visibleNavTargets,
    autoAdvanceOrderedPrs,
    visibleOrderedPrs: autoAdvanceOrderedPrs,
    isRepoGrouped,
    showRepoEyebrow,
    unreviewedFiltered,
    unreviewedTop,
    hasCustomView,
    hasAnyFilter,
    activeSecondaryFilterCount,
    resetSecondaryFilters,
    resetView,
    resetAllFilters,
    openBoxVisible,
    setOpenBoxVisible,
    prRefInput,
    setPrRefInput,
    inputRefKind,
    searchRefKind,
    searchAlreadyWatched,
    resolvingRef,
    refError,
    setRefError,
    submitRef,
  };
}
