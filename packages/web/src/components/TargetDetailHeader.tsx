import type {
  LocalWorkspaceTarget,
  PrLocalState,
  PullRequestDetail,
  ReviewCapabilities,
  ReviewSession,
  ReviewVerdict,
} from '@review-hub/shared';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  GitBranch,
  Layers,
  RotateCcw,
  Star,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  computePrSize,
  formatRelativeTime,
  isStackedBaseRef,
} from '../lib/format-meta.js';

interface TargetDetailHeaderProps {
  pr: PullRequestDetail | null;
  localTarget: LocalWorkspaceTarget | null;
  localState: PrLocalState | null;
  activeSession: ReviewSession | null;
  capabilities: ReviewCapabilities;
  verdict: ReviewVerdict | null;
  enabledDraftCount: number;
  isBusy: boolean;
  autoReviewEnabled: boolean;
  autoReviewRunningPrIds: string[];
  onToggleAutoReview: () => void;
  onToggleStar: (starred: boolean) => void;
  onToggleDismiss?: (dismissed: boolean) => void;
  onQuickApprove?: () => void;
}

export const TargetDetailHeader: React.FC<TargetDetailHeaderProps> = ({
  pr,
  localTarget,
  localState,
  activeSession,
  capabilities,
  verdict,
  enabledDraftCount,
  isBusy,
  autoReviewEnabled,
  autoReviewRunningPrIds,
  onToggleAutoReview,
  onToggleStar,
  onToggleDismiss,
  onQuickApprove,
}) => {
  const [copiedSession, setCopiedSession] = useState(false);

  const title = pr ? pr.title : localTarget ? localTarget.repoName : '';
  const additions = pr ? pr.additions : (localTarget?.additions ?? 0);
  const deletions = pr ? pr.deletions : (localTarget?.deletions ?? 0);
  const changedFiles = pr ? pr.changedFiles : (localTarget?.changedFiles ?? 0);
  const updatedAt = pr ? pr.updatedAt : localTarget?.updatedAt;
  const sizeMeta = useMemo(
    () => computePrSize(additions, deletions),
    [additions, deletions],
  );
  const relTime = useMemo(() => formatRelativeTime(updatedAt), [updatedAt]);
  const starred = Boolean(localState?.starred);
  const dismissed = Boolean(localState?.dismissed);
  const stacked = pr ? isStackedBaseRef(pr.baseRef) : false;
  const shortSessionId = activeSession ? activeSession.id.slice(0, 8) : null;
  const autoRunningCount = autoReviewRunningPrIds.length;
  const highlightLgtm = verdict === 'LGTM' && enabledDraftCount === 0;

  const handleCopySession = () => {
    if (!activeSession) return;
    void navigator.clipboard?.writeText(activeSession.id).then(() => {
      setCopiedSession(true);
      window.setTimeout(() => setCopiedSession(false), 1600);
    });
  };

  if (!pr && !localTarget) return null;

  return (
    <div className="shrink-0 bg-[var(--rh-surface)] px-3 pb-1.5 pt-2.5">
      {/* Row 1: Calm Title + Understated Ghost Actions */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h1
            className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[var(--rh-text)]"
            title={title}
          >
            {title}
          </h1>
          {pr ? (
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              title={`Open ${pr.owner}/${pr.repo}#${pr.number} on GitHub`}
              className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11.5px] font-medium tabular-nums text-[var(--rh-accent)] hover:underline"
            >
              <span>#{pr.number}</span>
              <ExternalLink className="h-2.5 w-2.5 opacity-80" />
            </a>
          ) : (
            localTarget && (
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[var(--rh-muted)]">
                <GitBranch className="h-3 w-3" />
                <span>{localTarget.branch}</span>
              </span>
            )
          )}
          {pr && capabilities.defaultPerspective === 'self' && (
            <span className="hidden shrink-0 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-accent)] sm:inline">
              Self-Review
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onToggleStar(!starred)}
            title="Toggle Deep Dive Star (s)"
            aria-label="Toggle Deep Dive Star"
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
              starred
                ? 'text-amber-500 hover:bg-amber-500/12'
                : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${starred ? 'fill-amber-400' : ''}`} />
          </button>

          {pr && onToggleDismiss && (
            <button
              type="button"
              onClick={() => onToggleDismiss(!dismissed)}
              title={
                dismissed
                  ? 'Restore PR to inbox (local only)'
                  : 'Hide PR from inbox as Not Me (local only)'
              }
              className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                dismissed
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              {dismissed ? (
                <>
                  <RotateCcw className="h-3 w-3" />
                  <span className="hidden sm:inline">Restore</span>
                </>
              ) : (
                <>
                  <EyeOff className="h-3 w-3" />
                  <span className="hidden sm:inline">Not Me</span>
                </>
              )}
            </button>
          )}

          {pr && capabilities.canApprove && onQuickApprove && (
            <button
              type="button"
              onClick={onQuickApprove}
              title="Open publish dialog pre-selected to Approve (requires confirmation)"
              className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                highlightLgtm
                  ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-emerald-600 dark:hover:text-emerald-400'
              }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>LGTM</span>
            </button>
          )}

          {pr && (
            <button
              type="button"
              onClick={onToggleAutoReview}
              aria-pressed={autoReviewEnabled}
              title={
                autoReviewEnabled
                  ? `Auto-review ON${autoRunningCount > 0 ? ` (${autoRunningCount} running)` : ''} — runs locally, never writes to GitHub`
                  : 'Auto-review OFF — click to enable background local reviews'
              }
              className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                autoReviewEnabled
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  autoRunningCount > 0
                    ? 'animate-pulse bg-emerald-500'
                    : autoReviewEnabled
                      ? 'bg-emerald-500'
                      : 'bg-[var(--rh-muted)]/60'
                }`}
              />
              <span className="hidden md:inline">Auto</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Clean Typographic Metadata Strip (only Size is a pill) */}
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--rh-muted)]">
        <span
          title={`+${additions} / -${deletions} across ${changedFiles} file${changedFiles === 1 ? '' : 's'}`}
          className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.25 font-mono text-[10px] font-semibold tabular-nums ${sizeMeta.badgeClass}`}
        >
          {sizeMeta.shortLabel}
        </span>

        {isBusy && (
          <>
            <span className="opacity-40">·</span>
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.25 font-mono text-[10px] font-medium text-[var(--rh-accent)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
              Running
            </span>
          </>
        )}

        {pr && (
          <>
            <span className="opacity-40">·</span>
            <span className="shrink-0 font-mono text-[10.5px] text-[var(--rh-text-secondary)]">
              @{pr.author.login}
            </span>
            <span className="hidden opacity-40 md:inline">·</span>
            <span
              className="hidden max-w-[280px] truncate font-mono text-[10.5px] md:inline"
              title={`${pr.headRef} → ${pr.baseRef}`}
            >
              {pr.headRef} → {pr.baseRef}
            </span>
            {stacked && (
              <span
                title={`Stacked onto branch ${pr.baseRef}`}
                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-violet-500/12 px-1 py-0.25 text-[9.5px] font-medium text-violet-700 dark:text-violet-300"
              >
                <Layers className="h-2.5 w-2.5" />
                stacked
              </span>
            )}
          </>
        )}

        {localTarget && !localTarget.isDefaultBranch && (
          <>
            <span className="opacity-40">·</span>
            <span className="shrink-0 font-mono text-[10.5px]">
              ← {localTarget.baseRef}
            </span>
          </>
        )}

        {relTime && (
          <>
            <span className="opacity-40">·</span>
            <span className="shrink-0 tabular-nums text-[10.5px]" title={updatedAt}>
              {relTime}
            </span>
          </>
        )}

        {shortSessionId && (
          <>
            <span className="hidden opacity-40 sm:inline">·</span>
            <button
              type="button"
              onClick={handleCopySession}
              title={`Copy session ID ${activeSession?.id}`}
              className="hidden shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums text-[var(--rh-muted)] transition hover:text-[var(--rh-text)] sm:inline-flex"
            >
              {copiedSession ? (
                <>
                  <Check className="h-2.5 w-2.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <span>#{shortSessionId}</span>
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
