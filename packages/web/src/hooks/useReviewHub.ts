import type {
  CommentSeverity,
  CommentSide,
  CrossCheckResult,
  DraftComment,
  HarnessInfo,
  HarnessModelOption,
  InboxScope,
} from '@review-hub/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffJumpTarget } from '../components/DiffViewer.js';
import type { StageTab } from '../components/HarnessToolbar.js';
import type { ThemePreference } from '../components/SettingsMenu.js';
import {
  addWatchedRepo,
  cancelJob,
  cancelSession,
  createHumanDraft,
  deleteDraft,
  fetchHarnessModels,
  fetchHealth,
  fetchInbox,
  fetchPullRequestBundle,
  HealthResponse,
  InboxPullRequest,
  publishReview,
  PullRequestBundleResponse,
  removeWatchedRepo,
  resolvePrRef,
  savePendingReview,
  sendPrChat,
  sendSessionFollowUp,
  setPrStarred,
  subscribeEvents,
  triggerBatchReview,
  triggerCrossCheck,
  triggerPrReview,
  triggerVerifyFixes,
  updateDraft,
} from '../lib/api.js';
import {
  deriveConversationState,
  LiveActivityItem,
} from '../lib/conversation.js';
import {
  addOrReplaceQuote,
  DiffQuote,
  DiffQuoteInput,
} from '../lib/diff-quotes.js';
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

export interface SelectedPrRef {
  owner: string;
  repo: string;
  number: number;
  prId: string;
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
  const [batchRunning, setBatchRunning] = useState(false);

  const [selectedRef, setSelectedRef] = useState<SelectedPrRef | null>(null);
  const [bundle, setBundle] = useState<PullRequestBundleResponse | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [focusDiff, setFocusDiff] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [activeTab, setActiveTab] = useState<StageTab>('report');
  const [filesTabVisitSeq, setFilesTabVisitSeq] = useState(0);
  const [diffQuotes, setDiffQuotes] = useState<DiffQuote[]>([]);
  const [diffJumpTarget, setDiffJumpTarget] = useState<DiffJumpTarget | null>(null);

  const [selectedHarnessId, setSelectedHarnessId] = useState('agy');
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
  const [runningSessionId, setRunningSessionId] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [isReviewRunning, setIsReviewRunning] = useState(false);
  const [isChatRunning, setIsChatRunning] = useState(false);
  const [pendingChatQuestion, setPendingChatQuestion] = useState<string | null>(null);
  const [pendingChatAnswer, setPendingChatAnswer] = useState<string | null>(null);
  const [crossCheckRunning, setCrossCheckRunning] = useState(false);
  const [crossCheckProgress, setCrossCheckProgress] = useState<
    Record<string, 'started' | 'completed' | 'failed'>
  >({});
  const [crossCheckResult, setCrossCheckResult] = useState<CrossCheckResult | null>(
    null,
  );
  const [streamingText, setStreamingText] = useState('');
  const [liveActivity, setLiveActivity] = useState<LiveActivityItem[]>([]);

  const [publishMode, setPublishMode] = useState<'pending' | 'publish' | null>(null);
  const [showPrecisionStats, setShowPrecisionStats] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const selectedRefCurrent = useRef(selectedRef);
  selectedRefCurrent.current = selectedRef;
  const runningSessionIdRef = useRef(runningSessionId);
  runningSessionIdRef.current = runningSessionId;
  const runningJobIdRef = useRef(runningJobId);
  runningJobIdRef.current = runningJobId;
  const crossCheckRunningRef = useRef(crossCheckRunning);
  crossCheckRunningRef.current = crossCheckRunning;
  const isChatRunningRef = useRef(isChatRunning);
  isChatRunningRef.current = isChatRunning;
  const streamingTextRef = useRef(streamingText);
  streamingTextRef.current = streamingText;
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

  const loadInbox = useCallback(
    async (scopeOverride?: InboxScope) => {
      const reqId = ++inboxRequestIdRef.current;
      const effectiveScope = scopeOverride ?? inboxScope;
      setInboxLoading(true);
      try {
        const res = await fetchInbox(30, effectiveScope);
        if (inboxRequestIdRef.current !== reqId) return;
        setInbox(res.prs);
        if (Array.isArray(res.watchedRepos)) {
          setWatchedRepos(res.watchedRepos);
        }
        if (!selectedRefCurrent.current && res.prs[0]) {
          const first = res.prs[0];
          setSelectedRef({
            owner: first.owner,
            repo: first.repo,
            number: first.number,
            prId: first.id,
          });
        }
      } catch (err) {
        if (inboxRequestIdRef.current === reqId) {
          showToast(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (inboxRequestIdRef.current === reqId) {
          setInboxLoading(false);
        }
      }
    },
    [inboxScope, showToast],
  );

  const loadBundle = useCallback(
    async (owner: string, repo: string, number: number) => {
      const reqId = ++bundleRequestIdRef.current;
      setBundleLoading(true);
      try {
        const data = await fetchPullRequestBundle(owner, repo, number);
        if (bundleRequestIdRef.current === reqId) {
          setBundle(data);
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

  useEffect(() => {
    try {
      localStorage.setItem(
        'rh-harness-models',
        JSON.stringify(selectedModelByHarness),
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedModelByHarness]);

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
        const firstAvail =
          h.harnesses.find((x) => x.id === h.config.defaultHarness && x.available) ??
          h.harnesses.find((x) => x.available);
        if (firstAvail) {
          setSelectedHarnessId(firstAvail.id);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [showToast]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  useEffect(() => {
    setIsReviewRunning(false);
    setIsChatRunning(false);
    isChatRunningRef.current = false;
    setPendingChatQuestion(null);
    setPendingChatAnswer(null);
    setCrossCheckRunning(false);
    setCrossCheckProgress({});
    setCrossCheckResult(null);
    setRunningSessionId(null);
    setRunningJobId(null);
    setStreamingText('');
    streamingTextRef.current = '';
    setLiveActivity([]);
    setDiffJumpTarget(null);
    if (!selectedRef) return;
    void loadBundle(selectedRef.owner, selectedRef.repo, selectedRef.number);
  }, [selectedRef, loadBundle]);

  useEffect(() => {
    return subscribeEvents(
      (ev) => {
        const curPr = selectedRefCurrent.current;
        const curSid = runningSessionIdRef.current;

        if (ev.type === 'session_started') {
          if (curPr && ev.prId === curPr.prId && !crossCheckRunningRef.current) {
            runningSessionIdRef.current = ev.sessionId;
            setRunningSessionId(ev.sessionId);
            if (!isChatRunningRef.current) {
              setIsReviewRunning(true);
            }
            setStreamingText('');
            streamingTextRef.current = '';
            setLiveActivity([]);
          }
        } else if (ev.type === 'text_delta') {
          if (curSid && ev.sessionId === curSid) {
            streamingTextRef.current += ev.delta;
            setStreamingText(streamingTextRef.current);
          }
        } else if (ev.type === 'tool_call') {
          if (curSid && ev.sessionId === curSid) {
            setLiveActivity((prev) => [
              ...prev.slice(-80),
              {
                id: `${Date.now()}-${Math.random()}`,
                kind: 'tool',
                label: ev.toolName,
                detail: ev.inputSummary,
              },
            ]);
          }
        } else if (ev.type === 'permission_request') {
          if (curSid && ev.sessionId === curSid) {
            setLiveActivity((prev) => [
              ...prev.slice(-80),
              {
                id: `${Date.now()}-${Math.random()}`,
                kind: 'perm',
                label: `${ev.granted ? 'ALLOW' : 'DENY'} ${ev.toolName}`,
                granted: ev.granted,
                detail: ev.reason,
              },
            ]);
          }
        } else if (ev.type === 'session_completed') {
          const isMatchingSession =
            !crossCheckRunningRef.current &&
            (ev.session.id === curSid || (curPr && ev.session.prId === curPr.prId));
          const wasChat = isChatRunningRef.current;
          const finishedText = stripActionPlanFence(streamingTextRef.current);
          if (isMatchingSession) {
            setIsReviewRunning(false);
            setIsChatRunning(false);
            isChatRunningRef.current = false;
            setRunningSessionId(null);
            setRunningJobId(null);
            setStreamingText('');
            streamingTextRef.current = '';
          }
          if (!crossCheckRunningRef.current && curPr && ev.session.prId === curPr.prId) {
            setBundle((prev) => {
              if (!prev || prev.pr.id !== ev.session.prId) return prev;
              const remaining = prev.sessions.filter((s) => s.id !== ev.session.id);
              return { ...prev, sessions: [ev.session, ...remaining] };
            });
            const fallbackAnswer = finishedText || ev.session.summary?.trim() || '';
            if (isMatchingSession && wasChat && fallbackAnswer) {
              setPendingChatAnswer(fallbackAnswer);
            } else {
              setPendingChatQuestion(null);
              setPendingChatAnswer(null);
            }
            const completedPrId = curPr.prId;
            void loadBundle(curPr.owner, curPr.repo, curPr.number).finally(() => {
              if (
                selectedRefCurrent.current?.prId === completedPrId &&
                !isChatRunningRef.current
              ) {
                setPendingChatQuestion(null);
                setPendingChatAnswer(null);
              }
            });
          } else if (isMatchingSession) {
            setPendingChatQuestion(null);
            setPendingChatAnswer(null);
          }
          if (!crossCheckRunningRef.current) {
            void loadInbox();
          }
        } else if (ev.type === 'crosscheck_progress') {
          if (curPr && ev.prId === curPr.prId) {
            setCrossCheckProgress((prev) => ({
              ...prev,
              [ev.harnessId]: ev.status,
            }));
          }
        } else if (ev.type === 'crosscheck_completed') {
          if (curPr && ev.prId === curPr.prId) {
            setCrossCheckRunning(false);
            setRunningJobId(null);
            setCrossCheckResult(ev.result);
            void loadBundle(curPr.owner, curPr.repo, curPr.number);
            showToast(
              `Cross-check finished: ${ev.result.consensusFindings.length} consensus finding(s)`,
            );
          }
          void loadInbox();
        } else if (ev.type === 'session_error') {
          if (!crossCheckRunningRef.current && (!curSid || ev.sessionId === curSid)) {
            setIsReviewRunning(false);
            setIsChatRunning(false);
            isChatRunningRef.current = false;
            setPendingChatQuestion(null);
            setPendingChatAnswer(null);
            setStreamingText('');
            streamingTextRef.current = '';
            setRunningSessionId(null);
            setRunningJobId(null);
            showToast(ev.error);
          }
        } else if (ev.type === 'job_failed') {
          if (
            ev.jobId === runningJobIdRef.current ||
            (curPr && ev.prId === curPr.prId)
          ) {
            setIsReviewRunning(false);
            setIsChatRunning(false);
            isChatRunningRef.current = false;
            setPendingChatQuestion(null);
            setPendingChatAnswer(null);
            setStreamingText('');
            streamingTextRef.current = '';
            setCrossCheckRunning(false);
            setRunningSessionId(null);
            setRunningJobId(null);
            showToast(ev.error);
          }
        }
      },
      (connected) => setSseState(connected ? 'connected' : 'disconnected'),
    );
  }, [loadBundle, loadInbox, showToast]);

  const handleToggleStar = useCallback(
    async (pr: InboxPullRequest, starred: boolean) => {
      try {
        const res = await setPrStarred(pr.owner, pr.repo, pr.number, starred);
        setInbox((prev) =>
          prev.map((item) =>
            item.id === pr.id ? { ...item, localState: res.localState } : item,
          ),
        );
        if (bundle && bundle.pr.id === pr.id) {
          setBundle({ ...bundle, localState: res.localState });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [bundle, showToast],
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
      deriveConversationState({
        session: activeSession,
        messages: activeMessages,
        isChatRunning,
        pendingQuestion: pendingChatQuestion,
        pendingAnswer: pendingChatAnswer,
      }),
    [
      activeSession,
      activeMessages,
      isChatRunning,
      pendingChatQuestion,
      pendingChatAnswer,
    ],
  );
  const conversationMessageCount = conversationState.displayCount;
  const hasConversation = conversationState.hasContent;

  useEffect(() => {
    if (activeTab === 'conversation' && !bundleLoading && !hasConversation) {
      setActiveTab('report');
    }
  }, [activeTab, bundleLoading, hasConversation]);

  const effectiveActiveTab: StageTab =
    activeTab === 'conversation' && !hasConversation ? 'report' : activeTab;

  const handleSendChat = useCallback(
    async (q: string) => {
      if (!selectedRef) return;
      switchTab('conversation');
      setIsChatRunning(true);
      isChatRunningRef.current = true;
      setPendingChatQuestion(q);
      setPendingChatAnswer(null);
      setStreamingText('');
      streamingTextRef.current = '';
      setLiveActivity([]);
      try {
        if (activeSession?.externalSessionId) {
          setRunningSessionId(activeSession.id);
          runningSessionIdRef.current = activeSession.id;
          const started = await sendSessionFollowUp(activeSession.id, {
            question: q,
            model: selectedModelByHarness[activeSession.harnessId] || undefined,
          });
          setRunningJobId(started.jobId);
        } else {
          const started = await sendPrChat(
            selectedRef.owner,
            selectedRef.repo,
            selectedRef.number,
            {
              question: q,
              harnessId: selectedHarnessId,
              model: selectedModel || undefined,
            },
          );
          setRunningJobId(started.jobId);
        }
      } catch (err) {
        setIsChatRunning(false);
        isChatRunningRef.current = false;
        setPendingChatQuestion(null);
        setPendingChatAnswer(null);
        setRunningJobId(null);
        setRunningSessionId(null);
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [
      selectedRef,
      activeSession,
      selectedHarnessId,
      selectedModel,
      selectedModelByHarness,
      switchTab,
      showToast,
    ],
  );

  const handleCancelActive = useCallback(async () => {
    try {
      if (runningJobId) {
        await cancelJob(runningJobId);
      } else if (runningSessionId) {
        await cancelSession(runningSessionId);
      }
    } finally {
      setIsReviewRunning(false);
      setIsChatRunning(false);
      isChatRunningRef.current = false;
      setPendingChatQuestion(null);
      setPendingChatAnswer(null);
      setStreamingText('');
      streamingTextRef.current = '';
      setCrossCheckRunning(false);
      setCrossCheckProgress({});
      setRunningJobId(null);
      setRunningSessionId(null);
    }
  }, [runningJobId, runningSessionId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPublishMode(null);
        setShowShortcuts(false);
        setShowPrecisionStats(false);
        return;
      }
      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === 'j' || e.key === 'k') {
        if (inbox.length === 0) return;
        e.preventDefault();
        const idx = inbox.findIndex((p) => p.id === selectedRef?.prId);
        const nextIdx =
          e.key === 'j'
            ? Math.min(inbox.length - 1, Math.max(0, idx + 1))
            : Math.max(0, idx <= 0 ? 0 : idx - 1);
        const nextPr = inbox[nextIdx];
        if (nextPr) {
          setSelectedRef({
            owner: nextPr.owner,
            repo: nextPr.repo,
            number: nextPr.number,
            prId: nextPr.id,
          });
        }
      } else if (e.key === 's' && selectedRef) {
        const cur = inbox.find((p) => p.id === selectedRef.prId);
        if (cur) {
          e.preventDefault();
          void handleToggleStar(cur, !(cur.localState?.starred ?? false));
        }
      } else if (e.key === 'd') {
        e.preventDefault();
        setFocusDiff((prev) => {
          const next = !prev;
          if (next) {
            switchTab('files');
          }
          return next;
        });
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
  }, [inbox, selectedRef, hasConversation, handleToggleStar, switchTab]);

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
  }, [reportSession, isReviewRunning, isChatRunning, runningSessionId, liveActivity]);

  const handleRunReview = useCallback(async () => {
    if (!selectedRef) return;
    switchTab('report');
    setIsReviewRunning(true);
    setPendingChatAnswer(null);
    setCrossCheckResult(null);
    setCrossCheckProgress({});
    setStreamingText('');
    streamingTextRef.current = '';
    setLiveActivity([]);
    try {
      const started = await triggerPrReview(
        selectedRef.owner,
        selectedRef.repo,
        selectedRef.number,
        {
          harnessId: selectedHarnessId,
          model: selectedModel || undefined,
        },
      );
      setRunningJobId(started.jobId);
    } catch (err) {
      setIsReviewRunning(false);
      setRunningJobId(null);
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [selectedRef, selectedHarnessId, selectedModel, switchTab, showToast]);

  const handleVerifyFixes = useCallback(async () => {
    if (!selectedRef) return;
    switchTab('report');
    setIsReviewRunning(true);
    setPendingChatAnswer(null);
    setCrossCheckResult(null);
    setCrossCheckProgress({});
    setStreamingText('');
    streamingTextRef.current = '';
    setLiveActivity([]);
    try {
      const started = await triggerVerifyFixes(
        selectedRef.owner,
        selectedRef.repo,
        selectedRef.number,
        {
          harnessId: selectedHarnessId,
          model: selectedModel || undefined,
        },
      );
      setRunningJobId(started.jobId);
      showToast(
        started.fromSha && started.headSha
          ? `Verifying fixes since ${started.fromSha.slice(0, 7)} → ${started.headSha.slice(0, 7)}`
          : 'Started incremental fix verification',
      );
    } catch (err) {
      setIsReviewRunning(false);
      setRunningJobId(null);
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [selectedRef, selectedHarnessId, selectedModel, switchTab, showToast]);

  const handleRunCrossCheck = useCallback(
    async (harnessIds: string[]) => {
      if (!selectedRef) return;
      switchTab('report');
      setCrossCheckRunning(true);
      setCrossCheckResult(null);
      setCrossCheckProgress(
        Object.fromEntries(harnessIds.map((id) => [id, 'started'])),
      );
      try {
        const perHarnessModels: Record<string, string> = {};
        for (const id of harnessIds) {
          const m = selectedModelByHarness[id]?.trim();
          if (m) {
            perHarnessModels[id] = m;
          }
        }
        const started = await triggerCrossCheck(
          selectedRef.owner,
          selectedRef.repo,
          selectedRef.number,
          {
            harnessIds,
            ...(Object.keys(perHarnessModels).length > 0
              ? { models: perHarnessModels }
              : {}),
          },
        );
        setRunningJobId(started.jobId);
        showToast(`Started Cross-Check: ${harnessIds.join(' + ')}`);
      } catch (err) {
        setCrossCheckRunning(false);
        setCrossCheckProgress({});
        setRunningJobId(null);
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [selectedRef, selectedModelByHarness, switchTab, showToast],
  );

  const handleOpenPrRef = useCallback(async (ref: string) => {
    const resolved = await resolvePrRef(ref);
    setSelectedRef({
      owner: resolved.owner,
      repo: resolved.repo,
      number: resolved.number,
      prId: resolved.pr.id,
    });
    setInbox((prev) => {
      if (prev.some((p) => p.id === resolved.pr.id)) return prev;
      return [{ ...resolved.pr, localState: null, activeDraftCount: 0 }, ...prev];
    });
  }, []);

  const handleAddWatchedRepo = useCallback(
    async (ref: string) => {
      const res = await addWatchedRepo(ref);
      setWatchedRepos(res.watchedRepos);
      showToast(`Watching ${res.added}`);
      if (inboxScope !== 'all') {
        setInboxScope('all');
      } else {
        await loadInbox('all');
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
      setBatchRunning(true);
      try {
        await triggerBatchReview({
          prs: prsToReview.map((p) => ({
            owner: p.owner,
            repo: p.repo,
            number: p.number,
          })),
          harnessId: selectedHarnessId,
          model: selectedModel || undefined,
        });
        showToast(`Started batch review on ${prsToReview.length} PR(s)`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      } finally {
        setBatchRunning(false);
      }
    },
    [selectedHarnessId, selectedModel, showToast],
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
      const { draft } = await createHumanDraft(
        selectedRef.owner,
        selectedRef.repo,
        selectedRef.number,
        input,
      );
      setBundle((prev) =>
        prev ? { ...prev, drafts: [...prev.drafts, draft] } : prev,
      );
    },
    [selectedRef],
  );

  const handleUpdateDraft = useCallback(
    async (
      draftId: string,
      patch: Partial<Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>>,
    ) => {
      const { draft } = await updateDraft(draftId, patch);
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              drafts: prev.drafts.map((d) => (d.id === draft.id ? draft : d)),
            }
          : prev,
      );
    },
    [],
  );

  const handleDeleteDraft = useCallback(async (draftId: string) => {
    await deleteDraft(draftId);
    setBundle((prev) =>
      prev
        ? { ...prev, drafts: prev.drafts.filter((d) => d.id !== draftId) }
        : prev,
    );
  }, []);

  const handleConfirmPending = useCallback(
    async (body: string, draftIds?: string[]) => {
      if (!bundle) return;
      const { result } = await savePendingReview(
        bundle.pr.owner,
        bundle.pr.repo,
        bundle.pr.number,
        { body, draftIds },
      );
      showToast(
        `Saved GitHub PENDING review (${result.publishedCommentCount} comment(s))`,
      );
    },
    [bundle, showToast],
  );

  const handleConfirmPublish = useCallback(
    async (input: {
      action: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
      body: string;
      draftIds?: string[];
      resolveThreadIds: string[];
    }) => {
      if (!bundle) return;
      const { result, drafts: nextDrafts } = await publishReview(
        bundle.pr.owner,
        bundle.pr.repo,
        bundle.pr.number,
        input,
      );
      setBundle((prev) => (prev ? { ...prev, drafts: nextDrafts } : prev));
      showToast(
        `Published GitHub review (${result.state}, ${result.publishedCommentCount} comment(s))`,
      );
      if (input.resolveThreadIds.length > 0) {
        void loadBundle(bundle.pr.owner, bundle.pr.repo, bundle.pr.number);
      }
      void loadInbox();
    },
    [bundle, loadBundle, loadInbox, showToast],
  );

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

  const drafts = bundle?.drafts ?? [];
  const enabledDraftCount = drafts.filter((d) => d.enabled).length;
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
    inboxScope,
    setInboxScope,
    watchedRepos,
    inboxLoading,
    batchRunning,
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
    selectedModel,
    handleSelectModel,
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
    crossCheckResult,
    streamingText,
    liveActivity,
    combinedTraceItems,
    activeSession,
    reportSession,
    activeMessages,
    conversationMessageCount,
    hasConversation,
    drafts,
    enabledDraftCount,
    showEngineBadges,
    verdict,
    publishMode,
    setPublishMode,
    showPrecisionStats,
    setShowPrecisionStats,
    toast,
    chatInputRef,
    loadInbox,
    handleToggleStar,
    handleSendChat,
    handleCancelActive,
    handleRunReview,
    handleVerifyFixes,
    handleRunCrossCheck,
    handleOpenPrRef,
    handleAddWatchedRepo,
    handleRemoveWatchedRepo,
    handleBatchReviewTopN,
    handleCreateDraft,
    handleUpdateDraft,
    handleDeleteDraft,
    handleConfirmPending,
    handleConfirmPublish,
    handleJumpToDraftFromReport,
  };
}
