import { CheckCircle2, CircleDot, Clock, Star, XCircle } from 'lucide-react';
import React from 'react';
import type { InboxPullRequest } from '../../lib/api.js';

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
  onSelect: (pr: InboxPullRequest) => void;
  onToggleStar: (pr: InboxPullRequest, starred: boolean) => void;
}

export const InboxPrCard: React.FC<InboxPrCardProps> = ({
  pr,
  selected,
  showRepoEyebrow,
  repoShortLabel,
  onSelect,
  onToggleStar,
}) => {
  const verdict = pr.localState?.latestVerdict ?? null;
  const verdictStyle = verdictBadgeStyle(verdict);
  const starred = pr.localState?.starred ?? false;

  return (
    <div
      onClick={() => onSelect(pr)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(pr);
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
            <span className="text-[10px] text-[var(--rh-muted)]">Unreviewed</span>
          )}
        </div>
      </div>
    </div>
  );
};
