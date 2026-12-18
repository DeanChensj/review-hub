import type {
  CrossCheckResult,
  DraftComment,
  PrLocalState,
  ReviewSession,
  SessionMessage,
} from '@review-hub/shared';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompareArrows,
  ListChecks,
  Play,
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
import { ChatPane } from './ChatPane.js';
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
  onRunReview?: () => Promise<void>;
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
  messages?: SessionMessage[];
  isFollowUpRunning?: boolean;
  followUpStreamingText?: string;
  pendingFollowUpQuestion?: string | null;
  onSendFollowUp?: (question: string) => Promise<void>;
  followUpSectionRef?: React.RefObject<HTMLDivElement | null>;
  followUpInputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

function verdictBadgeClass(verdict: string | null | undefined): {
  pill: string;
  dot: string;
} {
  switch (verdict) {
    case 'LGTM':
      return {
        pill: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
        dot: 'bg-emerald-500',
      };
    case 'LGTM with Nits':
      return {
        pill: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
        dot: 'bg-amber-500',
      };
    case 'Needs Work':
      return {
        pill: 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
        dot: 'bg-rose-500',
      };
    default:
      return {
        pill: 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)]',
        dot: 'bg-[var(--rh-muted)]',
      };
  }
}

function riskBadgeClass(risk: string | null | undefined): string {
  switch (risk) {
    case 'High':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-400';
    case 'Medium':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-400';
    case 'Low':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400';
    default:
      return 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)]';
  }
}

function severityPillClass(severity: DraftComment['severity']): string {
  if (severity === 'blocking')
    return 'bg-rose-500/12 text-rose-700 dark:text-rose-400';
  if (severity === 'style')
    return 'bg-sky-500/12 text-sky-700 dark:text-sky-400';
  return 'bg-amber-500/12 text-amber-700 dark:text-amber-400';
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
  onRunReview,
  onVerifyFixes,
  streamingText,
  traceItems,
  crossCheckResult,
  onJumpToDraft,
  onJumpToFiles,
  onUpdateDraft,
  onDeleteDraft,
  messages,
  isFollowUpRunning = false,
  followUpStreamingText = '',
  pendingFollowUpQuestion = null,
  onSendFollowUp,
  followUpSectionRef,
  followUpInputRef,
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
  const verdictStyle = verdict ? verdictBadgeClass(verdict) : null;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--rh-bg)]">
      <div className="mx-auto max-w-[820px] space-y-5 px-6 py-6">
        {deltaInfo?.available && !anyRunning && onVerifyFixes && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/8 px-4 py-3 text-xs">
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
              className="shrink-0 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-sky-700 active:translate-y-[0.5px]"
            >
              Verify Fixes
            </button>
          </section>
        )}

        {/* Live streaming state */}
        {anyRunning && (
          <section className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-surface)] p-5">
            <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--rh-accent)]" />
              {crossCheckRunning
                ? 'Running multi-agent compare in read-only worktree...'
                : 'Running read-only analysis...'}
            </div>
            {streamingText && (
              <RichMarkdown content={streamingText} theme={theme} size="report" />
            )}
          </section>
        )}

        {/* Unified Report Surface (Flattened Editorial Card) */}
        {hasReportBody ? (
          <section className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)]">
            {(verdict || summary) && (
              <div className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {verdict && verdictStyle && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${verdictStyle.pill}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${verdictStyle.dot}`} />
                        {verdict}
                      </span>
                    )}
                    {risk && (
                      <span
                        className={`rounded-md px-2 py-1 text-xs font-medium ${riskBadgeClass(risk)}`}
                      >
                        Risk: {risk}
                      </span>
                    )}
                    {session?.mode === 'delta' && (
                      <span className="rounded-md bg-sky-500/12 px-2 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                        Delta Verify
                      </span>
                    )}
                    {showEngineBadges && (crossCheckResult || session) && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--rh-surface-2)] px-2 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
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
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium tabular-nums text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)]"
                    >
                      <span>
                        Inspect {drafts.length} finding{drafts.length === 1 ? '' : 's'} in Diff
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {summary && (
                  <p className="mt-3.5 text-[14.5px] leading-[1.6] tracking-[-0.01em] text-[var(--rh-text)]">
                    {summary}
                  </p>
                )}
              </div>
            )}

            {/* Cross-Check consensus breakdown when active */}
            {crossCheckResult && (
              <div className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--rh-accent-soft)] px-3.5 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rh-accent)]">
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Compare ({crossCheckResult.harnessIds.join(' + ')})
                </span>
                <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400">
                    {crossCheckResult.consensusFindings.length} consensus
                  </span>
                  <span className="rounded bg-[var(--rh-surface)] px-1.5 py-0.5 text-[var(--rh-muted)]">
                    {crossCheckResult.singleHarnessFindings.length} single-agent
                  </span>
                </div>
              </div>
            )}

            {/* Lightweight collapsible 1-line Read-Only Tool Trace */}
            {formattedTrace.length > 0 && (
              <div className="mx-5 mb-4 overflow-hidden rounded-lg bg-[var(--rh-surface-2)]/65 text-xs">
                <button
                  type="button"
                  onClick={() => setTraceOpen((o) => !o)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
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
                  <span className="font-mono text-[11px] tabular-nums">
                    {traceSummary.actionCount} steps
                  </span>
                </button>

                {traceOpen && (
                  <div className="max-h-52 space-y-1 overflow-y-auto border-t border-[var(--rh-border)] px-3 py-2.5 font-mono text-[11px]">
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
                          <span className="min-w-0 truncate text-[var(--rh-text-secondary)]">
                            {rightLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Walkthrough rendered directly with hairline separator */}
            {cleanedWalkthrough && (
              <div
                className={`px-5 pb-5 ${
                  verdict || summary || formattedTrace.length > 0
                    ? 'border-t border-[var(--rh-border)] pt-4'
                    : 'pt-5'
                }`}
              >
                <RichMarkdown
                  content={cleanedWalkthrough}
                  theme={theme}
                  size="report"
                />
              </div>
            )}
          </section>
        ) : (
          !anyRunning && (
            <section className="rounded-xl border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-6 py-8 text-center">
              <div className="mx-auto mb-2.5 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--rh-surface-2)] text-[var(--rh-muted)] ring-1 ring-inset ring-[var(--rh-border)]">
                <Sparkles className="h-4 w-4" />
              </div>
              <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                Ready for local AI review
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--rh-muted)]">
                Runs your selected agent in an isolated read-only git worktree. Findings stay private in local SQLite until you publish.
              </p>
              {onRunReview && (
                <button
                  type="button"
                  onClick={() => void onRunReview()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px]"
                >
                  <Play className="h-3 w-3" />
                  <span>Run Review</span>
                </button>
              )}
            </section>
          )
        )}

        {/* Action Plan Checklist */}
        <section className="overflow-hidden rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] px-5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
              <ListChecks className="h-4 w-4 text-[var(--rh-accent)]" />
              <span>Action Plan Checklist</span>
              <span className="rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] font-normal tabular-nums text-[var(--rh-muted)]">
                {enabledCount}/{drafts.length} enabled
              </span>
            </div>

            {drafts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleToggleAll(!allEnabled)}
                className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)]"
              >
                {allEnabled ? 'Unselect all' : 'Select all'}
              </button>
            )}
          </div>

          {drafts.length === 0 ? (
            <div className="px-5 py-4 text-xs text-[var(--rh-muted)]">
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
                    className={`group flex items-start gap-3 px-5 py-3 text-xs transition hover:bg-[var(--rh-surface-hover)] ${
                      d.enabled ? '' : 'opacity-55'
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
                      className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${severityPillClass(d.severity)}`}
                    >
                      {d.severity}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onJumpToDraft(d)}
                          className="font-mono text-[11px] font-medium tabular-nums text-[var(--rh-accent)] hover:underline"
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
                      <p className="text-[12.5px] leading-relaxed text-[var(--rh-text-secondary)]">
                        {d.body}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 opacity-75 transition group-hover:opacity-100 focus-within:opacity-100">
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
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition ${
                          hasNit
                            ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-400'
                            : 'border-[var(--rh-border)] text-[var(--rh-muted)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                        }`}
                      >
                        nit:
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteDraft(d.id)}
                        title="Delete draft"
                        aria-label="Delete draft"
                        className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-500"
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

        {onSendFollowUp &&
          (Boolean(session?.externalSessionId) || (messages && messages.length > 2)) && (
            <div ref={followUpSectionRef}>
              <ChatPane
                variant="inline"
                theme={theme}
                session={session}
                messages={messages ?? []}
                isFollowUpRunning={isFollowUpRunning}
                disabled={anyRunning}
                pendingQuestion={pendingFollowUpQuestion}
                inputRef={followUpInputRef}
                showEngineBadge={showEngineBadges}
                streamingText={followUpStreamingText}
                onSendFollowUp={onSendFollowUp}
              />
            </div>
          )}
      </div>
    </div>
  );
};
