import type {
  HarnessInfo,
  HarnessModelOption,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
  ReviewVerdict,
} from '@review-hub/shared';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileDown,
  FileText,
  GitCompareArrows,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Play,
  RotateCw,
  Square,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isMatchingSavedEngineDefault } from '../lib/job-state.js';
import { formatSkillLabel } from '../lib/review-skill.js';
import { ModelSelector } from './ModelSelector.js';
import { ReviewSkillSelector } from './ReviewSkillSelector.js';

export type StageTab = 'report' | 'files' | 'conversation';

interface HarnessToolbarProps {
  activeTab: StageTab;
  onSelectTab: (tab: StageTab) => void;
  changedFilesCount: number;
  draftCount: number;
  showConversationTab: boolean;
  conversationCount: number;
  verdict: ReviewVerdict | null;
  harnesses: HarnessInfo[];
  selectedHarnessId: string;
  onSelectHarnessId: (id: string) => void;
  threadHarnessId?: string | null;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  models: HarnessModelOption[];
  modelsLoading: boolean;
  modelsError?: string | null;
  onEnsureModels: (harnessId: string) => void;
  onRefreshModels: () => void;
  isRunning: boolean;
  isChatRunning?: boolean;
  runningHarnessId?: string | null;
  runningModelLabel?: string | null;
  crossCheckRunning: boolean;
  crossCheckProgress: Record<string, 'started' | 'completed' | 'failed'>;
  crossCheckMessages?: Record<string, string>;
  savedDefaultHarness?: string | null;
  savedDefaultModels?: Record<string, string>;
  onSaveConfigDefaults?: (opts?: {
    harnessId?: string;
    model?: string;
  }) => Promise<void>;
  deltaAvailable?: boolean;
  lastReviewedSha?: string | null;
  onVerifyFixes?: () => Promise<void>;
  onRunReview: () => Promise<void>;
  hasReport?: boolean;
  hidePrimaryRunButton?: boolean;
  canRunReview?: boolean;
  reviewFocus?: string;
  onChangeReviewFocus?: (value: string) => void;
  reviewSkill?: ReviewSkillSelection;
  globalDefaultReviewSkill?: ReviewSkillSelection;
  savedRepoReviewSkill?: ReviewSkillSelection;
  repoLabel?: string | null;
  onChangeReviewSkill?: (next: ReviewSkillSelection) => void;
  skills?: ReviewSkillCatalogItem[];
  skillsLoading?: boolean;
  onEnsureTargetSkills?: () => Promise<void> | void;
  onRefreshTargetSkills?: () => void;
  onOpenManageSkills?: () => void;
  openConfigSignal?: number;
  onCancelReview: () => Promise<void>;
  onRunCrossCheck: (harnessIds: string[]) => Promise<void>;
  canCopyReport?: boolean;
  onCopyReport?: () => Promise<boolean>;
  onOpenHtmlReport?: () => Promise<void> | void;
  onDownloadHtmlReport?: () => Promise<void> | void;
  focusDiff?: boolean;
  onToggleFocusDiff?: () => void;
}

function verdictDotClass(verdict: ReviewVerdict | null): string {
  switch (verdict) {
    case 'LGTM':
      return 'bg-emerald-500';
    case 'LGTM with Nits':
      return 'bg-amber-500';
    case 'Needs Work':
      return 'bg-rose-500';
    default:
      return 'bg-[var(--rh-muted)]';
  }
}

export const HarnessToolbar: React.FC<HarnessToolbarProps> = ({
  activeTab,
  onSelectTab,
  changedFilesCount,
  draftCount,
  showConversationTab,
  conversationCount,
  verdict,
  harnesses,
  selectedHarnessId,
  onSelectHarnessId,
  threadHarnessId = null,
  selectedModel,
  onSelectModel,
  models,
  modelsLoading,
  modelsError = null,
  onEnsureModels,
  onRefreshModels,
  isRunning,
  isChatRunning = false,
  runningHarnessId = null,
  runningModelLabel = null,
  crossCheckRunning,
  crossCheckProgress,
  crossCheckMessages = {},
  savedDefaultHarness = null,
  savedDefaultModels = {},
  onSaveConfigDefaults,
  deltaAvailable = false,
  lastReviewedSha = null,
  onVerifyFixes,
  onRunReview,
  hasReport = false,
  hidePrimaryRunButton = false,
  canRunReview = true,
  reviewFocus = '',
  onChangeReviewFocus,
  reviewSkill = { mode: 'auto' },
  globalDefaultReviewSkill,
  savedRepoReviewSkill,
  repoLabel = null,
  onChangeReviewSkill,
  skills = [],
  skillsLoading = false,
  onEnsureTargetSkills,
  onRefreshTargetSkills,
  onOpenManageSkills,
  openConfigSignal,
  onCancelReview,
  onRunCrossCheck,
  canCopyReport = false,
  onCopyReport,
  onOpenHtmlReport,
  onDownloadHtmlReport,
  focusDiff = false,
  onToggleFocusDiff,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [htmlMenuOpen, setHtmlMenuOpen] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [pickedHarnesses, setPickedHarnesses] = useState<string[]>([]);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const htmlPopoverRef = useRef<HTMLDivElement | null>(null);
  const reportCopiedTimerRef = useRef<number | null>(null);
  const prevOpenConfigSignalRef = useRef(openConfigSignal);

  useEffect(
    () => () => {
      if (reportCopiedTimerRef.current !== null) {
        window.clearTimeout(reportCopiedTimerRef.current);
      }
    },
    [],
  );

  const availableHarnesses = useMemo(
    () => harnesses.filter((h) => h.available),
    [harnesses],
  );
  const unavailableHarnesses = useMemo(
    () => harnesses.filter((h) => !h.available),
    [harnesses],
  );
  const engineLockedToThread =
    activeTab === 'conversation' && Boolean(threadHarnessId);
  const effectivePopoverHarnessId =
    engineLockedToThread && threadHarnessId
      ? threadHarnessId
      : selectedHarnessId;
  const effectiveHarnessAvailable = harnesses.some(
    (h) => h.id === effectivePopoverHarnessId && h.available,
  );
  const matchesSavedDefault = useMemo(
    () =>
      isMatchingSavedEngineDefault({
        harnessId: effectivePopoverHarnessId,
        model: selectedModel,
        savedDefaultHarness,
        savedDefaultModels,
      }),
    [
      effectivePopoverHarnessId,
      selectedModel,
      savedDefaultHarness,
      savedDefaultModels,
    ],
  );
  const handleSaveDefaultsClick = async () => {
    if (!onSaveConfigDefaults || savingDefaults) return;
    setSavingDefaults(true);
    try {
      await onSaveConfigDefaults({
        harnessId: effectivePopoverHarnessId,
        model: selectedModel,
      });
    } finally {
      setSavingDefaults(false);
    }
  };

  useEffect(() => {
    if (
      openConfigSignal !== undefined &&
      openConfigSignal !== prevOpenConfigSignalRef.current
    ) {
      prevOpenConfigSignalRef.current = openConfigSignal;
      if (openConfigSignal > 0) {
        setMenuOpen(true);
      }
    }
  }, [openConfigSignal]);

  useEffect(() => {
    if (!menuOpen) {
      setUnavailableOpen(false);
      setCompareOpen(false);
      setPickedHarnesses([]);
    }
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    void onEnsureTargetSkills?.();
  }, [menuOpen, onEnsureTargetSkills]);

  useEffect(() => {
    if (!menuOpen || !effectiveHarnessAvailable) return;
    onEnsureModels(effectivePopoverHarnessId);
  }, [
    menuOpen,
    effectivePopoverHarnessId,
    effectiveHarnessAvailable,
    onEnsureModels,
  ]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!htmlMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        htmlPopoverRef.current &&
        !htmlPopoverRef.current.contains(e.target as Node)
      ) {
        setHtmlMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setHtmlMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [htmlMenuOpen]);

  useEffect(() => {
    if (activeTab !== 'report') {
      setHtmlMenuOpen(false);
    }
  }, [activeTab]);

  const togglePicked = (id: string) => {
    setPickedHarnesses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const progressEntries = Object.entries(crossCheckProgress);
  const busy = isRunning || isChatRunning || crossCheckRunning;
  const selectedModelLabel = useMemo(() => {
    if (!selectedModel) return '';
    return models.find((m) => m.id === selectedModel)?.label ?? selectedModel;
  }, [models, selectedModel]);
  const runModelLabel =
    effectivePopoverHarnessId === selectedHarnessId ? selectedModelLabel : '';
  const displayRunModel = runModelLabel || 'CLI default';
  const trimmedFocus = reviewFocus.trim();
  const focusHint = trimmedFocus
    ? ` · Focus: ${trimmedFocus.slice(0, 60)}${trimmedFocus.length > 60 ? '...' : ''}`
    : '';
  const activeSkillShortLabel = useMemo(
    () => formatSkillLabel(reviewSkill, skills),
    [reviewSkill, skills],
  );
  const hasCustomSkill = reviewSkill.mode !== 'auto';
  const skillHint = hasCustomSkill ? ` · Skill: ${activeSkillShortLabel}` : '';
  const runReviewTitle = `Run review with ${selectedHarnessId} · ${displayRunModel}${skillHint}${focusHint}`;
  const rerunReviewTitle = `Start a fresh review session with ${selectedHarnessId} · ${displayRunModel}${skillHint}${focusHint}`;
  const activeRunHarness = runningHarnessId || effectivePopoverHarnessId;
  const activeRunModel = runningHarnessId
    ? runningModelLabel || 'CLI default'
    : selectedModelLabel || 'CLI default';

  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-2.5 sm:px-3 @[1100px]:px-6">
      {/* 3 Clean Main Stage Tabs: Report / Files (N) / Conversation */}
      <nav
        className="flex h-full min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label="Review stage tabs"
      >
        <button
          type="button"
          onClick={() => onSelectTab('report')}
          className={`relative inline-flex h-full shrink-0 items-center gap-1 whitespace-nowrap px-2 text-xs font-medium transition sm:gap-1.5 lg:px-2.5 ${
            activeTab === 'report'
              ? 'text-[var(--rh-text)] after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:rounded-t after:bg-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
          }`}
        >
          <FileText
            className={`h-3.5 w-3.5 shrink-0 ${
              activeTab === 'report' ? 'text-[var(--rh-accent)]' : ''
            }`}
          />
          <span>Report</span>
          {verdict && (
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${verdictDotClass(verdict)}`}
              title={verdict}
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('files')}
          className={`relative inline-flex h-full shrink-0 items-center gap-1 whitespace-nowrap px-2 text-xs font-medium transition sm:gap-1.5 lg:px-2.5 ${
            activeTab === 'files'
              ? 'text-[var(--rh-text)] after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:rounded-t after:bg-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
          }`}
        >
          <FileCode2
            className={`h-3.5 w-3.5 shrink-0 ${
              activeTab === 'files' ? 'text-[var(--rh-accent)]' : ''
            }`}
          />
          <span className="tabular-nums">Files ({changedFilesCount})</span>
          {draftCount > 0 && (
            <span className="shrink-0 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-accent)]">
              {draftCount}
            </span>
          )}
        </button>

        {showConversationTab && (
          <button
            type="button"
            onClick={() => onSelectTab('conversation')}
            className={`relative inline-flex h-full shrink-0 items-center gap-1 whitespace-nowrap px-2 text-xs font-medium transition sm:gap-1.5 lg:px-2.5 ${
              activeTab === 'conversation'
                ? 'text-[var(--rh-text)] after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:rounded-t after:bg-[var(--rh-accent)]'
                : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
            }`}
          >
            {isChatRunning ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--rh-accent)]" />
            ) : (
              <MessageSquare
                className={`h-3.5 w-3.5 shrink-0 ${
                  activeTab === 'conversation' ? 'text-[var(--rh-accent)]' : ''
                }`}
              />
            )}
            <span>Conversation</span>
            {conversationCount > 0 && (
              <span
                title={`${conversationCount} ${conversationCount === 1 ? 'turn' : 'turns'}`}
                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  activeTab === 'conversation' || isChatRunning
                    ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                    : 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)]'
                }`}
              >
                {conversationCount}
              </span>
            )}
          </button>
        )}
      </nav>

      {/* Engine / Model / Compare trigger + optional Run Review CTA */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {progressEntries.length > 0 && (
          <div className="hidden items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-0.5 text-[10px] font-mono sm:inline-flex">
            {progressEntries.map(([hid, st]) => {
              const detailMsg = crossCheckMessages[hid];
              return (
                <span
                  key={hid}
                  title={detailMsg ? `${hid}: ${detailMsg}` : `${hid}: ${st}`}
                  className="inline-flex items-center gap-1 text-[var(--rh-muted)]"
                >
                  {st === 'started' && (
                    <Loader2 className="h-2.5 w-2.5 animate-spin text-[var(--rh-accent)]" />
                  )}
                  {st === 'completed' && (
                    <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />
                  )}
                  {st === 'failed' && (
                    <XCircle className="h-2.5 w-2.5 text-rose-500" />
                  )}
                  {hid}
                </span>
              );
            })}
          </div>
        )}

        {activeTab === 'files' && onToggleFocusDiff && (
          <button
            type="button"
            onClick={onToggleFocusDiff}
            title="Toggle Diff Focus Mode (d)"
            aria-label={focusDiff ? 'Exit Diff Focus Mode' : 'Focus Diff'}
            aria-pressed={focusDiff}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
              focusDiff
                ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            {focusDiff ? (
              <Minimize2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {focusDiff ? 'Exit Focus' : 'Focus Diff'}
            </span>
          </button>
        )}

        {activeTab === 'report' &&
          (canCopyReport || draftCount > 0) &&
          (onOpenHtmlReport || onDownloadHtmlReport) && (
            <div className="relative shrink-0" ref={htmlPopoverRef}>
              <button
                type="button"
                onClick={() => setHtmlMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={htmlMenuOpen}
                title="Open or download self-contained HTML report"
                aria-label="Export HTML report"
                className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                  htmlMenuOpen
                    ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                    : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                }`}
              >
                <FileDown className="h-3 w-3 shrink-0" />
                <span className="hidden sm:inline">HTML</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
              </button>
              {htmlMenuOpen && (
                <div
                  role="menu"
                  aria-label="HTML report export"
                  className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-48 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1 text-xs shadow-[var(--rh-shadow-popover)]"
                >
                  {onOpenHtmlReport && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHtmlMenuOpen(false);
                        void onOpenHtmlReport();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11.5px] text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                      <span>Open HTML Report</span>
                    </button>
                  )}
                  {onDownloadHtmlReport && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHtmlMenuOpen(false);
                        void onDownloadHtmlReport();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11.5px] text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                    >
                      <Download className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                      <span>Download .html</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

        {activeTab === 'files' && onToggleFocusDiff && (
          <button
            type="button"
            onClick={onToggleFocusDiff}
            title="Toggle Diff Focus Mode (d)"
            aria-label={focusDiff ? 'Exit Diff Focus Mode' : 'Focus Diff'}
            aria-pressed={focusDiff}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
              focusDiff
                ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            {focusDiff ? (
              <Minimize2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {focusDiff ? 'Exit Focus' : 'Focus Diff'}
            </span>
          </button>
        )}

        {activeTab === 'report' && canCopyReport && onCopyReport && (
          <button
            type="button"
            onClick={() => {
              void onCopyReport()
                .then((ok) => {
                  if (!ok) return;
                  setReportCopied(true);
                  if (reportCopiedTimerRef.current !== null) {
                    window.clearTimeout(reportCopiedTimerRef.current);
                  }
                  reportCopiedTimerRef.current = window.setTimeout(() => {
                    setReportCopied(false);
                    reportCopiedTimerRef.current = null;
                  }, 1600);
                })
                .catch(() => {});
            }}
            title="Copy review report Markdown"
            aria-label="Copy review report Markdown"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            {reportCopied ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                <span className="hidden sm:inline">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </button>
        )}

        {deltaAvailable && !busy && onVerifyFixes && (
          <button
            type="button"
            onClick={() => void onVerifyFixes()}
            title={`Incrementally verify commits since ${lastReviewedSha ? lastReviewedSha.slice(0, 7) : 'last review'}`}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-1 text-xs font-medium text-sky-700 transition hover:bg-sky-500/20 active:translate-y-[0.5px] sm:px-2.5 dark:text-sky-300"
          >
            Verify Fixes
          </button>
        )}

        {busy ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {!crossCheckRunning && (
              <span
                title={`Running with ${activeRunHarness} · ${activeRunModel}`}
                className="inline-flex h-7 max-w-[200px] items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/70 px-2 font-mono text-[11px] text-[var(--rh-text-secondary)]"
              >
                <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                <span className="truncate">
                  {activeRunHarness} · {activeRunModel}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void onCancelReview()}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-rose-600 px-2 py-1 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-rose-700 active:translate-y-[0.5px] sm:px-2.5"
            >
              <Square className="h-3 w-3 shrink-0" />
              {isChatRunning ? 'Stop' : 'Stop Review'}
            </button>
          </div>
        ) : (
          <div className="relative flex shrink-0 items-center gap-1.5" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              title="Select engine, model, focus, or multi-agent Compare"
              aria-label="Configure engine, model, or Compare"
              aria-expanded={menuOpen}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 font-mono text-[11px] transition ${
                menuOpen
                  ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  effectiveHarnessAvailable
                    ? 'bg-emerald-500'
                    : 'bg-[var(--rh-muted)]/60'
                }`}
              />
              <span className="max-w-[140px] truncate">
                {selectedModelLabel
                  ? `${effectivePopoverHarnessId} · ${selectedModelLabel}`
                  : effectivePopoverHarnessId}
              </span>
              {hasCustomSkill && (
                <span
                  title={`Review skill: ${activeSkillShortLabel}`}
                  className="hidden max-w-[96px] truncate rounded bg-[var(--rh-accent-soft)] px-1 py-0.5 font-sans text-[10px] font-medium text-[var(--rh-accent)] sm:inline"
                >
                  {activeSkillShortLabel}
                </span>
              )}
              {(trimmedFocus || hasCustomSkill) && (
                <span
                  title={[
                    hasCustomSkill ? `Review skill: ${activeSkillShortLabel}` : '',
                    trimmedFocus ? `Custom review focus: ${trimmedFocus}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  className={`h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--rh-accent)] ${
                    !trimmedFocus ? 'sm:hidden' : ''
                  }`}
                />
              )}
              <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
            </button>
            {!hidePrimaryRunButton &&
              (hasReport ? (
                <button
                  type="button"
                  disabled={!canRunReview}
                  title={rerunReviewTitle}
                  onClick={() => {
                    if (!canRunReview) return;
                    void onRunReview();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCw className="h-3 w-3 shrink-0" />
                  <span>Re-run</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canRunReview}
                  title={runReviewTitle}
                  onClick={() => {
                    if (!canRunReview) return;
                    void onRunReview();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Play className="h-3 w-3 shrink-0" />
                  <span>Run Review</span>
                </button>
              ))}

            {menuOpen && (
              <div className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-76 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
                <div className="space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                        Engine
                      </span>
                      <div className="flex items-center gap-2">
                        {engineLockedToThread && threadHarnessId && (
                          <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--rh-muted)]">
                            <Lock className="h-2.5 w-2.5 shrink-0" />
                            Locked to thread
                          </span>
                        )}
                        {onSaveConfigDefaults && effectiveHarnessAvailable && (
                          matchesSavedDefault ? (
                            <span className="text-[10px] text-[var(--rh-muted)]">
                              Default
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={savingDefaults}
                              onClick={() => void handleSaveDefaultsClick()}
                              className="text-[10.5px] font-medium text-[var(--rh-accent)] transition hover:underline disabled:opacity-50"
                            >
                              {savingDefaults ? 'Saving…' : 'Set as default'}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                    {availableHarnesses.length > 0 ? (
                      <div className="space-y-1">
                        {availableHarnesses.map((h) => {
                          const active = h.id === effectivePopoverHarnessId;
                          const lockedOut = engineLockedToThread && !active;
                          return (
                            <button
                              key={h.id}
                              type="button"
                              disabled={lockedOut}
                              title={
                                lockedOut
                                  ? `Current thread is locked to ${threadHarnessId}`
                                  : undefined
                              }
                              onClick={() => onSelectHarnessId(h.id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition ${
                                active
                                  ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                                  : lockedOut
                                    ? 'cursor-not-allowed border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] opacity-50'
                                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${
                                    active ? 'bg-[var(--rh-accent)]' : 'bg-emerald-500/80'
                                  }`}
                                />
                                <span className="font-mono text-[11px] font-medium">
                                  {h.id}
                                </span>
                              </span>
                              <span className="truncate pl-2 font-mono text-[10px] text-[var(--rh-muted)]">
                                {h.version ?? h.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-md border border-dashed border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-2 text-[11px] text-[var(--rh-muted)]">
                        No agent CLIs detected. Run <code>review-hub doctor</code>.
                      </div>
                    )}

                    {engineLockedToThread && threadHarnessId ? (
                      <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--rh-muted)]">
                        Current thread is bound to{' '}
                        <span className="font-mono text-[var(--rh-text-secondary)]">
                          {threadHarnessId}
                        </span>
                        . Switch to Report or run a new review to use another engine.
                      </p>
                    ) : (
                      threadHarnessId &&
                      selectedHarnessId !== threadHarnessId && (
                        <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--rh-muted)]">
                          Applies to new Run Review · current thread stays on{' '}
                          <span className="font-mono text-[var(--rh-text-secondary)]">
                            {threadHarnessId}
                          </span>
                        </p>
                      )
                    )}

                    {unavailableHarnesses.length > 0 && (() => {
                      const hasNeedsAuth = unavailableHarnesses.some(
                        (h) => h.authenticated === false,
                      );
                      const count = unavailableHarnesses.length;
                      const ids = unavailableHarnesses.map((h) => h.id).join(', ');
                      const summaryText = hasNeedsAuth
                        ? `${count} ${count === 1 ? 'CLI' : 'CLIs'} unavailable (${ids})`
                        : `${count} ${count === 1 ? 'CLI' : 'CLIs'} not installed (${ids})`;
                      return (
                        <div className="mt-1.5">
                          <button
                            type="button"
                            aria-expanded={unavailableOpen}
                            onClick={() => setUnavailableOpen((o) => !o)}
                            title={summaryText}
                            className="flex w-full items-center justify-between gap-1.5 rounded px-1 py-0.5 text-[10.5px] text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text-secondary)]"
                          >
                            <span className="min-w-0 truncate">{summaryText}</span>
                            {unavailableOpen ? (
                              <ChevronDown className="h-3 w-3 shrink-0" />
                            ) : (
                              <ChevronRight className="h-3 w-3 shrink-0" />
                            )}
                          </button>
                          {unavailableOpen && (
                            <div className="mt-1 space-y-0.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)]/70 px-2 py-1.5">
                              {unavailableHarnesses.map((h) => {
                                const statusLabel =
                                  h.authenticated === false
                                    ? 'not signed in'
                                    : 'not installed';
                                return (
                                  <div
                                    key={h.id}
                                    title={h.reason ?? statusLabel}
                                    className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--rh-muted)]"
                                  >
                                    <span className="font-mono">{h.id}</span>
                                    <span className="shrink-0">{statusLabel}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <ModelSelector
                    harnessId={effectivePopoverHarnessId}
                    value={selectedModel}
                    onChange={onSelectModel}
                    models={models}
                    loading={modelsLoading}
                    error={modelsError}
                    onRefresh={onRefreshModels}
                  />

                  {onChangeReviewSkill && (
                    <ReviewSkillSelector
                      idPrefix="rh-toolbar-skill"
                      value={reviewSkill}
                      onChange={onChangeReviewSkill}
                      globalDefault={globalDefaultReviewSkill}
                      savedRepoSkill={savedRepoReviewSkill}
                      repoLabel={repoLabel}
                      skills={skills}
                      loading={skillsLoading}
                      onRefresh={onRefreshTargetSkills}
                      onManageSkills={
                        onOpenManageSkills
                          ? () => {
                              setMenuOpen(false);
                              onOpenManageSkills();
                            }
                          : undefined
                      }
                    />
                  )}

                  {onChangeReviewFocus && (
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                          Review Focus (optional)
                        </span>
                        {reviewFocus && (
                          <button
                            type="button"
                            onClick={() => onChangeReviewFocus('')}
                            className="text-[10px] font-medium text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={reviewFocus}
                        maxLength={2000}
                        onChange={(e) => onChangeReviewFocus(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            if (!canRunReview) return;
                            setMenuOpen(false);
                            void onRunReview();
                          }
                        }}
                        placeholder="e.g. concurrency, skip test nits..."
                        aria-label="Pre-review focus instructions"
                        className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                <div className="my-3 border-t border-[var(--rh-border)]" />

                <div>
                  <button
                    type="button"
                    aria-expanded={compareOpen}
                    onClick={() => setCompareOpen((open) => !open)}
                    className="flex w-full items-center justify-between rounded-md px-1 py-1 text-left transition hover:bg-[var(--rh-surface-2)]"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rh-text)]">
                      {compareOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                      )}
                      <GitCompareArrows className="h-3.5 w-3.5 text-[var(--rh-accent)]" />
                      Compare (Cross-Check)
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        compareOpen && pickedHarnesses.length >= 2
                          ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                          : 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)]'
                      }`}
                    >
                      {compareOpen
                        ? pickedHarnesses.length > 0
                          ? `${pickedHarnesses.length} selected`
                          : 'Select 2+'
                        : 'Optional'}
                    </span>
                  </button>

                  {compareOpen && (
                    <div className="mt-2">
                      <p className="mb-2 text-[11px] leading-snug text-[var(--rh-muted)]">
                        Run 2+ engines in parallel and highlight overlapping findings.
                      </p>

                      <div className="space-y-1">
                        {availableHarnesses.map((h) => {
                          const checked = pickedHarnesses.includes(h.id);
                          return (
                            <label
                              key={h.id}
                              className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1 transition hover:border-[var(--rh-border-strong)]"
                            >
                              <span className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePicked(h.id)}
                                  className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                                />
                                <span className="font-mono font-medium text-[var(--rh-text)]">
                                  {h.id}
                                </span>
                              </span>
                              <span className="truncate pl-2 text-[10px] text-[var(--rh-muted)]">
                                {h.label}
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      {availableHarnesses.length < 2 && (
                        <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                          Install at least 2 engines to run Compare.
                        </p>
                      )}

                      <button
                        type="button"
                        disabled={pickedHarnesses.length < 2 || !canRunReview}
                        onClick={() => {
                          if (!canRunReview || pickedHarnesses.length < 2) return;
                          const chosen = [...pickedHarnesses];
                          setCompareOpen(false);
                          setPickedHarnesses([]);
                          setMenuOpen(false);
                          void onRunCrossCheck(chosen);
                        }}
                        className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface-2)] px-2.5 py-1.5 text-xs font-medium tabular-nums text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-active)] disabled:opacity-40"
                      >
                        <GitCompareArrows className="h-3.5 w-3.5" />
                        Run Compare ({pickedHarnesses.length})
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
