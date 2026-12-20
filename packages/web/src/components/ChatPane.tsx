import { Lock, MessageSquare, Quote, Send, Square, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  composeQuotedPrompt,
  DiffQuote,
  formatQuoteLocation,
} from '../lib/diff-quotes.js';

interface ChatPaneProps {
  targetKind?: 'pr' | 'local';
  isChatRunning: boolean;
  disabled?: boolean;
  threadHarnessId?: string | null;
  selectedHarnessId?: string;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  quotes?: DiffQuote[];
  onUpdateQuoteQuestion?: (quoteId: string, question: string) => void;
  onRemoveQuote?: (quoteId: string) => void;
  onClearQuotes?: () => void;
  containerClassName?: string;
  inlineAction?: React.ReactNode;
  inlineActionClassName?: string;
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
  targetKind = 'pr',
  isChatRunning,
  disabled = false,
  threadHarnessId = null,
  selectedHarnessId,
  inputRef,
  quotes = [],
  onUpdateQuoteQuestion,
  onRemoveQuote,
  onClearQuotes,
  containerClassName,
  inlineAction,
  inlineActionClassName,
  onSendMessage,
  onCancel,
}) => {
  const innerContainer =
    containerClassName ?? (inlineAction ? 'w-full' : 'mx-auto w-full max-w-[960px]');
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const questionRef = useRef(question);
  questionRef.current = question;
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
      el.style.height = '34px';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(34, Math.min(el.scrollHeight, 112))}px`;
  }, [question]);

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

  return (
    <div className="relative shrink-0 border-t border-[var(--rh-border)] bg-[var(--rh-surface)]">
      {/* Compact Numbered #1/#2 Diff Quote Tray */}
      {quotes.length > 0 && (
        <div
          aria-label="Quoted diff context"
          className="border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/65 px-4 py-1.5 @[1100px]:px-6"
        >
          <div className={`${innerContainer} space-y-1`}>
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
      <div className="px-4 py-2 @[1100px]:px-6">
        <div className={`${innerContainer} flex items-end gap-2`}>
          {threadHarnessId && (
            <span
              title={`Current thread is locked to ${threadHarnessId} — follow-ups always resume this session`}
              className="inline-flex h-[34px] shrink-0 items-center gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-2 font-mono text-[11px] font-medium text-[var(--rh-text-secondary)]"
            >
              <Lock className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
              <span>{threadHarnessId}</span>
            </span>
          )}

          <div className="relative min-w-0 flex-1">
            <MessageSquare
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-[10px] h-3.5 w-3.5 text-[var(--rh-muted)]"
            />
            <textarea
              ref={setTextareaRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={1}
              disabled={inputDisabled}
              placeholder={
                `Ask ${threadHarnessId || selectedHarnessId || 'AI'} a question about ${targetKind === 'local' ? 'these local changes' : 'this PR'}… (Enter to send)`
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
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
              className={`block max-h-28 min-h-[34px] w-full resize-none rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] py-[6px] pl-8 pr-3 text-[13px] leading-5 text-[var(--rh-text)] placeholder:truncate placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] disabled:opacity-50 ${
                question ? 'overflow-y-auto' : 'overflow-hidden whitespace-nowrap'
              }`}
            />
          </div>

          {isChatRunning && onCancel ? (
            <button
              type="button"
              onClick={() => void onCancel()}
              className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-rose-600 px-3 text-[13px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-rose-700 active:translate-y-[0.5px]"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              disabled={inputDisabled || !canSend}
              onClick={() => void handleSubmit()}
              className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3 text-[13px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:bg-[var(--rh-surface-2)] disabled:text-[var(--rh-muted)]"
            >
              <Send className="h-3 w-3" />
              Send
            </button>
          )}

          {inlineAction && (
            <div className={inlineActionClassName ?? 'flex shrink-0 items-center gap-2'}>
              <div className="mx-0.5 my-auto h-5 w-px shrink-0 bg-[var(--rh-border)]" />
              {inlineAction}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
