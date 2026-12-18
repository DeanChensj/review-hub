import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  Quote,
  Send,
  Square,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  composeQuotedPrompt,
  DiffQuote,
  formatQuoteLocation,
} from '../lib/diff-quotes.js';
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
  quotes?: DiffQuote[];
  onUpdateQuoteQuestion?: (quoteId: string, question: string) => void;
  onRemoveQuote?: (quoteId: string) => void;
  onClearQuotes?: () => void;
  inlineAction?: React.ReactNode;
  onSendMessage: (question: string) => Promise<void>;
  onCancel?: () => Promise<void>;
}

function formatCompactQuoteLocation(q: DiffQuote): string {
  const base = q.file.split('/').pop() ?? q.file;
  const start = Math.min(q.startLine, q.endLine);
  const end = Math.max(q.startLine, q.endLine);
  const lineRange = start === end ? `L${start}` : `L${start}-${end}`;
  return `${base}:${lineRange}`;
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
  quotes = [],
  onUpdateQuoteQuestion,
  onRemoveQuote,
  onClearQuotes,
  inlineAction,
  onSendMessage,
  onCancel,
}) => {
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const questionRef = useRef(question);
  questionRef.current = question;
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
    if (!question) {
      el.style.height = '32px';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(32, Math.min(el.scrollHeight, 112))}px`;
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
  const canSend = question.trim().length > 0 || quotes.length > 0;

  const insertQuoteRef = useCallback((idx: number) => {
    const token = `#${idx + 1} `;
    const el = localInputRef.current;
    const cur = questionRef.current;
    let nextValue: string;
    let nextCaret: number;

    if (el && document.activeElement === el) {
      const start = el.selectionStart ?? cur.length;
      const end = el.selectionEnd ?? cur.length;
      const before = cur.slice(0, start);
      const after = cur.slice(end);
      const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
      const inserted = `${needsLeadingSpace ? ' ' : ''}${token}`;
      nextValue = `${before}${inserted}${after}`;
      nextCaret = before.length + inserted.length;
    } else {
      const sep = cur.length > 0 && !/\s$/.test(cur) ? ' ' : '';
      nextValue = `${cur}${sep}${token}`;
      nextCaret = nextValue.length;
    }

    questionRef.current = nextValue;
    setQuestion(nextValue);

    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      });
    }
  }, []);

  const handleSubmit = async () => {
    if (!canSend || inputDisabled) return;
    const composed = composeQuotedPrompt(quotes, question);
    if (!composed) return;
    setSending(true);
    try {
      setQuestion('');
      onClearQuotes?.();
      await onSendMessage(composed);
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
      {/* Upward Expandable Conversation Panel — never shown when empty */}
      {expanded && hasThreadContent && (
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
            </div>
          </div>
        </section>
      )}

      {/* Compact Numbered #1/#2 Diff Quote Tray */}
      {quotes.length > 0 && (
        <div
          aria-label="Quoted diff context"
          className="border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/65 px-3 py-1.5"
        >
          <div className={inlineAction ? 'w-full space-y-1' : 'mx-auto max-w-[920px] space-y-1'}>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--rh-text-secondary)]">
                <Quote className="h-3 w-3 text-[var(--rh-accent)]" />
                Quoted ({quotes.length}) · click #N to insert
              </span>
              {onClearQuotes && (
                <button
                  type="button"
                  onClick={onClearQuotes}
                  className="text-[10.5px] text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
                >
                  Clear all
                </button>
              )}
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
              {quotes.map((q, idx) => {
                const fullLoc = formatQuoteLocation(q);
                const snippetPreview = q.snippet.trim();
                const tooltip = [
                  fullLoc,
                  snippetPreview ? snippetPreview.slice(0, 280) : '',
                  q.draftBody ? `Draft: ${q.draftBody}` : '',
                ]
                  .filter(Boolean)
                  .join('\n');
                return (
                  <div
                    key={q.id}
                    className="flex items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertQuoteRef(idx)}
                      title={`Insert #${idx + 1} into message`}
                      className="shrink-0 rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent)] hover:text-white"
                    >
                      #{idx + 1}
                    </button>
                    <span
                      title={tooltip}
                      className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-[var(--rh-text)]"
                    >
                      <span className="max-w-44 truncate">
                        {formatCompactQuoteLocation(q)}
                      </span>
                      {q.side === 'LEFT' && (
                        <span className="rounded bg-rose-500/12 px-1 font-mono text-[9px] font-semibold text-rose-600 dark:text-rose-400">
                          (-)
                        </span>
                      )}
                      {q.draftBody && (
                        <span className="rounded bg-amber-500/12 px-1 font-mono text-[9px] font-semibold uppercase text-amber-700 dark:text-amber-400">
                          Draft
                        </span>
                      )}
                    </span>
                    {onUpdateQuoteQuestion ? (
                      <input
                        type="text"
                        value={q.question}
                        disabled={inputDisabled}
                        onChange={(e) => onUpdateQuoteQuestion(q.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.currentTarget.blur();
                            onCollapse();
                            return;
                          }
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void handleSubmit();
                          }
                        }}
                        placeholder={`Question for #${idx + 1} (optional)…`}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:outline-none disabled:opacity-50"
                      />
                    ) : (
                      <span className="min-w-0 flex-1" />
                    )}
                    {onRemoveQuote && (
                      <button
                        type="button"
                        onClick={() => onRemoveQuote(q.id)}
                        title={`Remove quote #${idx + 1}`}
                        aria-label={`Remove quote #${idx + 1}`}
                        className="shrink-0 rounded p-0.5 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Always-Visible Single-Row Bottom Input Bar */}
      <div className="px-3 py-1.5">
        <div
          className={
            inlineAction
              ? 'flex w-full items-end gap-2'
              : 'mx-auto flex max-w-[920px] items-end gap-2'
          }
        >
          {hasThreadContent && (
            <button
              type="button"
              onClick={onToggleExpanded}
              title={expanded ? 'Collapse conversation (Esc)' : 'Expand conversation'}
              aria-label={expanded ? 'Collapse conversation' : 'Expand conversation'}
              aria-expanded={expanded}
              className={`inline-flex h-[32px] shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium transition ${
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
          )}

          <textarea
            ref={setTextareaRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={1}
            disabled={inputDisabled}
            placeholder="Ask AI about this PR… (Enter to send)"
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
            className={`max-h-28 min-h-[32px] flex-1 resize-none rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-3 py-1 text-xs leading-5 text-[var(--rh-text)] placeholder:truncate placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] disabled:opacity-50 ${
              question ? 'overflow-y-auto' : 'overflow-hidden whitespace-nowrap'
            }`}
          />

          {isChatRunning && onCancel ? (
            <button
              type="button"
              onClick={() => void onCancel()}
              className="inline-flex h-[32px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-rose-700 active:translate-y-[0.5px]"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              disabled={inputDisabled || !canSend}
              onClick={() => void handleSubmit()}
              className="inline-flex h-[32px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:bg-[var(--rh-surface-2)] disabled:text-[var(--rh-muted)]"
            >
              <Send className="h-3 w-3" />
              Send
            </button>
          )}

          {inlineAction && (
            <>
              <div className="mx-0.5 my-auto h-5 w-px shrink-0 bg-[var(--rh-border)]" />
              <div className="flex shrink-0 items-center">{inlineAction}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
