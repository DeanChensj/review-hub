import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import { Loader2, MessageSquare } from 'lucide-react';
import React, { useEffect, useMemo, useRef } from 'react';
import {
  deriveConversationState,
  LiveActivityItem,
} from '../lib/conversation.js';
import { formatToolTraceEntry } from '../lib/tool-trace.js';
import { RichMarkdown } from './RichMarkdown.js';

interface ConversationViewProps {
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  messages: SessionMessage[];
  isChatRunning: boolean;
  pendingQuestion?: string | null;
  pendingAnswer?: string | null;
  streamingText: string;
  liveActivity?: LiveActivityItem[];
}

export const ConversationView: React.FC<ConversationViewProps> = ({
  theme,
  session,
  messages,
  isChatRunning,
  pendingQuestion = null,
  pendingAnswer = null,
  streamingText,
  liveActivity = [],
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const state = useMemo(
    () =>
      deriveConversationState({
        session,
        messages,
        isChatRunning,
        pendingQuestion,
        pendingAnswer,
      }),
    [session, messages, isChatRunning, pendingQuestion, pendingAnswer],
  );

  const latestActivity = useMemo(() => {
    if (liveActivity.length === 0) return null;
    const idx = liveActivity.length - 1;
    const item = liveActivity[idx];
    if (!item) return null;
    return formatToolTraceEntry(item, idx);
  }, [liveActivity]);

  const lastTurnAssistantContent = state.turns.at(-1)?.assistantContent ?? null;

  useEffect(() => {
    if (state.hasContent && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [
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
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-y-auto bg-[var(--rh-bg)]"
    >
      <div className="mx-auto max-w-[820px] space-y-4 px-6 py-6">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--rh-border)] pb-3">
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
              <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                {session.harnessId}
              </span>
            )}
          </div>
          <span className="shrink-0 text-[11px] text-[var(--rh-muted)]">
            Read-only worktree
          </span>
        </div>

        <div className="space-y-5">
          {state.turns.map((turn) => (
            <section
              key={turn.id}
              aria-label={`Turn ${turn.turnNumber}`}
              className="space-y-2"
            >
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
                      {session?.harnessId ?? 'Agent'}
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
        </div>
      </div>
    </div>
  );
};
