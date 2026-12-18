import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatToolTraceEntry,
  RawTraceInput,
  summarizeToolTrace,
} from '../lib/tool-trace.js';
import { RichMarkdown } from './RichMarkdown.js';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

interface ChatPaneProps {
  variant: 'tab' | 'drawer';
  theme: 'light' | 'dark';
  session: ReviewSession | null;
  messages: SessionMessage[];
  isRunning: boolean;
  showEngineBadge?: boolean;
  streamingText: string;
  traceItems: RawTraceInput[];
  onSendFollowUp: (question: string) => Promise<void>;
  onClose?: () => void;
}

export const ChatPane: React.FC<ChatPaneProps> = ({
  variant,
  theme,
  session,
  messages,
  isRunning,
  showEngineBadge = false,
  streamingText,
  traceItems,
  onSendFollowUp,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [traceExpanded, setTraceExpanded] = useState(variant === 'tab');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const followUpMessages = useMemo(() => {
    // Skip Turn 1 system/diff prompt & Turn 1 response (shown in Review Report & Plan)
    return messages.filter((_, idx) => idx >= 2);
  }, [messages]);

  const formattedTrace = useMemo(
    () => traceItems.map((item, idx) => formatToolTraceEntry(item, idx)),
    [traceItems],
  );
  const traceSummary = useMemo(
    () => summarizeToolTrace(formattedTrace),
    [formattedTrace],
  );

  useEffect(() => {
    if (isRunning && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isRunning, streamingText, formattedTrace.length, followUpMessages.length]);

  const handleFollowUp = async () => {
    const trimmed = question.trim();
    if (!trimmed || !session || isRunning) return;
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
      ? 'absolute inset-y-0 right-0 z-30 flex h-full w-96 max-w-[90vw] flex-col border-l border-[var(--rh-border)] bg-[var(--rh-surface)] shadow-2xl'
      : 'flex min-h-0 flex-1 flex-col bg-[var(--rh-bg)]';

  const innerWrapClass =
    variant === 'tab' ? 'mx-auto w-full max-w-4xl space-y-3' : 'space-y-3';

  return (
    <section className={containerClass}>
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3 py-2">
        <div className="flex items-center gap-2">
          {variant === 'drawer' ? (
            <Bot className="h-4 w-4 text-[var(--rh-accent)]" />
          ) : (
            <Terminal className="h-4 w-4 text-[var(--rh-accent)]" />
          )}
          <span className="text-xs font-semibold">
            {variant === 'drawer' ? 'Ask AI (Read-Only Worktree)' : 'Chat & Read-Only Tool Trace'}
          </span>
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
            title="Close Ask AI drawer (Esc)"
            className="rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Scrollable Trace + Follow-Up Thread */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3.5">
        <div className={innerWrapClass}>
          {/* Formatted Read-Only Tool Trace */}
          {formattedTrace.length > 0 && (
            <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] text-xs">
              <button
                type="button"
                onClick={() => setTraceExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-[var(--rh-surface-2)]/50"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rh-text)]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  <span>{traceSummary.summaryText}</span>
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--rh-muted)]">
                  {traceSummary.actionCount} steps
                  {traceExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>

              {traceExpanded && (
                <div className="max-h-72 overflow-y-auto border-t border-[var(--rh-border)] divide-y divide-[var(--rh-border)]/60 font-mono text-[11px]">
                  {formattedTrace.map((entry) => {
                    const isToolSelfOnly =
                      entry.kind === 'tool' &&
                      (!entry.target || entry.target === entry.action);
                    const leftLabel = isToolSelfOnly ? 'inspect' : entry.action;
                    const rightLabel = isToolSelfOnly
                      ? entry.action
                      : entry.target || entry.action;
                    return (
                      <div
                        key={entry.id}
                        className="flex items-start gap-2 px-3 py-1.5"
                      >
                        {entry.kind === 'tool' ? (
                          <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-[var(--rh-accent)]" />
                        ) : entry.granted ? (
                          <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                        ) : (
                          <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-rose-500" />
                        )}
                        <span className="w-24 shrink-0 truncate text-[var(--rh-muted)]">
                          {leftLabel}
                        </span>
                        <span className="min-w-0 flex-1 break-all text-[var(--rh-text)]">
                          {rightLabel}
                          {entry.deniedReason ? ` (${entry.deniedReason})` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Live Streaming Output */}
          {isRunning && streamingText && (
            <div className="rounded-lg border border-[var(--rh-accent)]/40 bg-[var(--rh-surface)] p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--rh-accent)]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--rh-accent)]" />
                Streaming Output...
              </div>
              <RichMarkdown content={streamingText} theme={theme} />
            </div>
          )}

          {/* Follow-up Thread */}
          {followUpMessages.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
                Follow-Up Thread
              </div>
              {followUpMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-2.5 text-xs ${
                    msg.role === 'user'
                      ? 'border-[var(--rh-accent)]/30 bg-[var(--rh-accent)]/10'
                      : 'border-[var(--rh-border)] bg-[var(--rh-surface)]'
                  }`}
                >
                  <div className="mb-1 text-[10px] font-semibold uppercase text-[var(--rh-muted)]">
                    {msg.role === 'user' ? 'You' : session?.harnessId ?? 'Agent'}
                  </div>
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    <RichMarkdown content={msg.content} theme={theme} />
                  )}
                </div>
              ))}
            </div>
          ) : (
            !isRunning &&
            formattedTrace.length === 0 && (
              <div className="rounded-lg border border-dashed border-[var(--rh-border)] bg-[var(--rh-surface)] p-5 text-center text-xs text-[var(--rh-muted)]">
                {session?.externalSessionId
                  ? 'Ask a follow-up question below to verify edge cases against the checked-out read-only worktree.'
                  : 'Run an AI review first to capture the read-only tool trace and unlock follow-up Q&A.'}
              </div>
            )
          )}
        </div>
      </div>

      {/* Follow-Up Prompt Box */}
      <div className="shrink-0 border-t border-[var(--rh-border)] bg-[var(--rh-surface)] p-2.5">
        <div className={variant === 'tab' ? 'mx-auto flex max-w-4xl flex-col gap-1.5' : 'flex flex-col gap-1.5'}>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            disabled={!session?.externalSessionId || isRunning || sendingFollowUp}
            placeholder={
              session?.externalSessionId
                ? 'Ask follow-up (e.g. "Is line 42 reachable with null?") · Cmd/Ctrl+Enter'
                : 'Run an initial review first to enable follow-up Q&A'
            }
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleFollowUp();
              }
            }}
            className="w-full resize-none rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2 text-xs outline-none focus:border-[var(--rh-accent)] disabled:opacity-50"
          />
          <button
            type="button"
            disabled={
              !session?.externalSessionId ||
              !question.trim() ||
              isRunning ||
              sendingFollowUp
            }
            onClick={() => void handleFollowUp()}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-[var(--rh-surface-2)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--rh-accent)] hover:text-white disabled:opacity-40"
          >
            <Send className="h-3 w-3" />
            Ask &amp; Refresh Plan
          </button>
        </div>
      </div>
    </section>
  );
};
