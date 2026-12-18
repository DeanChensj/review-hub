import type {
  CrossCheckResult,
  DraftComment,
  PrLocalState,
  ReviewSession,
} from '@review-hub/shared';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompareArrows,
  ListChecks,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { stripRedundantReportHeader } from '../lib/report.js';
import {
  formatToolTraceEntry,
  RawTraceInput,
  summarizeToolTrace,
} from '../lib/tool-trace.js';
import { RichMarkdown } from './RichMarkdown.js';

interface ReviewReportViewProps {
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  localState: PrLocalState | null;
  drafts: DraftComment[];
  isRunning: boolean;
  crossCheckRunning?: boolean;
  showEngineBadges?: boolean;
  deltaInfo?: {
    available: boolean;
    lastReviewedSha: string | null;
    headSha: string;
  } | null;
  onVerifyFixes?: () => Promise<void>;
  streamingText: string;
  traceItems: RawTraceInput[];
  crossCheckResult: CrossCheckResult | null;
  onJumpToDraft: (draft: DraftComment) => void;
  onJumpToFiles: () => void;
  onUpdateDraft: (
    draftId: string,
    patch: Partial<Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>>,
  ) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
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

function riskBadgeClass(risk: string | null | undefined): string {
  switch (risk) {
    case 'High':
      return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30';
    case 'Medium':
      return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30';
    case 'Low':
      return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    default:
      return 'border-[var(--rh-border)] text-[var(--rh-muted)]';
  }
}

function severityPillClass(severity: DraftComment['severity']): string {
  if (severity === 'blocking') return 'bg-rose-500/15 text-rose-500';
  if (severity === 'style') return 'bg-sky-500/15 text-sky-500';
  return 'bg-amber-500/15 text-amber-500';
}

export const ReviewReportView: React.FC<ReviewReportViewProps> = ({
  theme,
  session,
  localState,
  drafts,
  isRunning,
  crossCheckRunning = false,
  showEngineBadges = false,
  deltaInfo = null,
  onVerifyFixes,
  streamingText,
  traceItems,
  crossCheckResult,
  onJumpToDraft,
  onJumpToFiles,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [traceOpen, setTraceOpen] = useState(false);
  const anyRunning = isRunning || crossCheckRunning;

  const verdict =
    crossCheckResult?.combinedVerdict ??
    session?.verdict ??
    localState?.latestVerdict ??
    null;
  const risk =
    crossCheckResult?.combinedRisk ??
    session?.risk ??
    localState?.latestRisk ??
    null;
  const summary = session?.summary ?? localState?.latestSummary ?? null;

  const formattedTrace = useMemo(
    () => traceItems.map((item, idx) => formatToolTraceEntry(item, idx)),
    [traceItems],
  );
  const traceSummary = useMemo(
    () => summarizeToolTrace(formattedTrace),
    [formattedTrace],
  );

  const cleanedWalkthrough = useMemo(
    () =>
      session?.walkthroughMarkdown
        ? stripRedundantReportHeader(session.walkthroughMarkdown, {
            summary,
            verdict,
            risk,
          })
        : '',
    [session?.walkthroughMarkdown, summary, verdict, risk],
  );

  const enabledCount = drafts.filter((d) => d.enabled).length;
  const allEnabled = drafts.length > 0 && enabledCount === drafts.length;

  const handleToggleAll = async (enabled: boolean) => {
    await Promise.all(
      drafts
        .filter((d) => d.enabled !== enabled)
        .map((d) => onUpdateDraft(d.id, { enabled })),
    );
  };

  const hasReportBody = Boolean(verdict || summary || cleanedWalkthrough || formattedTrace.length > 0);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--rh-bg)]">
      <div className="mx-auto max-w-4xl space-y-4 p-5">
        {deltaInfo?.available && !anyRunning && onVerifyFixes && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-sky-800 dark:text-sky-200">
                New commits pushed since{' '}
                <code className="font-mono">
                  {deltaInfo.lastReviewedSha
                    ? deltaInfo.lastReviewedSha.slice(0, 7)
                    : 'previous review'}
                </code>
              </div>
              <div className="text-[11px] text-sky-700/90 dark:text-sky-300/80">
                Head is now <code className="font-mono">{deltaInfo.headSha.slice(0, 7)}</code>.
                Run incremental Verify Fixes to check only new commits and unresolved threads.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onVerifyFixes()}
              className="shrink-0 rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700"
            >
              Verify Fixes
            </button>
          </section>
        )}

        {/* Live streaming state */}
        {anyRunning && (
          <section className="rounded-lg border border-[var(--rh-accent)]/40 bg-[var(--rh-surface)] p-4">
            <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-accent)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--rh-accent)]" />
              {crossCheckRunning
                ? 'Running multi-agent compare in read-only worktree...'
                : 'Running read-only analysis...'}
            </div>
            {streamingText && (
              <RichMarkdown content={streamingText} theme={theme} />
            )}
          </section>
        )}

        {/* Unified Report Card (Verdict/Summary + Collapsed Trace + Walkthrough) */}
        {hasReportBody ? (
          <section className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-4 space-y-3">
            {(verdict || summary) && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {verdict && (
                      <span
                        className={`rounded border px-2 py-0.5 text-xs font-semibold ${verdictBadgeClass(verdict)}`}
                      >
                        {verdict}
                      </span>
                    )}
                    {risk && (
                      <span
                        className={`rounded border px-2 py-0.5 text-xs font-medium ${riskBadgeClass(risk)}`}
                      >
                        Risk: {risk}
                      </span>
                    )}
                    {session?.mode === 'delta' && (
                      <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                        Delta Verify
                      </span>
                    )}
                    {showEngineBadges && (crossCheckResult || session) && (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--rh-muted)]">
                        <GitCompareArrows className="h-3 w-3 text-[var(--rh-accent)]" />
                        {crossCheckResult
                          ? crossCheckResult.harnessIds.join(' + ')
                          : session?.harnessId}
                      </span>
                    )}
                  </div>

                  {drafts.length > 0 && (
                    <button
                      type="button"
                      onClick={onJumpToFiles}
                      className="text-xs font-medium text-[var(--rh-accent)] hover:underline"
                    >
                      Inspect {drafts.length} finding{drafts.length === 1 ? '' : 's'} in Diff →
                    </button>
                  )}
                </div>

                {summary && (
                  <p className="mt-2.5 text-sm leading-relaxed text-[var(--rh-text)]">
                    {summary}
                  </p>
                )}
              </div>
            )}

            {/* Cross-Check consensus breakdown when active */}
            {crossCheckResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--rh-accent)]/30 bg-[var(--rh-accent)]/5 px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rh-accent)]">
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Compare ({crossCheckResult.harnessIds.join(' + ')})
                </span>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400">
                    {crossCheckResult.consensusFindings.length} consensus
                  </span>
                  <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[var(--rh-muted)]">
                    {crossCheckResult.singleHarnessFindings.length} single-agent
                  </span>
                </div>
              </div>
            )}

            {/* Lightweight collapsible 1-line Read-Only Tool Trace */}
            {formattedTrace.length > 0 && (
              <div className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)]/60 text-xs">
                <button
                  type="button"
                  onClick={() => setTraceOpen((o) => !o)}
                  className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]/50"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    <span>{traceSummary.summaryText}</span>
                    {traceOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span className="font-mono text-[11px]">
                    {traceSummary.actionCount} steps
                  </span>
                </button>

                {traceOpen && (
                  <div className="max-h-48 overflow-y-auto border-t border-[var(--rh-border)] px-2.5 py-2 font-mono text-[11px] space-y-1">
                    {formattedTrace.map((entry) => {
                      const isToolSelfOnly =
                        entry.kind === 'tool' &&
                        (!entry.target || entry.target === entry.action);
                      const leftLabel = isToolSelfOnly ? 'inspect' : entry.action;
                      const rightLabel = isToolSelfOnly
                        ? entry.action
                        : entry.target || entry.action;
                      return (
                        <div key={entry.id} className="flex items-center gap-2">
                          {entry.kind === 'perm' ? (
                            <ShieldAlert
                              className={`h-3 w-3 shrink-0 ${
                                entry.granted ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            />
                          ) : (
                            <span className="w-16 shrink-0 truncate text-[var(--rh-muted)]">
                              {leftLabel}
                            </span>
                          )}
                          <span className="min-w-0 truncate text-[var(--rh-text)]">
                            {rightLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Walkthrough rendered directly without duplicate outer heading */}
            {cleanedWalkthrough && (
              <div className={verdict || summary || formattedTrace.length > 0 ? 'border-t border-[var(--rh-border)] pt-3' : ''}>
                <RichMarkdown content={cleanedWalkthrough} theme={theme} />
              </div>
            )}
          </section>
        ) : (
          !anyRunning && (
            <section className="rounded-lg border border-dashed border-[var(--rh-border)] bg-[var(--rh-surface)] p-6 text-center text-xs text-[var(--rh-muted)]">
              Click <strong>Run Review</strong> in the toolbar above to analyze this PR locally in a read-only worktree.
            </section>
          )
        )}

        {/* Action Plan Checklist */}
        <section className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <ListChecks className="h-4 w-4 text-[var(--rh-accent)]" />
              <span>Action Plan Checklist</span>
              <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] font-normal text-[var(--rh-muted)]">
                {enabledCount}/{drafts.length} enabled
              </span>
            </div>

            {drafts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleToggleAll(!allEnabled)}
                className="text-[11px] text-[var(--rh-accent)] hover:underline"
              >
                {allEnabled ? 'Unselect all' : 'Select all'}
              </button>
            )}
          </div>

          {drafts.length === 0 ? (
            <div className="px-4 py-3 text-xs text-[var(--rh-muted)]">
              No local draft comments yet. Run AI review or click <code>+</code> on any diff line in Files.
            </div>
          ) : (
            <div className="divide-y divide-[var(--rh-border)]">
              {drafts.map((d) => {
                const hasNit = /^\s*nit:\s*/i.test(d.body);
                const isConsensus =
                  d.source === 'consensus' || d.harnessIds.length > 1;
                return (
                  <div
                    key={d.id}
                    className={`flex items-start gap-2.5 px-4 py-2.5 text-xs transition hover:bg-[var(--rh-surface-2)]/40 ${
                      d.enabled ? '' : 'opacity-60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      onChange={(e) =>
                        void onUpdateDraft(d.id, { enabled: e.target.checked })
                      }
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--rh-accent)]"
                    />
                    <span
                      className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${severityPillClass(d.severity)}`}
                    >
                      {d.severity}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onJumpToDraft(d)}
                          className="font-mono text-[11px] font-medium text-[var(--rh-accent)] hover:underline"
                        >
                          {d.file}:{d.line}
                        </button>
                        {(d.source === 'human' || isConsensus || showEngineBadges) && (
                          <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                            {d.source === 'consensus' ? (
                              <>
                                <GitCompareArrows className="h-2.5 w-2.5 text-[var(--rh-accent)]" />
                                Consensus · {d.harnessIds.join('+')}
                              </>
                            ) : d.source === 'human' ? (
                              'human'
                            ) : (
                              <>
                                <Sparkles className="h-2.5 w-2.5" />
                                {d.harnessIds.join('+') || 'ai'}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      <p className="leading-relaxed text-[var(--rh-text)]">
                        {d.body}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateDraft(d.id, {
                            body: hasNit
                              ? d.body.replace(/^\s*nit:\s*/i, '')
                              : `nit: ${d.body}`,
                            isNit: !hasNit,
                            severity: !hasNit ? 'nit' : d.severity,
                          })
                        }
                        title="Toggle nit: prefix"
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          hasNit
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'border-[var(--rh-border)] text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                        }`}
                      >
                        nit:
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteDraft(d.id)}
                        title="Delete draft"
                        className="rounded p-1 text-[var(--rh-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
