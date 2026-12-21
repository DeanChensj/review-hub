import {
  CheckCircle2,
  CircleDot,
  Clock,
  MessageSquareText,
  Star,
  XCircle,
} from 'lucide-react';
import React from 'react';
import type { InboxPullRequest } from '../../lib/api.js';
import {
  computePrSize,
  formatRelativeTime,
  isStackedBaseRef,
} from '../../lib/format-meta.js';
import type { PrStackInfo } from '../../lib/inbox-view.js';
import type { PrCardJobStatus } from '../../lib/job-state.js';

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

function aiVerdictLabel(verdict: string): string {
  switch (verdict) {
    case 'LGTM with Nits':
      return 'AI: Nits';
    case 'Needs Work':
      return 'AI: Needs Work';
    case 'LGTM':
      return 'AI: LGTM';
    default:
      return `AI: ${verdict}`;
  }
}

function CiDot({ status }: { status: InboxPullRequest['ciStatus'] }) {
  if (status === 'SUCCESS') {
    return (
      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-label="CI Passed" />
    );
  }
  if (status === 'FAILURE') {
    return <XCircle className="h-3.5 w-3.5 text-rose-500" aria-label="CI Failed" />;
  }
  if (status === 'PENDING') {
    return <Clock className="h-3.5 w-3.5 text-amber-500" aria-label="CI Pending" />;
  }
  return (
    <CircleDot
      className="h-3.5 w-3.5 text-[var(--rh-muted)]"
      aria-label="CI Unknown"
    />
  );
}

interface InboxPrCardProps {
  pr: InboxPullRequest;
  selected: boolean;
  showRepoEyebrow: boolean;
  repoShortLabel: string;
  isMine?: boolean;
  showMineLabel?: boolean;
  stackInfo?: PrStackInfo;
  jobStatus?: PrCardJobStatus;
  onSelect: (pr: InboxPullRequest) => void;
  onToggleStar: (pr: InboxPullRequest, starred: boolean) => void;
}

export const InboxPrCard: React.FC<InboxPrCardProps> = ({
  pr,
  selected,
  showRepoEyebrow,
  repoShortLabel,
  isMine,
  showMineLabel = true,
  stackInfo,
  jobStatus,
  onSelect,
  onToggleStar,
}) => {
  const verdict = pr.localState?.latestVerdict ?? null;
  const verdictStyle = verdictBadgeStyle(verdict);
  const starred = pr.localState?.starred ?? false;
  const sizeMeta = computePrSize(pr.additions, pr.deletions);
  const relTime = formatRelativeTime(pr.updatedAt);
  const stacked = Boolean(stackInfo) || isStackedBaseRef(pr.baseRef);
  const showMineBadge =
    showMineLabel && (isMine ?? Boolean(pr.isAuthoredByViewer));

  return (
    <div
      data-pr-id={pr.id}
      onClick={() => onSelect(pr)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(pr);
        }
      }}
      className={`group relative cursor-pointer px-3 py-2.5 transition ${
        selected
          ? 'bg-[var(--rh-surface-active)] before:absolute before:inset-y-1.5 before:left-0 before:w-[2px] before:rounded-r before:bg-[var(--rh-accent)]'
          : 'hover:bg-[var(--rh-surface-hover)]'
      }`}
    >
      {(showRepoEyebrow || relTime || stacked || showMineBadge) && (
        <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-[var(--rh-muted)]">
          <div className="flex min-w-0 items-center gap-1.5">
            {showMineBadge && (
              <span
                title="Authored by you"
                className="shrink-0 text-[9.5px] font-medium text-[var(--rh-muted)]"
              >
                Mine
              </span>
            )}
            {stackInfo && (
              <span
                title={
                  stackInfo.parentPrNumber
                    ? `Stacked PR ${stackInfo.index} of ${stackInfo.total} (after #${stackInfo.parentPrNumber})`
                    : `Stacked PR ${stackInfo.index} of ${stackInfo.total}`
                }
                className="shrink-0 rounded bg-violet-500/12 px-1 py-0.25 font-mono text-[9.5px] font-semibold tabular-nums text-violet-700 dark:text-violet-300"
              >
                #{stackInfo.index}/{stackInfo.total}
              </span>
            )}
            {showRepoEyebrow && (
              <span
                className="truncate font-mono"
                title={`${pr.owner}/${pr.repo}`}
              >
                {repoShortLabel}
              </span>
            )}
            {!stackInfo && stacked && (
              <span
                title={`Stacked onto ${pr.baseRef}`}
                className="truncate font-mono text-[9.5px] text-violet-600 dark:text-violet-400"
              >
                ↳ {pr.baseRef}
              </span>
            )}
          </div>
          {relTime && (
            <span className="shrink-0 tabular-nums" title={pr.updatedAt}>
              {relTime}
            </span>
          )}
        </div>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 line-clamp-2 text-[13px] font-medium leading-[1.35] tracking-[-0.01em] text-[var(--rh-text)]">
          {pr.isDraft && (
            <span className="mr-1.5 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 text-[9.5px] font-semibold tracking-wide text-[var(--rh-muted)]">
              DRAFT
            </span>
          )}
          {pr.title}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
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
          <span
            title={`+${pr.additions} / -${pr.deletions}`}
            className={`shrink-0 rounded px-1 py-0.25 font-mono text-[9.5px] font-semibold tabular-nums ${sizeMeta.badgeClass}`}
          >
            {sizeMeta.tier}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {pr.activeDraftCount > 0 && (
            <span
              title={`${pr.activeDraftCount} active private draft${pr.activeDraftCount === 1 ? '' : 's'}`}
              aria-label={`${pr.activeDraftCount} draft${pr.activeDraftCount === 1 ? '' : 's'}`}
              className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]"
            >
              <MessageSquareText className="h-2.5 w-2.5" aria-hidden="true" />
              {pr.activeDraftCount}
            </span>
          )}
          {pr.hasNewCommits ? (
            <span
              title="New commits pushed since last review"
              className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300"
            >
              Delta
            </span>
          ) : pr.reviewState === 'APPROVED' ? (
            <span
              title="Approved on GitHub"
              className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400"
            >
              Approved
            </span>
          ) : null}
          {jobStatus?.status === 'running' && (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-accent)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
              Running
            </span>
          )}
          {jobStatus?.status === 'failed' && (
            <span
              title={jobStatus.error ?? 'Last AI review failed'}
              className="rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-400"
            >
              Failed
            </span>
          )}
          {verdictStyle && verdict ? (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${verdictStyle.pillClass}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${verdictStyle.dotClass}`}
              />
              {aiVerdictLabel(verdict)}
            </span>
          ) : (
            jobStatus?.status !== 'running' &&
            jobStatus?.status !== 'failed' && (
              <span className="text-[10px] text-[var(--rh-muted)]">Unreviewed</span>
            )
          )}
        </div>
      </div>
    </div>
  );
};
