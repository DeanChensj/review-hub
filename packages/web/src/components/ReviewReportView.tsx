import type {
  CommentSeverity,
  CommentSide,
  CrossCheckResult,
  DiffFile,
  DraftComment,
  HarnessInfo,
  LinkedIssue,
  LocalWorkspaceTarget,
  PrLocalState,
  PullRequestDetail,
  ReviewContextSource,
  ReviewSession,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  ExternalLink,
  GitCompareArrows,
  ListChecks,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { confidenceBadgeClass } from '../lib/confidence.js';
import { analyzeDraftPlacements, getOriginalDiffLines } from '../lib/diff.js';
import { sanitizeUrl } from '../lib/markdown.js';
import { getStaleReportInfo } from '../lib/publish-guardrails.js';
import { formatSkillLabel } from '../lib/review-skill.js';
import {
  hasReviewReportContent,
  shouldShowReportLaunchCard,
  sortDraftsForChecklist,
  stripRedundantReportHeader,
  toggleNitPrefix,
} from '../lib/report.js';
import {
  formatToolTraceEntry,
  RawTraceInput,
  summarizeToolTrace,
} from '../lib/tool-trace.js';
import { DraftBodyView } from './DraftBodyView.js';
import { RichMarkdown } from './RichMarkdown.js';

interface ReviewReportViewProps {
  theme: 'light' | 'dark';
  pr?: PullRequestDetail | null;
  localTarget?: LocalWorkspaceTarget | null;
  files?: DiffFile[];
  session: ReviewSession | null;
  localState: PrLocalState | null;
  drafts: DraftComment[];
  isRunning: boolean;
  crossCheckRunning?: boolean;
  crossCheckProgress?: Record<string, 'started' | 'completed' | 'failed'>;
  crossCheckMessages?: Record<string, string>;
  showEngineBadges?: boolean;
  harnesses?: HarnessInfo[];
  selectedHarnessId?: string;
  runningHarnessId?: string | null;
  runningModelLabel?: string | null;
  sessionModelLabel?: string | null;
  lastJobError?: string | null;
  deltaInfo?: {
    available: boolean;
    lastReviewedSha: string | null;
    headSha: string;
  } | null;
  onRunReview?: () => Promise<void>;
  reviewFocus?: string;
  onChangeReviewFocus?: (value: string) => void;
  reviewSkill?: ReviewSkillSelection;
  skills?: ReviewSkillCatalogItem[];
  onEnsureTargetSkills?: () => Promise<void> | void;
  onOpenRunConfig?: () => void;
  onVerifyFixes?: () => Promise<void>;
  onRetryWithHarness?: (
    harnessId: string,
    mode?: 'review' | 'verify',
  ) => Promise<void>;
  streamingText: string;
  traceItems: RawTraceInput[];
  liveActivity?: RawTraceInput[];
  crossCheckResult: CrossCheckResult | null;
  onJumpToDraft: (draft: DraftComment) => void;
  onJumpToFiles: () => void;
  onCreateDraft?: (input: {
    file: string;
    line: number;
    side: CommentSide;
    severity: CommentSeverity;
    body: string;
  }) => Promise<void>;
  onUpdateDraft: (
    draftId: string,
    patch: Partial<Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>>,
    opts?: { silent?: boolean },
  ) => Promise<void>;
  onDeleteDraft: (draftId: string, opts?: { silent?: boolean }) => Promise<void>;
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

function summarizeContextSources(sources: ReviewContextSource[]): string {
  const repoRules = sources.filter(
    (s) => s.source === 'repo' && s.kind !== 'skill',
  ).length;
  const skills = sources.filter((s) => s.kind === 'skill').length;
  const localPrefs = sources.filter(
    (s) => s.source === 'user' && s.kind !== 'skill',
  ).length;

  const parts: string[] = [];
  if (repoRules > 0) {
    parts.push(`${repoRules} repo rule${repoRules === 1 ? '' : 's'}`);
  }
  if (skills > 0) {
    parts.push(`${skills} review skill${skills === 1 ? '' : 's'}`);
  }
  if (localPrefs > 0) {
    parts.push(`${localPrefs} local agent md${localPrefs === 1 ? '' : 's'}`);
  }
  return parts.length > 0
    ? `Review context: ${parts.join(' · ')}`
    : `Review context: ${sources.length} source${sources.length === 1 ? '' : 's'}`;
}

function formatIssueRef(issue: LinkedIssue, pr?: PullRequestDetail | null): string {
  const sameRepo =
    pr &&
    issue.owner.toLowerCase() === pr.owner.toLowerCase() &&
    issue.repo.toLowerCase() === pr.repo.toLowerCase();
  return sameRepo ? `#${issue.number}` : `${issue.owner}/${issue.repo}#${issue.number}`;
}

export const ReviewReportView: React.FC<ReviewReportViewProps> = ({
  theme,
  pr = null,
  localTarget = null,
  files = [],
  session,
  localState,
  drafts,
  isRunning,
  crossCheckRunning = false,
  crossCheckProgress = {},
  crossCheckMessages = {},
  showEngineBadges = false,
  harnesses = [],
  selectedHarnessId,
  runningHarnessId = null,
  runningModelLabel = null,
  sessionModelLabel = null,
  lastJobError = null,
  deltaInfo = null,
  onRunReview,
  reviewFocus = '',
  onChangeReviewFocus,
  reviewSkill = { mode: 'auto' },
  skills = [],
  onEnsureTargetSkills,
  onOpenRunConfig,
  onVerifyFixes,
  onRetryWithHarness,
  streamingText,
  traceItems,
  liveActivity = [],
  crossCheckResult,
  onJumpToDraft,
  onJumpToFiles,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [traceOpen, setTraceOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [expandedIssueKey, setExpandedIssueKey] = useState<string | null>(null);
  const [focusExpanded, setFocusExpanded] = useState(false);
  const [addDraftOpen, setAddDraftOpen] = useState(false);
  const [newDraftFile, setNewDraftFile] = useState('');
  const [newDraftLine, setNewDraftLine] = useState('1');
  const [newDraftSide, setNewDraftSide] = useState<CommentSide>('RIGHT');
  const [newDraftSeverity, setNewDraftSeverity] =
    useState<CommentSeverity>('nit');
  const [newDraftBody, setNewDraftBody] = useState('');
  const [savingNewDraft, setSavingNewDraft] = useState(false);
  const [newDraftError, setNewDraftError] = useState<string | null>(null);
  const [draftActionError, setDraftActionError] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<
    'all' | 'blocking' | 'minor'
  >('all');
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | '90'>(
    'all',
  );
  const anyRunning = isRunning || crossCheckRunning;
  const draftPlacements = useMemo(
    () => analyzeDraftPlacements(drafts, files),
    [drafts, files],
  );

  useEffect(() => {
    setExpandedIssueKey(null);
    setContextOpen(false);
    setTraceOpen(false);
    setWarningsOpen(false);
    setFocusExpanded(false);
    setAddDraftOpen(false);
    setNewDraftFile('');
    setNewDraftLine('1');
    setNewDraftSide('RIGHT');
    setNewDraftSeverity('nit');
    setNewDraftBody('');
    setNewDraftError(null);
    setDraftActionError(null);
    setSeverityFilter('all');
    setConfidenceFilter('all');
  }, [pr?.id, localTarget?.id]);

  const effectiveDraftFile =
    files.length > 0
      ? files.some((f) => f.path === newDraftFile)
        ? newDraftFile
        : (files[0]?.path ?? '')
      : newDraftFile;

  const resetNewDraftForm = () => {
    setNewDraftFile('');
    setNewDraftLine('1');
    setNewDraftSide('RIGHT');
    setNewDraftSeverity('nit');
    setNewDraftBody('');
    setNewDraftError(null);
    setAddDraftOpen(false);
  };

  const handleSubmitNewDraft = async () => {
    if (!onCreateDraft || savingNewDraft) return;
    const trimmedFile = effectiveDraftFile.trim();
    const trimmedBody = newDraftBody.trim();
    const rawLine = Number(newDraftLine);
    if (!trimmedFile || !trimmedBody) return;
    if (!Number.isFinite(rawLine) || Math.floor(rawLine) < 1) {
      setNewDraftError('Enter a valid line number (≥ 1).');
      return;
    }
    const parsedLine = Math.floor(rawLine);
    setSavingNewDraft(true);
    setNewDraftError(null);
    try {
      await onCreateDraft({
        file: trimmedFile,
        line: parsedLine,
        side: newDraftSide,
        severity: newDraftSeverity,
        body: trimmedBody,
      });
      resetNewDraftForm();
    } catch (err) {
      setNewDraftError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNewDraft(false);
    }
  };

  const linkedIssues = pr?.linkedIssues ?? [];
  const contextSources = session?.contextSources ?? [];
  const filteredLowConfidenceCount = session?.filteredLowConfidenceCount ?? 0;
  const sessionWarnings = session?.warnings ?? [];
  const crossCheckProgressEntries = useMemo(
    () => Object.entries(crossCheckProgress),
    [crossCheckProgress],
  );
  const expandedIssue = useMemo(() => {
    if (!expandedIssueKey) return null;
    return (
      linkedIssues.find(
        (i) => `${i.owner}/${i.repo}#${i.number}` === expandedIssueKey,
      ) ?? null
    );
  }, [linkedIssues, expandedIssueKey]);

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
  const formattedLiveTrace = useMemo(
    () => liveActivity.map((item, idx) => formatToolTraceEntry(item, idx)),
    [liveActivity],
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
  const hasBlockingAndMinor =
    drafts.some((d) => d.severity === 'blocking') &&
    drafts.some((d) => d.severity !== 'blocking');
  const hasHighConfSplit =
    drafts.some((d) => typeof d.confidence === 'number' && d.confidence >= 90) &&
    drafts.some((d) => typeof d.confidence !== 'number' || d.confidence < 90);
  const showDraftFilters =
    drafts.length >= 4 && (hasBlockingAndMinor || hasHighConfSplit);
  const hasActiveDraftFilter =
    showDraftFilters &&
    (severityFilter !== 'all' || confidenceFilter !== 'all');
  const filteredDrafts = useMemo(() => {
    const base = showDraftFilters
      ? drafts.filter((d) => {
          if (hasBlockingAndMinor) {
            if (severityFilter === 'blocking' && d.severity !== 'blocking') {
              return false;
            }
            if (severityFilter === 'minor' && d.severity === 'blocking') {
              return false;
            }
          }
          if (hasHighConfSplit && confidenceFilter === '90') {
            if (typeof d.confidence !== 'number' || d.confidence < 90) {
              return false;
            }
          }
          return true;
        })
      : drafts;
    return sortDraftsForChecklist(base);
  }, [
    drafts,
    showDraftFilters,
    hasBlockingAndMinor,
    hasHighConfSplit,
    severityFilter,
    confidenceFilter,
  ]);

  const runDraftMutation = async (fn: () => Promise<void>) => {
    setDraftActionError(null);
    try {
      await fn();
    } catch (err) {
      setDraftActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleAll = async (enabled: boolean) => {
    const targets = drafts.filter((d) => d.enabled !== enabled);
    if (targets.length === 0) return;
    setDraftActionError(null);
    const results = await Promise.allSettled(
      targets.map((d) => onUpdateDraft(d.id, { enabled }, { silent: true })),
    );
    const failed = results.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    if (failed.length > 0) {
      const firstErr = failed[0]?.reason;
      const detail =
        firstErr instanceof Error ? firstErr.message : String(firstErr);
      setDraftActionError(
        failed.length === targets.length
          ? `Failed to update all ${failed.length} draft(s): ${detail}`
          : `Failed to update ${failed.length} of ${targets.length} draft(s): ${detail}`,
      );
    }
  };

  const hasReportBody = hasReviewReportContent({
    verdict,
    summary,
    cleanedWalkthrough,
    sessionMode: session?.mode,
    traceCount: formattedTrace.length,
    contextSourceCount: contextSources.length,
  });
  const verdictStyle = verdict ? verdictBadgeClass(verdict) : null;
  const currentHeadSha = localTarget
    ? localTarget.snapshotId
    : (pr?.headSha ?? null);
  const staleReport = !anyRunning
    ? getStaleReportInfo({
        hasReportBody,
        session,
        deltaInfo,
        currentHeadSha,
      })
    : null;

  const sessionFailed = session?.status === 'failed';
  const errorMessage = sessionFailed
    ? session?.errorMessage ||
      lastJobError ||
      'The review session failed before producing a report.'
    : lastJobError || null;
  const errorKind = sessionFailed ? (session?.errorKind ?? null) : null;
  const showErrorBanner = !anyRunning && Boolean(errorMessage);
  const showLaunchCard = shouldShowReportLaunchCard({
    hasReportBody,
    isRunning,
    crossCheckRunning,
    hasError: showErrorBanner,
    localChangedFiles: localTarget ? localTarget.changedFiles : null,
  });
  const showChecklistCard = hasReportBody || drafts.length > 0 || addDraftOpen;
  const canAddManualItem =
    Boolean(onCreateDraft) && !(localTarget && localTarget.changedFiles === 0);
  const showFocusInput = focusExpanded || reviewFocus.length > 0;
  const skillShortLabel = useMemo(
    () => formatSkillLabel(reviewSkill, skills),
    [reviewSkill, skills],
  );
  const relevantSkills = useMemo(
    () => skills.filter((s) => s.reviewRelevant),
    [skills],
  );
  useEffect(() => {
    if (showLaunchCard && onEnsureTargetSkills) {
      void onEnsureTargetSkills();
    }
  }, [showLaunchCard, pr?.id, localTarget?.id, onEnsureTargetSkills]);
  const checklistTitle = localTarget
    ? 'Findings Checklist'
    : 'Action Plan Checklist';
  const checklistCountLabel = localTarget
    ? `${enabledCount}/${drafts.length} selected`
    : `${enabledCount}/${drafts.length} enabled`;
  const addItemLabel = localTarget ? 'Add Note' : 'Add Draft';
  const failedHarnessId =
    (sessionFailed && session?.harnessId) || selectedHarnessId || null;
  const retryMode: 'review' | 'verify' =
    session?.mode === 'delta' ? 'verify' : 'review';
  const alternativeHarnesses = harnesses.filter(
    (h) => h.available && h.id !== failedHarnessId,
  );
  const errorBadgeLabel =
    errorKind === 'QUOTA'
      ? 'Quota / Rate Limit'
      : errorKind === 'TRANSIENT'
        ? 'Temporary / Timeout'
        : 'Review Failed';
  const isQuotaError = errorKind === 'QUOTA';

  const innerContainerClass = showChecklistCard
    ? 'mx-auto w-full max-w-[920px] px-4 py-6 @[1100px]:max-w-[1440px] @[1100px]:px-6'
    : !anyRunning && !showErrorBanner
      ? `mx-auto flex w-full ${linkedIssues.length > 0 ? 'max-w-[680px]' : 'max-w-[600px]'} flex-1 flex-col justify-center gap-4 px-4 pb-16 pt-8 @[1100px]:px-6`
      : 'mx-auto flex w-full max-w-[920px] flex-col gap-5 px-4 py-6 @[1100px]:px-6';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--rh-bg)]">
      <div className={innerContainerClass}>
        <div
          className={
            showChecklistCard
              ? 'space-y-5 @[1100px]:grid @[1100px]:grid-cols-[minmax(0,1fr)_380px] @[1100px]:items-start @[1100px]:gap-6 @[1100px]:space-y-0 @[1400px]:grid-cols-[minmax(0,1fr)_440px]'
              : 'contents'
          }
        >
          <div className={showChecklistCard ? 'min-w-0 space-y-5' : 'contents'}>
        {linkedIssues.length > 0 && (
          <section className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                <CircleDot className="h-3.5 w-3.5 text-emerald-500" />
                <span>Linked Issues</span>
                <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--rh-muted)]">
                  {linkedIssues.length}
                </span>
              </span>

              <div className="flex flex-wrap items-center gap-1.5">
                {linkedIssues.map((issue) => {
                  const key = `${issue.owner}/${issue.repo}#${issue.number}`;
                  const active = expandedIssueKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setExpandedIssueKey((cur) => (cur === key ? null : key))
                      }
                      aria-expanded={active}
                      className={`inline-flex max-w-[340px] items-center gap-1.5 rounded-md border px-2 py-1 text-left transition ${
                        active
                          ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                          : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          issue.state === 'OPEN'
                            ? 'bg-emerald-500'
                            : 'bg-purple-500/80'
                        }`}
                        title={issue.state}
                      />
                      <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-[var(--rh-accent)]">
                        {formatIssueRef(issue, pr)}
                      </span>
                      <span className="truncate text-[11.5px]">{issue.title}</span>
                      <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 font-mono text-[9.5px] uppercase text-[var(--rh-muted)]">
                        {issue.relation === 'closing' ? 'closes' : 'ref'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {expandedIssue && (() => {
              const safeUrl = sanitizeUrl(expandedIssue.url);
              return (
                <div className="mt-3 space-y-2.5 border-t border-[var(--rh-border)] pt-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="text-[12.5px] font-semibold text-[var(--rh-text)]">
                        {formatIssueRef(expandedIssue, pr)} — {expandedIssue.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--rh-muted)]">
                        <span className="font-mono">{expandedIssue.state}</span>
                        {expandedIssue.author && <span>by @{expandedIssue.author}</span>}
                        {expandedIssue.labels.map((label) => (
                          <span
                            key={label}
                            className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-text-secondary)]"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    </div>
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--rh-border)] px-2 py-1 text-[11px] font-medium text-[var(--rh-accent)] transition hover:border-[var(--rh-accent-border)] hover:bg-[var(--rh-accent-soft)]"
                      >
                        <span>Open issue</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {expandedIssue.body.trim() && (
                    <div className="max-h-56 overflow-y-auto rounded-lg bg-[var(--rh-surface-2)]/55 px-3 py-2">
                      <RichMarkdown
                        content={expandedIssue.body}
                        theme={theme}
                        size="compact"
                      />
                    </div>
                  )}

                  {expandedIssue.comments.length > 0 && (
                    <div className="space-y-1.5 text-[11px]">
                      <div className="font-medium text-[var(--rh-muted)]">
                        Recent discussion ({expandedIssue.comments.length})
                      </div>
                      {expandedIssue.comments.slice(-3).map((c, idx) => (
                        <div
                          key={`${c.author}-${c.createdAt}-${idx}`}
                          className="rounded-md bg-[var(--rh-bg)] px-2.5 py-1.5 text-[var(--rh-text-secondary)]"
                        >
                          <span className="font-mono font-medium text-[var(--rh-text)]">
                            @{c.author}:
                          </span>{' '}
                          <span className="line-clamp-2">{c.body}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </section>
        )}

        {/* Live streaming state */}
        {anyRunning && (() => {
          const activeRunningHarness = runningHarnessId || selectedHarnessId || '';
          const activeRunningModel = runningModelLabel || 'CLI default';
          const recentLiveTrace = formattedLiveTrace.slice(-4);
          return (
            <section className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-surface)] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                  {crossCheckRunning
                    ? 'Running multi-agent compare in read-only worktree...'
                    : 'Running read-only analysis...'}
                </div>
                {!crossCheckRunning && activeRunningHarness && (
                  <span
                    title={`Running with ${activeRunningHarness} · ${activeRunningModel}`}
                    className="inline-flex max-w-[260px] items-center gap-1 truncate rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/70 px-2 py-0.5 font-mono text-[11px] text-[var(--rh-text-secondary)]"
                  >
                    {activeRunningHarness} · {activeRunningModel}
                  </span>
                )}
              </div>
              {crossCheckRunning && crossCheckProgressEntries.length > 0 && (
                <div className="space-y-1.5 text-xs">
                  {crossCheckProgressEntries.map(([hid, st]) => {
                    const msg = crossCheckMessages[hid];
                    return (
                      <div
                        key={hid}
                        className="flex items-start gap-2 rounded-md bg-[var(--rh-bg)]/60 px-2.5 py-1.5"
                      >
                        <span className="mt-0.5 shrink-0">
                          {st === 'started' && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rh-accent)]" />
                          )}
                          {st === 'completed' && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          )}
                          {st === 'failed' && (
                            <XCircle className="h-3.5 w-3.5 text-rose-500" />
                          )}
                        </span>
                        <span className="shrink-0 font-mono text-[11.5px] font-medium text-[var(--rh-text)]">
                          {hid}
                        </span>
                        <span
                          className={`min-w-0 flex-1 break-words text-[11.5px] ${
                            st === 'failed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-[var(--rh-muted)]'
                          }`}
                        >
                          {msg ||
                            (st === 'started'
                              ? 'Analyzing…'
                              : st === 'completed'
                                ? 'Completed'
                                : 'Failed')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              {crossCheckRunning && recentLiveTrace.length > 0 && (
                <div className="mt-2.5 space-y-1 border-t border-[var(--rh-border)] pt-2.5 font-mono text-[11px] text-[var(--rh-muted)]">
                  {recentLiveTrace.map((entry) => (
                    <div key={entry.id} className="flex items-center gap-2 truncate">
                      <span className="shrink-0 text-[var(--rh-text-secondary)]">
                        {entry.action}
                      </span>
                      {entry.target && entry.target !== entry.action && (
                        <span className="min-w-0 truncate">{entry.target}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!crossCheckRunning && streamingText && (
                <RichMarkdown content={streamingText} theme={theme} size="report" />
              )}
              {!crossCheckRunning && !streamingText && recentLiveTrace.length > 0 && (() => {
                const latest = recentLiveTrace[recentLiveTrace.length - 1]!;
                return (
                  <div className="flex items-center gap-2 truncate font-mono text-[11px] text-[var(--rh-muted)]">
                    <span className="shrink-0 text-[var(--rh-text-secondary)]">
                      {latest.action}
                    </span>
                    {latest.target && latest.target !== latest.action && (
                      <span className="min-w-0 truncate">{latest.target}</span>
                    )}
                  </div>
                );
              })()}
            </section>
          );
        })()}

        {/* Persistent failure recovery banner */}
        {showErrorBanner && errorMessage && (
          <section
            className={`rounded-xl border p-4 text-xs ${
              isQuotaError
                ? 'border-amber-500/35 bg-amber-500/8'
                : 'border-rose-500/35 bg-rose-500/8'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle
                className={`h-4 w-4 shrink-0 ${
                  isQuotaError
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              />
              <span
                className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                  isQuotaError
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
                }`}
              >
                {errorBadgeLabel}
              </span>
              {failedHarnessId && (
                <span className="rounded bg-[var(--rh-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--rh-muted)] ring-1 ring-inset ring-[var(--rh-border)]">
                  {failedHarnessId}
                </span>
              )}
            </div>
            <pre className="mt-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--rh-surface)]/80 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--rh-text-secondary)]">
              {errorMessage}
            </pre>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(onRunReview || (retryMode === 'verify' && onVerifyFixes)) && (
                <button
                  type="button"
                  onClick={() =>
                    void (retryMode === 'verify' && onVerifyFixes
                      ? onVerifyFixes()
                      : onRunReview?.())
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
              {onRetryWithHarness &&
                alternativeHarnesses.map((h, idx) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => void onRetryWithHarness(h.id, retryMode)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      isQuotaError && idx === 0
                        ? 'bg-[var(--rh-btn-primary-bg)] text-[var(--rh-btn-primary-text)] hover:bg-[var(--rh-btn-primary-hover)]'
                        : 'border border-[var(--rh-border)] bg-[var(--rh-surface)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <ArrowRightLeft className="h-3 w-3" />
                    <span>Switch to {h.label || h.id}</span>
                  </button>
                ))}
            </div>
          </section>
        )}

        {/* Unified Report Surface (Flattened Editorial Card) */}
        {hasReportBody ? (
          <section className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)]">
            {staleReport && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-xl border-b border-amber-500/30 bg-amber-500/10 px-5 py-3 text-xs text-amber-800 dark:text-amber-200">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0">
                    <div className="font-semibold">
                      Outdated review — newer changes since last analysis
                    </div>
                    <div className="mt-0.5 text-[11.5px] opacity-90">
                      {localTarget ? (
                        <>
                          Conclusions below are from snapshot{' '}
                          <code className="font-mono">
                            {staleReport.reviewedSha
                              ? staleReport.reviewedSha.slice(0, 7)
                              : 'prev'}
                          </code>
                          ; local workspace has newer changes (
                          <code className="font-mono">
                            {staleReport.currentHeadSha.slice(0, 7)}
                          </code>
                          ).
                        </>
                      ) : (
                        <>
                          Conclusions below are from commit{' '}
                          <code className="font-mono">
                            {staleReport.reviewedSha
                              ? staleReport.reviewedSha.slice(0, 7)
                              : 'prev'}
                          </code>
                          ; PR head is now{' '}
                          <code className="font-mono">
                            {staleReport.currentHeadSha.slice(0, 7)}
                          </code>
                          .
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {onVerifyFixes && (
                  <button
                    type="button"
                    onClick={() => void onVerifyFixes()}
                    className="shrink-0 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)]"
                  >
                    Verify Fixes
                  </button>
                )}
              </div>
            )}
            {(verdict || summary) && (
              <div className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {verdict && verdictStyle && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${verdictStyle.pill} ${
                          staleReport ? 'opacity-70' : ''
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${verdictStyle.dot}`} />
                        {verdict}
                      </span>
                    )}
                    {staleReport && (
                      <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300">
                        Outdated
                      </span>
                    )}
                    {risk && (
                      <span
                        className={`rounded-md px-2 py-1 text-xs font-medium ${riskBadgeClass(risk)}`}
                      >
                        Risk: {risk}
                      </span>
                    )}
                    {deltaInfo?.available && !anyRunning && !staleReport && (
                      <button
                        type="button"
                        onClick={() => void onVerifyFixes?.()}
                        title={`Head is now ${deltaInfo.headSha.slice(0, 7)}. Click to run incremental Verify Fixes.`}
                        className="rounded-md bg-sky-500/12 px-2 py-1 font-mono text-[11px] font-medium text-sky-700 transition hover:bg-sky-500/20 dark:text-sky-300"
                      >
                        Delta since{' '}
                        {deltaInfo.lastReviewedSha
                          ? deltaInfo.lastReviewedSha.slice(0, 7)
                          : 'prev'}
                      </button>
                    )}
                    {session?.mode === 'delta' && (
                      <span
                        title={
                          session.fallbackToFullDiff
                            ? 'Incremental commit range was unavailable (e.g., after a rebase or force-push), so this verification reviewed the full diff.'
                            : undefined
                        }
                        className="rounded-md bg-sky-500/12 px-2 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                      >
                        Delta Verify
                        {session.fallbackToFullDiff && (
                          <span className="opacity-80"> · full diff fallback</span>
                        )}
                      </span>
                    )}
                    {crossCheckResult ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--rh-surface-2)] px-2 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
                        <GitCompareArrows className="h-3 w-3 text-[var(--rh-accent)]" />
                        {crossCheckResult.harnessIds.join(' + ')}
                      </span>
                    ) : (
                      session?.harnessId && (
                        <span
                          title={`Reviewed with ${session.harnessId} · ${sessionModelLabel || 'CLI default'}`}
                          className="inline-flex max-w-[260px] items-center gap-1 truncate rounded-md bg-[var(--rh-surface-2)] px-2 py-1 font-mono text-[11px] text-[var(--rh-muted)]"
                        >
                          {session.harnessId} · {sessionModelLabel || 'CLI default'}
                        </span>
                      )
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
                  <p className="mt-3.5 text-[15.5px] leading-[1.65] tracking-[-0.01em] text-[var(--rh-text)]">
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

            {/* Lightweight merged inline metadata strip for Review Context, Diagnostics & Read-Only Tool Trace */}
            {(contextSources.length > 0 ||
              formattedTrace.length > 0 ||
              filteredLowConfidenceCount > 0 ||
              sessionWarnings.length > 0) && (
              <div className={!(verdict || summary) ? 'pt-3.5' : ''}>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-5 pb-3 text-[11.5px] text-[var(--rh-muted)]">
                  {contextSources.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={contextOpen}
                      onClick={() => {
                        setContextOpen((o) => !o);
                        setTraceOpen(false);
                        setWarningsOpen(false);
                      }}
                      className={`inline-flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] ${
                        contextOpen ? 'text-[var(--rh-text)]' : ''
                      }`}
                    >
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                      <span className="truncate">
                        {summarizeContextSources(contextSources)}
                      </span>
                      {contextOpen ? (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      )}
                    </button>
                  )}

                  {filteredLowConfidenceCount > 0 && (
                    <>
                      {contextSources.length > 0 && (
                        <span aria-hidden="true" className="text-[var(--rh-border-strong)]">
                          ·
                        </span>
                      )}
                      <span
                        title="Low-confidence AI suggestions filtered out below the configured minimum confidence threshold."
                        className="tabular-nums text-[var(--rh-muted)]"
                      >
                        {filteredLowConfidenceCount} filtered (&lt;min confidence)
                      </span>
                    </>
                  )}

                  {(contextSources.length > 0 || filteredLowConfidenceCount > 0) &&
                    formattedTrace.length > 0 && (
                      <span aria-hidden="true" className="text-[var(--rh-border-strong)]">
                        ·
                      </span>
                    )}

                  {formattedTrace.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={traceOpen}
                      onClick={() => {
                        setTraceOpen((o) => !o);
                        setContextOpen(false);
                        setWarningsOpen(false);
                      }}
                      className={`inline-flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] ${
                        traceOpen ? 'text-[var(--rh-text)]' : ''
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      <span className="truncate">{traceSummary.summaryText}</span>
                      {traceOpen ? (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      )}
                    </button>
                  )}

                  {sessionWarnings.length > 0 && (
                    <>
                      {(contextSources.length > 0 ||
                        filteredLowConfidenceCount > 0 ||
                        formattedTrace.length > 0) && (
                        <span aria-hidden="true" className="text-[var(--rh-border-strong)]">
                          ·
                        </span>
                      )}
                      <button
                        type="button"
                        aria-expanded={warningsOpen}
                        onClick={() => {
                          setWarningsOpen((o) => !o);
                          setContextOpen(false);
                          setTraceOpen(false);
                        }}
                        className={`inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] ${
                          warningsOpen ? 'text-[var(--rh-text)]' : ''
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-500/80" />
                        <span className="tabular-nums">
                          {sessionWarnings.length}{' '}
                          {sessionWarnings.length === 1 ? 'warning' : 'warnings'}
                        </span>
                        {warningsOpen ? (
                          <ChevronDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0" />
                        )}
                      </button>
                    </>
                  )}
                </div>

                {warningsOpen && sessionWarnings.length > 0 && (
                  <div className="mx-5 mb-3 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/50 px-3 py-2 text-[11px] text-[var(--rh-text-secondary)]">
                    {sessionWarnings.map((warning, idx) => (
                      <div key={idx} className="leading-relaxed">
                        {warning}
                      </div>
                    ))}
                  </div>
                )}

                {contextOpen && contextSources.length > 0 && (
                  <div className="mx-5 mb-3 max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/50 px-3 py-2.5 text-[11px]">
                    {contextSources.map((src, idx) => (
                      <div
                        key={`${src.source}-${src.path}-${idx}`}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${
                            src.source === 'user'
                              ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                              : 'bg-[var(--rh-surface)] text-[var(--rh-muted)]'
                          }`}
                        >
                          {src.source === 'user' ? 'local' : 'repo'}
                        </span>
                        <span className="shrink-0 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--rh-accent)]">
                          {src.kind}
                        </span>
                        <span className="min-w-0 truncate font-mono text-[var(--rh-text-secondary)]">
                          {src.path}
                        </span>
                        {src.reason && (
                          <span className="shrink-0 text-[10.5px] text-[var(--rh-muted)]">
                            {src.reason}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {traceOpen && formattedTrace.length > 0 && (
                  <div className="mx-5 mb-3 max-h-52 space-y-1 overflow-y-auto rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/50 px-3 py-2.5 font-mono text-[11px]">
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
                  verdict ||
                  summary ||
                  contextSources.length > 0 ||
                  formattedTrace.length > 0 ||
                  filteredLowConfidenceCount > 0 ||
                  sessionWarnings.length > 0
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
          !anyRunning && !showErrorBanner && (
            <section className="rounded-xl border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-6 py-8 text-center">
              <h3 className="text-base font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                {localTarget && localTarget.changedFiles === 0
                  ? 'Working tree is clean'
                  : localTarget
                    ? 'Ready for local self-review'
                    : 'Ready for local AI review'}
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-[13.5px] leading-relaxed text-[var(--rh-muted)]">
                {localTarget && localTarget.changedFiles === 0
                  ? 'Make local edits or switch to a branch with commits, then click Refresh.'
                  : localTarget
                    ? 'Runs your selected agent read-only on this local workspace to catch bugs, regressions, missing tests, and debug leftovers.'
                    : 'Runs your selected agent in an isolated read-only git worktree. Findings stay private in local SQLite until you publish.'}
              </p>
              {onRunReview && showLaunchCard && (
                <div className="mx-auto mt-5 flex max-w-md flex-col items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void onRunReview()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-4 py-2 text-[13px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px]"
                  >
                    <Play className="h-3 w-3" />
                    <span>Run Review</span>
                  </button>

                  {onOpenRunConfig && (
                    <button
                      type="button"
                      onClick={onOpenRunConfig}
                      title="Open run config to change engine, model, or review skill"
                      className={`mt-0.5 inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition hover:bg-[var(--rh-surface-hover)] ${
                        reviewSkill.mode !== 'auto'
                          ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                          : 'text-[var(--rh-muted)] hover:text-[var(--rh-text-secondary)]'
                      }`}
                    >
                      <BookOpen className="h-3 w-3 shrink-0" />
                      {reviewSkill.mode === 'auto' ? (
                        <span className="truncate">
                          Skill: Auto
                          {relevantSkills.length === 1 && (
                            <span className="text-[var(--rh-muted)]">
                              {' '}
                              · {relevantSkills[0]?.label}
                            </span>
                          )}
                          {relevantSkills.length > 1 && (
                            <span className="text-[var(--rh-muted)]">
                              {' '}
                              · {relevantSkills.length} matched
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="truncate">
                          Skill: {skillShortLabel}
                          {reviewSkill.mode === 'skill'
                            ? ` [${reviewSkill.source}]`
                            : ''}
                        </span>
                      )}
                    </button>
                  )}

                  {onChangeReviewFocus &&
                    (showFocusInput ? (
                      <div className="mt-1 w-full text-left">
                        <label
                          htmlFor="rh-empty-review-focus"
                          className="mb-1 block text-[10.5px] font-medium text-[var(--rh-muted)]"
                        >
                          Focus instructions for this review
                        </label>
                        <div className="relative w-full">
                          <input
                            id="rh-empty-review-focus"
                            type="text"
                            value={reviewFocus}
                            maxLength={2000}
                            autoFocus
                            onChange={(e) => onChangeReviewFocus(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                void onRunReview();
                              } else if (e.key === 'Escape' && !reviewFocus) {
                                e.preventDefault();
                                setFocusExpanded(false);
                              }
                            }}
                            placeholder="e.g. concurrency, migrations, skip test nits..."
                            aria-label="Focus instructions for this review"
                            className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-3 py-1.5 pr-7 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onChangeReviewFocus('');
                              setFocusExpanded(false);
                            }}
                            aria-label="Clear review focus"
                            title="Clear and hide focus instructions"
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFocusExpanded(true)}
                        className="mt-0.5 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text-secondary)]"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        <span>Add focus instructions (optional)</span>
                      </button>
                    ))}
                </div>
              )}
            </section>
          )
        )}
          </div>

        {/* Action Plan / Findings Checklist (hidden when empty before first review) */}
        {showChecklistCard ? (
          <section className="flex flex-col overflow-hidden rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] @[1100px]:sticky @[1100px]:top-6 @[1100px]:max-h-[calc(100vh-10.5rem)]">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] px-4 py-3">
              <div className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                <ListChecks className="h-4 w-4 text-[var(--rh-accent)]" />
                <span>{checklistTitle}</span>
                <span className="rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] font-normal tabular-nums text-[var(--rh-muted)]">
                  {checklistCountLabel}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {drafts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleToggleAll(!allEnabled)}
                    className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)]"
                  >
                    {allEnabled ? 'Unselect all' : 'Select all'}
                  </button>
                )}
                {canAddManualItem && (
                  <button
                    type="button"
                    onClick={() => setAddDraftOpen((o) => !o)}
                    aria-expanded={addDraftOpen}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                      addDraftOpen
                        ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                        : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <Plus className="h-3 w-3" />
                    <span>{addItemLabel}</span>
                  </button>
                )}
              </div>
            </div>

          {draftActionError && (
            <div
              role="alert"
              className="flex shrink-0 items-start justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-[11px] text-rose-600 dark:text-rose-400"
            >
              <span className="min-w-0 break-words">{draftActionError}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setDraftActionError(null)}
                className="shrink-0 rounded p-0.5 hover:bg-rose-500/15"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {addDraftOpen && canAddManualItem && (
            <div className="shrink-0 border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/45 px-4 py-3 text-xs">
              <div>
                {files.length > 0 ? (
                  <select
                    value={effectiveDraftFile}
                    onChange={(e) => setNewDraftFile(e.target.value)}
                    aria-label="Draft file"
                    className="w-full min-w-0 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-2 py-1 font-mono text-[11px] text-[var(--rh-text)] focus:border-[var(--rh-accent)]"
                  >
                    {files.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.path}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={newDraftFile}
                    onChange={(e) => setNewDraftFile(e.target.value)}
                    placeholder="path/to/file.ts"
                    aria-label="Draft file"
                    className="w-full min-w-0 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-2 py-1 font-mono text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
                  />
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--rh-muted)]">
                  <span>Line</span>
                  <input
                    type="number"
                    min={1}
                    value={newDraftLine}
                    onChange={(e) => setNewDraftLine(e.target.value)}
                    aria-label="Draft line number"
                    className="w-20 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--rh-text)] focus:border-[var(--rh-accent)]"
                  />
                </label>
                <div className="inline-flex shrink-0 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
                  {(['RIGHT', 'LEFT'] as const).map((sideOpt) => (
                    <button
                      key={sideOpt}
                      type="button"
                      onClick={() => setNewDraftSide(sideOpt)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition ${
                        newDraftSide === sideOpt
                          ? 'bg-[var(--rh-surface-2)] text-[var(--rh-text)]'
                          : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                      }`}
                    >
                      {sideOpt}
                    </button>
                  ))}
                </div>
                <div className="inline-flex shrink-0 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
                  {(['blocking', 'nit', 'style'] as const).map((opt) => {
                    const active = newDraftSeverity === opt;
                    const activeCls =
                      opt === 'blocking'
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        : opt === 'style'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setNewDraftSeverity(opt)}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition ${
                          active
                            ? activeCls
                            : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>
              <textarea
                value={newDraftBody}
                onChange={(e) => setNewDraftBody(e.target.value)}
                rows={2}
                autoFocus
                placeholder={
                  localTarget
                    ? 'Write a local review note… (Cmd/Ctrl+Enter to save)'
                    : 'Write a private draft comment… (Cmd/Ctrl+Enter to save)'
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSubmitNewDraft();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    resetNewDraftForm();
                  }
                }}
                className="mt-2 w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
              />
              {newDraftError && (
                <div className="mt-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                  {newDraftError}
                </div>
              )}
              <div className="mt-2 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={resetNewDraftForm}
                  className="rounded-md border border-[var(--rh-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    savingNewDraft ||
                    !effectiveDraftFile.trim() ||
                    !newDraftBody.trim()
                  }
                  onClick={() => void handleSubmitNewDraft()}
                  className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
                >
                  {addItemLabel}
                </button>
              </div>
            </div>
          )}

          {drafts.length === 0 ? (
            <div className="px-5 py-4 text-xs text-[var(--rh-muted)]">
              {localTarget ? (
                <>
                  No findings yet. Click line numbers in Files to quote to AI, or click{' '}
                  <strong>+ Add Note</strong> above.
                </>
              ) : (
                <>
                  No local draft comments yet. Click line numbers in Files to quote to AI, or click{' '}
                  <strong>+ Add Draft</strong> above.
                </>
              )}
            </div>
          ) : (
            <>
              {showDraftFilters && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/35 px-4 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-3">
                    {hasBlockingAndMinor && (
                      <div className="flex items-center gap-1">
                        {([
                          ['all', 'All'],
                          ['blocking', 'Blocking'],
                          ['minor', 'Nit & Style'],
                        ] as const).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setSeverityFilter(val)}
                            className={`rounded-md border px-2 py-0.5 font-medium transition ${
                              severityFilter === val
                                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                                : 'border-transparent text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    {hasHighConfSplit && (
                      <div
                        className={`flex items-center gap-1 ${
                          hasBlockingAndMinor ? 'border-l border-[var(--rh-border)] pl-3' : ''
                        }`}
                      >
                        <span className="text-[10.5px] text-[var(--rh-muted)]">
                          Conf:
                        </span>
                        {([
                          ['all', 'All'],
                          ['90', '≥90%'],
                        ] as const).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setConfidenceFilter(val)}
                            className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums transition ${
                              confidenceFilter === val
                                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                                : 'border-transparent text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {hasActiveDraftFilter && (
                    <span className="font-mono text-[10.5px] tabular-nums text-[var(--rh-muted)]">
                      Showing {filteredDrafts.length} of {drafts.length}
                    </span>
                  )}
                </div>
              )}
              {filteredDrafts.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[var(--rh-muted)]">
                  No drafts match the selected filter.
                </div>
              ) : (
                <div className="min-h-0 flex-1 divide-y divide-[var(--rh-border)] overflow-y-auto">
                  {filteredDrafts.map((d) => {
                    const hasNit = /^\s*nit:\s*/i.test(d.body);
                    const isConsensus =
                      d.source === 'consensus' || d.harnessIds.length > 1;
                    return (
                      <div
                        key={d.id}
                        className={`group px-4 py-3 text-xs transition hover:bg-[var(--rh-surface-hover)] ${
                          d.enabled ? '' : 'opacity-55'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={d.enabled}
                              onChange={(e) =>
                                void runDraftMutation(() =>
                                  onUpdateDraft(d.id, {
                                    enabled: e.target.checked,
                                  }),
                                )
                              }
                              className="h-3.5 w-3.5 shrink-0 accent-[var(--rh-accent)]"
                            />
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${severityPillClass(d.severity)}`}
                            >
                              {d.severity}
                            </span>
                            {typeof d.confidence === 'number' && (
                              <span
                                title={`AI confidence: ${d.confidence}%`}
                                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${confidenceBadgeClass(d.confidence)}`}
                              >
                                {d.confidence}%
                              </span>
                            )}
                            {(d.source === 'human' || isConsensus || showEngineBadges) && (
                              <span className="inline-flex min-w-0 items-center gap-1 truncate rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                                {d.source === 'consensus' ? (
                                  <>
                                    <GitCompareArrows className="h-2.5 w-2.5 shrink-0 text-[var(--rh-accent)]" />
                                    <span className="truncate">
                                      Consensus · {d.harnessIds.join('+')}
                                    </span>
                                  </>
                                ) : d.source === 'human' ? (
                                  'human'
                                ) : (
                                  <>
                                    <Sparkles className="h-2.5 w-2.5 shrink-0" />
                                    <span className="truncate">
                                      {d.harnessIds.join('+') || 'ai'}
                                    </span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1 opacity-75 transition group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => {
                                const { nextBody, enablingNit } = toggleNitPrefix(d.body);
                                if (!nextBody.trim()) return;
                                void runDraftMutation(() =>
                                  onUpdateDraft(d.id, {
                                    body: nextBody,
                                    isNit: enablingNit,
                                    severity: enablingNit ? 'nit' : d.severity,
                                  }),
                                );
                              }}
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
                              onClick={() =>
                                void runDraftMutation(() => onDeleteDraft(d.id))
                              }
                              title="Delete draft"
                              aria-label="Delete draft"
                              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-1.5 space-y-1 pl-5.5">
                          <button
                            type="button"
                            onClick={() => onJumpToDraft(d)}
                            title={
                              typeof d.startLine === 'number' && d.startLine < d.line
                                ? `${d.file}:${d.startLine}-${d.line}`
                                : `${d.file}:${d.line}`
                            }
                            className="block max-w-full truncate text-left font-mono text-[12px] font-medium tabular-nums text-[var(--rh-accent)] hover:underline"
                          >
                            {typeof d.startLine === 'number' && d.startLine < d.line
                              ? `${d.file}:${d.startLine}-${d.line}`
                              : `${d.file}:${d.line}`}
                          </button>
                          <DraftBodyView
                            body={d.body}
                            line={d.line}
                            startLine={d.startLine}
                            side={d.side}
                            originalLines={getOriginalDiffLines(
                              files,
                              d.file,
                              d.side,
                              d.line,
                              d.startLine,
                            )}
                            willDegrade={(() => {
                              const p = draftPlacements.get(d.id);
                              return (
                                d.side === 'LEFT' ||
                                p?.inHunk === false ||
                                Boolean(p?.rangeInvalid)
                              );
                            })()}
                            compact
                            className="text-[13px] leading-relaxed text-[var(--rh-text-secondary)]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
        ) : (
          !anyRunning && (files.length > 0 || canAddManualItem) && (
            <div className="flex flex-wrap items-center justify-center gap-2 text-[12.5px] text-[var(--rh-muted)]">
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={onJumpToFiles}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  <span>Browse {files.length} changed {files.length === 1 ? 'file' : 'files'}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
              {files.length > 0 && canAddManualItem && (
                <span className="opacity-40">·</span>
              )}
              {canAddManualItem && (
                <button
                  type="button"
                  onClick={() => setAddDraftOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  <Plus className="h-3 w-3" />
                  <span>Add manual {localTarget ? 'note' : 'draft'}</span>
                </button>
              )}
            </div>
          )
        )}
        </div>
      </div>
    </div>
  );
};
