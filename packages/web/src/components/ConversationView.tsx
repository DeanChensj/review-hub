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

  useEffect(() => {
    if (state.hasContent && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [
    state.hasContent,
    state.messages.length,
    state.showPendingQuestion,
    state.showPendingAnswer,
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
            {state.displayCount > 0 && (
              <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--rh-muted)]">
                {state.displayCount}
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

        <div className="space-y-3">
          {state.messages.map((msg) =>
            msg.role === 'user' ? (
              <div
                key={msg.id}
                className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-4 py-3 text-[13px]"
              >
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                  You
                </div>
                <p className="whitespace-pre-wrap text-[var(--rh-text)]">
                  {msg.content}
                </p>
              </div>
            ) : (
              <div
                key={msg.id}
                className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-3.5"
              >
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                  {session?.harnessId ?? 'Agent'}
                </div>
                <RichMarkdown content={msg.content} theme={theme} size="report" />
              </div>
            ),
          )}

          {state.showPendingQuestion && pendingQuestion && (
            <div className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] px-4 py-3 text-[13px]">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                You
              </div>
              <p className="whitespace-pre-wrap text-[var(--rh-text)]">
                {pendingQuestion}
              </p>
            </div>
          )}

          {isChatRunning && streamingText ? (
            <div className="rounded-xl border border-[var(--rh-accent-border)] bg-[var(--rh-surface)] px-4 py-3.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                Streaming response...
              </div>
              <RichMarkdown content={streamingText} theme={theme} size="report" />
            </div>
          ) : isChatRunning ? (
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
            state.showPendingAnswer &&
            pendingAnswer && (
              <div className="rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-3.5">
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                  {session?.harnessId ?? 'Agent'}
                </div>
                <RichMarkdown content={pendingAnswer} theme={theme} size="report" />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
