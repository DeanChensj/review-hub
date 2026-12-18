import type {
  CommentSeverity,
  CommentSide,
  DraftComment,
  HarnessInfo,
} from '@review-hub/shared';
import {
  ExternalLink,
  Keyboard,
  Lock,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeftOpen,
  Send,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatPane, LiveActivityItem } from './components/ChatPane.js';
import { PublishModal } from './components/PublishModal.js';
import { ReviewInbox } from './components/ReviewInbox.js';
import { SplitView } from './components/SplitView.js';
import {
  cancelJob,
  cancelSession,
  createHumanDraft,
  deleteDraft,
  fetchHealth,
  fetchInbox,
  fetchPullRequestBundle,
  HealthResponse,
  InboxPullRequest,
  publishReview,
  PullRequestBundleResponse,
  resolvePrRef,
  savePendingReview,
  sendSessionFollowUp,
  setPrStarred,
  subscribeEvents,
  triggerBatchReview,
  triggerPrReview,
  updateDraft,
} from './lib/api.js';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('rh-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const [inbox, setInbox] = useState<InboxPullRequest[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);

  const [selectedRef, setSelectedRef] = useState<{
    owner: string;
    repo: string;
    number: number;
    prId: string;
  } | null>(null);
  const [bundle, setBundle] = useState<PullRequestBundleResponse | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [focusDiff, setFocusDiff] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [selectedHarnessId, setSelectedHarnessId] = useState('agy');
  const [modelInput, setModelInput] = useState('');
  const [runningSessionId, setRunningSessionId] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [isReviewRunning, setIsReviewRunning] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [liveActivity, setLiveActivity] = useState<LiveActivityItem[]>([]);

  const selectedRefCurrent = useRef(selectedRef);
  selectedRefCurrent.current = selectedRef;
  const runningSessionIdRef = useRef(runningSessionId);
  runningSessionIdRef.current = runningSessionId;
  const runningJobIdRef = useRef(runningJobId);
  runningJobIdRef.current = runningJobId;
  const bundleRequestIdRef = useRef(0);

  const [publishMode, setPublishMode] = useState<'pending' | 'publish' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('rh-theme', theme);
  }, [theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4000);
  }, []);

  const loadInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const res = await fetchInbox(30);
      setInbox(res.prs);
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
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setInboxLoading(false);
    }
  }, [showToast]);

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
    void loadInbox();
  }, [loadInbox, showToast]);

  useEffect(() => {
    setIsReviewRunning(false);
    setRunningSessionId(null);
    setRunningJobId(null);
    setStreamingText('');
    setLiveActivity([]);
    if (!selectedRef) return;
    void loadBundle(selectedRef.owner, selectedRef.repo, selectedRef.number);
  }, [selectedRef, loadBundle]);

  // Subscribe to SSE stream once on mount; filter events against current refs.
  useEffect(() => {
    return subscribeEvents(
      (ev) => {
        const curPr = selectedRefCurrent.current;
        const curSid = runningSessionIdRef.current;

        if (ev.type === 'session_started') {
          if (curPr && ev.prId === curPr.prId) {
            runningSessionIdRef.current = ev.sessionId;
            setRunningSessionId(ev.sessionId);
            setIsReviewRunning(true);
            setStreamingText('');
            setLiveActivity([]);
          }
        } else if (ev.type === 'text_delta') {
          if (curSid && ev.sessionId === curSid) {
            setStreamingText((prev) => prev + ev.delta);
          }
        } else if (ev.type === 'tool_call') {
          if (curSid && ev.sessionId === curSid) {
            setLiveActivity((prev) => [
              ...prev.slice(-60),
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
              ...prev.slice(-60),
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
          if (ev.session.id === curSid || (curPr && ev.session.prId === curPr.prId)) {
            setIsReviewRunning(false);
            setRunningSessionId(null);
            setRunningJobId(null);
            setStreamingText('');
          }
          if (curPr && ev.session.prId === curPr.prId) {
            void loadBundle(curPr.owner, curPr.repo, curPr.number);
          }
          void loadInbox();
        } else if (ev.type === 'session_error') {
          if (!curSid || ev.sessionId === curSid) {
            setIsReviewRunning(false);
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
            setRunningSessionId(null);
            setRunningJobId(null);
            showToast(ev.error);
          }
        }
      },
      (connected) => setSseConnected(connected),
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

  // Keyboard shortcuts: j/k PR nav, s star Deep Dive, d focus diff, Esc close modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPublishMode(null);
        setShowShortcuts(false);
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
        setFocusDiff((prev) => !prev);
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inbox, selectedRef, handleToggleStar]);

  const activeSession = bundle?.sessions[0] ?? null;
  const activeMessages = activeSession
    ? (bundle?.messagesBySession[activeSession.id] ?? [])
    : [];

  const harnesses: HarnessInfo[] = useMemo(
    () => health?.harnesses ?? [],
    [health],
  );

  const handleOpenPrRef = async (ref: string) => {
    const resolved = await resolvePrRef(ref);
    setSelectedRef({
      owner: resolved.owner,
      repo: resolved.repo,
      number: resolved.number,
      prId: resolved.pr.id,
    });
    setInbox((prev) => {
      if (prev.some((p) => p.id === resolved.pr.id)) return prev;
      return [
        { ...resolved.pr, localState: null, activeDraftCount: 0 },
        ...prev,
      ];
    });
  };

  const handleBatchReviewTopN = async (prsToReview: InboxPullRequest[]) => {
    setBatchRunning(true);
    try {
      await triggerBatchReview({
        prs: prsToReview.map((p) => ({
          owner: p.owner,
          repo: p.repo,
          number: p.number,
        })),
        harnessId: selectedHarnessId,
        model: modelInput.trim() || undefined,
      });
      showToast(`Started batch review on ${prsToReview.length} PR(s)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchRunning(false);
    }
  };

  const handleCreateDraft = async (input: {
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
  };

  const handleUpdateDraft = async (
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
  };

  const handleDeleteDraft = async (draftId: string) => {
    await deleteDraft(draftId);
    setBundle((prev) =>
      prev
        ? { ...prev, drafts: prev.drafts.filter((d) => d.id !== draftId) }
        : prev,
    );
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--rh-bg)] text-[var(--rh-text)]">
      {/* Top Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3">
        <div className="flex items-center gap-2.5">
          {!sidebarOpen && !focusDiff && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              title="Show Review Inbox"
              className="rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}
          <span className="text-sm font-bold tracking-tight">Review Hub</span>
          <span className="hidden rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-muted)] sm:inline">
            Private by Default
          </span>
          {health?.auth.authenticated && (
            <span className="text-xs text-[var(--rh-muted)]">
              @{health.auth.username}
            </span>
          )}
        </div>

        {bundle && (
          <div className="hidden min-w-0 items-center gap-2 md:flex">
            <span className="truncate font-mono text-xs text-[var(--rh-muted)]">
              {bundle.pr.owner}/{bundle.pr.repo}#{bundle.pr.number}
            </span>
            <span className="max-w-md truncate text-xs font-medium">
              {bundle.pr.title}
            </span>
            <a
              href={bundle.pr.url}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--rh-muted)] hover:text-[var(--rh-accent)]"
              title="Open on GitHub"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {bundle && (
            <>
              <button
                type="button"
                onClick={() => setPublishMode('pending')}
                className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-2.5 py-1 text-xs font-medium hover:border-[var(--rh-accent)]"
              >
                <Lock className="h-3 w-3 text-amber-500" />
                Save Pending
              </button>
              <button
                type="button"
                onClick={() => setPublishMode('publish')}
                className="inline-flex items-center gap-1 rounded bg-[var(--rh-accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
              >
                <Send className="h-3 w-3" />
                Publish
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setFocusDiff((f) => !f)}
            title="Toggle Diff Focus Mode (d)"
            className={`rounded p-1.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] ${
              focusDiff ? 'text-[var(--rh-accent)]' : ''
            }`}
          >
            {focusDiff ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowShortcuts((s) => !s)}
            title="Keyboard shortcuts (?)"
            className="rounded p-1.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]"
          >
            <Keyboard className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Toggle Day/Night theme"
            className="rounded p-1.5 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>

          <span
            title={sseConnected ? 'SSE live stream connected' : 'SSE reconnecting'}
            className="px-1"
          >
            {sseConnected ? (
              <Wifi className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-amber-500" />
            )}
          </span>
        </div>
      </header>

      {/* Main 3-Pane Cockpit */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && !focusDiff && (
          <ReviewInbox
            prs={inbox}
            selectedPrId={selectedRef?.prId ?? null}
            loading={inboxLoading}
            batchRunning={batchRunning}
            onSelectPr={(pr) =>
              setSelectedRef({
                owner: pr.owner,
                repo: pr.repo,
                number: pr.number,
                prId: pr.id,
              })
            }
            onRefresh={() => void loadInbox()}
            onToggleStar={(pr, starred) => void handleToggleStar(pr, starred)}
            onOpenPrRef={handleOpenPrRef}
            onBatchReviewTopN={handleBatchReviewTopN}
            onCollapse={() => setSidebarOpen(false)}
          />
        )}

        {bundle ? (
          <>
            <SplitView
              files={bundle.diff.files}
              drafts={bundle.drafts}
              threads={bundle.threads}
              hideFileTree={focusDiff}
              onCreateDraft={handleCreateDraft}
              onUpdateDraft={handleUpdateDraft}
              onDeleteDraft={handleDeleteDraft}
            />
            {!focusDiff && (
              <ChatPane
                theme={theme}
                harnesses={harnesses}
                selectedHarnessId={selectedHarnessId}
                onSelectHarnessId={setSelectedHarnessId}
                modelInput={modelInput}
                onChangeModelInput={setModelInput}
                session={activeSession}
                messages={activeMessages}
                localState={bundle.localState}
                isRunning={isReviewRunning}
                streamingText={streamingText}
                liveActivity={liveActivity}
                onRunReview={async () => {
                  if (!selectedRef) return;
                  setIsReviewRunning(true);
                  setStreamingText('');
                  setLiveActivity([]);
                  try {
                    const started = await triggerPrReview(
                      selectedRef.owner,
                      selectedRef.repo,
                      selectedRef.number,
                      {
                        harnessId: selectedHarnessId,
                        model: modelInput.trim() || undefined,
                      },
                    );
                    setRunningJobId(started.jobId);
                  } catch (err) {
                    setIsReviewRunning(false);
                    setRunningJobId(null);
                    showToast(err instanceof Error ? err.message : String(err));
                  }
                }}
                onCancelReview={async () => {
                  try {
                    if (runningJobId) {
                      await cancelJob(runningJobId);
                    } else if (runningSessionId) {
                      await cancelSession(runningSessionId);
                    }
                  } finally {
                    setIsReviewRunning(false);
                    setRunningJobId(null);
                    setRunningSessionId(null);
                  }
                }}
                onSendFollowUp={async (q) => {
                  if (!activeSession) return;
                  setIsReviewRunning(true);
                  setRunningSessionId(activeSession.id);
                  runningSessionIdRef.current = activeSession.id;
                  setStreamingText('');
                  try {
                    const started = await sendSessionFollowUp(activeSession.id, {
                      question: q,
                      model: modelInput.trim() || undefined,
                    });
                    setRunningJobId(started.jobId);
                  } catch (err) {
                    setIsReviewRunning(false);
                    setRunningJobId(null);
                    setRunningSessionId(null);
                    showToast(err instanceof Error ? err.message : String(err));
                  }
                }}
              />
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-[var(--rh-muted)]">
            {bundleLoading
              ? 'Loading pull request diff & threads...'
              : 'Select a PR from the Review Inbox or open a PR URL on the left.'}
          </div>
        )}
      </main>

      {publishMode && bundle && (
        <PublishModal
          mode={publishMode}
          prTitle={`${bundle.pr.owner}/${bundle.pr.repo}#${bundle.pr.number} — ${bundle.pr.title}`}
          drafts={bundle.drafts}
          threads={bundle.threads}
          defaultBody={activeSession?.summary ?? ''}
          onClose={() => setPublishMode(null)}
          onConfirmPending={async (body, draftIds) => {
            const { result } = await savePendingReview(
              bundle.pr.owner,
              bundle.pr.repo,
              bundle.pr.number,
              { body, draftIds },
            );
            showToast(
              `Saved GitHub PENDING review (${result.publishedCommentCount} comment(s))`,
            );
          }}
          onConfirmPublish={async (input) => {
            const { result, drafts } = await publishReview(
              bundle.pr.owner,
              bundle.pr.repo,
              bundle.pr.number,
              input,
            );
            setBundle((prev) => (prev ? { ...prev, drafts } : prev));
            showToast(
              `Published GitHub review (${result.state}, ${result.publishedCommentCount} comment(s))`,
            );
            void loadInbox();
          }}
        />
      )}

      {showShortcuts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowShortcuts(false)}
        >
          <div
            className="w-80 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-4 text-xs shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 font-semibold">Keyboard Shortcuts</div>
            <ul className="space-y-1.5 text-[var(--rh-muted)]">
              <li className="flex justify-between">
                <span>Next / Prev PR</span>
                <kbd className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono">j / k</kbd>
              </li>
              <li className="flex justify-between">
                <span>Star Deep Dive</span>
                <kbd className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono">s</kbd>
              </li>
              <li className="flex justify-between">
                <span>Focus Diff</span>
                <kbd className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono">d</kbd>
              </li>
              <li className="flex justify-between">
                <span>Save edit / Send chat</span>
                <kbd className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono">Cmd/Ctrl+Enter</kbd>
              </li>
              <li className="flex justify-between">
                <span>Close modal</span>
                <kbd className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono">Esc</kbd>
              </li>
            </ul>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-3 py-2 text-xs shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
export default App;
