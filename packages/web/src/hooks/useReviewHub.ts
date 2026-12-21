import {
  buildHtmlReportFilename,
  type BatchProgressStatus,
  type CommentSeverity,
  type CommentSide,
  type DraftComment,
  type HarnessInfo,
  type HarnessModelOption,
  type InboxScope,
  type LocalDiffMode,
  makeLocalRepoSkillKey,
  makePrRepoSkillKey,
  parsePrId,
  resolveConfiguredReviewSkill,
  type ReviewCapabilities,
  type ReviewSkillCatalogItem,
  type ReviewSkillSelection,
} from '@review-hub/shared';
import {
  buildInteractiveHtmlReport,
  downloadHtmlReport,
  openHtmlReportInNewTab,
} from '../lib/export-html.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffJumpTarget } from '../components/DiffViewer.js';
import type { StageTab } from '../components/HarnessToolbar.js';
import type { ThemePreference } from '../components/SettingsMenu.js';
import {
  addLocalRepo,
  addWatchedRepo,
  ApiError,
  cancelJob,
  cancelSession,
  createHumanDraft,
  createLocalHumanDraft,
  deleteDraft,
  fetchActiveJobs,
  fetchHarnessModels,
  fetchHealth,
  fetchInbox,
  fetchLocalTargetBundle,
  fetchLocalTargetRefs,
  fetchLocalTargets,
  fetchPullRequestBundle,
  fetchSkills,
  HealthResponse,
  InboxLocalTarget,
  InboxPullRequest,
  isLocalBundle,
  isStaticDemoMode,
  publishReview,
  removeLocalRepo,
  removeWatchedRepo,
  resolvePrRef,
  ReviewBundle,
  savePendingReview,
  sendLocalChat,
  sendPrChat,
  sendSessionFollowUp,
  setLocalTargetStarred,
  setPrStarred,
  SkillsResponse,
  subscribeEvents,
  triggerBatchReview,
  triggerCrossCheck,
  triggerLocalCrossCheck,
  triggerLocalReview,
  triggerLocalVerifyFixes,
  triggerPrReview,
  triggerVerifyFixes,
  updateConfigDefaults,
  updateDraft,
  updateSkillsConfig,
} from '../lib/api.js';
import {
  AUTO_REVIEW_SKILL,
  formatSkillLabel,
  mergeLocalSkillsIntoCatalog,
  normalizeReviewSkill,
  reviewSkillEquals,
} from '../lib/review-skill.js';
import { derivePrConversationState } from '../lib/conversation.js';
import {
  addOrReplaceQuote,
  DiffQuote,
  DiffQuoteInput,
} from '../lib/diff-quotes.js';
import {
  buildFixPrompt,
  countFixPromptItems,
  selectUnresolvedThreads,
} from '../lib/fix-prompt.js';
import {
  type AdHocPrEntry,
  buildTargetDeepLinkUrl,
  findNextNeedsReviewPr,
  formatPrDeepLinkParam,
  INBOX_DEFAULT_LIMIT,
  mergeAdHocInboxPrs,
  nextInboxLimit,
  type ParsedPrDeepLink,
  parsePrDeepLinkParam,
  resolveScopeAfterWatchRepo,
} from '../lib/inbox-view.js';
import {
  appendCrossCheckStreamingActivity,
  applyBatchProgressEvent,
  applyBatchProgressToPrJob,
  applyCrossCheckProgressEvent,
  BatchProgressState,
  createEmptyPrJobState,
  deriveJobStatusByPrId,
  hydrateJobsFromActiveList,
  PrJobState,
  reconcileJobsWithActiveList,
  resolveEffectiveCrossCheckResult,
  updatePrJob,
} from '../lib/job-state.js';
import type { RawTraceInput } from '../lib/tool-trace.js';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    target.isContentEditable
  );
}

function stripActionPlanFence(text: string): string {
  const match = /```\s*json\s*:\s*review_action_plan\b/i.exec(text);
  return (match ? text.slice(0, match.index) : text).trim();
}

function isCancellationError(message: string): boolean {
  return /\baborted by caller\b/i.test(message);
}

function isPrJobActive(job: PrJobState | undefined): boolean {
  return Boolean(
    job &&
      (job.isReviewRunning ||
        job.isChatRunning ||
        job.crossCheckRunning ||
        job.status === 'running'),
  );
}

function recordCappedId(set: Set<string>, id: string, limit = 100): void {
  if (set.size >= limit) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
  set.add(id);
}

export type SelectedTargetRef =
  | {
      kind: 'pr';
      owner: string;
      repo: string;
      number: number;
      prId: string;
    }
  | {
      kind: 'local';
      workspaceId: string;
      prId: string;
      diffMode?: LocalDiffMode;
      baseRef?: string;
    };

function getTargetRepoSkillKey(target: SelectedTargetRef): string {
  return target.kind === 'pr'
    ? makePrRepoSkillKey(target.owner, target.repo)
    : makeLocalRepoSkillKey(target.workspaceId);
}

function getRepoSkillKeyFromPrId(prId: string): string | null {
  if (prId.startsWith('local:')) {
    const lower = prId.toLowerCase();
    return /^local:[0-9a-f]{12}$/.test(lower) ? lower : null;
  }
  const parsed = parsePrId(prId);
  return parsed ? makePrRepoSkillKey(parsed.owner, parsed.repo) : null;
}

export type SelectedPrRef = SelectedTargetRef;

const DEFAULT_PR_CAPABILITIES: ReviewCapabilities = {
  canPublishToForge: true,
  canResolveThreads: true,
  canRefreshDiff: false,
  canApprove: true,
  defaultPerspective: 'peer',
};

const FOCUS_REFRESH_COOLDOWN_MS = 30_000;

function readInitialLocalWorkspaceParam(): string | null {
  if (typeof window === 'undefined') return null;
  const val = new URLSearchParams(window.location.search).get('local')?.trim();
  return val || null;
}

function readInitialPrDeepLinkParam(): {
  parsed: ParsedPrDeepLink;
  consumedHash: string | null;
} | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('local')?.trim()) return null;
  const rawPr = params.get('pr');
  const direct = parsePrDeepLinkParam(rawPr);
  if (direct) {
    return { parsed: direct, consumedHash: null };
  }
  // Support manually typed unencoded `?pr=owner/repo#42` where the browser splits `#42` into location.hash.
  if (
    rawPr &&
    !rawPr.includes('#') &&
    /^#[1-9]\d*$/.test(window.location.hash)
  ) {
    const combined = parsePrDeepLinkParam(
      `${rawPr.trim()}${window.location.hash}`,
    );
    if (combined) {
      return { parsed: combined, consumedHash: window.location.hash };
    }
  }
  return null;
}

export function useReviewHub() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem('rh-theme');
    if (saved === 'dark' || saved === 'light' || saved === 'system') {
      return saved;
    }
    return 'light';
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const resolvedTheme: 'light' | 'dark' =
    themePreference === 'system'
      ? systemPrefersDark
        ? 'dark'
        : 'light'
      : themePreference;

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [sseState, setSseState] = useState<'connecting' | 'connected' | 'disconnected'>(
    'connecting',
  );

  const [inbox, setInbox] = useState<InboxPullRequest[]>([]);
  const [localTargets, setLocalTargets] = useState<InboxLocalTarget[]>([]);
  const [localTargetsLoading, setLocalTargetsLoading] = useState(false);
  const localTargetsLoadingRef = useRef(localTargetsLoading);
  localTargetsLoadingRef.current = localTargetsLoading;
  const [localRefsByWorkspace, setLocalRefsByWorkspace] = useState<
    Record<string, string[]>
  >({});
  const [localRefsLoading, setLocalRefsLoading] = useState(false);
  const localRefsByWorkspaceRef = useRef(localRefsByWorkspace);
  localRefsByWorkspaceRef.current = localRefsByWorkspace;
  const localRefsLoadingSetRef = useRef<Set<string>>(new Set());
  const [inboxScope, setInboxScope] = useState<InboxScope>(() => {
    const saved = localStorage.getItem('rh-inbox-scope');
    if (
      saved === 'all' ||
      saved === 'requested' ||
      saved === 'my_repos' ||
      saved === 'authored'
    ) {
      return saved;
    }
    return 'all';
  });
  const [watchedRepos, setWatchedRepos] = useState<string[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxLimit, setInboxLimit] = useState(INBOX_DEFAULT_LIMIT);
  const [inboxTruncated, setInboxTruncated] = useState(false);
  const inboxLimitRef = useRef(inboxLimit);
  inboxLimitRef.current = inboxLimit;
  const inboxLoadingRef = useRef(inboxLoading);
  inboxLoadingRef.current = inboxLoading;
  const lastAutoRefreshAtRef = useRef(0);
  const prevInboxScopeRef = useRef<InboxScope>(inboxScope);
  const [batchProgress, setBatchProgress] = useState<BatchProgressState | null>(
    null,
  );
  const batchProgressRef = useRef<BatchProgressState | null>(batchProgress);
  batchProgressRef.current = batchProgress;
  const batchEngineRef = useRef<{
    batchId: string;
    harnessId: string;
    model: string | null;
  } | null>(null);
  const batchRunning = batchProgress !== null;

  const [selectedRef, setSelectedRef] = useState<SelectedTargetRef | null>(null);
  const [bundle, setBundle] = useState<ReviewBundle | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);
  const initialLocalParamRef = useRef<string | null>(
    readInitialLocalWorkspaceParam(),
  );
  const initialPrParamInfo = useRef(readInitialPrDeepLinkParam());
  const initialPrParamRef = useRef<ParsedPrDeepLink | null>(
    initialPrParamInfo.current?.parsed ?? null,
  );
  const initialPrResolvingRef = useRef(false);
  const consumedNumericHashRef = useRef<string | null>(
    initialPrParamInfo.current?.consumedHash ?? null,
  );
  const localTargetsRequestIdRef = useRef(0);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [focusDiff, setFocusDiff] = useState(false);
  const focusDiffRef = useRef(focusDiff);
  focusDiffRef.current = focusDiff;
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [activeTab, setActiveTab] = useState<StageTab>('report');
  const [filesTabVisitSeq, setFilesTabVisitSeq] = useState(0);
  const [diffQuotes, setDiffQuotes] = useState<DiffQuote[]>([]);
  const [diffJumpTarget, setDiffJumpTarget] = useState<DiffJumpTarget | null>(null);

  const [savedDefaultHarness, setSavedDefaultHarness] = useState<string | null>(
    null,
  );
  const [savedDefaultModels, setSavedDefaultModels] = useState<
    Record<string, string>
  >({});
  const [selectedHarnessId, setSelectedHarnessId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('rh-harness-id')?.trim();
      return saved || 'agy';
    } catch {
      return 'agy';
    }
  });
  const selectedHarnessIdRef = useRef(selectedHarnessId);
  selectedHarnessIdRef.current = selectedHarnessId;
  const handleSelectHarnessId = useCallback((harnessId: string) => {
    const trimmed = harnessId.trim();
    if (!trimmed) return;
    setSelectedHarnessId(trimmed);
  }, []);
  const [selectedModelByHarness, setSelectedModelByHarness] = useState<
    Record<string, string>
  >(() => {
    try {
      const raw = localStorage.getItem('rh-harness-models');
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) {
          out[k] = v.trim();
        }
      }
      return out;
    } catch {
      return {};
    }
  });
  const [modelsByHarness, setModelsByHarness] = useState<
    Record<string, HarnessModelOption[]>
  >({});
  const [modelsLoadingByHarness, setModelsLoadingByHarness] = useState<
    Record<string, boolean>
  >({});
  const [modelsErrorByHarness, setModelsErrorByHarness] = useState<
    Record<string, string | null>
  >({});
  const modelRequestSeqRef = useRef<Record<string, number>>({});
  const modelsByHarnessRef = useRef(modelsByHarness);
  modelsByHarnessRef.current = modelsByHarness;
  const modelsLoadingByHarnessRef = useRef(modelsLoadingByHarness);
  modelsLoadingByHarnessRef.current = modelsLoadingByHarness;
  const healthRef = useRef(health);
  healthRef.current = health;
  const [jobsByPrId, setJobsByPrId] = useState<Record<string, PrJobState>>({});
  const jobsByPrIdRef = useRef<Record<string, PrJobState>>(jobsByPrId);
  jobsByPrIdRef.current = jobsByPrId;
  const sessionIdToPrIdRef = useRef<Map<string, string>>(new Map());
  const sessionIdToHarnessIdRef = useRef<Map<string, string>>(new Map());
  const cancelledJobIdsRef = useRef<Set<string>>(new Set());
  const cancelledSessionIdsRef = useRef<Set<string>>(new Set());
  const wasDisconnectedRef = useRef(false);
  const pendingBatchEventsRef = useRef<
    Map<
      string,
      Array<{
        batchId: string;
        prId: string;
        status: BatchProgressStatus;
      }>
    >
  >(new Map());
  const inboxScopeRef = useRef<InboxScope>(inboxScope);
  inboxScopeRef.current = inboxScope;
  const adHocPrsRef = useRef<Map<string, AdHocPrEntry>>(new Map());

  const patchPrJob = useCallback(
    (prId: string, updater: (prev: PrJobState) => PrJobState) => {
      const next = updatePrJob(jobsByPrIdRef.current, prId, updater);
      jobsByPrIdRef.current = next;
      setJobsByPrId(next);
    },
    [],
  );

  const resolvePrIdForSession = useCallback((sessionId: string): string | null => {
    const mapped = sessionIdToPrIdRef.current.get(sessionId);
    if (mapped) return mapped;
    for (const job of Object.values(jobsByPrIdRef.current)) {
      if (job.sessionId === sessionId) {
        return job.prId;
      }
    }
    return null;
  }, []);

  const [publishMode, setPublishMode] = useState<'pending' | 'publish' | null>(null);
  const [showPrecisionStats, setShowPrecisionStats] = useState(false);
  const [showReviewSkillsModal, setShowReviewSkillsModal] = useState(false);
  const [skillsConfig, setSkillsConfig] = useState<SkillsResponse | null>(null);
  const [skillsByPrId, setSkillsByPrId] = useState<Record<string, ReviewSkillCatalogItem[]>>({});
  const [skillsLoading, setSkillsLoading] = useState(false);
  const skillsByPrIdRef = useRef(skillsByPrId);
  skillsByPrIdRef.current = skillsByPrId;
  const skillsLoadingSetRef = useRef<Set<string>>(new Set());
  const [reviewSkillOverrideByPrId, setReviewSkillOverrideByPrId] = useState<
    Record<string, ReviewSkillSelection | undefined>
  >({});
  const reviewSkillOverrideByPrIdRef = useRef(reviewSkillOverrideByPrId);
  reviewSkillOverrideByPrIdRef.current = reviewSkillOverrideByPrId;
  const skillsConfigRef = useRef(skillsConfig);
  skillsConfigRef.current = skillsConfig;
  const [includeThreadsInFixPrompt, setIncludeThreadsInFixPrompt] =
    useState(true);
  const [reviewFocusByPrId, setReviewFocusByPrId] = useState<
    Record<string, string>
  >({});
  const reviewFocusByPrIdRef = useRef(reviewFocusByPrId);
  reviewFocusByPrIdRef.current = reviewFocusByPrId;
  const [toast, setToast] = useState<string | null>(null);

  const selectedRefCurrent = useRef(selectedRef);
  selectedRefCurrent.current = selectedRef;
  const visibleNavTargetsRef = useRef<SelectedTargetRef[] | null>(null);
  const orderedPrsRef = useRef<InboxPullRequest[] | null>(null);
  const handleRunReviewRef = useRef<() => Promise<void>>(async () => {});
  const isReviewBusyRef = useRef(false);
  const isCleanLocalTargetRef = useRef(false);
  isCleanLocalTargetRef.current = Boolean(
    bundle && isLocalBundle(bundle) && bundle.target.changedFiles === 0,
  );
  const inboxRequestIdRef = useRef(0);
  const bundleRequestIdRef = useRef(0);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    localStorage.setItem('rh-theme', themePreference);
  }, [resolvedTheme, themePreference]);

  useEffect(() => {
    setDiffQuotes([]);
  }, [selectedRef?.prId]);

  const handleAddDiffQuote = useCallback((input: DiffQuoteInput) => {
    setDiffQuotes((prev) => addOrReplaceQuote(prev, input));
    chatInputRef.current?.focus({ preventScroll: true });
  }, []);

  const handleUpdateQuoteQuestion = useCallback(
    (quoteId: string, nextQuestion: string) => {
      setDiffQuotes((prev) =>
        prev.map((q) => (q.id === quoteId ? { ...q, question: nextQuestion } : q)),
      );
    },
    [],
  );

  const handleRemoveQuote = useCallback((quoteId: string) => {
    setDiffQuotes((prev) => prev.filter((q) => q.id !== quoteId));
  }, []);

  const handleClearQuotes = useCallback(() => {
    setDiffQuotes([]);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4000);
  }, []);

  const switchTab = useCallback((nextTab: StageTab) => {
    setDiffJumpTarget(null);
    setActiveTab(nextTab);
    if (nextTab === 'files') {
      setFilesTabVisitSeq((s) => s + 1);
    }
  }, []);

  const loadLocalTargets = useCallback(async (opts: { silent?: boolean } = {}) => {
    const reqId = ++localTargetsRequestIdRef.current;
    if (!opts.silent) {
      setLocalTargetsLoading(true);
    }
    try {
      const res = await fetchLocalTargets();
      if (localTargetsRequestIdRef.current !== reqId) return;
      setLocalTargets(res.targets);
      const requestedWorkspaceId = initialLocalParamRef.current;
      if (requestedWorkspaceId) {
        initialLocalParamRef.current = null;
        const matched = res.targets.find(
          (t) => t.workspaceId === requestedWorkspaceId,
        );
        if (matched) {
          setSelectedRef({
            kind: 'local',
            workspaceId: matched.workspaceId,
            prId: matched.id,
          });
          return;
        }
      }
      if (
        !selectedRefCurrent.current &&
        !initialPrParamRef.current &&
        !initialPrResolvingRef.current &&
        res.targets[0]
      ) {
        const first = res.targets[0];
        setSelectedRef({
          kind: 'local',
          workspaceId: first.workspaceId,
          prId: first.id,
        });
      }
    } catch {
      // Passive local discovery failures should not block GitHub PR inbox
    } finally {
      if (localTargetsRequestIdRef.current === reqId) {
        setLocalTargetsLoading(false);
      }
    }
  }, []);

  const resolveInitialPrDeepLink = useCallback(
    (
      requestedPr: ParsedPrDeepLink,
      opts: { fallbackPr?: InboxPullRequest; showErrorToast: boolean },
    ) => {
      const deepLinkRef = formatPrDeepLinkParam(
        requestedPr.owner,
        requestedPr.repo,
        requestedPr.number,
      );
      initialPrResolvingRef.current = true;
      void resolvePrRef(deepLinkRef)
        .then((resolved) => {
          if (selectedRefCurrent.current) return;
          const hydrated: InboxPullRequest = {
            ...resolved.pr,
            localState: resolved.localState ?? null,
            activeDraftCount: resolved.activeDraftCount ?? 0,
            ...(resolved.hasNewCommits !== undefined
              ? { hasNewCommits: resolved.hasNewCommits }
              : {}),
          };
          setSelectedRef({
            kind: 'pr',
            owner: resolved.owner,
            repo: resolved.repo,
            number: resolved.number,
            prId: resolved.pr.id,
          });
          setInbox((prev) => {
            const exists = prev.some((p) => p.id === hydrated.id);
            if (!exists) {
              adHocPrsRef.current.set(hydrated.id, {
                pr: hydrated,
                scope: inboxScopeRef.current,
              });
              return [hydrated, ...prev];
            }
            const existing = adHocPrsRef.current.get(hydrated.id);
            if (existing) {
              adHocPrsRef.current.set(hydrated.id, {
                pr: hydrated,
                scope: existing.scope,
              });
              return prev.map((p) => (p.id === hydrated.id ? hydrated : p));
            }
            return prev;
          });
        })
        .catch((err) => {
          if (opts.showErrorToast) {
            showToast(
              err instanceof Error
                ? `Could not open ${deepLinkRef}: ${err.message}`
                : `Could not open ${deepLinkRef}`,
            );
          }
          if (!selectedRefCurrent.current && opts.fallbackPr) {
            const first = opts.fallbackPr;
            setSelectedRef({
              kind: 'pr',
              owner: first.owner,
              repo: first.repo,
              number: first.number,
              prId: first.id,
            });
          }
        })
        .finally(() => {
          initialPrResolvingRef.current = false;
        });
    },
    [showToast],
  );

  const loadInbox = useCallback(
    async (
      scopeOverride?: InboxScope,
      opts: { silent?: boolean; limit?: number } = {},
    ) => {
      const reqId = ++inboxRequestIdRef.current;
      const effectiveScope = scopeOverride ?? inboxScope;
      const effectiveLimit = opts.limit ?? inboxLimitRef.current;
      if (!opts.silent) {
        setInboxLoading(true);
      }
      try {
        const res = await fetchInbox(effectiveLimit, effectiveScope);
        if (inboxRequestIdRef.current !== reqId) return;
        const activePrId =
          selectedRefCurrent.current?.kind === 'pr'
            ? selectedRefCurrent.current.prId
            : null;
        setInbox(
          mergeAdHocInboxPrs({
            adHocMap: adHocPrsRef.current,
            serverPrs: res.prs,
            fetchedScope: effectiveScope,
            activePrId,
            silent: Boolean(opts.silent),
          }),
        );
        setInboxTruncated(Boolean(res.truncated));
        lastAutoRefreshAtRef.current = Date.now();
        if (Array.isArray(res.watchedRepos)) {
          setWatchedRepos(res.watchedRepos);
        }
        const requestedPr = initialPrParamRef.current;
        if (requestedPr && !initialLocalParamRef.current) {
          initialPrParamRef.current = null;
          if (!selectedRefCurrent.current) {
            const matched = res.prs.find(
              (p) =>
                p.owner.toLowerCase() === requestedPr.owner.toLowerCase() &&
                p.repo.toLowerCase() === requestedPr.repo.toLowerCase() &&
                p.number === requestedPr.number,
            );
            if (matched) {
              setSelectedRef({
                kind: 'pr',
                owner: matched.owner,
                repo: matched.repo,
                number: matched.number,
                prId: matched.id,
              });
            } else {
              resolveInitialPrDeepLink(requestedPr, {
                fallbackPr: res.prs[0],
                showErrorToast: true,
              });
            }
          }
        } else if (
          !selectedRefCurrent.current &&
          !initialLocalParamRef.current &&
          !initialPrResolvingRef.current &&
          res.prs[0]
        ) {
          const first = res.prs[0];
          setSelectedRef({
            kind: 'pr',
            owner: first.owner,
            repo: first.repo,
            number: first.number,
            prId: first.id,
          });
        }
      } catch (err) {
        if (inboxRequestIdRef.current === reqId) {
          const requestedPr = initialPrParamRef.current;
          if (requestedPr && !initialLocalParamRef.current && !selectedRefCurrent.current) {
            initialPrParamRef.current = null;
            resolveInitialPrDeepLink(requestedPr, {
              showErrorToast: false,
            });
          }
          if (!opts.silent) {
            showToast(err instanceof Error ? err.message : String(err));
          }
        }
      } finally {
        if (inboxRequestIdRef.current === reqId) {
          setInboxLoading(false);
        }
      }
    },
    [inboxScope, resolveInitialPrDeepLink, showToast],
  );
  const loadInboxRef = useRef(loadInbox);
  loadInboxRef.current = loadInbox;

  const handleLoadMoreInbox = useCallback(() => {
    const cur = inboxLimitRef.current;
    const nextLimit = nextInboxLimit(cur);
    if (nextLimit <= cur) return;
    setInboxLimit(nextLimit);
    void loadInbox(undefined, { limit: nextLimit });
  }, [loadInbox]);

  const loadBundleForRef = useCallback(
    async (ref: SelectedTargetRef) => {
      const reqId = ++bundleRequestIdRef.current;
      setBundleLoading(true);
      try {
        const data: ReviewBundle =
          ref.kind === 'local'
            ? await fetchLocalTargetBundle(ref.workspaceId, {
                mode: ref.diffMode,
                base: ref.baseRef,
              })
            : await fetchPullRequestBundle(ref.owner, ref.repo, ref.number);
        if (bundleRequestIdRef.current === reqId) {
          setBundle(data);
          if (!isLocalBundle(data) && adHocPrsRef.current.has(data.pr.id)) {
            const existingEntry = adHocPrsRef.current.get(data.pr.id)!;
            const refreshedAdHoc: InboxPullRequest = {
              ...data.pr,
              localState: data.localState,
              activeDraftCount: data.drafts.filter((d) => d.enabled).length,
              ...(data.deltaInfo !== undefined
                ? { hasNewCommits: Boolean(data.deltaInfo.available) }
                : {}),
            };
            adHocPrsRef.current.set(data.pr.id, {
              pr: refreshedAdHoc,
              scope: existingEntry.scope,
            });
            setInbox((prev) =>
              prev.some((p) => p.id === data.pr.id)
                ? prev.map((p) => (p.id === data.pr.id ? refreshedAdHoc : p))
                : prev,
            );
          }
          if (isLocalBundle(data)) {
            const isDefaultView =
              ref.kind === 'local' && !ref.diffMode && !ref.baseRef;
            const isCompletelyClean =
              data.target.aheadCount === 0 &&
              data.target.dirtyFileCount === 0 &&
              data.target.untrackedFileCount === 0;
            const shouldRemove =
              data.target.changedFiles === 0 &&
              (isDefaultView || isCompletelyClean);
            const updatedItem: InboxLocalTarget = {
              ...data.target,
              localState: data.localState,
              activeDraftCount: data.drafts.filter((d) => d.enabled).length,
              hasNewChanges: Boolean(data.deltaInfo?.available),
              pinned: false,
            };
            setLocalTargets((prev) => {
              const existingIdx = prev.findIndex(
                (item) => item.workspaceId === data.target.workspaceId,
              );
              if (shouldRemove) {
                return existingIdx === -1
                  ? prev
                  : prev.filter(
                      (item) => item.workspaceId !== data.target.workspaceId,
                    );
              }
              if (data.target.changedFiles === 0) {
                return prev;
              }
              if (existingIdx !== -1) {
                const existing = prev[existingIdx]!;
                return prev.map((item) =>
                  item.workspaceId === data.target.workspaceId
                    ? { ...updatedItem, pinned: existing.pinned }
                    : item,
                );
              }
              return [updatedItem, ...prev];
            });
          }
        }
      } catch (err) {
        if (bundleRequestIdRef.current === reqId) {
          showToast(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (bundleRequestIdRef.current === reqId) {
          setBundleLoading(false);
        }
      }
    },
    [showToast],
  );

  useEffect(() => {
    localStorage.setItem('rh-inbox-scope', inboxScope);
  }, [inboxScope]);

  const loadHarnessModels = useCallback(
    async (harnessId: string, opts: { refresh?: boolean } = {}) => {
      if (!harnessId) return;
      const nextSeq = (modelRequestSeqRef.current[harnessId] ?? 0) + 1;
      modelRequestSeqRef.current[harnessId] = nextSeq;
      setModelsLoadingByHarness((prev) => ({ ...prev, [harnessId]: true }));
      setModelsErrorByHarness((prev) => ({ ...prev, [harnessId]: null }));
      try {
        const res = await fetchHarnessModels(harnessId, opts);
        if (modelRequestSeqRef.current[harnessId] !== nextSeq) return;
        setModelsByHarness((prev) => ({ ...prev, [harnessId]: res.models }));
      } catch (err) {
        if (modelRequestSeqRef.current[harnessId] !== nextSeq) return;
        setModelsErrorByHarness((prev) => ({
          ...prev,
          [harnessId]: err instanceof Error ? err.message : String(err),
        }));
      } finally {
        if (modelRequestSeqRef.current[harnessId] === nextSeq) {
          setModelsLoadingByHarness((prev) => ({ ...prev, [harnessId]: false }));
        }
      }
    },
    [],
  );

  const selectedModel = selectedModelByHarness[selectedHarnessId] ?? '';
  const handleSelectModel = useCallback(
    (modelId: string) => {
      setSelectedModelByHarness((prev) => {
        const trimmed = modelId.trim();
        if (!trimmed) {
          if (!(selectedHarnessId in prev)) return prev;
          const next = { ...prev };
          delete next[selectedHarnessId];
          return next;
        }
        return { ...prev, [selectedHarnessId]: trimmed };
      });
    },
    [selectedHarnessId],
  );

  const ensureHarnessModelsLoaded = useCallback(
    (harnessId: string) => {
      const info = healthRef.current?.harnesses.find((h) => h.id === harnessId);
      if (!info?.available) return;
      if (
        harnessId in modelsByHarnessRef.current ||
        modelsLoadingByHarnessRef.current[harnessId]
      ) {
        return;
      }
      void loadHarnessModels(harnessId);
    },
    [loadHarnessModels],
  );

  const refreshSelectedModels = useCallback(() => {
    void loadHarnessModels(selectedHarnessId, { refresh: true });
  }, [loadHarnessModels, selectedHarnessId]);

  useEffect(() => {
    void (async () => {
      try {
        const h = await fetchHealth();
        setHealth(h);
        if (h.activeJobs && h.activeJobs.length > 0) {
          for (const job of h.activeJobs) {
            if (job.sessionId && job.kind !== 'batch' && job.prId !== 'batch') {
              sessionIdToPrIdRef.current.set(job.sessionId, job.prId);
            }
          }
          const hydrated = hydrateJobsFromActiveList(
            h.activeJobs,
            jobsByPrIdRef.current,
          );
          jobsByPrIdRef.current = hydrated;
          setJobsByPrId(hydrated);
        }
        const nextSavedModels: Record<string, string> = {};
        if (h.config.defaultModels !== undefined) {
          for (const [k, v] of Object.entries(h.config.defaultModels)) {
            if (typeof v === 'string' && v.trim()) {
              nextSavedModels[k] = v.trim();
            }
          }
        }
        setSavedDefaultModels(nextSavedModels);
        setSelectedModelByHarness(nextSavedModels);
        const configuredDefaultHarness = h.config.defaultHarness?.trim() || null;
        setSavedDefaultHarness(configuredDefaultHarness);
        const preferredId = selectedHarnessIdRef.current;
        const firstAvail =
          h.harnesses.find(
            (x) => x.id === configuredDefaultHarness && x.available,
          ) ??
          h.harnesses.find((x) => x.id === preferredId && x.available) ??
          h.harnesses.find((x) => x.available);
        if (firstAvail) {
          setSelectedHarnessId(firstAvail.id);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    })();
    void fetchSkills()
      .then((sc) => setSkillsConfig(sc))
      .catch(() => {});
  }, [showToast]);

  useEffect(() => {
    void loadLocalTargets();
  }, [loadLocalTargets]);

  useEffect(() => {
    const scopeChanged = prevInboxScopeRef.current !== inboxScope;
    prevInboxScopeRef.current = inboxScope;
    if (scopeChanged) {
      setInboxLimit(INBOX_DEFAULT_LIMIT);
      void loadInbox(inboxScope, { limit: INBOX_DEFAULT_LIMIT });
    } else {
      void loadInbox();
    }
  }, [inboxScope, loadInbox]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const triggerSilentRefresh = () => {
      if (document.visibilityState === 'hidden') return;
      if (isStaticDemoMode() || healthRef.current?.demoMode) return;
      if (inboxLoadingRef.current && localTargetsLoadingRef.current) return;
      const now = Date.now();
      if (now - lastAutoRefreshAtRef.current < FOCUS_REFRESH_COOLDOWN_MS) {
        return;
      }
      lastAutoRefreshAtRef.current = now;
      if (!inboxLoadingRef.current) {
        void loadInbox(undefined, { silent: true });
      }
      if (!localTargetsLoadingRef.current) {
        void loadLocalTargets({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', triggerSilentRefresh);
    window.addEventListener('focus', triggerSilentRefresh);
    return () => {
      document.removeEventListener('visibilitychange', triggerSilentRefresh);
      window.removeEventListener('focus', triggerSilentRefresh);
    };
  }, [loadInbox, loadLocalTargets]);

  useEffect(() => {
    setDiffJumpTarget(null);
    if (!selectedRef) return;
    void loadBundleForRef(selectedRef);
  }, [selectedRef, loadBundleForRef]);

  useEffect(() => {
    if (
      !selectedRef ||
      typeof window === 'undefined' ||
      typeof window.history?.replaceState !== 'function'
    ) {
      return;
    }
    const shouldDropConsumedHash =
      consumedNumericHashRef.current !== null &&
      window.location.hash === consumedNumericHashRef.current;
    if (shouldDropConsumedHash) {
      consumedNumericHashRef.current = null;
    }
    const nextUrl = buildTargetDeepLinkUrl(
      {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: shouldDropConsumedHash ? '' : window.location.hash,
      },
      selectedRef,
    );
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [selectedRef]);

  useEffect(() => {
    return subscribeEvents(
      (ev) => {
        const curPr = selectedRefCurrent.current;

        if (ev.type === 'session_started') {
          sessionIdToPrIdRef.current.set(ev.sessionId, ev.prId);
          sessionIdToHarnessIdRef.current.set(ev.sessionId, ev.harnessId);
          patchPrJob(ev.prId, (prev) => {
            if (prev.crossCheckRunning) return prev;
            return {
              ...prev,
              status: 'running',
              sessionId: ev.sessionId,
              harnessId: ev.harnessId,
              model: ev.model ?? null,
              isReviewRunning: prev.isChatRunning ? prev.isReviewRunning : true,
              kind: prev.isChatRunning ? 'chat' : (prev.kind ?? 'review'),
              streamingText: '',
              liveActivity: [],
              lastError: null,
            };
          });
        } else if (ev.type === 'session_model') {
          const prId = resolvePrIdForSession(ev.sessionId);
          if (prId && jobsByPrIdRef.current[prId]?.sessionId === ev.sessionId) {
            patchPrJob(prId, (prev) => {
              if (prev.crossCheckRunning) return prev;
              return { ...prev, model: ev.model };
            });
          }
        } else if (ev.type === 'text_delta') {
          const prId = resolvePrIdForSession(ev.sessionId);
          const job = prId ? jobsByPrIdRef.current[prId] : undefined;
          if (prId && job) {
            if (job.crossCheckRunning) {
              const harnessId = sessionIdToHarnessIdRef.current.get(ev.sessionId);
              patchPrJob(prId, (prev) =>
                appendCrossCheckStreamingActivity(prev, harnessId),
              );
            } else if (job.sessionId === ev.sessionId) {
              patchPrJob(prId, (prev) => ({
                ...prev,
                streamingText: prev.streamingText + ev.delta,
              }));
            }
          }
        } else if (ev.type === 'tool_call') {
          const prId = resolvePrIdForSession(ev.sessionId);
          const job = prId ? jobsByPrIdRef.current[prId] : undefined;
          if (
            prId &&
            job &&
            (job.sessionId === ev.sessionId || job.crossCheckRunning)
          ) {
            const harnessId = job.crossCheckRunning
              ? sessionIdToHarnessIdRef.current.get(ev.sessionId)
              : undefined;
            const label = harnessId
              ? `${harnessId} · ${ev.toolName}`
              : ev.toolName;
            patchPrJob(prId, (prev) => ({
              ...prev,
              liveActivity: [
                ...prev.liveActivity.slice(-80),
                {
                  id: `${Date.now()}-${Math.random()}`,
                  kind: 'tool',
                  label,
                  detail: ev.inputSummary,
                },
              ],
            }));
          }
        } else if (ev.type === 'permission_request') {
          const prId = resolvePrIdForSession(ev.sessionId);
          const job = prId ? jobsByPrIdRef.current[prId] : undefined;
          if (
            prId &&
            job &&
            (job.sessionId === ev.sessionId || job.crossCheckRunning)
          ) {
            const harnessId = job.crossCheckRunning
              ? sessionIdToHarnessIdRef.current.get(ev.sessionId)
              : undefined;
            const toolLabel = harnessId
              ? `${harnessId} · ${ev.toolName}`
              : ev.toolName;
            patchPrJob(prId, (prev) => ({
              ...prev,
              liveActivity: [
                ...prev.liveActivity.slice(-80),
                {
                  id: `${Date.now()}-${Math.random()}`,
                  kind: 'perm',
                  label: `${ev.granted ? 'ALLOW' : 'DENY'} ${toolLabel}`,
                  granted: ev.granted,
                  detail: ev.reason,
                },
              ],
            }));
          }
        } else if (ev.type === 'session_completed') {
          const prId = ev.session.prId;
          const prevJob = jobsByPrIdRef.current[prId];
          if (prevJob?.crossCheckRunning) {
            return;
          }
          const wasChat = Boolean(prevJob?.isChatRunning);
          const isFullReview = !wasChat && ev.session.mode === 'full';
          const finishedText = stripActionPlanFence(prevJob?.streamingText ?? '');
          const isCurrentPr = Boolean(curPr && curPr.prId === prId);
          const fallbackAnswer = finishedText || ev.session.summary?.trim() || '';

          patchPrJob(prId, (prev) => ({
            ...prev,
            status: 'idle',
            isReviewRunning: false,
            isChatRunning: false,
            sessionId: null,
            jobId: null,
            harnessId: null,
            model: null,
            streamingText: '',
            lastError: null,
            ...(isFullReview
              ? {
                  crossCheckResult: null,
                  crossCheckProgress: {},
                  crossCheckMessages: {},
                }
              : {}),
            pendingChatQuestion:
              isCurrentPr && wasChat && fallbackAnswer
                ? prev.pendingChatQuestion
                : null,
            pendingChatAnswer:
              isCurrentPr && wasChat && fallbackAnswer ? fallbackAnswer : null,
          }));

          if (isCurrentPr && curPr) {
            setBundle((prev) => {
              if (!prev) return prev;
              const prevId = isLocalBundle(prev) ? prev.target.id : prev.pr.id;
              if (prevId !== prId) return prev;
              const remaining = prev.sessions.filter((s) => s.id !== ev.session.id);
              const nextLocalState =
                isFullReview && prev.localState
                  ? { ...prev.localState, crossCheckResult: null }
                  : prev.localState;
              return {
                ...prev,
                localState: nextLocalState,
                sessions: [ev.session, ...remaining],
              };
            });
            if (wasChat && ev.session.mode !== 'chat') {
              showToast('Review report updated with follow-up');
            }
            void loadBundleForRef(curPr).finally(() => {
              if (!jobsByPrIdRef.current[prId]?.isChatRunning) {
                patchPrJob(prId, (prev) => ({
                  ...prev,
                  pendingChatQuestion: null,
                  pendingChatAnswer: null,
                }));
              }
            });
          }

          if (prId.startsWith('local:')) {
            void loadLocalTargets();
          } else {
            void loadInboxRef.current();
          }
        } else if (ev.type === 'crosscheck_progress') {
          patchPrJob(ev.prId, (prev) => applyCrossCheckProgressEvent(prev, ev));
        } else if (ev.type === 'crosscheck_completed') {
          patchPrJob(ev.prId, (prev) => ({
            ...prev,
            status: 'idle',
            crossCheckRunning: false,
            jobId: null,
            harnessId: null,
            model: null,
            crossCheckResult: ev.result,
            lastError: null,
          }));
          if (curPr && ev.prId === curPr.prId) {
            void loadBundleForRef(curPr);
            showToast(
              `Cross-check finished: ${ev.result.consensusFindings.length} consensus finding(s)`,
            );
          }
          if (ev.prId.startsWith('local:')) {
            void loadLocalTargets();
          } else {
            void loadInboxRef.current();
          }
        } else if (ev.type === 'session_warning') {
          if (ev.message.trim()) {
            showToast(ev.message);
          }
        } else if (ev.type === 'session_error') {
          const prId = resolvePrIdForSession(ev.sessionId);
          const wasCancelled =
            cancelledSessionIdsRef.current.has(ev.sessionId) ||
            isCancellationError(ev.error);
          if (wasCancelled) {
            cancelledSessionIdsRef.current.delete(ev.sessionId);
            if (prId && !jobsByPrIdRef.current[prId]?.crossCheckRunning) {
              patchPrJob(prId, (prev) => ({
                ...createEmptyPrJobState(prId),
                crossCheckResult: prev.crossCheckResult,
              }));
            }
            return;
          }
          if (prId && !jobsByPrIdRef.current[prId]?.crossCheckRunning) {
            patchPrJob(prId, (prev) => ({
              ...prev,
              status: 'failed',
              lastError: ev.error,
              isReviewRunning: false,
              isChatRunning: false,
              pendingChatQuestion: null,
              pendingChatAnswer: null,
              streamingText: '',
              sessionId: null,
              jobId: null,
              harnessId: null,
              model: null,
            }));
            showToast(ev.error);
            if (curPr && curPr.prId === prId) {
              void loadBundleForRef(curPr);
            }
          }
        } else if (ev.type === 'job_failed') {
          const prId = ev.prId;
          const wasCancelled =
            cancelledJobIdsRef.current.has(ev.jobId) ||
            isCancellationError(ev.error);
          if (wasCancelled) {
            cancelledJobIdsRef.current.delete(ev.jobId);
            patchPrJob(prId, (prev) => ({
              ...createEmptyPrJobState(prId),
              crossCheckResult: prev.crossCheckResult,
            }));
            return;
          }
          patchPrJob(prId, (prev) => ({
            ...prev,
            status: 'failed',
            lastError: ev.error,
            isReviewRunning: false,
            isChatRunning: false,
            crossCheckRunning: false,
            pendingChatQuestion: null,
            pendingChatAnswer: null,
            streamingText: '',
            sessionId: null,
            jobId: null,
            harnessId: null,
            model: null,
          }));
          showToast(ev.error);
          if (curPr && curPr.prId === prId) {
            void loadBundleForRef(curPr);
          }
        } else if (ev.type === 'batch_progress') {
          const batchMeta =
            batchEngineRef.current?.batchId === ev.batchId
              ? batchEngineRef.current
              : null;
          patchPrJob(ev.prId, (prev) =>
            applyBatchProgressToPrJob(prev, ev, batchMeta),
          );

          if (
            !batchProgressRef.current ||
            batchProgressRef.current.batchId !== ev.batchId
          ) {
            const pending = pendingBatchEventsRef.current;
            if (!pending.has(ev.batchId) && pending.size >= 10) {
              const oldestKey = pending.keys().next().value;
              if (oldestKey !== undefined) {
                pending.delete(oldestKey);
              }
            }
            const list = pending.get(ev.batchId) ?? [];
            list.push({
              batchId: ev.batchId,
              prId: ev.prId,
              status: ev.status,
            });
            pending.set(ev.batchId, list);
            return;
          }

          const outcome = applyBatchProgressEvent(batchProgressRef.current, ev);
          if (outcome.finished) {
            batchProgressRef.current = null;
            setBatchProgress(null);
            const parts = [`${outcome.completedCount} succeeded`];
            if (outcome.skippedCount > 0) {
              parts.push(`${outcome.skippedCount} skipped`);
            }
            if (outcome.failedCount > 0) {
              parts.push(`${outcome.failedCount} failed`);
            }
            showToast(`Batch review finished: ${parts.join(', ')}`);
            void loadInboxRef.current();
          } else if (outcome.next !== batchProgressRef.current) {
            batchProgressRef.current = outcome.next;
            setBatchProgress(outcome.next);
          }
        }
      },
      (connected) => {
        if (!connected) {
          wasDisconnectedRef.current = true;
          setSseState('disconnected');
          return;
        }
        setSseState('connected');
        if (!wasDisconnectedRef.current) {
          return;
        }
        wasDisconnectedRef.current = false;
        void (async () => {
          try {
            const res = await fetchActiveJobs();
            for (const job of res.jobs) {
              if (job.sessionId && job.prId !== 'batch') {
                sessionIdToPrIdRef.current.set(job.sessionId, job.prId);
              }
            }
            const cur = selectedRefCurrent.current;
            const prevCurJob = cur ? jobsByPrIdRef.current[cur.prId] : undefined;
            const wasCurRunning = Boolean(
              prevCurJob &&
                (prevCurJob.isReviewRunning ||
                  prevCurJob.isChatRunning ||
                  prevCurJob.crossCheckRunning ||
                  prevCurJob.status === 'running'),
            );
            const reconciled = reconcileJobsWithActiveList(
              res.jobs,
              jobsByPrIdRef.current,
            );
            jobsByPrIdRef.current = reconciled;
            setJobsByPrId(reconciled);
            const curBatch = batchProgressRef.current;
            if (curBatch) {
              const batchStillActive = res.jobs.some(
                (job) =>
                  job.jobId === curBatch.batchId ||
                  job.jobId.startsWith(`${curBatch.batchId}:`),
              );
              if (!batchStillActive) {
                batchProgressRef.current = null;
                setBatchProgress(null);
                void loadInboxRef.current();
              }
            }
            if (cur && wasCurRunning) {
              const nowCurJob = reconciled[cur.prId];
              const stillRunning = Boolean(
                nowCurJob &&
                  (nowCurJob.isReviewRunning ||
                    nowCurJob.isChatRunning ||
                    nowCurJob.crossCheckRunning ||
                    nowCurJob.status === 'running'),
              );
              if (!stillRunning) {
                void loadBundleForRef(cur);
                if (cur.kind === 'local') {
                  void loadLocalTargets();
                } else {
                  void loadInboxRef.current();
                }
              }
            }
          } catch {
            // Reconnect reconciliation is best-effort
          }
        })();
      },
    );
  }, [
    loadBundleForRef,
    loadLocalTargets,
    patchPrJob,
    resolvePrIdForSession,
    showToast,
  ]);

  const handleToggleStar = useCallback(
    async (pr: InboxPullRequest, starred: boolean) => {
      try {
        const res = await setPrStarred(pr.owner, pr.repo, pr.number, starred);
        const existingAdHoc = adHocPrsRef.current.get(pr.id);
        if (existingAdHoc) {
          adHocPrsRef.current.set(pr.id, {
            pr: {
              ...existingAdHoc.pr,
              localState: res.localState,
            },
            scope: existingAdHoc.scope,
          });
        }
        setInbox((prev) =>
          prev.map((item) =>
            item.id === pr.id ? { ...item, localState: res.localState } : item,
          ),
        );
        setBundle((prev) =>
          prev && !isLocalBundle(prev) && prev.pr.id === pr.id
            ? { ...prev, localState: res.localState }
            : prev,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast],
  );

  const handleToggleLocalStar = useCallback(
    async (target: InboxLocalTarget, starred: boolean) => {
      try {
        const res = await setLocalTargetStarred(target.workspaceId, starred);
        setLocalTargets((prev) =>
          prev.map((item) =>
            item.id === target.id
              ? { ...item, localState: res.localState }
              : item,
          ),
        );
        setBundle((prev) =>
          prev && isLocalBundle(prev) && prev.target.id === target.id
            ? { ...prev, localState: res.localState }
            : prev,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast],
  );

  const currentJob = selectedRef ? jobsByPrId[selectedRef.prId] : undefined;
  const runningSessionId = currentJob?.sessionId ?? null;
  const runningJobId = currentJob?.jobId ?? null;
  const isReviewRunning = currentJob?.isReviewRunning ?? false;
  const isChatRunning = currentJob?.isChatRunning ?? false;
  const pendingChatQuestion = currentJob?.pendingChatQuestion ?? null;
  const pendingChatAnswer = currentJob?.pendingChatAnswer ?? null;
  const crossCheckRunning = currentJob?.crossCheckRunning ?? false;
  const crossCheckProgress = useMemo(
    () => currentJob?.crossCheckProgress ?? {},
    [currentJob?.crossCheckProgress],
  );
  const crossCheckMessages = useMemo(
    () => currentJob?.crossCheckMessages ?? {},
    [currentJob?.crossCheckMessages],
  );
  const crossCheckResult = useMemo(
    () =>
      resolveEffectiveCrossCheckResult({
        currentJob,
        persistedResult: bundle?.localState?.crossCheckResult ?? null,
      }),
    [currentJob, bundle?.localState?.crossCheckResult],
  );
  const streamingText = currentJob?.streamingText ?? '';
  const liveActivity = useMemo(
    () => currentJob?.liveActivity ?? [],
    [currentJob?.liveActivity],
  );
  const currentJobError =
    currentJob?.status === 'failed' && currentJob.kind !== 'chat'
      ? currentJob.lastError
      : null;
  const jobStatusByPrId = useMemo(
    () => deriveJobStatusByPrId(jobsByPrId),
    [jobsByPrId],
  );

  const activeSession = bundle?.sessions[0] ?? null;
  const reportSession =
    bundle?.sessions.find((s) => s.mode !== 'chat') ?? activeSession;
  const activeMessages = useMemo(
    () =>
      activeSession ? (bundle?.messagesBySession[activeSession.id] ?? []) : [],
    [activeSession, bundle?.messagesBySession],
  );
  const conversationState = useMemo(
    () =>
      derivePrConversationState({
        activeSession,
        sessions: bundle?.sessions ?? [],
        messagesBySession: bundle?.messagesBySession ?? {},
        isChatRunning,
        pendingQuestion: pendingChatQuestion,
        pendingAnswer: pendingChatAnswer,
      }),
    [
      activeSession,
      bundle?.sessions,
      bundle?.messagesBySession,
      isChatRunning,
      pendingChatQuestion,
      pendingChatAnswer,
    ],
  );
  const conversationTurnCount = conversationState.turnCount;
  const hasConversation = conversationState.hasContent;

  useEffect(() => {
    if (activeTab === 'conversation' && !bundleLoading && !hasConversation) {
      setActiveTab('report');
    }
  }, [activeTab, bundleLoading, hasConversation]);

  const effectiveActiveTab: StageTab =
    activeTab === 'conversation' && !hasConversation ? 'report' : activeTab;

  const threadHarnessId = activeSession?.externalSessionId
    ? activeSession.harnessId
    : null;
  const activeSessionHarnessKind =
    health?.harnesses.find((h) => h.id === activeSession?.harnessId)?.kind ??
    null;
  const activeToolbarHarnessId =
    effectiveActiveTab === 'conversation' && threadHarnessId
      ? threadHarnessId
      : selectedHarnessId;
  const toolbarSelectedModel =
    selectedModelByHarness[activeToolbarHarnessId] ?? '';
  const handleSelectToolbarModel = useCallback(
    (modelId: string) => {
      setSelectedModelByHarness((prev) => {
        const trimmed = modelId.trim();
        if (!trimmed) {
          if (!(activeToolbarHarnessId in prev)) return prev;
          const next = { ...prev };
          delete next[activeToolbarHarnessId];
          return next;
        }
        return { ...prev, [activeToolbarHarnessId]: trimmed };
      });
    },
    [activeToolbarHarnessId],
  );
  const handleSaveConfigDefaults = useCallback(
    async (opts?: { harnessId?: string; model?: string }) => {
      const targetHarness = (opts?.harnessId ?? activeToolbarHarnessId).trim();
      if (!targetHarness) return;
      const targetModel = (
        opts?.model !== undefined
          ? opts.model
          : (selectedModelByHarness[targetHarness] ?? '')
      ).trim();
      try {
        const res = await updateConfigDefaults({
          defaultHarness: targetHarness,
          defaultModels: { [targetHarness]: targetModel || null },
        });
        const nextModels: Record<string, string> = {};
        if (res.config.defaultModels) {
          for (const [k, v] of Object.entries(res.config.defaultModels)) {
            if (typeof v === 'string' && v.trim()) {
              nextModels[k] = v.trim();
            }
          }
        }
        const persistedHarness =
          res.config.defaultHarness?.trim() || targetHarness;
        setSavedDefaultHarness(persistedHarness);
        setSavedDefaultModels(nextModels);
        setHealth((prev) => (prev ? { ...prev, config: res.config } : prev));
        try {
          localStorage.setItem('rh-harness-id', persistedHarness);
          localStorage.setItem('rh-harness-models', JSON.stringify(nextModels));
        } catch {
          // Ignore storage quota errors
        }
        showToast('Saved default engine & model');
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Failed to save default engine & model',
        );
      }
    },
    [activeToolbarHarnessId, selectedModelByHarness, showToast],
  );
  const refreshToolbarModels = useCallback(() => {
    void loadHarnessModels(activeToolbarHarnessId, { refresh: true });
  }, [loadHarnessModels, activeToolbarHarnessId]);

  const reconcileActiveJobsAfterConflict = useCallback(
    async (targetPrId: string, rollbackState?: PrJobState) => {
      const restored = rollbackState ?? createEmptyPrJobState(targetPrId);
      const nextLocal = { ...jobsByPrIdRef.current, [targetPrId]: restored };
      jobsByPrIdRef.current = nextLocal;
      setJobsByPrId(nextLocal);
      try {
        const res = await fetchActiveJobs();
        for (const job of res.jobs) {
          if (job.sessionId && job.prId !== 'batch') {
            sessionIdToPrIdRef.current.set(job.sessionId, job.prId);
          }
        }
        const reconciled = reconcileJobsWithActiveList(
          res.jobs,
          jobsByPrIdRef.current,
        );
        jobsByPrIdRef.current = reconciled;
        setJobsByPrId(reconciled);
      } catch {
        // Optimistic state was already rolled back above.
      }
    },
    [],
  );

  const handleSendChat = useCallback(
    async (q: string) => {
      const target = selectedRef;
      if (!target) return;
      const targetPrId = target.prId;
      if (isPrJobActive(jobsByPrIdRef.current[targetPrId])) return;
      const prevJobState = jobsByPrIdRef.current[targetPrId];
      const effectiveHarnessId =
        activeSession?.externalSessionId && activeSession.prId === targetPrId
          ? activeSession.harnessId
          : selectedHarnessId;
      const effectiveModel =
        selectedModelByHarness[effectiveHarnessId]?.trim() ?? '';
      switchTab('conversation');
      patchPrJob(targetPrId, (prev) => ({
        ...prev,
        status: 'running',
        kind: 'chat',
        harnessId: effectiveHarnessId,
        model: effectiveModel || null,
        isChatRunning: true,
        pendingChatQuestion: q,
        pendingChatAnswer: null,
        streamingText: '',
        liveActivity: [],
        lastError: null,
      }));
      try {
        if (activeSession?.externalSessionId && activeSession.prId === targetPrId) {
          sessionIdToPrIdRef.current.set(activeSession.id, targetPrId);
          patchPrJob(targetPrId, (prev) => ({
            ...prev,
            sessionId: activeSession.id,
          }));
          const started = await sendSessionFollowUp(activeSession.id, {
            question: q,
            harnessId: activeSession.harnessId,
            model: effectiveModel,
          });
          patchPrJob(targetPrId, (prev) =>
            prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
          );
        } else if (target.kind === 'local') {
          const started = await sendLocalChat(target.workspaceId, {
            mode: target.diffMode,
            base: target.baseRef,
            question: q,
            harnessId: selectedHarnessId,
            model: effectiveModel,
          });
          patchPrJob(targetPrId, (prev) =>
            prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
          );
        } else {
          const started = await sendPrChat(
            target.owner,
            target.repo,
            target.number,
            {
              question: q,
              harnessId: selectedHarnessId,
              model: effectiveModel,
            },
          );
          patchPrJob(targetPrId, (prev) =>
            prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof ApiError && err.status === 409) {
          showToast(msg);
          void reconcileActiveJobsAfterConflict(targetPrId, prevJobState);
          return;
        }
        patchPrJob(targetPrId, (prev) => ({
          ...prev,
          status: 'failed',
          kind: 'chat',
          isChatRunning: false,
          pendingChatQuestion: null,
          pendingChatAnswer: null,
          jobId: null,
          sessionId: null,
          harnessId: null,
          model: null,
          lastError: msg,
        }));
        showToast(msg);
      }
    },
    [
      selectedRef,
      activeSession,
      selectedHarnessId,
      selectedModel,
      selectedModelByHarness,
      patchPrJob,
      reconcileActiveJobsAfterConflict,
      switchTab,
      showToast,
    ],
  );

  const handleCancelActive = useCallback(async () => {
    const target = selectedRefCurrent.current;
    if (!target) return;
    const job = jobsByPrIdRef.current[target.prId];
    if (job?.jobId) {
      recordCappedId(cancelledJobIdsRef.current, job.jobId);
    }
    if (job?.sessionId) {
      recordCappedId(cancelledSessionIdsRef.current, job.sessionId);
    }
    try {
      if (job?.jobId) {
        await cancelJob(job.jobId);
      } else if (job?.sessionId) {
        await cancelSession(job.sessionId);
      }
    } finally {
      patchPrJob(target.prId, (prev) => ({
        ...createEmptyPrJobState(target.prId),
        crossCheckResult: prev.crossCheckResult,
      }));
    }
  }, [patchPrJob]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setShowShortcuts(false);
        setShowPrecisionStats(false);
        setShowReviewSkillsModal(false);
        return;
      }
      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (
        e.key === '?' &&
        showShortcuts &&
        publishMode === null &&
        !showPrecisionStats &&
        !showReviewSkillsModal
      ) {
        e.preventDefault();
        setShowShortcuts(false);
        return;
      }
      const hasOpenModal =
        publishMode !== null ||
        showShortcuts ||
        showPrecisionStats ||
        showReviewSkillsModal ||
        Boolean(document.querySelector('[role="dialog"]'));
      if (hasOpenModal) {
        return;
      }
      if (e.key === 'j' || e.key === 'k') {
        const fallbackNavItems: SelectedTargetRef[] = [
          ...localTargets.map((t) => ({
            kind: 'local' as const,
            workspaceId: t.workspaceId,
            prId: t.id,
          })),
          ...inbox.map((p) => ({
            kind: 'pr' as const,
            owner: p.owner,
            repo: p.repo,
            number: p.number,
            prId: p.id,
          })),
        ];
        const navItems = visibleNavTargetsRef.current ?? fallbackNavItems;
        if (navItems.length === 0) return;
        e.preventDefault();
        const idx = navItems.findIndex((item) => item.prId === selectedRef?.prId);
        const nextIdx =
          e.key === 'j'
            ? Math.min(navItems.length - 1, Math.max(0, idx + 1))
            : Math.max(0, idx <= 0 ? 0 : idx - 1);
        const nextItem = navItems[nextIdx];
        if (nextItem) {
          setSelectedRef(nextItem);
          requestAnimationFrame(() => {
            const cards = document.querySelectorAll<HTMLElement>('[data-pr-id]');
            for (const card of cards) {
              if (card.dataset.prId === nextItem.prId) {
                card.scrollIntoView({ block: 'nearest' });
                break;
              }
            }
          });
        }
      } else if (
        e.key === 'r' &&
        selectedRef &&
        !isReviewBusyRef.current &&
        !isCleanLocalTargetRef.current
      ) {
        e.preventDefault();
        void handleRunReviewRef.current();
      } else if (e.key === 's' && selectedRef) {
        if (selectedRef.kind === 'local') {
          const cur = localTargets.find((t) => t.id === selectedRef.prId);
          if (cur) {
            e.preventDefault();
            void handleToggleLocalStar(cur, !(cur.localState?.starred ?? false));
          }
        } else {
          const cur = inbox.find((p) => p.id === selectedRef.prId);
          if (cur) {
            e.preventDefault();
            void handleToggleStar(cur, !(cur.localState?.starred ?? false));
          }
        }
      } else if (e.key === 'd') {
        e.preventDefault();
        const next = !focusDiffRef.current;
        setFocusDiff(next);
        if (next) {
          switchTab('files');
        }
      } else if (e.key === 'c') {
        e.preventDefault();
        chatInputRef.current?.focus();
      } else if (e.key === '1') {
        e.preventDefault();
        switchTab('report');
      } else if (e.key === '2') {
        e.preventDefault();
        switchTab('files');
      } else if (e.key === '3') {
        if (hasConversation) {
          e.preventDefault();
          switchTab('conversation');
        }
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    inbox,
    localTargets,
    selectedRef,
    hasConversation,
    publishMode,
    showShortcuts,
    showPrecisionStats,
    showReviewSkillsModal,
    handleToggleStar,
    handleToggleLocalStar,
    switchTab,
  ]);

  const harnesses: HarnessInfo[] = useMemo(() => health?.harnesses ?? [], [health]);

  const combinedTraceItems: RawTraceInput[] = useMemo(() => {
    const persisted: RawTraceInput[] = (reportSession?.toolTrace ?? []).map(
      (entry, idx) => ({
        id: `persisted-${idx}`,
        kind: entry.kind,
        label: entry.toolName,
        detail: entry.detail,
        granted: entry.granted,
      }),
    );

    if (isReviewRunning && liveActivity.length > 0) {
      if (runningSessionId && reportSession?.id === runningSessionId) {
        return [...persisted, ...liveActivity];
      }
      return liveActivity;
    }

    if (
      isChatRunning &&
      liveActivity.length > 0 &&
      runningSessionId &&
      reportSession?.id === runningSessionId &&
      reportSession.mode !== 'chat'
    ) {
      return [...persisted, ...liveActivity];
    }

    if (persisted.length > 0) {
      return persisted;
    }
    return isReviewRunning ? liveActivity : [];
  }, [
    reportSession,
    isReviewRunning,
    isChatRunning,
    runningSessionId,
    liveActivity,
  ]);

  const handleChangeReviewFocus = useCallback((value: string) => {
    const cur = selectedRefCurrent.current;
    if (!cur) return;
    const next = { ...reviewFocusByPrIdRef.current, [cur.prId]: value };
    reviewFocusByPrIdRef.current = next;
    setReviewFocusByPrId(next);
  }, []);

  const reviewFocus = selectedRef ? (reviewFocusByPrId[selectedRef.prId] ?? '') : '';

  const globalDefaultReviewSkill = useMemo(
    () => normalizeReviewSkill(skillsConfig?.defaultReviewSkill),
    [skillsConfig?.defaultReviewSkill],
  );
  const repoReviewSkills = skillsConfig?.repoReviewSkills ?? {};
  const activeRepoKey = selectedRef ? getTargetRepoSkillKey(selectedRef) : null;
  const activeRepoLabel = useMemo(() => {
    if (!selectedRef) return null;
    if (selectedRef.kind === 'pr') {
      return `${selectedRef.owner}/${selectedRef.repo}`;
    }
    return (
      localTargets.find((t) => t.workspaceId === selectedRef.workspaceId)
        ?.repoName ?? selectedRef.workspaceId
    );
  }, [selectedRef, localTargets]);
  const localRepoNamesByKey = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of localTargets) {
      map[makeLocalRepoSkillKey(t.workspaceId)] = t.repoName;
    }
    return map;
  }, [localTargets]);
  const savedRepoReviewSkill = useMemo(() => {
    if (!activeRepoKey) return undefined;
    const raw = repoReviewSkills[activeRepoKey];
    return raw ? normalizeReviewSkill(raw) : undefined;
  }, [activeRepoKey, repoReviewSkills]);
  const effectiveDefaultReviewSkill = useMemo(
    () => normalizeReviewSkill(savedRepoReviewSkill ?? globalDefaultReviewSkill),
    [savedRepoReviewSkill, globalDefaultReviewSkill],
  );
  const activeReviewSkill = useMemo(() => {
    const override = selectedRef
      ? reviewSkillOverrideByPrId[selectedRef.prId]
      : undefined;
    return normalizeReviewSkill(override ?? effectiveDefaultReviewSkill);
  }, [selectedRef, reviewSkillOverrideByPrId, effectiveDefaultReviewSkill]);
  const activeSkills = useMemo(
    () => (selectedRef && skillsByPrId[selectedRef.prId]) || skillsConfig?.skills || [],
    [selectedRef, skillsByPrId, skillsConfig?.skills],
  );
  const defaultSkillLabel = useMemo(
    () => formatSkillLabel(globalDefaultReviewSkill, skillsConfig?.skills ?? []),
    [globalDefaultReviewSkill, skillsConfig?.skills],
  );

  const loadSkillsConfig = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const sc = await fetchSkills();
      setSkillsConfig(sc);
      const cached = skillsByPrIdRef.current;
      const entries = Object.entries(cached);
      if (entries.length > 0) {
        const nextMap: Record<string, ReviewSkillCatalogItem[]> = {};
        for (const [prId, items] of entries) {
          nextMap[prId] = mergeLocalSkillsIntoCatalog(items, sc.skills);
        }
        skillsByPrIdRef.current = nextMap;
        setSkillsByPrId(nextMap);
      }
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const ensureTargetSkillsLoaded = useCallback(async (opts: { refresh?: boolean } = {}) => {
    const target = selectedRefCurrent.current;
    if (!target) return;
    const prId = target.prId;
    if (!opts.refresh && (skillsByPrIdRef.current[prId] || skillsLoadingSetRef.current.has(prId))) {
      return;
    }
    skillsLoadingSetRef.current.add(prId);
    setSkillsLoading(true);
    try {
      const res = await fetchSkills(target);
      skillsByPrIdRef.current = { ...skillsByPrIdRef.current, [prId]: res.skills };
      setSkillsByPrId(skillsByPrIdRef.current);
    } catch {
      // Keep cached/global local skills on transient scan errors
    } finally {
      skillsLoadingSetRef.current.delete(prId);
      setSkillsLoading(skillsLoadingSetRef.current.size > 0);
    }
  }, []);

  const handleUpdateSkillsConfig = useCallback(
    async (
      patch: {
        defaultReviewSkill?: ReviewSkillSelection;
        extraSkillDirs?: string[];
        repoReviewSkill?: { repoKey: string; skill: ReviewSkillSelection | null };
      },
      opts?: { toastMessage?: string },
    ) => {
      const updated = await updateSkillsConfig(patch);
      setSkillsConfig(updated);
      const cached = skillsByPrIdRef.current;
      const entries = Object.entries(cached);
      if (entries.length > 0) {
        const nextMap: Record<string, ReviewSkillCatalogItem[]> = {};
        for (const [prId, items] of entries) {
          nextMap[prId] = mergeLocalSkillsIntoCatalog(items, updated.skills);
        }
        skillsByPrIdRef.current = nextMap;
        setSkillsByPrId(nextMap);
      }
      if (patch.defaultReviewSkill !== undefined || patch.repoReviewSkill !== undefined) {
        const currentOverrides = reviewSkillOverrideByPrIdRef.current;
        let changed = false;
        const cleanedOverrides: Record<string, ReviewSkillSelection> = {};
        for (const [prId, selection] of Object.entries(currentOverrides)) {
          const repoKey = getRepoSkillKeyFromPrId(prId);
          const effectiveDef = normalizeReviewSkill(
            resolveConfiguredReviewSkill(updated, repoKey) ?? AUTO_REVIEW_SKILL,
          );
          if (!selection || reviewSkillEquals(selection, effectiveDef)) {
            changed = true;
          } else {
            cleanedOverrides[prId] = selection;
          }
        }
        if (changed) {
          reviewSkillOverrideByPrIdRef.current = cleanedOverrides;
          setReviewSkillOverrideByPrId(cleanedOverrides);
        }
      }
      if (selectedRefCurrent.current) {
        void ensureTargetSkillsLoaded({ refresh: true });
      }
      showToast(opts?.toastMessage ?? 'Updated review skills configuration');
      return updated;
    },
    [ensureTargetSkillsLoaded, showToast],
  );

  const handleSaveRepoReviewSkill = useCallback(
    async (
      repoKey: string,
      repoLabel: string,
      skill: ReviewSkillSelection | null,
    ) => {
      const globalDef = normalizeReviewSkill(
        skillsConfigRef.current?.defaultReviewSkill,
      );
      const normalized = skill ? normalizeReviewSkill(skill) : null;
      try {
        if (!normalized || reviewSkillEquals(normalized, globalDef)) {
          await handleUpdateSkillsConfig(
            { repoReviewSkill: { repoKey, skill: null } },
            { toastMessage: `Reset skill for ${repoLabel} to global default` },
          );
        } else {
          await handleUpdateSkillsConfig(
            { repoReviewSkill: { repoKey, skill: normalized } },
            {
              toastMessage: `Saved "${formatSkillLabel(normalized, skillsConfigRef.current?.skills ?? [])}" for ${repoLabel}`,
            },
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Failed to save repo review skill',
        );
      }
    },
    [handleUpdateSkillsConfig, showToast],
  );

  const handleRefreshTargetSkills = useCallback(() => {
    void ensureTargetSkillsLoaded({ refresh: true });
  }, [ensureTargetSkillsLoaded]);

  const handleChangeReviewSkill = useCallback((next: ReviewSkillSelection) => {
    const cur = selectedRefCurrent.current;
    if (!cur) return;
    const normalized = normalizeReviewSkill(next);
    const effectiveDef = normalizeReviewSkill(
      resolveConfiguredReviewSkill(
        skillsConfigRef.current ?? {},
        getTargetRepoSkillKey(cur),
      ) ?? AUTO_REVIEW_SKILL,
    );
    const updatedMap = { ...reviewSkillOverrideByPrIdRef.current };
    if (reviewSkillEquals(normalized, effectiveDef)) {
      delete updatedMap[cur.prId];
    } else {
      updatedMap[cur.prId] = normalized;
    }
    reviewSkillOverrideByPrIdRef.current = updatedMap;
    setReviewSkillOverrideByPrId(updatedMap);
  }, []);

  const unresolvedThreadCount = useMemo(
    () =>
      bundle && !isLocalBundle(bundle)
        ? selectUnresolvedThreads(bundle.threads).length
        : 0,
    [bundle],
  );

  const runReviewForHarness = useCallback(
    async (harnessId: string, mode: 'review' | 'verify' = 'review') => {
      const target = selectedRef;
      if (!target) return;
      const targetPrId = target.prId;
      if (isPrJobActive(jobsByPrIdRef.current[targetPrId])) return;
      const prevJobState = jobsByPrIdRef.current[targetPrId];
      const model = selectedModelByHarness[harnessId]?.trim() ?? '';
      switchTab('report');
      patchPrJob(targetPrId, (prev) => ({
        ...prev,
        status: 'running',
        kind: mode,
        harnessId,
        model: model || null,
        isReviewRunning: true,
        pendingChatAnswer: null,
        crossCheckResult: null,
        crossCheckProgress: {},
        crossCheckMessages: {},
        streamingText: '',
        liveActivity: [],
        lastError: null,
      }));
      try {
        if (mode === 'verify') {
          const started =
            target.kind === 'local'
              ? await triggerLocalVerifyFixes(target.workspaceId, {
                  mode: target.diffMode,
                  base: target.baseRef,
                  harnessId,
                  model,
                })
              : await triggerVerifyFixes(
                  target.owner,
                  target.repo,
                  target.number,
                  {
                    harnessId,
                    model,
                  },
                );
          patchPrJob(targetPrId, (prev) =>
            prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
          );
          showToast(
            started.fromSha && started.headSha
              ? `Verifying fixes since ${started.fromSha.slice(0, 7)} → ${started.headSha.slice(0, 7)}`
              : 'Started incremental fix verification',
          );
        } else {
          const focus =
            reviewFocusByPrIdRef.current[targetPrId]?.trim() || undefined;
          const reviewSkill = normalizeReviewSkill(
            reviewSkillOverrideByPrIdRef.current[targetPrId] ??
              resolveConfiguredReviewSkill(
                skillsConfigRef.current ?? {},
                getTargetRepoSkillKey(target),
              ) ??
              AUTO_REVIEW_SKILL,
          );
          const started =
            target.kind === 'local'
              ? await triggerLocalReview(target.workspaceId, {
                  mode: target.diffMode,
                  base: target.baseRef,
                  harnessId,
                  model,
                  ...(focus ? { focus } : {}),
                  reviewSkill,
                })
              : await triggerPrReview(
                  target.owner,
                  target.repo,
                  target.number,
                  {
                    harnessId,
                    model,
                    ...(focus ? { focus } : {}),
                    reviewSkill,
                  },
                );
          patchPrJob(targetPrId, (prev) =>
            prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof ApiError && err.status === 409) {
          showToast(msg);
          void reconcileActiveJobsAfterConflict(targetPrId, prevJobState);
          return;
        }
        patchPrJob(targetPrId, (prev) => ({
          ...prev,
          status: 'failed',
          kind: mode,
          isReviewRunning: false,
          jobId: null,
          sessionId: null,
          harnessId: null,
          model: null,
          lastError: msg,
        }));
        showToast(msg);
      }
    },
    [
      selectedRef,
      selectedModelByHarness,
      patchPrJob,
      reconcileActiveJobsAfterConflict,
      switchTab,
      showToast,
    ],
  );

  const handleRunReview = useCallback(async () => {
    await runReviewForHarness(selectedHarnessId, 'review');
  }, [runReviewForHarness, selectedHarnessId]);
  handleRunReviewRef.current = handleRunReview;
  isReviewBusyRef.current = isReviewRunning || crossCheckRunning;

  const handleVerifyFixes = useCallback(async () => {
    await runReviewForHarness(selectedHarnessId, 'verify');
  }, [runReviewForHarness, selectedHarnessId]);

  const handleRetryWithHarness = useCallback(
    async (harnessId: string, mode: 'review' | 'verify' = 'review') => {
      handleSelectHarnessId(harnessId);
      await runReviewForHarness(harnessId, mode);
    },
    [handleSelectHarnessId, runReviewForHarness],
  );

  const handleRunCrossCheck = useCallback(
    async (harnessIds: string[]) => {
      const target = selectedRef;
      if (!target) return;
      const targetPrId = target.prId;
      if (isPrJobActive(jobsByPrIdRef.current[targetPrId])) return;
      const prevJobState = jobsByPrIdRef.current[targetPrId];
      switchTab('report');
      patchPrJob(targetPrId, (prev) => ({
        ...prev,
        status: 'running',
        kind: 'crosscheck',
        crossCheckRunning: true,
        crossCheckResult: null,
        crossCheckProgress: Object.fromEntries(
          harnessIds.map((id) => [id, 'started']),
        ),
        crossCheckMessages: {},
        streamingText: '',
        liveActivity: [],
        lastError: null,
      }));
      try {
        const perHarnessModels: Record<string, string> = {};
        for (const id of harnessIds) {
          perHarnessModels[id] = selectedModelByHarness[id]?.trim() ?? '';
        }
        const focus =
          reviewFocusByPrIdRef.current[targetPrId]?.trim() || undefined;
        const reviewSkill = normalizeReviewSkill(
          reviewSkillOverrideByPrIdRef.current[targetPrId] ??
            resolveConfiguredReviewSkill(
              skillsConfigRef.current ?? {},
              getTargetRepoSkillKey(target),
            ) ??
            AUTO_REVIEW_SKILL,
        );
        const started =
          target.kind === 'local'
            ? await triggerLocalCrossCheck(target.workspaceId, {
                mode: target.diffMode,
                base: target.baseRef,
                harnessIds,
                ...(Object.keys(perHarnessModels).length > 0
                  ? { models: perHarnessModels }
                  : {}),
                ...(focus ? { focus } : {}),
                reviewSkill,
              })
            : await triggerCrossCheck(
                target.owner,
                target.repo,
                target.number,
                {
                  harnessIds,
                  ...(Object.keys(perHarnessModels).length > 0
                    ? { models: perHarnessModels }
                    : {}),
                  ...(focus ? { focus } : {}),
                  reviewSkill,
                },
              );
        patchPrJob(targetPrId, (prev) =>
          prev.status === 'running' ? { ...prev, jobId: started.jobId } : prev,
        );
        showToast(`Started Cross-Check: ${harnessIds.join(' + ')}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof ApiError && err.status === 409) {
          showToast(msg);
          void reconcileActiveJobsAfterConflict(targetPrId, prevJobState);
          return;
        }
        patchPrJob(targetPrId, (prev) => ({
          ...prev,
          status: 'failed',
          kind: 'crosscheck',
          crossCheckRunning: false,
          crossCheckProgress: {},
          crossCheckMessages: {},
          jobId: null,
          harnessId: null,
          model: null,
          lastError: msg,
        }));
        showToast(msg);
      }
    },
    [
      selectedRef,
      selectedModelByHarness,
      patchPrJob,
      reconcileActiveJobsAfterConflict,
      switchTab,
      showToast,
    ],
  );

  const handleOpenPrRef = useCallback(async (ref: string) => {
    const resolved = await resolvePrRef(ref);
    const hydrated: InboxPullRequest = {
      ...resolved.pr,
      localState: resolved.localState ?? null,
      activeDraftCount: resolved.activeDraftCount ?? 0,
      ...(resolved.hasNewCommits !== undefined
        ? { hasNewCommits: resolved.hasNewCommits }
        : {}),
    };
    setSelectedRef({
      kind: 'pr',
      owner: resolved.owner,
      repo: resolved.repo,
      number: resolved.number,
      prId: resolved.pr.id,
    });
    setInbox((prev) => {
      const exists = prev.some((p) => p.id === hydrated.id);
      if (!exists) {
        adHocPrsRef.current.set(hydrated.id, {
          pr: hydrated,
          scope: inboxScopeRef.current,
        });
        return [hydrated, ...prev];
      }
      const existing = adHocPrsRef.current.get(hydrated.id);
      if (existing) {
        adHocPrsRef.current.set(hydrated.id, {
          pr: hydrated,
          scope: existing.scope,
        });
        return prev.map((p) => (p.id === hydrated.id ? hydrated : p));
      }
      return prev;
    });
  }, []);

  const handleAddLocalRepo = useCallback(
    async (rawPath: string) => {
      const res = await addLocalRepo(rawPath);
      setLocalTargets(res.targets);
      const matched = res.targets.find((t) => t.workspaceId === res.workspaceId);
      if (matched) {
        setSelectedRef({
          kind: 'local',
          workspaceId: matched.workspaceId,
          prId: matched.id,
        });
        showToast(`Added local repo: ${res.added}`);
      } else {
        showToast(
          `Added local repo: ${res.added} (clean — hidden until changes exist)`,
        );
      }
    },
    [showToast],
  );

  const handleRemoveLocalRepo = useCallback(
    async (target: InboxLocalTarget) => {
      try {
        await removeLocalRepo(target.workspaceId);
        showToast(`Removed ${target.repoName}`);
        const remainingLocal = localTargets.filter(
          (t) => t.workspaceId !== target.workspaceId,
        );
        setLocalTargets(remainingLocal);
        if (
          selectedRefCurrent.current?.kind === 'local' &&
          selectedRefCurrent.current.workspaceId === target.workspaceId
        ) {
          const nextLocal = remainingLocal[0];
          const nextPr = inbox[0];
          if (nextLocal) {
            setSelectedRef({
              kind: 'local',
              workspaceId: nextLocal.workspaceId,
              prId: nextLocal.id,
            });
          } else if (nextPr) {
            setSelectedRef({
              kind: 'pr',
              owner: nextPr.owner,
              repo: nextPr.repo,
              number: nextPr.number,
              prId: nextPr.id,
            });
          } else {
            bundleRequestIdRef.current += 1;
            setBundleLoading(false);
            setSelectedRef(null);
            setBundle(null);
          }
        }
        await loadLocalTargets();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [inbox, loadLocalTargets, localTargets, showToast],
  );

  const ensureLocalRefsLoaded = useCallback(
    async (workspaceId: string, opts: { refresh?: boolean } = {}) => {
      if (!workspaceId) return;
      if (
        !opts.refresh &&
        (workspaceId in localRefsByWorkspaceRef.current ||
          localRefsLoadingSetRef.current.has(workspaceId))
      ) {
        return;
      }
      localRefsLoadingSetRef.current.add(workspaceId);
      setLocalRefsLoading(true);
      try {
        const res = await fetchLocalTargetRefs(workspaceId);
        setLocalRefsByWorkspace((prev) => ({
          ...prev,
          [workspaceId]: res.refs,
        }));
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      } finally {
        localRefsLoadingSetRef.current.delete(workspaceId);
        setLocalRefsLoading(localRefsLoadingSetRef.current.size > 0);
      }
    },
    [showToast],
  );

  const handleChangeLocalDiffMode = useCallback((mode: LocalDiffMode) => {
    setSelectedRef((cur) => {
      if (!cur || cur.kind !== 'local') return cur;
      return { ...cur, diffMode: mode };
    });
  }, []);

  const handleChangeLocalBaseRef = useCallback((baseRef: string | undefined) => {
    setSelectedRef((cur) => {
      if (!cur || cur.kind !== 'local') return cur;
      return { ...cur, baseRef };
    });
  }, []);

  const handleRefreshLocalTarget = useCallback(async () => {
    const cur = selectedRefCurrent.current;
    if (!cur || cur.kind !== 'local') return;
    await Promise.all([
      loadLocalTargets(),
      ensureLocalRefsLoaded(cur.workspaceId, { refresh: true }),
    ]);
    if (selectedRefCurrent.current?.prId !== cur.prId) return;
    await loadBundleForRef(cur);
    if (selectedRefCurrent.current?.prId === cur.prId) {
      showToast('Refreshed local diff');
    }
  }, [loadBundleForRef, loadLocalTargets, ensureLocalRefsLoaded, showToast]);

  const handleAddWatchedRepo = useCallback(
    async (ref: string) => {
      const res = await addWatchedRepo(ref);
      setWatchedRepos(res.watchedRepos);
      showToast(`Watching ${res.added}`);
      const nextScope = resolveScopeAfterWatchRepo(inboxScope);
      if (nextScope !== inboxScope) {
        setInboxScope(nextScope);
      } else {
        await loadInbox(nextScope);
      }
    },
    [inboxScope, loadInbox, showToast],
  );

  const handleRemoveWatchedRepo = useCallback(
    async (slug: string) => {
      const [owner, repo] = slug.split('/');
      if (!owner || !repo) return;
      try {
        const res = await removeWatchedRepo(owner, repo);
        setWatchedRepos(res.watchedRepos);
        showToast(`Removed ${slug}`);
        await loadInbox();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [loadInbox, showToast],
  );

  const handleBatchReviewTopN = useCallback(
    async (prsToReview: InboxPullRequest[]) => {
      if (prsToReview.length === 0) return;
      try {
        const res = await triggerBatchReview({
          prs: prsToReview.map((p) => ({
            owner: p.owner,
            repo: p.repo,
            number: p.number,
          })),
          harnessId: selectedHarnessId,
          model: selectedModel,
        });
        batchEngineRef.current = {
          batchId: res.batchId,
          harnessId: selectedHarnessId,
          model: selectedModel.trim() || null,
        };
        let nextBatch: BatchProgressState | null = {
          batchId: res.batchId,
          total: prsToReview.length,
          completedPrIds: [],
          failedPrIds: [],
          skippedPrIds: [],
          prIds: prsToReview.map((p) => p.id),
        };
        const buffered = pendingBatchEventsRef.current.get(res.batchId);
        if (buffered && buffered.length > 0) {
          pendingBatchEventsRef.current.delete(res.batchId);
          let finished = false;
          let completedCount = 0;
          let failedCount = 0;
          let skippedCount = 0;
          for (const bufferedEv of buffered) {
            const outcome = applyBatchProgressEvent(nextBatch, bufferedEv);
            nextBatch = outcome.next;
            completedCount = outcome.completedCount;
            failedCount = outcome.failedCount;
            skippedCount = outcome.skippedCount;
            if (outcome.finished) {
              finished = true;
            }
          }
          if (finished) {
            batchProgressRef.current = null;
            setBatchProgress(null);
            const parts = [`${completedCount} succeeded`];
            if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
            if (failedCount > 0) parts.push(`${failedCount} failed`);
            showToast(`Batch review finished: ${parts.join(', ')}`);
            void loadInbox();
            return;
          }
        }
        batchProgressRef.current = nextBatch;
        setBatchProgress(nextBatch);
        showToast(`Started batch review on ${prsToReview.length} PR(s)`);
      } catch (err) {
        batchProgressRef.current = null;
        setBatchProgress(null);
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [selectedHarnessId, selectedModel, loadInbox, showToast],
  );

  const handleCreateDraft = useCallback(
    async (input: {
      file: string;
      line: number;
      side: CommentSide;
      severity: CommentSeverity;
      body: string;
    }) => {
      if (!selectedRef) return;
      const targetPrId = selectedRef.prId;
      const { draft } =
        selectedRef.kind === 'local'
          ? await createLocalHumanDraft(selectedRef.workspaceId, input)
          : await createHumanDraft(
              selectedRef.owner,
              selectedRef.repo,
              selectedRef.number,
              input,
            );
      setBundle((prev) => {
        if (!prev) return prev;
        const prevId = isLocalBundle(prev) ? prev.target.id : prev.pr.id;
        if (prevId !== targetPrId) return prev;
        if (prev.drafts.some((d) => d.id === draft.id)) return prev;
        return { ...prev, drafts: [...prev.drafts, draft] };
      });
    },
    [selectedRef],
  );

  const handleUpdateDraft = useCallback(
    async (
      draftId: string,
      patch: Partial<
        Pick<
          DraftComment,
          'body' | 'isNit' | 'enabled' | 'severity' | 'line' | 'side'
        >
      >,
      opts?: { silent?: boolean },
    ) => {
      try {
        const { draft } = await updateDraft(draftId, patch);
        setBundle((prev) =>
          prev
            ? {
                ...prev,
                drafts: prev.drafts.map((d) => (d.id === draft.id ? draft : d)),
              }
            : prev,
        );
      } catch (err) {
        if (!opts?.silent) {
          showToast(err instanceof Error ? err.message : String(err));
        }
        throw err;
      }
    },
    [showToast],
  );

  const handleDeleteDraft = useCallback(
    async (draftId: string, opts?: { silent?: boolean }) => {
      try {
        await deleteDraft(draftId);
        setBundle((prev) =>
          prev
            ? { ...prev, drafts: prev.drafts.filter((d) => d.id !== draftId) }
            : prev,
        );
      } catch (err) {
        if (!opts?.silent) {
          showToast(err instanceof Error ? err.message : String(err));
        }
        throw err;
      }
    },
    [showToast],
  );

  const handleRefreshCurrentPr = useCallback(async () => {
    const cur = selectedRefCurrent.current;
    if (!cur) return;
    await loadBundleForRef(cur);
    if (cur.kind === 'pr') {
      void loadInbox();
    } else {
      void loadLocalTargets();
    }
  }, [loadBundleForRef, loadInbox, loadLocalTargets]);

  const handleConfirmPending = useCallback(
    async (
      body: string,
      draftIds?: string[],
      opts?: { replaceExistingPending?: boolean },
    ) => {
      const curSelected = selectedRefCurrent.current;
      if (
        !bundle ||
        isLocalBundle(bundle) ||
        !curSelected ||
        bundle.pr.id !== curSelected.prId
      ) {
        const msg =
          'PR selection changed — please reopen the publish dialog for the active PR.';
        showToast(msg);
        throw new Error(msg);
      }
      const targetPr = bundle.pr;
      const { result } = await savePendingReview(
        targetPr.owner,
        targetPr.repo,
        targetPr.number,
        {
          body,
          draftIds,
          expectedHeadSha: targetPr.headSha,
          ...(opts?.replaceExistingPending
            ? { replaceExistingPending: true }
            : {}),
        },
      );
      const commentSummary =
        result.degradedCommentCount && result.degradedCommentCount > 0
          ? `${result.publishedCommentCount} inline + ${result.degradedCommentCount} merged into review body`
          : `${result.publishedCommentCount} comment(s)`;
      showToast(`Saved GitHub PENDING review (${commentSummary})`);
      if (selectedRefCurrent.current?.prId === targetPr.id) {
        void loadBundleForRef({
          kind: 'pr',
          owner: targetPr.owner,
          repo: targetPr.repo,
          number: targetPr.number,
          prId: targetPr.id,
        });
      }
      void loadInbox();
    },
    [bundle, loadBundleForRef, loadInbox, showToast],
  );

  const handleConfirmPublish = useCallback(
    async (input: {
      action: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
      body: string;
      draftIds?: string[];
      resolveThreadIds: string[];
      replaceExistingPending?: boolean;
      keepUnpublishedDrafts?: boolean;
    }) => {
      const curSelected = selectedRefCurrent.current;
      if (
        !bundle ||
        isLocalBundle(bundle) ||
        !curSelected ||
        bundle.pr.id !== curSelected.prId
      ) {
        const msg =
          'PR selection changed — please reopen the publish dialog for the active PR.';
        showToast(msg);
        throw new Error(msg);
      }
      const targetPr = bundle.pr;
      const targetPrId = targetPr.id;
      const orderedPrs = orderedPrsRef.current ?? inbox;
      const nextPr = findNextNeedsReviewPr(
        orderedPrs,
        targetPrId,
        healthRef.current?.auth.username,
      );
      const { result, drafts: nextDrafts } = await publishReview(
        targetPr.owner,
        targetPr.repo,
        targetPr.number,
        {
          ...input,
          expectedHeadSha: targetPr.headSha,
          ...(input.replaceExistingPending
            ? { replaceExistingPending: true }
            : {}),
          ...(input.keepUnpublishedDrafts
            ? { keepUnpublishedDrafts: true }
            : {}),
        },
      );
      setBundle((prev) =>
        prev && !isLocalBundle(prev) && prev.pr.id === targetPrId
          ? { ...prev, drafts: nextDrafts }
          : prev,
      );
      const commentSummary =
        result.degradedCommentCount && result.degradedCommentCount > 0
          ? `${result.publishedCommentCount} inline + ${result.degradedCommentCount} merged into review body`
          : `${result.publishedCommentCount} comment(s)`;
      if (nextPr) {
        showToast(
          `Published GitHub review (${result.state}, ${commentSummary}) · Next: #${nextPr.number}`,
        );
        setSelectedRef({
          kind: 'pr',
          owner: nextPr.owner,
          repo: nextPr.repo,
          number: nextPr.number,
          prId: nextPr.id,
        });
      } else {
        showToast(`Published GitHub review (${result.state}, ${commentSummary})`);
        if (selectedRefCurrent.current?.prId === targetPrId) {
          void loadBundleForRef({
            kind: 'pr',
            owner: targetPr.owner,
            repo: targetPr.repo,
            number: targetPr.number,
            prId: targetPrId,
          });
        }
      }
      void loadInbox();
    },
    [bundle, inbox, loadBundleForRef, loadInbox, showToast],
  );

  const handleCopyFixPrompt = useCallback(async () => {
    if (!bundle) return;
    const isLocal = isLocalBundle(bundle);
    const includedThreads =
      !isLocal && includeThreadsInFixPrompt ? bundle.threads : [];
    const prompt = isLocal
      ? buildFixPrompt({
          title: `${bundle.target.repoName} (${bundle.target.branch})`,
          contextLine: `${bundle.target.diffMode} diff vs ${bundle.target.baseRef}`,
          drafts: bundle.drafts,
        })
      : buildFixPrompt({
          title: `${bundle.pr.owner}/${bundle.pr.repo}#${bundle.pr.number} — ${bundle.pr.title}`,
          contextLine: `${bundle.pr.headRef} -> ${bundle.pr.baseRef}`,
          drafts: bundle.drafts,
          threads: includedThreads,
        });
    if (!prompt) {
      showToast('No enabled findings or open GitHub threads to copy');
      return;
    }
    try {
      await navigator.clipboard.writeText(prompt);
      const counts = countFixPromptItems(bundle.drafts, includedThreads);
      const label =
        counts.enabledDraftCount > 0 && counts.unresolvedThreadCount > 0
          ? `${counts.enabledDraftCount} finding${counts.enabledDraftCount === 1 ? '' : 's'} + ${counts.unresolvedThreadCount} GH thread${counts.unresolvedThreadCount === 1 ? '' : 's'}`
          : counts.unresolvedThreadCount > 0
            ? `${counts.unresolvedThreadCount} GH thread${counts.unresolvedThreadCount === 1 ? '' : 's'}`
            : `${counts.enabledDraftCount} finding${counts.enabledDraftCount === 1 ? '' : 's'}`;
      showToast(`Copied Fix Prompt (${label})`);
    } catch {
      showToast('Failed to copy Fix Prompt to clipboard');
    }
  }, [bundle, includeThreadsInFixPrompt, showToast]);

  const handleCopyReport = useCallback(async (): Promise<boolean> => {
    if (!bundle) return false;
    const session = reportSession ?? activeSession;
    const v =
      crossCheckResult?.combinedVerdict ??
      session?.verdict ??
      bundle.localState?.latestVerdict;
    const r =
      crossCheckResult?.combinedRisk ??
      session?.risk ??
      bundle.localState?.latestRisk;
    const summary = session?.summary ?? bundle.localState?.latestSummary ?? '';
    const title = isLocalBundle(bundle)
      ? `${bundle.target.repoName} (${bundle.target.branch})`
      : `${bundle.pr.owner}/${bundle.pr.repo}#${bundle.pr.number} — ${bundle.pr.title}`;
    const parts = [`# ${title}`];
    if (v || r) {
      parts.push(
        [v ? `**Verdict:** ${v}` : '', r ? `**Risk:** ${r}` : '']
          .filter(Boolean)
          .join(' · '),
      );
    }
    if (summary) parts.push(summary);
    if (session?.walkthroughMarkdown?.trim()) {
      parts.push(session.walkthroughMarkdown.trim());
    }
    const text = parts.join('\n\n').trim();
    if (!text) {
      showToast('No report content to copy yet');
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied review report Markdown');
      return true;
    } catch {
      showToast('Failed to copy report to clipboard');
      return false;
    }
  }, [bundle, reportSession, activeSession, crossCheckResult, showToast]);

  const buildCurrentHtmlReport = useCallback(async () => {
    if (!bundle) return null;
    const session = reportSession ?? activeSession;
    const v =
      crossCheckResult?.combinedVerdict ??
      session?.verdict ??
      bundle.localState?.latestVerdict ??
      null;
    const r =
      crossCheckResult?.combinedRisk ??
      session?.risk ??
      bundle.localState?.latestRisk ??
      null;
    const summary = session?.summary ?? bundle.localState?.latestSummary ?? null;
    const isLocal = isLocalBundle(bundle);
    const html = await buildInteractiveHtmlReport({
      targetKind: isLocal ? 'local' : 'pr',
      title: isLocal
        ? `${bundle.target.repoName} (${bundle.target.branch})`
        : `${bundle.pr.owner}/${bundle.pr.repo}#${bundle.pr.number} — ${bundle.pr.title}`,
      subtitle: isLocal ? bundle.target.diffMode : undefined,
      url: isLocal ? undefined : bundle.pr.url,
      author: isLocal ? undefined : bundle.pr.author.login,
      baseRef: isLocal ? bundle.target.baseRef : bundle.pr.baseRef,
      headRef: isLocal ? bundle.target.branch : bundle.pr.headRef,
      headSha: isLocal ? bundle.target.snapshotId : bundle.pr.headSha,
      additions: isLocal ? bundle.target.additions : bundle.pr.additions,
      deletions: isLocal ? bundle.target.deletions : bundle.pr.deletions,
      changedFiles: isLocal ? bundle.target.changedFiles : bundle.pr.changedFiles,
      verdict: v,
      risk: r,
      summary,
      walkthroughMarkdown: session?.walkthroughMarkdown ?? '',
      drafts: bundle.drafts,
      diffFiles: bundle.diff.files,
      linkedIssues: isLocal ? undefined : bundle.pr.linkedIssues,
      contextSources: session?.contextSources,
      crossCheckResult,
      harnessId: session?.harnessId,
      model: session?.model,
      theme: resolvedTheme,
    });
    const filename = isLocal
      ? buildHtmlReportFilename({
          targetKind: 'local',
          repoName: bundle.target.repoName,
          branch: bundle.target.branch,
          headSha: bundle.target.snapshotId,
        })
      : buildHtmlReportFilename({
          targetKind: 'pr',
          owner: bundle.pr.owner,
          repo: bundle.pr.repo,
          number: bundle.pr.number,
          headSha: bundle.pr.headSha,
        });
    return { html, filename };
  }, [bundle, reportSession, activeSession, crossCheckResult, resolvedTheme]);

  const handleOpenHtmlReport = useCallback(async () => {
    if (!bundle) return;
    const popup =
      typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (popup) {
      try {
        popup.opener = null;
      } catch {
        // Ignore restricted opener assignment
      }
    }
    try {
      const built = await buildCurrentHtmlReport();
      if (!built) {
        popup?.close();
        return;
      }
      if (popup && popup.closed) {
        return;
      }
      const opened = openHtmlReportInNewTab(built.html, popup);
      if (!opened) {
        downloadHtmlReport(built.html, built.filename);
        showToast('Popup blocked — downloaded HTML report instead');
      } else {
        showToast('Opened interactive HTML report');
      }
    } catch (err) {
      popup?.close();
      showToast(err instanceof Error ? err.message : 'Failed to build HTML report');
    }
  }, [bundle, buildCurrentHtmlReport, showToast]);

  const handleDownloadHtmlReport = useCallback(async () => {
    try {
      const built = await buildCurrentHtmlReport();
      if (!built) return;
      downloadHtmlReport(built.html, built.filename);
      showToast(`Downloaded ${built.filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to export HTML report');
    }
  }, [buildCurrentHtmlReport, showToast]);

  const handleJumpToDraftFromReport = useCallback((draft: DraftComment) => {
    setDiffJumpTarget({
      draftId: draft.id,
      file: draft.file,
      line: draft.line,
      side: draft.side,
      seq: Date.now() + Math.random(),
    });
    setActiveTab('files');
  }, []);

  const formatModelLabel = useCallback(
    (harnessId: string | null | undefined, modelId: string | null | undefined): string | null => {
      if (!modelId) return null;
      if (!harnessId) return modelId;
      return (
        modelsByHarness[harnessId]?.find((m) => m.id === modelId)?.label ??
        modelId
      );
    },
    [modelsByHarness],
  );
  const runningHarnessId = currentJob?.harnessId ?? null;
  const runningModelLabel = formatModelLabel(
    runningHarnessId,
    currentJob?.model ?? null,
  );
  const reportSessionModelLabel = formatModelLabel(
    reportSession?.harnessId ?? null,
    reportSession?.model ?? null,
  );

  const drafts = bundle?.drafts ?? [];
  const enabledDraftCount = drafts.filter((d) => d.enabled).length;
  const capabilities: ReviewCapabilities =
    bundle?.capabilities ?? DEFAULT_PR_CAPABILITIES;
  const showEngineBadges =
    Boolean(crossCheckResult) ||
    drafts.some((d) => d.source === 'consensus' || d.harnessIds.length > 1);
  const verdict =
    crossCheckResult?.combinedVerdict ??
    reportSession?.verdict ??
    activeSession?.verdict ??
    bundle?.localState?.latestVerdict ??
    null;

  return {
    themePreference,
    setThemePreference,
    resolvedTheme,
    health,
    sseState,
    harnesses,
    inbox,
    localTargets,
    localTargetsLoading,
    localRefsByWorkspace,
    localRefsLoading,
    ensureLocalRefsLoaded,
    inboxScope,
    setInboxScope,
    watchedRepos,
    inboxLoading,
    inboxLimit,
    inboxTruncated,
    handleLoadMoreInbox,
    batchRunning,
    batchProgress,
    jobStatusByPrId,
    currentJobError,
    selectedRef,
    setSelectedRef,
    bundle,
    bundleLoading,
    sidebarOpen,
    setSidebarOpen,
    focusDiff,
    setFocusDiff,
    showShortcuts,
    setShowShortcuts,
    activeTab: effectiveActiveTab,
    switchTab,
    filesTabVisitSeq,
    diffQuotes,
    handleAddDiffQuote,
    handleUpdateQuoteQuestion,
    handleRemoveQuote,
    handleClearQuotes,
    diffJumpTarget,
    selectedHarnessId,
    setSelectedHarnessId,
    handleSelectHarnessId,
    savedDefaultHarness,
    savedDefaultModels,
    handleSaveConfigDefaults,
    runningHarnessId,
    runningModelLabel,
    reportSessionModelLabel,
    threadHarnessId,
    activeSessionHarnessKind,
    selectedModel,
    handleSelectModel,
    toolbarSelectedModel,
    handleSelectToolbarModel,
    toolbarModels: modelsByHarness[activeToolbarHarnessId] ?? [],
    toolbarModelsLoading: Boolean(
      modelsLoadingByHarness[activeToolbarHarnessId],
    ),
    toolbarModelsError: modelsErrorByHarness[activeToolbarHarnessId] ?? null,
    refreshToolbarModels,
    selectedHarnessModels: modelsByHarness[selectedHarnessId] ?? [],
    selectedHarnessModelsLoading: Boolean(
      modelsLoadingByHarness[selectedHarnessId],
    ),
    selectedHarnessModelsError: modelsErrorByHarness[selectedHarnessId] ?? null,
    ensureHarnessModelsLoaded,
    refreshSelectedModels,
    isReviewRunning,
    isChatRunning,
    pendingChatQuestion,
    pendingChatAnswer,
    crossCheckRunning,
    crossCheckProgress,
    crossCheckMessages,
    crossCheckResult,
    streamingText,
    liveActivity,
    combinedTraceItems,
    activeSession,
    reportSession,
    activeMessages,
    conversationTurnCount,
    hasConversation,
    drafts,
    enabledDraftCount,
    unresolvedThreadCount,
    includeThreadsInFixPrompt,
    setIncludeThreadsInFixPrompt,
    reviewFocus,
    handleChangeReviewFocus,
    showReviewSkillsModal,
    setShowReviewSkillsModal,
    skillsConfig,
    skillsLoading,
    loadSkillsConfig,
    handleUpdateSkillsConfig,
    handleSaveRepoReviewSkill,
    repoReviewSkills,
    globalDefaultReviewSkill,
    savedRepoReviewSkill,
    activeRepoLabel,
    localRepoNamesByKey,
    defaultSkillLabel,
    activeReviewSkill,
    handleChangeReviewSkill,
    activeSkills,
    ensureTargetSkillsLoaded,
    handleRefreshTargetSkills,
    capabilities,
    showEngineBadges,
    verdict,
    publishMode,
    setPublishMode,
    showPrecisionStats,
    setShowPrecisionStats,
    toast,
    chatInputRef,
    visibleNavTargetsRef,
    orderedPrsRef,
    loadInbox,
    loadLocalTargets,
    handleToggleStar,
    handleToggleLocalStar,
    handleSendChat,
    handleCancelActive,
    handleRunReview,
    handleVerifyFixes,
    handleRetryWithHarness,
    handleRunCrossCheck,
    handleOpenPrRef,
    handleAddLocalRepo,
    handleRemoveLocalRepo,
    handleChangeLocalDiffMode,
    handleChangeLocalBaseRef,
    handleRefreshLocalTarget,
    handleCopyFixPrompt,
    handleCopyReport,
    handleOpenHtmlReport,
    handleDownloadHtmlReport,
    handleAddWatchedRepo,
    handleRemoveWatchedRepo,
    handleBatchReviewTopN,
    handleCreateDraft,
    handleUpdateDraft,
    handleDeleteDraft,
    handleRefreshCurrentPr,
    handleConfirmPending,
    handleConfirmPublish,
    handleJumpToDraftFromReport,
  };
}
