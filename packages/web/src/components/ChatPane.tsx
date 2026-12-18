import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  Send,
  Square,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RichMarkdown } from './RichMarkdown.js';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

interface ChatPaneProps {
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  messages: SessionMessage[];
  isChatRunning: boolean;
  disabled?: boolean;
  pendingQuestion?: string | null;
  pendingAnswer?: string | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  onCollapse: () => void;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  showEngineBadge?: boolean;
  streamingText: string;
  onSendMessage: (question: string) => Promise<void>;
  onCancel?: () => Promise<void>;
}

export const ChatPane: React.FC<ChatPaneProps> = ({
  theme,
  session,
  messages,
  isChatRunning,
  disabled = false,
  pendingQuestion = null,
  pendingAnswer = null,
  expanded,
  onToggleExpanded,
  onCollapse,
  inputRef,
  showEngineBadge = false,
  streamingText,
  onSendMessage,
  onCancel,
}) => {
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);

  const setTextareaRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      localInputRef.current = node;
      if (inputRef) {
        inputRef.current = node;
      }
    },
    [inputRef],
  );

  useEffect(() => {
    const el = localInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [question]);

  const chatMessages = useMemo(() => {
    if (!session) return [];
    return session.mode === 'chat'
      ? messages
      : messages.filter((_, idx) => idx >= 2);
  }, [session, messages]);

  const showPendingQuestion = useMemo(() => {
    if ((!isChatRunning && !pendingAnswer) || !pendingQuestion) return false;
    const trimmedPending = pendingQuestion.trim();
    if (!trimmedPending) return false;
    const last = chatMessages.at(-1);
    if (last && last.role === 'user' && last.content.trim() === trimmedPending) {
      return false;
    }
    const prev = chatMessages.at(-2);
    if (
      last?.role === 'assistant' &&
      prev &&
      prev.role === 'user' &&
      prev.content.trim() === trimmedPending
    ) {
      return false;
    }
    return true;
  }, [isChatRunning, pendingAnswer, pendingQuestion, chatMessages]);

  const showPendingAnswer = useMemo(() => {
    if (isChatRunning || !pendingAnswer) return false;
    const trimmedAnswer = pendingAnswer.trim();
    if (!trimmedAnswer) return false;
    const last = chatMessages.at(-1);
    return !(
      last &&
      last.role === 'assistant' &&
      last.content.trim() === trimmedAnswer
    );
  }, [isChatRunning, pendingAnswer, chatMessages]);

  useEffect(() => {
    if (expanded && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [
    expanded,
    isChatRunning,
    streamingText,
    chatMessages.length,
    showPendingQuestion,
    showPendingAnswer,
  ]);

  const inputDisabled = isChatRunning || disabled || sending;

  const handleSubmit = async () => {
    const trimmed = question.trim();
    if (!trimmed || inputDisabled) return;
    setSending(true);
    try {
      setQuestion('');
      await onSendMessage(trimmed);
    } finally {
      setSending(false);
    }
  };

  const hasThreadContent =
    chatMessages.length > 0 ||
    showPendingQuestion ||
    showPendingAnswer ||
    isChatRunning;

  return (
    <div className="relative shrink-0 border-t border-[var(--rh-border)] bg-[var(--rh-surface)]">
      {/* Upward Expandable Conversation Panel */}
      {expanded && (
        <section
          aria-label="AI conversation panel"
          className="absolute inset-x-0 bottom-full z-30 flex max-h-[42vh] flex-col border-t border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[0_-10px_30px_rgba(0,0,0,0.14)]"
        >
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--rh-border)] px-3.5">
            <div className="mx-auto flex w-full max-w-[920px] items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                <span className="text-xs font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                  Conversation
                </span>
                {chatMessages.length > 0 && (
                  <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                    {chatMessages.length}
                  </span>
                )}
                {showEngineBadge && session && (
                  <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
                    {session.harnessId}
                  </span>
                )}
                <span className="hidden text-[11px] text-[var(--rh-muted)] sm:inline">
                  Read-only worktree
                </span>
              </div>
              <button
                type="button"
                onClick={onCollapse}
                title="Collapse conversation (Esc)"
                aria-label="Collapse conversation"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
            <div className="mx-auto max-w-[920px] space-y-2.5">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-3 text-xs ${
                    msg.role === 'user'
                      ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)]'
                      : 'border-[var(--rh-border)] bg-[var(--rh-bg)]'
                  }`}
                >
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                    {msg.role === 'user' ? 'You' : session?.harnessId ?? 'Agent'}
                  </div>
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap text-[var(--rh-text)]">
                      {msg.content}
                    </p>
                  ) : (
                    <RichMarkdown content={msg.content} theme={theme} size="compact" />
                  )}
                </div>
              ))}

              {showPendingQuestion && pendingQuestion && (
                <div className="rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] p-3 text-xs">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                    You
                  </div>
                  <p className="whitespace-pre-wrap text-[var(--rh-text)]">
                    {pendingQuestion}
                  </p>
                </div>
              )}

              {isChatRunning && streamingText ? (
                <div className="rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-bg)] p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                    Streaming response...
                  </div>
                  <RichMarkdown content={streamingText} theme={theme} size="compact" />
                </div>
              ) : isChatRunning ? (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] px-3 py-2.5 text-xs text-[var(--rh-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rh-accent)]" />
                  <span>Thinking in read-only worktree...</span>
                </div>
              ) : (
                showPendingAnswer &&
                pendingAnswer && (
                  <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3 text-xs">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--rh-muted)]">
                      {session?.harnessId ?? 'Agent'}
                    </div>
                    <RichMarkdown content={pendingAnswer} theme={theme} size="compact" />
                  </div>
                )
              )}

              {!hasThreadContent && (
                <p className="py-2 text-center text-xs text-[var(--rh-muted)]">
                  Ask anything about this PR directly — no full review required.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Always-Visible Single-Row Bottom Input Bar */}
      <div className="px-3 py-2">
        <div className="mx-auto flex max-w-[920px] items-end gap-2">
          <button
            type="button"
            onClick={onToggleExpanded}
            title={expanded ? 'Collapse conversation (Esc)' : 'Expand conversation'}
            aria-label={expanded ? 'Collapse conversation' : 'Expand conversation'}
            aria-expanded={expanded}
            className={`inline-flex h-[34px] shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium transition ${
              expanded
                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                : 'border-[var(--rh-border-strong)] bg-[var(--rh-bg)] text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            {isChatRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rh-accent)]" />
            ) : (
              <MessageSquare className="h-3.5 w-3.5" />
            )}
            {chatMessages.length > 0 && (
              <span className="font-mono text-[10px] tabular-nums">
                {chatMessages.length}
              </span>
            )}
            {expanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronUp className="h-3 w-3" />
            )}
          </button>

          <textarea
            ref={setTextareaRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={1}
            disabled={inputDisabled}
            placeholder="Ask AI about this PR, verify an edge case, or refine drafts… (Enter to send)"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.currentTarget.blur();
                onCollapse();
                return;
              }
              if (
                ((e.metaKey || e.ctrlKey) && e.key === 'Enter') ||
                (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)
              ) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            className="max-h-28 min-h-[34px] flex-1 resize-none rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-3 py-1.5 text-xs leading-5 text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] disabled:opacity-50"
          />

          {isChatRunning && onCancel ? (
            <button
              type="button"
              onClick={() => void onCancel()}
              className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-rose-700 active:translate-y-[0.5px]"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              disabled={inputDisabled || !question.trim()}
              onClick={() => void handleSubmit()}
              className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:bg-[var(--rh-surface-2)] disabled:text-[var(--rh-muted)]"
            >
              <Send className="h-3 w-3" />
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
