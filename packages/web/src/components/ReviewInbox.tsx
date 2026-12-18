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
  onSelectPr: (pr: InboxPullRequest) => void;
  onRefresh: () => void;
  onToggleStar: (pr: InboxPullRequest, starred: boolean) => void;
  onOpenPrRef: (ref: string) => Promise<void>;
  onBatchReviewTopN: (prs: InboxPullRequest[]) => Promise<void>;
  onCollapse?: () => void;
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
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
  onSelectPr,
  onRefresh,
  onToggleStar,
  onOpenPrRef,
  onBatchReviewTopN,
  onCollapse,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('All');
  const [prRefInput, setPrRefInput] = useState('');
  const [resolvingRef, setResolvingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [topN, setTopN] = useState(3);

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

  const unreviewedTop = useMemo(
    () =>
      filtered
        .filter((p) => !p.localState?.latestVerdict)
        .slice(0, Math.max(1, topN)),
    [filtered, topN],
  );

  const handleOpenRef = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = prRefInput.trim();
    if (!val) return;
    setResolvingRef(true);
    setRefError(null);
    try {
      await onOpenPrRef(val);
      setPrRefInput('');
    } catch (err) {
      setRefError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingRef(false);
    }
  };

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)]">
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

      {/* Quick open any PR URL or owner/repo#num */}
      <form
        onSubmit={(e) => void handleOpenRef(e)}
        className="border-b border-[var(--rh-border)] p-2"
      >
        <div className="flex gap-1">
          <input
            type="text"
            value={prRefInput}
            onChange={(e) => setPrRefInput(e.target.value)}
            placeholder="Open owner/repo#123 or URL..."
            className="min-w-0 flex-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
          />
          <button
            type="submit"
            disabled={resolvingRef || !prRefInput.trim()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-2 py-1 text-xs font-medium hover:bg-[var(--rh-accent)] hover:text-white disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            Open
          </button>
        </div>
        {refError && (
          <p className="mt-1 truncate text-[11px] text-rose-500">{refError}</p>
        )}
      </form>

      {/* Search + Batch Trigger */}
      <div className="space-y-2 border-b border-[var(--rh-border)] p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-[var(--rh-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter PRs, repo, author..."
            className="w-full rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] py-1 pl-7 pr-2 text-xs outline-none focus:border-[var(--rh-accent)]"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                filter === f
                  ? 'bg-[var(--rh-accent)] text-white'
                  : 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
              }`}
            >
              {f === 'Starred' ? '★ Deep Dive' : f}
            </button>
          ))}
        </div>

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
            disabled={batchRunning || unreviewedTop.length === 0}
            onClick={() => void onBatchReviewTopN(unreviewedTop)}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-[var(--rh-accent)] px-2 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            {batchRunning
              ? 'Batch Running...'
              : `AI Review Top ${unreviewedTop.length}`}
          </button>
        </div>
      </div>

      {/* PR List */}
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
                <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rh-muted)]">
                  <span className="truncate font-mono">
                    {pr.owner}/{pr.repo}#{pr.number}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <CiDot status={pr.ciStatus} />
                    <span>{formatRelativeTime(pr.updatedAt)}</span>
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

                <div className="mt-1 line-clamp-2 text-xs font-medium leading-snug text-[var(--rh-text)]">
                  {pr.isDraft && (
                    <span className="mr-1 rounded bg-slate-500/20 px-1 py-0.5 text-[10px] font-semibold">
                      DRAFT
                    </span>
                  )}
                  {pr.title}
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--rh-muted)]">
                    <span>@{pr.author.login}</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      +{pr.additions}
                    </span>
                    <span className="font-mono text-rose-600 dark:text-rose-400">
                      -{pr.deletions}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {pr.activeDraftCount > 0 && (
                      <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--rh-accent)]">
                        {pr.activeDraftCount}d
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
