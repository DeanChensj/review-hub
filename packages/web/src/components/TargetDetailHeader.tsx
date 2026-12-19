import type {
  LocalWorkspaceTarget,
  PrLocalState,
  PullRequestDetail,
  ReviewCapabilities,
  ReviewSession,
} from '@review-hub/shared';
import { Check, ExternalLink, GitBranch, Layers, Star } from 'lucide-react';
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
  isBusy: boolean;
  onToggleStar: (starred: boolean) => void;
}

export const TargetDetailHeader: React.FC<TargetDetailHeaderProps> = ({
  pr,
  localTarget,
  localState,
  activeSession,
  capabilities,
  isBusy,
  onToggleStar,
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
  const stacked = pr ? isStackedBaseRef(pr.baseRef) : false;
  const shortSessionId = activeSession ? activeSession.id.slice(0, 8) : null;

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
      {/* Row 1: Calm Title + Star */}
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

        <button
          type="button"
          onClick={() => onToggleStar(!starred)}
          title="Toggle Deep Dive Star (s)"
          aria-label="Toggle Deep Dive Star"
          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition ${
            starred
              ? 'text-amber-500 hover:bg-amber-500/12'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
          }`}
        >
          <Star className={`h-3.5 w-3.5 ${starred ? 'fill-amber-400' : ''}`} />
        </button>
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
