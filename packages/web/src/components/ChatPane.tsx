import type {
  HarnessInfo,
  PrLocalState,
  ReviewSession,
  SessionMessage,
} from '@review-hub/shared';
import {
  Bot,
  Maximize2,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createSafeMarkdownHtml,
  splitMermaidSegments,
} from '../lib/markdown.js';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

interface ChatPaneProps {
  theme: 'light' | 'dark';
  harnesses: HarnessInfo[];
  selectedHarnessId: string;
  onSelectHarnessId: (id: string) => void;
  modelInput: string;
  onChangeModelInput: (val: string) => void;
  session: ReviewSession | null;
  messages: SessionMessage[];
  localState: PrLocalState | null;
  isRunning: boolean;
  streamingText: string;
  liveActivity: LiveActivityItem[];
  onRunReview: () => Promise<void>;
  onCancelReview: () => Promise<void>;
  onSendFollowUp: (question: string) => Promise<void>;
}

const MermaidDiagram: React.FC<{ code: string; theme: 'light' | 'dark' }> = ({
  code,
  theme,
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
        });
        const id = `rh-mermaid-${Math.random().toString(36).slice(2, 10)}`;
        const rendered = await mermaid.render(id, code);
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, theme]);

  if (error) {
    return (
      <pre className="my-2 overflow-x-auto rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-2 text-[11px]">
        {code}
      </pre>
    );
  }

  return (
    <>
      <div className="group relative my-2 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2">
        <button
          type="button"
          onClick={() => setZoomed(true)}
          title="Zoom Mermaid diagram fullscreen"
          className="absolute right-2 top-2 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] p-1 text-[var(--rh-muted)] opacity-80 hover:text-[var(--rh-text)] hover:opacity-100"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        {svg ? (
          <div
            className="overflow-x-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="py-4 text-center text-xs text-[var(--rh-muted)]">
            Rendering diagram...
          </div>
        )}
      </div>

      {zoomed && svg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
          onClick={() => setZoomed(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-[92vw] overflow-auto rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              className="absolute right-3 top-3 rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]"
            >
              <X className="h-4 w-4" />
            </button>
            <div dangerouslySetInnerHTML={{ __html: svg }} />
          </div>
        </div>
      )}
    </>
  );
};

const RichMarkdown: React.FC<{ content: string; theme: 'light' | 'dark' }> = ({
  content,
  theme,
}) => {
  const segments = useMemo(() => splitMermaidSegments(content), [content]);
  return (
    <div className="rh-prose text-xs leading-relaxed">
      {segments.map((seg, idx) =>
        seg.type === 'mermaid' ? (
          <MermaidDiagram key={idx} code={seg.content} theme={theme} />
        ) : (
          <div
            key={idx}
            dangerouslySetInnerHTML={{ __html: createSafeMarkdownHtml(seg.content) }}
          />
        ),
      )}
    </div>
  );
};

export const ChatPane: React.FC<ChatPaneProps> = ({
  theme,
  harnesses,
  selectedHarnessId,
  onSelectHarnessId,
  modelInput,
  onChangeModelInput,
  session,
  messages,
  localState,
  isRunning,
  streamingText,
  liveActivity,
  onRunReview,
  onCancelReview,
  onSendFollowUp,
}) => {
  const [question, setQuestion] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const followUpMessages = useMemo(() => {
    // Skip the huge initial Turn 1 system/diff prompt & Turn 1 response (shown in Walkthrough card)
    return messages.filter((_, idx) => idx >= 2);
  }, [messages]);

  useEffect(() => {
    if (isRunning && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isRunning, streamingText, liveActivity.length]);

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

  const verdict = session?.verdict ?? localState?.latestVerdict ?? null;
  const risk = session?.risk ?? localState?.latestRisk ?? null;
  const summary = session?.summary ?? localState?.latestSummary ?? null;

  return (
    <aside className="flex h-full w-96 shrink-0 flex-col border-l border-[var(--rh-border)] bg-[var(--rh-surface)]">
      {/* Harness Controls */}
      <div className="space-y-2 border-b border-[var(--rh-border)] p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
            <Bot className="h-3.5 w-3.5 text-[var(--rh-accent)]" />
            AI Cockpit
          </span>
          {isRunning ? (
            <button
              type="button"
              onClick={() => void onCancelReview()}
              className="inline-flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700"
            >
              <Square className="h-3 w-3" /> Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onRunReview()}
              className="inline-flex items-center gap-1 rounded bg-[var(--rh-accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
            >
              <Play className="h-3 w-3" /> Run AI Review
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={selectedHarnessId}
            onChange={(e) => onSelectHarnessId(e.target.value)}
            className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
          >
            {harnesses.map((h) => (
              <option key={h.id} value={h.id} disabled={!h.available}>
                {h.id} {h.available ? '' : '(unavailable)'}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={modelInput}
            onChange={(e) => onChangeModelInput(e.target.value)}
            placeholder="Model (optional)"
            className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
          />
        </div>
      </div>

      {/* Verdict Summary + Walkthrough + Live Activity + Q&A */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
        {(verdict || summary) && (
          <div className="rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/60 p-2.5 text-xs">
            <div className="flex items-center gap-2">
              {verdict && (
                <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 font-semibold text-[var(--rh-accent)]">
                  {verdict}
                </span>
              )}
              {risk && (
                <span className="rounded border border-[var(--rh-border)] px-1.5 py-0.5 text-[11px] text-[var(--rh-muted)]">
                  Risk: {risk}
                </span>
              )}
            </div>
            {summary && (
              <p className="mt-1.5 leading-relaxed text-[var(--rh-text)]">
                {summary}
              </p>
            )}
          </div>
        )}

        {liveActivity.length > 0 && (
          <div className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2 text-[11px]">
            <div className="mb-1 font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
              Read-Only Tool Trace
            </div>
            <div className="max-h-32 space-y-1 overflow-y-auto font-mono">
              {liveActivity.map((item) => (
                <div key={item.id} className="flex items-start gap-1.5">
                  {item.kind === 'tool' ? (
                    <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-[var(--rh-accent)]" />
                  ) : item.granted ? (
                    <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-rose-500" />
                  )}
                  <span className="min-w-0 break-all">
                    {item.label}
                    {item.detail ? ` — ${item.detail}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {isRunning && streamingText && (
          <div className="rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-bg)] p-2.5">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--rh-accent)]">
              Streaming Output...
            </div>
            <RichMarkdown content={streamingText} theme={theme} />
          </div>
        )}

        {session?.walkthroughMarkdown && (
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
              Architecture Walkthrough
            </div>
            <RichMarkdown content={session.walkthroughMarkdown} theme={theme} />
          </div>
        )}

        {!session?.walkthroughMarkdown && !isRunning && (
          <div className="rounded border border-dashed border-[var(--rh-border)] p-4 text-center text-xs text-[var(--rh-muted)]">
            Click <strong>Run AI Review</strong> to analyze this PR locally in a read-only worktree.
          </div>
        )}

        {followUpMessages.length > 0 && (
          <div className="space-y-2 border-t border-[var(--rh-border)] pt-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
              Follow-Up Thread
            </div>
            {followUpMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded border p-2 text-xs ${
                  msg.role === 'user'
                    ? 'border-[var(--rh-accent)]/30 bg-[var(--rh-accent)]/10'
                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)]'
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
        )}
      </div>

      {/* Follow-Up Prompt Box */}
      <div className="border-t border-[var(--rh-border)] p-2.5">
        <div className="flex flex-col gap-1.5">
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
            Ask & Refresh Plan
          </button>
        </div>
      </div>
    </aside>
  );
};
