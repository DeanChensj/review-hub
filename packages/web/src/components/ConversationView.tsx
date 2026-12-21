import { summarizeQuestionLabel, type ReviewSession, type SessionMessage } from '@review-hub/shared';
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Lock,
  MessageSquare,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildHarnessResumeInfo,
  deriveConversationState,
  derivePrConversationState,
  LiveActivityItem,
} from '../lib/conversation.js';
import { formatToolTraceEntry } from '../lib/tool-trace.js';
import { ConversationTurnRail } from './ConversationTurnRail.js';
import { RichMarkdown } from './RichMarkdown.js';

function formatSessionModeLabel(mode: ReviewSession['mode']): string {
  switch (mode) {
    case 'delta':
      return 'Delta verify';
    case 'crosscheck':
      return 'Cross-check';
    case 'chat':
      return 'Chat';
    default:
      return 'Full review';
  }
}

interface ConversationViewProps {
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  messages: SessionMessage[];
  sessions?: ReviewSession[];
  messagesBySession?: Record<string, SessionMessage[]>;
  isChatRunning: boolean;
  pendingQuestion?: string | null;
  pendingAnswer?: string | null;
  streamingText: string;
  liveActivity?: LiveActivityItem[];
  worktreePath?: string | null;
  harnessKind?: 'acp' | 'claude' | 'codex' | null;
  targetKind?: 'pr' | 'local';
}

type CopyKey = 'primary' | 'cmd' | 'sid' | 'wt';

export const ConversationView: React.FC<ConversationViewProps> = ({
  theme,
  session,
  messages,
  sessions,
  messagesBySession,
  isChatRunning,
  pendingQuestion = null,
  pendingAnswer = null,
  streamingText,
  liveActivity = [],
  worktreePath = null,
  harnessKind = null,
  targetKind = 'pr',
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<CopyKey | null>(null);

  const state = useMemo(
    () =>
      sessions && messagesBySession
        ? derivePrConversationState({
            activeSession: session,
            sessions,
            messagesBySession,
            isChatRunning,
            pendingQuestion,
            pendingAnswer,
          })
        : {
            ...deriveConversationState({
              session,
              messages,
              isChatRunning,
              pendingQuestion,
              pendingAnswer,
            }),
            continuationNotice: null,
          },
    [
      session,
      messages,
      sessions,
      messagesBySession,
      isChatRunning,
      pendingQuestion,
      pendingAnswer,
    ],
  );

  const resumeInfo = useMemo(
    () => buildHarnessResumeInfo({ session, worktreePath, harnessKind }),
    [session, worktreePath, harnessKind],
  );

  const latestActivity = useMemo(() => {
    if (liveActivity.length === 0) return null;
    const idx = liveActivity.length - 1;
    const item = liveActivity[idx];
    if (!item) return null;
    return formatToolTraceEntry(item, idx);
  }, [liveActivity]);

  const lastTurnAssistantContent = state.turns.at(-1)?.assistantContent ?? null;

  const railTurns = useMemo(
    () =>
      state.turns.map((turn) => ({
        id: turn.id,
        turnNumber: turn.turnNumber,
        label: turn.userContent
          ? summarizeQuestionLabel(turn.userContent, 64)
          : `Turn ${turn.turnNumber}`,
        isStreaming: turn.isStreaming,
      })),
    [state.turns],
  );

  useEffect(() => {
    setDetailsOpen(false);
    setCopiedKey(null);
    stickToBottomRef.current = true;
  }, [session?.id]);

  useEffect(() => {
    stickToBottomRef.current = true;
  }, [state.turnCount]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottomRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [state.hasContent]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const copyText = useCallback((text: string, key: CopyKey) => {
    const markCopied = () => {
      setCopiedKey(key);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1600);
    };

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (state.hasContent && scrollRef.current && stickToBottomRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [
    session?.id,
    state.hasContent,
    state.turnCount,
    lastTurnAssistantContent,
    isChatRunning,
    streamingText,
    liveActivity.length,
  ]);

  if (!state.hasContent) {
    return null;
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 overflow-y-auto bg-[var(--rh-bg)] ${
          railTurns.length >= 2 ? 'lg:pr-10' : ''
        }`}
      >
        <div className="mx-auto w-full max-w-[960px] space-y-4 px-4 py-6 @[1100px]:px-6">
        <div className="space-y-2.5 border-b border-[var(--rh-border)] pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <MessageSquare className="h-4 w-4 shrink-0 text-[var(--rh-accent)]" />
              <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                Conversation
              </h2>
              {state.turnCount > 0 && (
                <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--rh-muted)]">
                  {state.turnCount} {state.turnCount === 1 ? 'turn' : 'turns'}
                </span>
              )}
              {session && (
                <span
                  title={
                    session.externalSessionId
                      ? `Thread locked to ${session.harnessId} — cannot switch harness mid-thread`
                      : undefined
                  }
                  className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]"
                >
                  {session.externalSessionId && (
                    <Lock className="h-2.5 w-2.5 shrink-0" />
                  )}
                  <span>{session.harnessId}</span>
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden text-[11px] text-[var(--rh-muted)] sm:inline">
                {targetKind === 'local' ? 'Read-only repo' : 'Read-only worktree'}
              </span>

              {resumeInfo && (
                <div className="inline-flex items-center overflow-hidden rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)]">
                  <button
                    type="button"
                    onClick={() => copyText(resumeInfo.primaryText, 'primary')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap px-2 py-1 text-[11px] font-medium transition hover:bg-[var(--rh-surface-hover)] ${
                      copiedKey === 'primary'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--rh-text)]'
                    }`}
                  >
                    {copiedKey === 'primary' ? (
                      <Check className="h-3 w-3 shrink-0" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                    )}
                    <span>
                      {copiedKey === 'primary'
                        ? 'Copied'
                        : resumeInfo.primaryLabel}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Show session resume details"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((o) => !o)}
                    className="inline-flex items-center border-l border-[var(--rh-border)] px-1.5 py-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                  >
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 transition-transform ${
                        detailsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          </div>

          {detailsOpen && resumeInfo && (
            <div className="space-y-2.5 rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] p-3 text-xs">
              {resumeInfo.command ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--rh-muted)]">
                      Resume command
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(resumeInfo.command!, 'cmd')}
                      className={`inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-0.5 text-[11px] transition hover:bg-[var(--rh-surface-hover)] ${
                        copiedKey === 'cmd'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[var(--rh-text)]'
                      }`}
                    >
                      {copiedKey === 'cmd' ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                      )}
                      <span>{copiedKey === 'cmd' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="overflow-x-auto whitespace-nowrap rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--rh-text)]">
                    {resumeInfo.command}
                  </div>
                </div>
              ) : (
                resumeInfo.acpNote && (
                  <div className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rh-muted)]">
                    {resumeInfo.acpNote}
                  </div>
                )
              )}

              <div className="grid grid-cols-1 gap-2 border-t border-[var(--rh-border)] pt-2 sm:grid-cols-2">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] text-[var(--rh-muted)]">
                      Session ID
                    </div>
                    <div
                      title={resumeInfo.sessionId}
                      className="truncate font-mono text-[11px] text-[var(--rh-text)]"
                    >
                      {resumeInfo.sessionId}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(resumeInfo.sessionId, 'sid')}
                    className={`inline-flex shrink-0 items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] transition hover:bg-[var(--rh-surface-hover)] ${
                      copiedKey === 'sid'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--rh-text)]'
                    }`}
                  >
                    {copiedKey === 'sid' ? (
                      <Check className="h-3 w-3 shrink-0" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                    )}
                    <span>{copiedKey === 'sid' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                {resumeInfo.worktreePath && (
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10.5px] text-[var(--rh-muted)]">
                        Worktree path
                      </div>
                      <div
                        title={resumeInfo.worktreePath}
                        className="truncate font-mono text-[11px] text-[var(--rh-text)]"
                      >
                        {resumeInfo.worktreePath}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(resumeInfo.worktreePath!, 'wt')}
                      className={`inline-flex shrink-0 items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] transition hover:bg-[var(--rh-surface-hover)] ${
                        copiedKey === 'wt'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[var(--rh-text)]'
                      }`}
                    >
                      {copiedKey === 'wt' ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                      )}
                      <span>{copiedKey === 'wt' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5">
          {state.turns.map((turn) => (
            <section
              key={turn.id}
              data-turn-id={turn.id}
              aria-label={`Turn ${turn.turnNumber}`}
              className="scroll-mt-4 space-y-2"
            >
              {turn.sessionBreak && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[var(--rh-muted)]">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface)] px-2 py-0.5 font-medium text-[var(--rh-text-secondary)]">
                    <span>{formatSessionModeLabel(turn.sessionBreak.mode)}</span>
                    <span className="text-[var(--rh-border-strong)]">·</span>
                    <span className="font-mono text-[10.5px] text-[var(--rh-muted)]">
                      {turn.sessionBreak.harnessId}
                    </span>
                    {turn.sessionBreak.headSha && (
                      <>
                        <span className="text-[var(--rh-border-strong)]">·</span>
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--rh-muted)]">
                          {turn.sessionBreak.headSha.slice(0, 7)}
                        </span>
                      </>
                    )}
                  </span>
                  {!turn.sessionBreak.isCurrent && (
                    <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                      earlier
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-muted)]">
                  Turn {turn.turnNumber}
                </span>
                <div className="h-px flex-1 bg-[var(--rh-border)]/70" />
              </div>

              {turn.userContent !== null && (
                <div className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-4 py-3 text-[13px]">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                    You
                  </div>
                  <p className="whitespace-pre-wrap text-[var(--rh-text)]">
                    {turn.userContent}
                  </p>
                </div>
              )}

              {turn.isStreaming && streamingText ? (
                <div className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-surface)] px-4 py-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                    Streaming response...
                  </div>
                  <RichMarkdown
                    content={streamingText}
                    theme={theme}
                    size="report"
                  />
                </div>
              ) : turn.isStreaming ? (
                <div className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-3.5 text-xs text-[var(--rh-muted)]">
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--rh-accent)]" />
                    <span>Thinking in read-only worktree...</span>
                  </div>
                  {latestActivity && (
                    <div className="mt-1.5 truncate font-mono text-[11px] text-[var(--rh-muted)]">
                      {latestActivity.action}
                      {latestActivity.target ? ` ${latestActivity.target}` : ''}
                    </div>
                  )}
                </div>
              ) : (
                turn.assistantContent !== null && (
                  <div className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-3.5">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                      {turn.harnessId ?? session?.harnessId ?? 'Agent'}
                    </div>
                    <RichMarkdown
                      content={turn.assistantContent}
                      theme={theme}
                      size="report"
                    />
                  </div>
                )
              )}
            </section>
          ))}

          {state.continuationNotice && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-surface)]/60 px-3 py-2 text-[11px] text-[var(--rh-muted)]">
              <span>
                {state.continuationNotice.targetHasExternalSession ? (
                  <>
                    Follow-ups continue in{' '}
                    <span className="font-medium text-[var(--rh-text-secondary)]">
                      {formatSessionModeLabel(state.continuationNotice.mode)}
                    </span>
                    {state.continuationNotice.headSha && (
                      <>
                        {' '}
                        <span className="font-mono text-[10.5px] tabular-nums">
                          ({state.continuationNotice.headSha.slice(0, 7)})
                        </span>
                      </>
                    )}
                    {state.continuationNotice.resumedFromPrior
                      ? ' — resumed session.'
                      : ' — separate session.'}
                  </>
                ) : (
                  'New follow-ups will start a fresh chat session.'
                )}
              </span>
            </div>
          )}
        </div>
      </div>
      </div>

      <ConversationTurnRail
        scrollContainerRef={scrollRef}
        turns={railTurns}
        onBeforeJump={() => {
          stickToBottomRef.current = false;
        }}
      />
    </div>
  );
};
