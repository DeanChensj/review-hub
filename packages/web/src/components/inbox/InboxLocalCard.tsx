import { BookOpen, GitBranch, MessageSquareText, Star, X } from 'lucide-react';
import React from 'react';
import type { InboxLocalTarget } from '../../lib/api.js';
import { computePrSize, formatRelativeTime } from '../../lib/format-meta.js';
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

interface InboxLocalCardProps {
  target: InboxLocalTarget;
  selected: boolean;
  jobStatus?: PrCardJobStatus;
  savedSkillLabel?: string | null;
  skillPickerOpen?: boolean;
  onOpenSkillPicker?: (target: InboxLocalTarget, rect: DOMRect) => void;
  onSelect: (target: InboxLocalTarget) => void;
  onToggleStar: (target: InboxLocalTarget, starred: boolean) => void;
  onRemovePinned?: (target: InboxLocalTarget) => void;
}

export const InboxLocalCard: React.FC<InboxLocalCardProps> = ({
  target,
  selected,
  jobStatus,
  savedSkillLabel = null,
  skillPickerOpen = false,
  onOpenSkillPicker,
  onSelect,
  onToggleStar,
  onRemovePinned,
}) => {
  const verdict = target.localState?.latestVerdict ?? null;
  const verdictStyle = verdictBadgeStyle(verdict);
  const starred = target.localState?.starred ?? false;
  const uncommittedCount = target.dirtyFileCount + target.untrackedFileCount;
  const hasDiff = target.changedFiles > 0;
  const sizeMeta = computePrSize(target.additions, target.deletions);
  const relTime = formatRelativeTime(target.updatedAt);

  return (
    <div
      data-pr-id={target.id}
      onClick={() => onSelect(target)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(target);
        }
      }}
      className={`group relative cursor-pointer px-3 py-2.5 transition ${
        selected
          ? 'bg-[var(--rh-surface-active)] before:absolute before:inset-y-1.5 before:left-0 before:w-[2px] before:rounded-r before:bg-[var(--rh-accent)]'
          : 'hover:bg-[var(--rh-surface-hover)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium leading-[1.35] tracking-[-0.01em] text-[var(--rh-text)]">
              {target.repoName}
            </span>
            {target.isWorktree && (
              <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-[var(--rh-muted)]">
                worktree
              </span>
            )}
          </div>
          <div
            className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10.5px] text-[var(--rh-muted)]"
            title={target.repoPath}
          >
            <GitBranch className="h-3 w-3 shrink-0" />
            <span className="truncate">{target.branch}</span>
            {!target.isDefaultBranch && (
              <span className="shrink-0 opacity-70">← {target.baseRef}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
          {onOpenSkillPicker &&
            (savedSkillLabel ? (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSkillPicker(target, e.currentTarget.getBoundingClientRect());
                }}
                title={`Repo review skill: ${savedSkillLabel} (click to change)`}
                aria-label={`Change review skill for ${target.repoName}`}
                className="inline-flex max-w-[72px] items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <BookOpen className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{savedSkillLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSkillPicker(target, e.currentTarget.getBoundingClientRect());
                }}
                title={`Set review skill for ${target.repoName}`}
                aria-label={`Set review skill for ${target.repoName}`}
                className={`rounded p-0.5 transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] ${
                  skillPickerOpen
                    ? 'text-[var(--rh-accent)] opacity-100'
                    : 'text-[var(--rh-muted)] opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
                }`}
              >
                <BookOpen className="h-3 w-3" />
              </button>
            ))}
          {target.pinned && onRemovePinned && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemovePinned(target);
              }}
              title="Remove pinned local repository"
              aria-label={`Remove ${target.repoName}`}
              className="rounded p-0.5 text-[var(--rh-muted)] opacity-0 transition hover:bg-[var(--rh-surface-hover)] hover:text-rose-500 focus-visible:opacity-100 group-hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleStar(target, !starred);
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
          {hasDiff ? (
            <>
              <span
                title={`+${target.additions} / -${target.deletions}`}
                className={`shrink-0 rounded px-1 py-0.25 font-mono text-[9.5px] font-semibold tabular-nums ${sizeMeta.badgeClass}`}
              >
                {sizeMeta.tier}
              </span>
              {uncommittedCount > 0 && (
                <span className="shrink-0 text-amber-600 dark:text-amber-400">
                  {uncommittedCount} dirty
                </span>
              )}
              {relTime && (
                <span className="shrink-0 tabular-nums text-[10px]" title={target.updatedAt}>
                  {relTime}
                </span>
              )}
            </>
          ) : (
            <span className="shrink-0 text-[var(--rh-muted)]">Clean</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {target.activeDraftCount > 0 && (
            <span
              title={`${target.activeDraftCount} active private draft${target.activeDraftCount === 1 ? '' : 's'}`}
              aria-label={`${target.activeDraftCount} draft${target.activeDraftCount === 1 ? '' : 's'}`}
              className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]"
            >
              <MessageSquareText className="h-2.5 w-2.5" aria-hidden="true" />
              {target.activeDraftCount}
            </span>
          )}
          {target.hasNewChanges && (
            <span
              title="Local changes detected since last review"
              className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300"
            >
              Delta
            </span>
          )}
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
            jobStatus?.status !== 'running' &&
            jobStatus?.status !== 'failed' && (
              <span className="text-[10px] text-[var(--rh-muted)]">
                {hasDiff ? 'Unreviewed' : 'No diff'}
              </span>
            )
          )}
        </div>
      </div>
    </div>
  );
};
