import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import { MessageSquare, Send, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RichMarkdown } from './RichMarkdown.js';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

interface ChatPaneProps {
  variant: 'inline' | 'drawer';
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  messages: SessionMessage[];
  isFollowUpRunning: boolean;
  disabled?: boolean;
  pendingQuestion?: string | null;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  showEngineBadge?: boolean;
  streamingText: string;
  onSendFollowUp: (question: string) => Promise<void>;
  onClose?: () => void;
}

export const ChatPane: React.FC<ChatPaneProps> = ({
  variant,
  theme,
  session,
  messages,
  isFollowUpRunning,
  disabled = false,
  pendingQuestion = null,
  inputRef,
  showEngineBadge = false,
  streamingText,
  onSendFollowUp,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const followUpMessages = useMemo(() => {
    // Skip Turn 1 system/diff prompt & Turn 1 response (shown in Review Report & Plan)
    return messages.filter((_, idx) => idx >= 2);
  }, [messages]);

  const showPendingQuestion = useMemo(() => {
    if (!isFollowUpRunning || !pendingQuestion) return false;
    const trimmedPending = pendingQuestion.trim();
    if (!trimmedPending) return false;
    const last = followUpMessages.at(-1);
    return !(last && last.role === 'user' && last.content.trim() === trimmedPending);
  }, [isFollowUpRunning, pendingQuestion, followUpMessages]);

  useEffect(() => {
    if (variant === 'drawer' && isFollowUpRunning && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [
    variant,
    isFollowUpRunning,
    streamingText,
    followUpMessages.length,
    showPendingQuestion,
  ]);

  const inputDisabled =
    !session?.externalSessionId ||
    isFollowUpRunning ||
    disabled ||
    sendingFollowUp;

  const handleFollowUp = async () => {
    const trimmed = question.trim();
    if (!trimmed || inputDisabled) return;
    setSendingFollowUp(true);
    try {
      setQuestion('');
      await onSendFollowUp(trimmed);
    } finally {
      setSendingFollowUp(false);
    }
  };

  const containerClass =
    variant === 'drawer'
      ? 'rh-drawer-in absolute inset-y-0 right-0 z-30 flex h-full w-96 max-w-[90vw] flex-col border-l border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]'
      : 'overflow-hidden rounded-xl border border-[var(--rh-border)] bg-[var(--rh-surface)]';

  const headerClass =
    variant === 'drawer'
      ? 'flex h-10 shrink-0 items-center justify-between border-b border-[var(--rh-border)] px-3.5'
      : 'flex items-center justify-between border-b border-[var(--rh-border)] px-5 py-3';

  const hasThreadContent =
    followUpMessages.length > 0 ||
    showPendingQuestion ||
    (isFollowUpRunning && Boolean(streamingText));

  const bodyContent = (
    <div className="space-y-2.5">
      {followUpMessages.map((msg) => (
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
            <p className="whitespace-pre-wrap text-[var(--rh-text)]">{msg.content}</p>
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
          <p className="whitespace-pre-wrap text-[var(--rh-text)]">{pendingQuestion}</p>
        </div>
      )}

      {isFollowUpRunning && streamingText && (
        <div className="rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-bg)] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-accent)]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
            Streaming response...
          </div>
          <RichMarkdown content={streamingText} theme={theme} size="compact" />
        </div>
      )}

      {!hasThreadContent && variant === 'drawer' && (
        <div className="rounded-lg border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-surface)] p-4 text-center text-xs leading-relaxed text-[var(--rh-muted)]">
          Ask a follow-up question to verify edge cases against the checked-out read-only worktree.
        </div>
      )}
    </div>
  );

  return (
    <section className={containerClass}>
      {/* Header */}
      <div className={headerClass}>
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-[var(--rh-accent)]" />
          <span className="text-xs font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
            Follow-up
          </span>
          {followUpMessages.length > 0 && (
            <span className="rounded-md bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] font-normal tabular-nums text-[var(--rh-muted)]">
              {followUpMessages.length}
            </span>
          )}
          {showEngineBadge && session && (
            <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
              {session.harnessId}
            </span>
          )}
        </div>
        {variant === 'drawer' && onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close Follow-up drawer (Esc)"
            aria-label="Close Follow-up drawer"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Thread */}
      {variant === 'drawer' ? (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3.5">
          {bodyContent}
        </div>
      ) : (
        hasThreadContent && <div className="px-5 pt-4">{bodyContent}</div>
      )}

      {/* Composer */}
      <div
        className={
          variant === 'drawer'
            ? 'shrink-0 border-t border-[var(--rh-border)] p-3'
            : `px-5 py-4 ${hasThreadContent ? 'mt-3 border-t border-[var(--rh-border)]' : ''}`
        }
      >
        <div className={variant === 'drawer' ? 'flex flex-col gap-2' : 'flex items-end gap-2.5'}>
          <textarea
            ref={inputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            disabled={inputDisabled}
            placeholder='Follow up on this review (e.g. "Is line 42 reachable with null?") · ⌘/Ctrl+Enter'
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleFollowUp();
              }
            }}
            className="w-full flex-1 resize-none rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2.5 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] disabled:opacity-50"
          />
          <button
            type="button"
            disabled={inputDisabled || !question.trim()}
            onClick={() => void handleFollowUp()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3 py-1.5 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] active:translate-y-[0.5px] disabled:bg-[var(--rh-surface-2)] disabled:text-[var(--rh-muted)]"
          >
            <Send className="h-3 w-3" />
            Send
          </button>
        </div>
      </div>
    </section>
  );
};
