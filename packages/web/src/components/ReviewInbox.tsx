import type { InboxScope } from '@review-hub/shared';
import {
  CheckCircle2,
  CircleDot,
  Clock,
  PanelLeftClose,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { InboxPullRequest } from '../lib/api.js';

export type InboxFilter =
  | 'All'
  | 'Needs Work'
  | 'LGTM with Nits'
  | 'LGTM'
  | 'Unreviewed'
  | 'Starred';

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

function verdictBadgeClass(verdict: string | null | undefined): string {
  switch (verdict) {
    case 'LGTM':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    case 'LGTM with Nits':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
    case 'Needs Work':
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';
    default:
      return 'bg-slate-500/10 text-[var(--rh-muted)] border-[var(--rh-border)]';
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
  const [openBoxVisible, setOpenBoxVisible] = useState(false);
  const [prRefInput, setPrRefInput] = useState('');
  const [resolvingRef, setResolvingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [topN, setTopN] = useState(3);

  const filterCounts = useMemo(() => {
    const counts: Record<InboxFilter, number> = {
      All: prs.length,
      'Needs Work': 0,
      'LGTM with Nits': 0,
      LGTM: 0,
      Unreviewed: 0,
      Starred: 0,
    };
    for (const pr of prs) {
      const verdict = pr.localState?.latestVerdict ?? null;
      if (verdict === null) counts.Unreviewed += 1;
      else if (verdict in counts) counts[verdict] += 1;
      if (pr.localState?.starred) counts.Starred += 1;
    }
    return counts;
  }, [prs]);

  const availableFilters = useMemo(
    () => FILTERS.filter((f) => f === 'All' || f === filter || filterCounts[f] > 0),
    [filter, filterCounts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prs.filter((pr) => {
      const verdict = pr.localState?.latestVerdict ?? null;
      const starred = pr.localState?.starred ?? false;

      if (filter === 'Starred' && !starred) return false;
      if (filter === 'Unreviewed' && verdict !== null) return false;
      if (
        (filter === 'Needs Work' ||
          filter === 'LGTM with Nits' ||
          filter === 'LGTM') &&
        verdict !== filter
      ) {
        return false;
      }

      if (!q) return true;
      return (
        pr.title.toLowerCase().includes(q) ||
        `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase().includes(q) ||
        pr.author.login.toLowerCase().includes(q)
      );
    });
  }, [prs, search, filter]);

  const unreviewedFiltered = useMemo(
    () => filtered.filter((p) => !p.localState?.latestVerdict),
    [filtered],
  );
  const unreviewedTop = useMemo(
    () => unreviewedFiltered.slice(0, Math.max(1, topN)),
    [unreviewedFiltered, topN],
  );

  const repoDisplayMode = useMemo<'number' | 'repo' | 'full'>(() => {
    const fullSet = new Set(prs.map((p) => `${p.owner}/${p.repo}`));
    if (fullSet.size <= 1) return 'number';
    const nameSet = new Set(prs.map((p) => p.repo));
    return nameSet.size < fullSet.size ? 'full' : 'repo';
  }, [prs]);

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

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)]">
      {/* Header with + Open PR toggle, Refresh, Collapse */}
      <div className="flex items-center justify-between border-b border-[var(--rh-border)] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
            Review Inbox
          </span>
          <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--rh-muted)]">
            {prs.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setRefError(null);
              setOpenBoxVisible((v) => !v);
            }}
            title="Open PR or watch repository"
            className={`rounded p-1 transition ${
              openBoxVisible
                ? 'bg-[var(--rh-accent)]/15 text-[var(--rh-accent)]'
                : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh Review Inbox"
            className="rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse PR Queue"
              className="rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]"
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
          className="border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/40 p-2"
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
              className="min-w-0 flex-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
            />
            <button
              type="submit"
              disabled={resolvingRef || !prRefInput.trim()}
              className="rounded bg-[var(--rh-accent)] px-2 py-1 text-xs font-medium text-white disabled:opacity-40"
            >
              {inputRefKind === 'repo' ? 'Watch' : 'Open'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenBoxVisible(false);
                setRefError(null);
              }}
              className="rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]"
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

      {/* Unified Search + Compact Filter Dropdown + Conditional Batch */}
      <div className="space-y-1.5 border-b border-[var(--rh-border)] p-2">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-[var(--rh-muted)]" />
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
                      filtered.length === 0))
                ) {
                  e.preventDefault();
                  void submitRef(search, true);
                }
              }}
              placeholder="Filter, PR URL, or owner/repo..."
              className="w-full rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] py-1 pl-7 pr-2 text-xs outline-none focus:border-[var(--rh-accent)]"
            />
          </div>
          {(searchRefKind === 'pr' ||
            (searchRefKind === 'repo' && !searchAlreadyWatched)) && (
            <button
              type="button"
              disabled={resolvingRef}
              onClick={() => void submitRef(search, true)}
              className="shrink-0 rounded bg-[var(--rh-accent)] px-2 py-1 text-xs font-medium text-white disabled:opacity-40"
            >
              {searchRefKind === 'repo' ? 'Watch' : 'Open'}
            </button>
          )}
        </div>
        {!openBoxVisible && refError && (
          <p className="truncate text-[11px] text-rose-500">{refError}</p>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={scope}
            onChange={(e) => onChangeScope(e.target.value as InboxScope)}
            aria-label="Inbox repository scope"
            className="min-w-0 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] text-[var(--rh-text)] outline-none focus:border-[var(--rh-accent)]"
          >
            {SCOPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as InboxFilter)}
            aria-label="Filter PRs by review status"
            className="min-w-0 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] text-[var(--rh-text)] outline-none focus:border-[var(--rh-accent)]"
          >
            {availableFilters.map((f) => (
              <option key={f} value={f}>
                {f === 'Starred'
                  ? `★ Deep Dive (${filterCounts[f]})`
                  : `${f} (${filterCounts[f]})`}
              </option>
            ))}
          </select>
        </div>

        {watchedRepos.length > 0 && (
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
              className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-[var(--rh-accent)] px-2 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              {batchRunning
                ? 'Batch Running...'
                : `AI Review Top ${unreviewedTop.length}`}
            </button>
          </div>
        )}
      </div>

      {/* Denoised PR List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--rh-border)]">
        {filtered.length === 0 ? (
          <div className="p-4 text-center text-xs text-[var(--rh-muted)]">
            {loading ? 'Loading PR inbox...' : 'No matching PRs.'}
          </div>
        ) : (
          filtered.map((pr) => {
            const selected = pr.id === selectedPrId;
            const verdict = pr.localState?.latestVerdict ?? null;
            const starred = pr.localState?.starred ?? false;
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
                className={`cursor-pointer px-3 py-2.5 transition ${
                  selected
                    ? 'bg-[var(--rh-accent)]/10 border-l-2 border-l-[var(--rh-accent)]'
                    : 'hover:bg-[var(--rh-surface-2)]/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 line-clamp-2 text-xs font-medium leading-snug text-[var(--rh-text)]">
                    {pr.isDraft && (
                      <span className="mr-1 rounded bg-slate-500/20 px-1 py-0.5 text-[10px] font-semibold">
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
                      className="rounded p-0.5 hover:bg-[var(--rh-surface-2)]"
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
                  <div className="flex min-w-0 items-center gap-1.5 truncate text-[11px] text-[var(--rh-muted)]">
                    <span
                      className="truncate font-mono"
                      title={`${pr.owner}/${pr.repo}#${pr.number}`}
                    >
                      {repoDisplayMode === 'number'
                        ? `#${pr.number}`
                        : repoDisplayMode === 'full'
                          ? `${pr.owner}/${pr.repo}#${pr.number}`
                          : `${pr.repo}#${pr.number}`}
                    </span>
                    <span>·</span>
                    <span className="truncate">@{pr.author.login}</span>
                    <span>·</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      +{pr.additions}
                    </span>
                    <span className="font-mono text-rose-600 dark:text-rose-400">
                      -{pr.deletions}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {pr.hasNewCommits && (
                      <span
                        title="New commits pushed since last review"
                        className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300"
                      >
                        Delta
                      </span>
                    )}
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${verdictBadgeClass(verdict)}`}
                    >
                      {verdict ?? 'Unreviewed'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
