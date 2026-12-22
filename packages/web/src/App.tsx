import type { InboxScope } from '@review-hub/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Loader2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Star,
  WifiOff,
} from 'lucide-react';
import { ChatPane } from './components/ChatPane.js';
import { ConversationView } from './components/ConversationView.js';
import { HarnessToolbar } from './components/HarnessToolbar.js';
import { InboxTriageBar } from './components/inbox/InboxTriageBar.js';
import { PrecisionStatsPanel } from './components/PrecisionStatsPanel.js';
import { PrivateStickyBar } from './components/PrivateStickyBar.js';
import { PublishModal } from './components/PublishModal.js';
import { ReviewInbox } from './components/ReviewInbox.js';
import { ReviewReportView } from './components/ReviewReportView.js';
import { ReviewSkillsModal } from './components/ReviewSkillsModal.js';
import { SettingsMenu } from './components/SettingsMenu.js';
import { ShortcutsModal } from './components/ShortcutsModal.js';
import { SourcesMenu } from './components/SourcesMenu.js';
import { SplitView } from './components/SplitView.js';
import { TargetDetailHeader } from './components/TargetDetailHeader.js';
import { useInboxTriage } from './hooks/useInboxTriage.js';
import { useReviewHub } from './hooks/useReviewHub.js';
import { fetchCiCheckLog, isLocalBundle, isStaticDemoMode } from './lib/api.js';
import { parsePrDeepLinkParam } from './lib/inbox-view.js';
import { summarizeRunningJobs } from './lib/job-state.js';
import { sanitizeUrl } from './lib/markdown.js';
import {
  hasReviewReportContent,
  shouldHideToolbarRunButton,
  stripRedundantReportHeader,
} from './lib/report.js';

const HEADER_SCOPES: Array<{ value: InboxScope; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'requested', label: 'To Review' },
  { value: 'authored', label: 'My PRs' },
  { value: 'my_repos', label: 'My Repos' },
];

export function App() {
  const hub = useReviewHub();
  const triage = useInboxTriage({
    prs: hub.inbox,
    localTargets: hub.localTargets,
    scope: hub.inboxScope,
    watchedRepos: hub.watchedRepos,
    viewerLogin: hub.health?.auth.username ?? null,
    onChangeScope: hub.setInboxScope,
    onOpenPrRef: hub.handleOpenPrRef,
    onAddWatchedRepo: hub.handleAddWatchedRepo,
    onAddLocalRepo: hub.handleAddLocalRepo,
  });
  hub.visibleNavTargetsRef.current = triage.visibleNavTargets;
  hub.orderedPrsRef.current = triage.autoAdvanceOrderedPrs;
  const isDemo = isStaticDemoMode() || Boolean(hub.health?.demoMode);
  const [copiedDemoCli, setCopiedDemoCli] = useState(false);
  const [runConfigOpenSeq, setRunConfigOpenSeq] = useState(0);
  const [jobsMenuOpen, setJobsMenuOpen] = useState(false);
  const jobsMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const copiedDemoCliTimerRef = useRef<number | null>(null);

  const localBundle = hub.bundle && isLocalBundle(hub.bundle) ? hub.bundle : null;
  const prBundle = hub.bundle && !isLocalBundle(hub.bundle) ? hub.bundle : null;

  const runningJobsSummary = useMemo(
    () => summarizeRunningJobs(hub.jobStatusByPrId, hub.batchProgress),
    [hub.jobStatusByPrId, hub.batchProgress],
  );

  const pinnedLocalTargets = useMemo(
    () => hub.localTargets.filter((t) => t.pinned),
    [hub.localTargets],
  );

  const runningJobItems = useMemo(() => {
    if (!runningJobsSummary) return [];
    return runningJobsSummary.runningPrIds.map((prId) => {
      const pr = hub.inbox.find((p) => p.id === prId);
      if (pr) {
        return {
          id: prId,
          label: `#${pr.number} ${pr.title}`,
          sublabel: `${pr.owner}/${pr.repo}`,
          select: () =>
            hub.setSelectedRef({
              kind: 'pr',
              owner: pr.owner,
              repo: pr.repo,
              number: pr.number,
              prId: pr.id,
            }),
        };
      }
      if (prBundle && prBundle.pr.id === prId) {
        const currentPr = prBundle.pr;
        return {
          id: prId,
          label: `#${currentPr.number} ${currentPr.title}`,
          sublabel: `${currentPr.owner}/${currentPr.repo}`,
          select: () =>
            hub.setSelectedRef({
              kind: 'pr',
              owner: currentPr.owner,
              repo: currentPr.repo,
              number: currentPr.number,
              prId: currentPr.id,
            }),
        };
      }
      const local = hub.localTargets.find((t) => t.id === prId);
      if (local) {
        return {
          id: prId,
          label: local.repoName,
          sublabel: `Local · ${local.branch}`,
          select: () =>
            hub.setSelectedRef({
              kind: 'local',
              workspaceId: local.workspaceId,
              prId: local.id,
            }),
        };
      }
      if (localBundle && localBundle.target.id === prId) {
        const currentLocal = localBundle.target;
        return {
          id: prId,
          label: currentLocal.repoName,
          sublabel: `Local · ${currentLocal.branch}`,
          select: () =>
            hub.setSelectedRef({
              kind: 'local',
              workspaceId: currentLocal.workspaceId,
              prId: currentLocal.id,
            }),
        };
      }
      if (prId.startsWith('github:')) {
        const parsed = parsePrDeepLinkParam(prId.slice('github:'.length));
        if (parsed) {
          return {
            id: prId,
            label: `${parsed.owner}/${parsed.repo}#${parsed.number}`,
            sublabel: 'Open PR',
            select: () =>
              hub.setSelectedRef({
                kind: 'pr',
                owner: parsed.owner,
                repo: parsed.repo,
                number: parsed.number,
                prId: parsed.prId,
              }),
          };
        }
      }
      return {
        id: prId,
        label: prId,
        sublabel: 'Active job',
        select: () => {},
      };
    });
  }, [
    runningJobsSummary,
    hub.inbox,
    prBundle,
    hub.localTargets,
    localBundle,
    hub.setSelectedRef,
  ]);

  useEffect(() => {
    if (!runningJobsSummary) {
      setJobsMenuOpen(false);
    }
  }, [runningJobsSummary]);

  useEffect(() => {
    if (!jobsMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        jobsMenuRef.current &&
        e.target instanceof Node &&
        !jobsMenuRef.current.contains(e.target)
      ) {
        setJobsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setJobsMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [jobsMenuOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        hub.publishMode ||
        hub.showShortcuts ||
        hub.showPrecisionStats ||
        hub.showReviewSkillsModal ||
        Boolean(document.querySelector('[role="dialog"]'))
      ) {
        return;
      }
      e.preventDefault();
      setJobsMenuOpen(false);
      triage.setOpenBoxVisible(false);
      hub.setFocusDiff(false);
      hub.setSidebarOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    hub.publishMode,
    hub.showShortcuts,
    hub.showPrecisionStats,
    hub.showReviewSkillsModal,
    hub.setFocusDiff,
    hub.setSidebarOpen,
    triage.setOpenBoxVisible,
  ]);
  useEffect(() => {
    return () => {
      if (copiedDemoCliTimerRef.current !== null) {
        window.clearTimeout(copiedDemoCliTimerRef.current);
      }
    };
  }, []);
  const handleCopyDemoCli = () => {
    const cmd = 'npx @review-hub/cli';
    const markCopied = () => {
      setCopiedDemoCli(true);
      if (copiedDemoCliTimerRef.current !== null) {
        window.clearTimeout(copiedDemoCliTimerRef.current);
      }
      copiedDemoCliTimerRef.current = window.setTimeout(() => {
        setCopiedDemoCli(false);
        copiedDemoCliTimerRef.current = null;
      }, 1800);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(cmd).then(markCopied).catch(() => {});
    }
  };
  const activeBundleId = localBundle
    ? localBundle.target.id
    : prBundle
      ? prBundle.pr.id
      : null;
  const safePrUrl = prBundle ? sanitizeUrl(prBundle.pr.url) : undefined;
  const isLgtmApprove =
    hub.enabledDraftCount === 0 &&
    hub.verdict === 'LGTM' &&
    hub.capabilities.canApprove;
  const showStickyBar =
    hub.drafts.length > 0 ||
    (hub.capabilities.defaultPerspective === 'self' &&
      hub.unresolvedThreadCount > 0);
  const defaultPublishAction = isLgtmApprove
    ? 'APPROVE'
    : hub.verdict === 'Needs Work'
      ? 'REQUEST_CHANGES'
      : 'COMMENT';
  const reportVerdict =
    hub.crossCheckResult?.combinedVerdict ??
    hub.reportSession?.verdict ??
    hub.bundle?.localState?.latestVerdict ??
    null;
  const reportRisk =
    hub.crossCheckResult?.combinedRisk ??
    hub.reportSession?.risk ??
    hub.bundle?.localState?.latestRisk ??
    null;
  const reportSummary =
    hub.reportSession?.summary ?? hub.bundle?.localState?.latestSummary ?? null;
  const cleanedWalkthrough = useMemo(
    () =>
      hub.reportSession?.walkthroughMarkdown
        ? stripRedundantReportHeader(hub.reportSession.walkthroughMarkdown, {
            summary: reportSummary,
            verdict: reportVerdict,
            risk: reportRisk,
          })
        : '',
    [
      hub.reportSession?.walkthroughMarkdown,
      reportSummary,
      reportVerdict,
      reportRisk,
    ],
  );
  const reportHasBody = hasReviewReportContent({
    verdict: reportVerdict,
    summary: reportSummary,
    cleanedWalkthrough,
    sessionMode: hub.reportSession?.mode,
    traceCount: hub.combinedTraceItems.length,
    contextSourceCount: hub.reportSession?.contextSources?.length ?? 0,
  });
  const hideToolbarRunButton =
    Boolean(hub.bundle) &&
    shouldHideToolbarRunButton({
      activeTab: hub.activeTab,
      hasReportBody: reportHasBody,
      isRunning: hub.isReviewRunning,
      crossCheckRunning: hub.crossCheckRunning,
      hasError: Boolean(
        hub.reportSession?.status === 'failed' || hub.currentJobError,
      ),
      localChangedFiles: localBundle ? localBundle.target.changedFiles : null,
    });
  const reportShowsTwoCol = reportHasBody || hub.drafts.length > 0;
  const dockWidthClass =
    hub.activeTab === 'files'
      ? 'w-full'
      : hub.activeTab === 'report' && reportShowsTwoCol
        ? 'mx-auto w-full max-w-[1440px]'
        : 'mx-auto w-full max-w-[960px]';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--rh-bg)] text-[var(--rh-text)]">
      {/* Slim Global Bar: Brand + PR Breadcrumb + Utility Controls */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3">
        <div className="flex shrink-0 items-center gap-2">
          {!hub.focusDiff && (
            <button
              type="button"
              onClick={() => hub.setSidebarOpen((open) => !open)}
              title={hub.sidebarOpen ? 'Hide Review Inbox' : 'Show Review Inbox'}
              aria-label={hub.sidebarOpen ? 'Hide Review Inbox' : 'Show Review Inbox'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              {hub.sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
          )}
          <div className="flex items-center gap-2">
            <img
              src={`${import.meta.env.BASE_URL}favicon.svg`}
              alt=""
              aria-hidden="true"
              className="h-6 w-6 shrink-0"
            />
            <span className="text-[13px] font-semibold tracking-[-0.02em] text-[var(--rh-text)]">
              Review Hub
            </span>
          </div>
        </div>

        {hub.focusDiff ? (
          localBundle ? (
            <div className="hidden min-w-0 items-center gap-2 md:flex">
              <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--rh-text-secondary)]">
                {localBundle.target.repoName}
              </span>
              <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--rh-text-secondary)]">
                <GitBranch className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                <span className="max-w-[200px] truncate">{localBundle.target.branch}</span>
                {!localBundle.target.isDefaultBranch &&
                localBundle.target.diffMode === 'branch' ? (
                  <span className="shrink-0 text-[var(--rh-muted)]">
                    ← {localBundle.target.baseRef}
                  </span>
                ) : (
                  <span className="shrink-0 text-[var(--rh-muted)]">
                    · {localBundle.target.diffMode === 'staged' ? 'Staged' : 'Uncommitted'}
                  </span>
                )}
              </span>
            </div>
          ) : (
            prBundle && (
              <div className="hidden min-w-0 items-center gap-2 md:flex">
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--rh-muted)]">
                  {prBundle.pr.owner}/{prBundle.pr.repo}
                  <span className="text-[var(--rh-text-secondary)]">
                    #{prBundle.pr.number}
                  </span>
                </span>
                <span className="text-[var(--rh-border-strong)]">/</span>
                <span className="max-w-lg truncate text-[12px] font-medium tracking-[-0.01em] text-[var(--rh-text)]">
                  {prBundle.pr.title}
                </span>
                {hub.capabilities.defaultPerspective === 'self' && (
                  <span className="shrink-0 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-accent)]">
                    Self-Review
                  </span>
                )}
                {safePrUrl && (
                  <a
                    href={safePrUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                    title="Open on GitHub"
                    aria-label="Open PR on GitHub"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )
          )
        ) : (
          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Inbox perspective"
              className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5"
            >
              {HEADER_SCOPES.map((opt) => {
                const active = hub.inboxScope === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => hub.setInboxScope(opt.value)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
                      active
                        ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
                        : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {hub.sseState === 'disconnected' && (
            <span
              title="Live event stream reconnecting"
              className="mr-1 inline-flex items-center gap-1 rounded-md bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400"
            >
              <WifiOff className="h-3 w-3" />
              Reconnecting
            </span>
          )}

          {runningJobsSummary && (
            <div className="relative mr-1" ref={jobsMenuRef}>
              <button
                type="button"
                onClick={() => setJobsMenuOpen((open) => !open)}
                aria-expanded={jobsMenuOpen}
                title="View active review jobs"
                className="inline-flex h-6 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-[11px] font-medium tabular-nums text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{runningJobsSummary.label}</span>
              </button>
              {jobsMenuOpen && (
                <div className="rh-popover-in absolute right-0 top-full z-50 mt-1.5 w-72 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-2.5 text-xs shadow-[var(--rh-shadow-popover)]">
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    <span>
                      {runningJobsSummary.isBatch
                        ? 'Batch Review Progress'
                        : 'Running Jobs'}
                    </span>
                    <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {runningJobsSummary.label}
                    </span>
                  </div>
                  {runningJobItems.length > 0 ? (
                    <div className="space-y-1">
                      {runningJobItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            item.select();
                            setJobsMenuOpen(false);
                          }}
                          className="flex w-full flex-col rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-left transition hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)]"
                        >
                          <span className="truncate text-[11.5px] font-medium text-[var(--rh-text)]">
                            {item.label}
                          </span>
                          <span className="truncate font-mono text-[10px] text-[var(--rh-muted)]">
                            {item.sublabel}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="px-1 py-1 text-[11px] text-[var(--rh-muted)]">
                      Preparing next review job...
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <SourcesMenu
            open={triage.openBoxVisible}
            onToggleOpen={triage.setOpenBoxVisible}
            prRefInput={triage.prRefInput}
            onChangePrRefInput={triage.setPrRefInput}
            inputRefKind={triage.inputRefKind}
            resolvingRef={triage.resolvingRef}
            refError={triage.refError}
            onClearRefError={() => triage.setRefError(null)}
            onSubmit={() => void triage.submitRef(triage.prRefInput)}
            watchedRepos={hub.watchedRepos}
            onRemoveWatchedRepo={hub.handleRemoveWatchedRepo}
            repoOptions={triage.repoOptions}
            scope={hub.inboxScope}
            loading={hub.inboxLoading || hub.localTargetsLoading}
            pinnedLocalTargets={pinnedLocalTargets}
            onRemoveLocalRepo={hub.handleRemoveLocalRepo}
          />

          {hub.focusDiff && (
            <button
              type="button"
              onClick={() => hub.setFocusDiff(false)}
              title="Exit Diff Focus Mode (d)"
              aria-label="Exit Diff Focus Mode"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--rh-accent-soft)] text-[var(--rh-accent)] transition hover:opacity-90"
            >
              <Minimize2 className="h-4 w-4" />
            </button>
          )}

          <SettingsMenu
            themePreference={hub.themePreference}
            onChangeThemePreference={hub.setThemePreference}
            health={hub.health}
            sseState={hub.sseState}
            isDemo={isDemo}
            onOpenShortcuts={() => hub.setShowShortcuts(true)}
            onOpenStats={() => hub.setShowPrecisionStats(true)}
            onOpenReviewSkills={() => {
              void hub.loadSkillsConfig();
              hub.setShowReviewSkillsModal(true);
            }}
            defaultSkillLabel={hub.defaultSkillLabel}
          />
        </div>
      </header>

      {isDemo && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-3.5 py-1 text-[11px] text-[var(--rh-text)]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded bg-[var(--rh-accent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
              Demo
            </span>
            <span className="truncate text-[var(--rh-text-secondary)]">
              Interactive Demo · Simulated local SQLite &amp; AI streams · Zero GitHub writes
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleCopyDemoCli}
              title={copiedDemoCli ? 'Copied!' : 'Copy CLI command'}
              aria-label={copiedDemoCli ? 'Copied npx @review-hub/cli' : 'Copy npx @review-hub/cli'}
              className="hidden items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)] sm:inline-flex"
            >
              {copiedDemoCli ? (
                <>
                  <Check className="h-3 w-3 text-emerald-500" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <span>npx @review-hub/cli</span>
                  <Copy className="h-3 w-3 text-[var(--rh-muted)]" />
                </>
              )}
            </button>
            <a
              href="https://github.com/DeanChensj/review-hub"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md bg-[var(--rh-accent)] px-2 py-0.5 text-[11px] font-medium text-white transition hover:opacity-90"
            >
              <Star className="h-3 w-3 fill-current" />
              <span>Star on GitHub</span>
            </a>
          </div>
        </div>
      )}

      {hub.sidebarOpen && !hub.focusDiff && (
        <InboxTriageBar
          totalPrCount={triage.totalPrCount}
          loading={hub.inboxLoading || hub.localTargetsLoading}
          batchRunning={hub.batchRunning}
          selectedHarnessId={hub.selectedHarnessId}
          onRefresh={() => {
            void hub.loadInbox();
            void hub.loadLocalTargets();
          }}
          filter={triage.filter}
          onChangeFilter={triage.setFilter}
          statusToggleFilters={triage.statusToggleFilters}
          filterCounts={triage.filterCounts}
          search={triage.search}
          searchInputRef={searchInputRef}
          onChangeSearch={triage.setSearch}
          searchRefKind={triage.searchRefKind}
          searchAlreadyWatched={triage.searchAlreadyWatched}
          filteredCount={triage.filteredSorted.length}
          onSubmitSearchRef={() => void triage.submitRef(triage.search, true)}
          groupBy={triage.groupBy}
          onChangeGroupBy={triage.setGroupBy}
          sortBy={triage.sortBy}
          onChangeSortBy={triage.setSortBy}
          repoOptions={triage.repoOptions}
          effectiveRepoFilter={triage.effectiveRepoFilter}
          repoLabelBySlug={triage.repoLabelBySlug}
          onChangeRepoFilter={triage.setRepoFilter}
          hideDrafts={triage.hideDrafts}
          onChangeHideDrafts={triage.setHideDrafts}
          hideBots={triage.hideBots}
          onChangeHideBots={triage.setHideBots}
          botCount={triage.botCount}
          sizeFilter={triage.sizeFilter}
          onChangeSizeFilter={triage.setSizeFilter}
          aiVerdictFilter={triage.aiVerdictFilter}
          onChangeAiVerdictFilter={triage.setAiVerdictFilter}
          draftCount={triage.draftCount}
          activeFilterCount={triage.activeSecondaryFilterCount}
          onResetFilters={triage.resetSecondaryFilters}
          unreviewedFilteredCount={triage.unreviewedFiltered.length}
          unreviewedTop={triage.unreviewedTop}
          onBatchReviewTopN={hub.handleBatchReviewTopN}
          openBoxVisible={triage.openBoxVisible}
          resolvingRef={triage.resolvingRef}
          refError={triage.refError}
          onClearRefError={() => triage.setRefError(null)}
        />
      )}

      {/* Main 2-Column Layout: Pure PR Queue + 3-Tab Right Stage */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {hub.sidebarOpen && !hub.focusDiff && (
          <ReviewInbox
            groups={triage.groups}
            filteredPrCount={triage.filteredSorted.length}
            totalPrCount={triage.totalPrCount}
            filteredLocalTargets={triage.filteredLocalTargets}
            stackMap={triage.stackMap}
            repoLabelBySlug={triage.repoLabelBySlug}
            effectiveRepoFilter={triage.effectiveRepoFilter}
            showRepoEyebrow={triage.showRepoEyebrow}
            selectedPrId={hub.selectedRef?.prId ?? null}
            jobStatusByPrId={hub.jobStatusByPrId}
            collapsedGroups={triage.collapsedGroups}
            onToggleGroupCollapsed={triage.toggleGroupCollapsed}
            loading={hub.inboxLoading || hub.localTargetsLoading}
            scope={hub.inboxScope}
            search={triage.search}
            statusFilter={triage.filter}
            hideDrafts={triage.hideDrafts}
            hideBots={triage.hideBots}
            sizeFilter={triage.sizeFilter}
            aiVerdictFilter={triage.aiVerdictFilter}
            inboxLimit={hub.inboxLimit}
            inboxTruncated={hub.inboxTruncated}
            onLoadMoreInbox={hub.handleLoadMoreInbox}
            onSwitchToAllScope={() => hub.setInboxScope('all')}
            onRefresh={() => {
              void hub.loadInbox();
              void hub.loadLocalTargets();
            }}
            onResetAllFilters={triage.resetAllFilters}
            onToggleRepoFilter={triage.toggleRepoFilter}
            onSelectPr={(pr) =>
              hub.setSelectedRef({
                kind: 'pr',
                owner: pr.owner,
                repo: pr.repo,
                number: pr.number,
                prId: pr.id,
              })
            }
            onSelectLocalTarget={(target) =>
              hub.setSelectedRef({
                kind: 'local',
                workspaceId: target.workspaceId,
                prId: target.id,
              })
            }
            onToggleLocalStar={hub.handleToggleLocalStar}
            onRemoveLocalRepo={hub.handleRemoveLocalRepo}
            onToggleStar={hub.handleToggleStar}
            repoReviewSkills={hub.repoReviewSkills}
            globalDefaultReviewSkill={hub.globalDefaultReviewSkill}
            localSkills={hub.skillsConfig?.skills ?? []}
            onSaveRepoReviewSkill={hub.handleSaveRepoReviewSkill}
          />
        )}

        {hub.bundle ? (
          <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {!hub.focusDiff && (
              <TargetDetailHeader
                pr={prBundle?.pr ?? null}
                localTarget={localBundle?.target ?? null}
                localState={hub.bundle.localState}
                activeSession={hub.reportSession ?? hub.activeSession}
                capabilities={hub.capabilities}
                isBusy={
                  hub.isReviewRunning ||
                  hub.isChatRunning ||
                  hub.crossCheckRunning
                }
                localRefs={
                  localBundle
                    ? (hub.localRefsByWorkspace[localBundle.target.workspaceId] ?? [])
                    : []
                }
                localRefsLoading={hub.localRefsLoading}
                bundleLoading={hub.bundleLoading}
                onEnsureLocalRefs={hub.ensureLocalRefsLoaded}
                onChangeLocalDiffMode={hub.handleChangeLocalDiffMode}
                onChangeLocalBaseRef={hub.handleChangeLocalBaseRef}
                onRefreshLocalTarget={hub.handleRefreshLocalTarget}
                onFetchCiCheckLog={fetchCiCheckLog}
                onAskAiAboutCiFailure={(prompt) => {
                  void hub.handleSendChat(prompt);
                }}
                onToggleStar={(starred) => {
                  if (prBundle) {
                    void hub.handleToggleStar(
                      {
                        ...prBundle.pr,
                        localState: prBundle.localState,
                        activeDraftCount: hub.enabledDraftCount,
                      },
                      starred,
                    );
                  } else if (localBundle) {
                    void hub.handleToggleLocalStar(
                      {
                        ...localBundle.target,
                        localState: localBundle.localState,
                        activeDraftCount: hub.enabledDraftCount,
                        hasNewChanges: Boolean(localBundle.deltaInfo?.available),
                        pinned: false,
                      },
                      starred,
                    );
                  }
                }}
              />
            )}
            <HarnessToolbar
              activeTab={hub.activeTab}
              onSelectTab={hub.switchTab}
              changedFilesCount={hub.bundle.diff.files.length}
              draftCount={hub.drafts.length}
              showConversationTab={hub.hasConversation}
              conversationCount={hub.conversationTurnCount}
              verdict={hub.verdict}
              harnesses={hub.harnesses}
              selectedHarnessId={hub.selectedHarnessId}
              onSelectHarnessId={hub.handleSelectHarnessId}
              threadHarnessId={hub.threadHarnessId}
              selectedModel={hub.toolbarSelectedModel}
              onSelectModel={hub.handleSelectToolbarModel}
              models={hub.toolbarModels}
              modelsLoading={hub.toolbarModelsLoading}
              modelsError={hub.toolbarModelsError}
              onEnsureModels={hub.ensureHarnessModelsLoaded}
              onRefreshModels={hub.refreshToolbarModels}
              isRunning={hub.isReviewRunning}
              isChatRunning={hub.isChatRunning}
              runningHarnessId={hub.runningHarnessId}
              runningModelLabel={hub.runningModelLabel}
              crossCheckRunning={hub.crossCheckRunning}
              crossCheckProgress={hub.crossCheckProgress}
              crossCheckMessages={hub.crossCheckMessages}
              savedDefaultHarness={hub.savedDefaultHarness}
              savedDefaultModels={hub.savedDefaultModels}
              onSaveConfigDefaults={hub.handleSaveConfigDefaults}
              deltaAvailable={Boolean(hub.bundle.deltaInfo?.available)}
              lastReviewedSha={hub.bundle.deltaInfo?.lastReviewedSha ?? null}
              onVerifyFixes={hub.handleVerifyFixes}
              onRunReview={hub.handleRunReview}
              hasReport={reportHasBody}
              hidePrimaryRunButton={hideToolbarRunButton}
              canRunReview={!(localBundle && localBundle.target.changedFiles === 0)}
              reviewFocus={hub.reviewFocus}
              onChangeReviewFocus={hub.handleChangeReviewFocus}
              reviewSkill={hub.activeReviewSkill}
              globalDefaultReviewSkill={hub.globalDefaultReviewSkill}
              savedRepoReviewSkill={hub.savedRepoReviewSkill}
              repoLabel={hub.activeRepoLabel}
              onChangeReviewSkill={hub.handleChangeReviewSkill}
              skills={hub.activeSkills}
              skillsLoading={hub.skillsLoading}
              onEnsureTargetSkills={hub.ensureTargetSkillsLoaded}
              onRefreshTargetSkills={hub.handleRefreshTargetSkills}
              onOpenManageSkills={() => {
                void hub.loadSkillsConfig();
                hub.setShowReviewSkillsModal(true);
              }}
              openConfigSignal={runConfigOpenSeq}
              onCancelReview={hub.handleCancelActive}
              onRunCrossCheck={hub.handleRunCrossCheck}
              canCopyReport={Boolean(
                hub.reportSession?.walkthroughMarkdown ||
                  hub.reportSession?.summary ||
                  hub.bundle.localState?.latestSummary,
              )}
              onCopyReport={hub.handleCopyReport}
              onOpenHtmlReport={hub.handleOpenHtmlReport}
              onDownloadHtmlReport={hub.handleDownloadHtmlReport}
              focusDiff={hub.focusDiff}
              onToggleFocusDiff={() => hub.setFocusDiff((v) => !v)}
            />

            <div className="relative flex min-h-0 flex-1 overflow-hidden">
              {hub.activeTab === 'report' && (
                <ReviewReportView
                  theme={hub.resolvedTheme}
                  pr={prBundle?.pr ?? null}
                  localTarget={localBundle?.target ?? null}
                  files={hub.bundle.diff.files}
                  session={hub.reportSession}
                  localState={hub.bundle.localState}
                  drafts={hub.drafts}
                  isRunning={hub.isReviewRunning}
                  crossCheckRunning={hub.crossCheckRunning}
                  crossCheckProgress={hub.crossCheckProgress}
                  crossCheckMessages={hub.crossCheckMessages}
                  showEngineBadges={hub.showEngineBadges}
                  harnesses={hub.harnesses}
                  selectedHarnessId={hub.selectedHarnessId}
                  runningHarnessId={hub.runningHarnessId}
                  runningModelLabel={hub.runningModelLabel}
                  sessionModelLabel={hub.reportSessionModelLabel}
                  lastJobError={hub.currentJobError}
                  deltaInfo={hub.bundle.deltaInfo ?? null}
                  onRunReview={hub.handleRunReview}
                  reviewFocus={hub.reviewFocus}
                  onChangeReviewFocus={hub.handleChangeReviewFocus}
                  reviewSkill={hub.activeReviewSkill}
                  skills={hub.activeSkills}
                  onEnsureTargetSkills={hub.ensureTargetSkillsLoaded}
                  onOpenRunConfig={() => setRunConfigOpenSeq((n) => n + 1)}
                  onVerifyFixes={hub.handleVerifyFixes}
                  onRetryWithHarness={hub.handleRetryWithHarness}
                  streamingText={hub.streamingText}
                  traceItems={hub.combinedTraceItems}
                  liveActivity={hub.liveActivity}
                  crossCheckResult={hub.crossCheckResult}
                  onJumpToDraft={hub.handleJumpToDraftFromReport}
                  onJumpToFiles={() => hub.switchTab('files')}
                  onCreateDraft={hub.handleCreateDraft}
                  onUpdateDraft={hub.handleUpdateDraft}
                  onDeleteDraft={hub.handleDeleteDraft}
                />
              )}

              {hub.activeTab === 'files' && activeBundleId && (
                <SplitView
                  key={activeBundleId}
                  files={hub.bundle.diff.files}
                  drafts={hub.drafts}
                  threads={hub.bundle.threads}
                  quotes={hub.diffQuotes}
                  showEngineBadges={hub.showEngineBadges}
                  jumpTarget={hub.diffJumpTarget}
                  autoScrollKey={`${activeBundleId}:${hub.filesTabVisitSeq}`}
                  sidebarOpen={hub.sidebarOpen}
                  onCollapseSidebarForSplit={() => hub.setSidebarOpen(false)}
                  onAddQuote={hub.handleAddDiffQuote}
                  onCreateDraft={hub.handleCreateDraft}
                  onUpdateDraft={hub.handleUpdateDraft}
                  onDeleteDraft={hub.handleDeleteDraft}
                />
              )}

              {hub.activeTab === 'conversation' && hub.hasConversation && (
                <ConversationView
                  theme={hub.resolvedTheme}
                  session={hub.activeSession}
                  messages={hub.activeMessages}
                  sessions={hub.bundle.sessions}
                  messagesBySession={hub.bundle.messagesBySession}
                  isChatRunning={hub.isChatRunning}
                  pendingQuestion={hub.pendingChatQuestion}
                  pendingAnswer={hub.pendingChatAnswer}
                  streamingText={hub.streamingText}
                  liveActivity={hub.liveActivity}
                  worktreePath={
                    localBundle
                      ? localBundle.target.repoPath
                      : (prBundle?.worktreePath ?? null)
                  }
                  targetKind={localBundle ? 'local' : 'pr'}
                  harnessKind={hub.activeSessionHarnessKind}
                />
              )}
            </div>

            <ChatPane
              key={hub.selectedRef?.prId ?? activeBundleId ?? 'none'}
              targetKind={localBundle ? 'local' : 'pr'}
              isChatRunning={hub.isChatRunning}
              disabled={hub.isReviewRunning || hub.crossCheckRunning}
              threadHarnessId={hub.threadHarnessId}
              selectedHarnessId={hub.selectedHarnessId}
              inputRef={hub.chatInputRef}
              quotes={hub.diffQuotes}
              containerClassName={dockWidthClass}
              onUpdateQuoteQuestion={hub.handleUpdateQuoteQuestion}
              onRemoveQuote={hub.handleRemoveQuote}
              onClearQuotes={hub.handleClearQuotes}
              inlineActionClassName={
                showStickyBar
                  ? 'hidden @[1160px]:flex shrink-0 items-center gap-2'
                  : undefined
              }
              inlineAction={
                showStickyBar ? (
                  <PrivateStickyBar
                    variant="inline"
                    enabledCount={hub.enabledDraftCount}
                    totalCount={hub.drafts.length}
                    verdict={hub.verdict}
                    capabilities={hub.capabilities}
                    unresolvedThreadCount={hub.unresolvedThreadCount}
                    includeThreadsInFixPrompt={hub.includeThreadsInFixPrompt}
                    onToggleIncludeThreadsInFixPrompt={
                      hub.setIncludeThreadsInFixPrompt
                    }
                    onSavePending={() => hub.setPublishMode('pending')}
                    onPublish={() => hub.setPublishMode('publish')}
                    onCopyFixPrompt={() => void hub.handleCopyFixPrompt()}
                  />
                ) : !localBundle
                  ? reportHasBody
                    ? (
                        <button
                          type="button"
                          onClick={() => hub.setPublishMode('publish')}
                          className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--rh-btn-publish-bg)] px-3 text-[13px] font-medium text-[var(--rh-btn-publish-text)] transition hover:bg-[var(--rh-btn-publish-hover)] active:translate-y-[0.5px]"
                        >
                          {isLgtmApprove ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve PR
                            </>
                          ) : (
                            <>
                              <Send className="h-3 w-3" />
                              Publish Review
                            </>
                          )}
                        </button>
                      )
                    : hub.activeTab === 'files'
                      ? (
                          <button
                            type="button"
                            onClick={() => hub.setPublishMode('publish')}
                            className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-3 text-[13px] font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                          >
                            <Send className="h-3 w-3" />
                            Publish Review
                          </button>
                        )
                      : undefined
                  : undefined
              }
              onSendMessage={hub.handleSendChat}
              onCancel={hub.handleCancelActive}
            />

            {showStickyBar && (
              <PrivateStickyBar
                variant="footer"
                className="@[1160px]:hidden"
                containerClassName={dockWidthClass}
                enabledCount={hub.enabledDraftCount}
                totalCount={hub.drafts.length}
                verdict={hub.verdict}
                capabilities={hub.capabilities}
                unresolvedThreadCount={hub.unresolvedThreadCount}
                includeThreadsInFixPrompt={hub.includeThreadsInFixPrompt}
                onToggleIncludeThreadsInFixPrompt={
                  hub.setIncludeThreadsInFixPrompt
                }
                onSavePending={() => hub.setPublishMode('pending')}
                onPublish={() => hub.setPublishMode('publish')}
                onCopyFixPrompt={() => void hub.handleCopyFixPrompt()}
              />
            )}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6">
            {hub.bundleLoading ? (
              <div className="flex items-center gap-2.5 text-xs text-[var(--rh-muted)]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                <span>Loading pull request diff &amp; threads...</span>
              </div>
            ) : (
              <div className="max-w-sm rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] p-6 text-center">
                <div className="mx-auto mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--rh-surface-2)] text-[var(--rh-muted)]">
                  <GitPullRequest className="h-4 w-4" />
                </div>
                <div className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                  Select a pull request or local workspace
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--rh-muted)]">
                  Choose a PR or local repo from the inbox, or paste a GitHub PR URL or local path to review read-only.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-[11px] text-[var(--rh-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <kbd className="rh-kbd">j</kbd>
                    <kbd className="rh-kbd">k</kbd>
                    <span>navigate</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <kbd className="rh-kbd">?</kbd>
                    <span>shortcuts</span>
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {hub.publishMode && prBundle && (
        <PublishModal
          key={`${prBundle.pr.id}:${hub.publishMode}`}
          mode={hub.publishMode}
          prTitle={`${prBundle.pr.owner}/${prBundle.pr.repo}#${prBundle.pr.number} — ${prBundle.pr.title}`}
          headSha={prBundle.pr.headSha}
          existingPendingReview={prBundle.pr.viewerPendingReview ?? null}
          drafts={prBundle.drafts}
          diffFiles={prBundle.diff.files}
          threads={prBundle.threads}
          suggestedResolveThreadIds={prBundle.suggestedResolveThreadIds}
          canApprove={hub.capabilities.canApprove}
          defaultAction={defaultPublishAction}
          onRefreshPr={hub.handleRefreshCurrentPr}
          onUpdateDraft={hub.handleUpdateDraft}
          onClose={() => hub.setPublishMode(null)}
          onConfirmPending={hub.handleConfirmPending}
          onConfirmPublish={hub.handleConfirmPublish}
        />
      )}

      {hub.showReviewSkillsModal && (
        <ReviewSkillsModal
          skillsConfig={hub.skillsConfig}
          localRepoNamesByKey={hub.localRepoNamesByKey}
          loading={hub.skillsLoading}
          onRefresh={hub.loadSkillsConfig}
          onSaveConfig={hub.handleUpdateSkillsConfig}
          onClose={() => hub.setShowReviewSkillsModal(false)}
        />
      )}

      {hub.showPrecisionStats && (
        <PrecisionStatsPanel onClose={() => hub.setShowPrecisionStats(false)} />
      )}

      {hub.showShortcuts && (
        <ShortcutsModal onClose={() => hub.setShowShortcuts(false)} />
      )}

      {hub.toast && (
        <div className="rh-popover-in fixed bottom-16 right-4 z-50 max-w-sm rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] px-3.5 py-2 text-xs text-[var(--rh-text)] shadow-[var(--rh-shadow-popover)]">
          {hub.toast}
        </div>
      )}
    </div>
  );
}
export default App;
