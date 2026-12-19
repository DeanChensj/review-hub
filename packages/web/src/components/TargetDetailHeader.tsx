import type {
  LocalWorkspaceTarget,
  PrLocalState,
  PullRequestDetail,
  ReviewCapabilities,
  ReviewSession,
} from '@review-hub/shared';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ExternalLink,
  GitBranch,
  Layers,
  Star,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  computePrSize,
  formatRelativeTime,
  isStackedBaseRef,
} from '../lib/format-meta.js';
import { sanitizeUrl } from '../lib/markdown.js';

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
  const [checksOpen, setChecksOpen] = useState(false);

  useEffect(() => {
    setChecksOpen(false);
  }, [pr?.id]);

  const failedChecks = pr?.failedChecks ?? [];
  const hasCiFailure = Boolean(
    pr && (pr.ciStatus === 'FAILURE' || failedChecks.length > 0),
  );
  const hasConflict = pr?.mergeable === 'CONFLICTING';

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

        {hasConflict && (
          <>
            <span className="opacity-40">·</span>
            <span
              title="This pull request has merge conflicts"
              className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.25 font-mono text-[10px] font-medium text-rose-700 dark:text-rose-400"
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              Conflict
            </span>
          </>
        )}

        {hasCiFailure && (
          <>
            <span className="opacity-40">·</span>
            {failedChecks.length > 0 ? (
              <button
                type="button"
                onClick={() => setChecksOpen((o) => !o)}
                aria-expanded={checksOpen}
                title="View failed CI checks"
                className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.25 font-mono text-[10px] font-medium text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-400"
              >
                <XCircle className="h-2.5 w-2.5" />
                <span>{failedChecks.length} CI failed</span>
                <ChevronDown
                  className={`h-2.5 w-2.5 transition-transform ${checksOpen ? 'rotate-180' : ''}`}
                />
              </button>
            ) : (
              <span
                title="CI checks failed"
                className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.25 font-mono text-[10px] font-medium text-rose-700 dark:text-rose-400"
              >
                <XCircle className="h-2.5 w-2.5" />
                CI Failed
              </span>
            )}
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

      {checksOpen && failedChecks.length > 0 && (
        <div className="mt-2 space-y-1 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[11px]">
          {failedChecks.map((check, idx) => {
            const safeUrl = sanitizeUrl(check.detailsUrl);
            return (
              <div
                key={`${check.name}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <XCircle className="h-3 w-3 shrink-0 text-rose-500" />
                  <span className="truncate font-mono text-[11px] font-medium text-[var(--rh-text)]">
                    {check.name}
                  </span>
                  {check.conclusion && (
                    <span className="shrink-0 rounded bg-rose-500/12 px-1 py-0.25 font-mono text-[9.5px] font-semibold uppercase text-rose-700 dark:text-rose-400">
                      {check.conclusion}
                    </span>
                  )}
                </div>
                {safeUrl && (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-rose-700 hover:underline dark:text-rose-300"
                  >
                    <span>Details</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
