import type {
  HarnessInfo,
  HarnessModelOption,
  LocalDiffMode,
  LocalWorkspaceTarget,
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
  GitBranch,
  GitCompareArrows,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ModelSelector } from './ModelSelector.js';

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
  crossCheckRunning: boolean;
  crossCheckProgress: Record<string, 'started' | 'completed' | 'failed'>;
  deltaAvailable?: boolean;
  lastReviewedSha?: string | null;
  onVerifyFixes?: () => Promise<void>;
  onRunReview: () => Promise<void>;
  reviewFocus?: string;
  onChangeReviewFocus?: (value: string) => void;
  onCancelReview: () => Promise<void>;
  onRunCrossCheck: (harnessIds: string[]) => Promise<void>;
  localTarget?: LocalWorkspaceTarget | null;
  localRefs?: string[];
  localRefsLoading?: boolean;
  bundleLoading?: boolean;
  onEnsureLocalRefs?: (workspaceId: string) => void;
  onChangeLocalDiffMode?: (mode: LocalDiffMode) => void;
  onChangeLocalBaseRef?: (baseRef: string | undefined) => void;
  onRefreshLocalTarget?: () => Promise<void>;
  canCopyReport?: boolean;
  onCopyReport?: () => Promise<void> | void;
  onOpenHtmlReport?: () => Promise<void> | void;
  onDownloadHtmlReport?: () => Promise<void> | void;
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
  crossCheckRunning,
  crossCheckProgress,
  deltaAvailable = false,
  lastReviewedSha = null,
  onVerifyFixes,
  onRunReview,
  reviewFocus = '',
  onChangeReviewFocus,
  onCancelReview,
  onRunCrossCheck,
  localTarget = null,
  localRefs = [],
  localRefsLoading = false,
  bundleLoading = false,
  onEnsureLocalRefs,
  onChangeLocalDiffMode,
  onChangeLocalBaseRef,
  onRefreshLocalTarget,
  canCopyReport = false,
  onCopyReport,
  onOpenHtmlReport,
  onDownloadHtmlReport,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [localMenuOpen, setLocalMenuOpen] = useState(false);
  const [htmlMenuOpen, setHtmlMenuOpen] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [pickedHarnesses, setPickedHarnesses] = useState<string[]>([]);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const localPopoverRef = useRef<HTMLDivElement | null>(null);
  const htmlPopoverRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!menuOpen) {
      setUnavailableOpen(false);
      setCompareOpen(false);
      setPickedHarnesses([]);
    }
  }, [menuOpen]);

  useEffect(() => {
    if (!localMenuOpen) return;
    if (localTarget && onEnsureLocalRefs) {
      onEnsureLocalRefs(localTarget.workspaceId);
    }
    const onPointerDown = (e: MouseEvent) => {
      if (
        localPopoverRef.current &&
        !localPopoverRef.current.contains(e.target as Node)
      ) {
        setLocalMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setLocalMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [localMenuOpen, localTarget, onEnsureLocalRefs]);

  useEffect(() => {
    setLocalMenuOpen(false);
  }, [localTarget?.workspaceId]);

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
  const trimmedFocus = reviewFocus.trim();
  const focusHint = trimmedFocus
    ? ` · Focus: ${trimmedFocus.slice(0, 60)}${trimmedFocus.length > 60 ? '...' : ''}`
    : '';
  const runReviewTitle = selectedModelLabel
    ? `Run review with ${selectedHarnessId} · ${selectedModelLabel}${focusHint}`
    : `Run review with ${selectedHarnessId}${focusHint}`;

  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-2.5 sm:px-3">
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

      {/* Split Button [▷ Run Review ▾] + Optional Local Context Pill */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {localTarget && (
          <div className="flex min-w-0 items-center gap-1">
            <div className="relative min-w-0" ref={localPopoverRef}>
              <button
                type="button"
                onClick={() => setLocalMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={localMenuOpen}
                title={`Diff scope: ${localTarget.diffMode} · base: ${localTarget.baseRef}`}
                className={`inline-flex h-7 max-w-[200px] items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                  localMenuOpen
                    ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                }`}
              >
                <GitBranch className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                <span className="truncate font-mono text-[10.5px]">
                  {localTarget.diffMode === 'branch'
                    ? 'Branch'
                    : localTarget.diffMode === 'staged'
                      ? 'Staged'
                      : 'Uncommitted'}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
              </button>

              {localMenuOpen && (
                <div
                  role="menu"
                  aria-label="Local diff options"
                  className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]"
                >
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                        Diff Scope
                      </div>
                      {localTarget.availableDiffModes.length > 1 ? (
                        <div className="grid grid-cols-2 gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
                          {localTarget.availableDiffModes.map((mode) => {
                            const active = localTarget.diffMode === mode;
                            return (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => {
                                  onChangeLocalDiffMode?.(mode);
                                  setLocalMenuOpen(false);
                                }}
                                className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                                  active
                                    ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
                                    : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                                }`}
                              >
                                {mode === 'branch' ? 'Branch' : 'Uncommitted'}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rh-muted)]">
                          {localTarget.isDefaultBranch
                            ? 'Uncommitted changes on default branch'
                            : 'No commits ahead of base — showing uncommitted changes'}
                        </div>
                      )}
                    </div>

                    {!localTarget.isDefaultBranch && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                          <span>Base Ref</span>
                          <span className="font-mono normal-case text-[var(--rh-text-secondary)]">
                            {localTarget.baseRef}
                          </span>
                        </div>
                        <div className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] p-1">
                          {localRefsLoading ? (
                            <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-[var(--rh-muted)]">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Loading refs…
                            </div>
                          ) : localRefs.length === 0 ? (
                            <div className="px-2 py-1.5 text-[11px] text-[var(--rh-muted)]">
                              No other base refs found
                            </div>
                          ) : (
                            localRefs.map((ref) => {
                              const active = ref === localTarget.baseRef;
                              return (
                                <button
                                  key={ref}
                                  type="button"
                                  onClick={() => {
                                    onChangeLocalBaseRef?.(ref);
                                    setLocalMenuOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] transition ${
                                    active
                                      ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                                      : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                                  }`}
                                >
                                  <span className="truncate">{ref}</span>
                                  {active && <Check className="h-3 w-3 shrink-0" />}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {onRefreshLocalTarget && (
              <button
                type="button"
                onClick={() => void onRefreshLocalTarget()}
                disabled={bundleLoading}
                title="Refresh local diff"
                aria-label="Refresh local diff"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${bundleLoading ? 'animate-spin' : ''}`}
                />
              </button>
            )}
          </div>
        )}

        {progressEntries.length > 0 && (
          <div className="hidden items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-0.5 text-[10px] font-mono sm:inline-flex">
            {progressEntries.map(([hid, st]) => (
              <span
                key={hid}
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
            ))}
          </div>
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

        {activeTab === 'report' && canCopyReport && onCopyReport && (
          <button
            type="button"
            onClick={() => {
              void Promise.resolve(onCopyReport()).then(() => {
                setReportCopied(true);
                window.setTimeout(() => setReportCopied(false), 1600);
              });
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
          <button
            type="button"
            onClick={() => void onCancelReview()}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-rose-600 px-2 py-1 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-rose-700 active:translate-y-[0.5px] sm:px-2.5"
          >
            <Square className="h-3 w-3 shrink-0" />
            {isChatRunning ? 'Stop' : 'Stop Review'}
          </button>
        ) : (
          <div className="relative flex shrink-0 items-center gap-1.5" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              title="Select engine, model, or multi-agent Compare"
              aria-label="Configure engine, model, or Compare"
              aria-expanded={menuOpen}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 font-mono text-[11px] transition ${
                menuOpen
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <span className="max-w-[140px] truncate">
                {selectedModelLabel
                  ? `${selectedHarnessId} · ${selectedModelLabel}`
                  : selectedHarnessId}
              </span>
              {trimmedFocus && (
                <span
                  title={`Custom review focus active: ${trimmedFocus}`}
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--rh-accent)]"
                />
              )}
              <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
            </button>
            <button
              type="button"
              title={runReviewTitle}
              onClick={() => void onRunReview()}
              className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px]"
            >
              <Play className="h-3 w-3 shrink-0" />
              <span>Run Review</span>
            </button>

            {menuOpen && (
              <div className="rh-popover-in absolute right-0 top-full z-40 mt-1.5 w-76 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
                <div className="space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                        Engine
                      </span>
                      {engineLockedToThread && threadHarnessId && (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--rh-muted)]">
                          <Lock className="h-2.5 w-2.5 shrink-0" />
                          Locked to thread
                        </span>
                      )}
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
                        disabled={pickedHarnesses.length < 2}
                        onClick={() => {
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
