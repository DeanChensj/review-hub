import { formatDraftLineRange, type DraftComment } from '@review-hub/shared';
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitCompareArrows,
  Pencil,
  Quote,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { confidenceBadgeClass } from '../lib/confidence.js';
import { DraftBodyView } from './DraftBodyView.js';

interface InlineDraftStripProps {
  draft: DraftComment;
  highlighted?: boolean;
  showEngineBadge?: boolean;
  originalLines?: string[];
  willDegradeSuggestion?: boolean;
  onUpdate: (
    draftId: string,
    patch: Partial<Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>>,
  ) => Promise<void>;
  onDelete: (draftId: string) => Promise<void>;
  onQuote?: (draft: DraftComment) => void;
}

function severityStyle(severity: DraftComment['severity']): string {
  switch (severity) {
    case 'blocking':
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';
    case 'style':
      return 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30';
    default:
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
  }
}

function leftAccentClass(severity: DraftComment['severity']): string {
  switch (severity) {
    case 'blocking':
      return 'border-l-rose-500';
    case 'style':
      return 'border-l-sky-500';
    default:
      return 'border-l-amber-500';
  }
}

export const InlineDraftStrip: React.FC<InlineDraftStripProps> = ({
  draft,
  highlighted = false,
  showEngineBadge = false,
  originalLines,
  willDegradeSuggestion = false,
  onUpdate,
  onDelete,
  onQuote,
}) => {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(draft.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [originalsOpen, setOriginalsOpen] = useState(false);
  const previousSeverityRef = useRef<DraftComment['severity'] | null>(null);

  useEffect(() => {
    if (!editing) {
      setText(draft.body);
    }
  }, [draft.body, editing]);

  useEffect(() => {
    setError(null);
    previousSeverityRef.current = null;
  }, [draft.id]);

  const hasNitPrefix = /^\s*nit:\s*/i.test(draft.body);
  const isConsensus =
    draft.source === 'consensus' || draft.harnessIds.length > 1;
  const harnessMessageEntries = Object.entries(
    draft.harnessMessages ?? {},
  ).filter(([, msg]) => msg.trim().length > 0);

  const handleSave = async () => {
    if (saving) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const nextHasNitPrefix = /^\s*nit:\s*/i.test(trimmed);
      const removedNitPrefix = hasNitPrefix && !nextHasNitPrefix;
      const patch: Partial<
        Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>
      > = {
        body: trimmed,
        isNit: nextHasNitPrefix ? true : removedNitPrefix ? false : draft.isNit,
      };
      if (removedNitPrefix && previousSeverityRef.current !== null) {
        patch.severity = previousSeverityRef.current;
      }
      await onUpdate(draft.id, patch);
      if (removedNitPrefix) {
        previousSeverityRef.current = null;
      }
      setEditing(false);
    } catch (err) {
      // Keep editing open so the user does not lose their text
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleNitPrefix = async () => {
    if (editing || saving) return;
    const enablingNit = !hasNitPrefix;
    const nextBody = enablingNit
      ? `nit: ${draft.body}`
      : draft.body.replace(/^\s*nit:\s*/i, '');
    if (!nextBody.trim()) return;
    const prevSavedSeverity = previousSeverityRef.current;
    const nextSeverity: DraftComment['severity'] = enablingNit
      ? 'nit'
      : (prevSavedSeverity ?? draft.severity);
    if (enablingNit) {
      previousSeverityRef.current = draft.severity;
    } else {
      previousSeverityRef.current = null;
    }
    setSaving(true);
    setText(nextBody);
    setError(null);
    try {
      await onUpdate(draft.id, {
        body: nextBody,
        isNit: enablingNit,
        severity: nextSeverity,
      });
    } catch (err) {
      previousSeverityRef.current = prevSavedSeverity;
      setText(draft.body);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const runDraftMutation = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      id={`diff-draft-${draft.id}`}
      className={`my-1.5 scroll-mt-14 rounded-lg border border-l-[3px] px-3 py-2.5 font-sans text-xs transition ${leftAccentClass(draft.severity)} ${
        highlighted
          ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] ring-2 ring-[var(--rh-accent)]'
          : draft.enabled
            ? 'border-[var(--rh-border-strong)] bg-[var(--rh-surface)]'
            : 'border-[var(--rh-border)] bg-[var(--rh-surface-2)]/60 opacity-60'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) =>
              void runDraftMutation(() =>
                onUpdate(draft.id, { enabled: e.target.checked }),
              )
            }
            title="Include this private draft when saving/publishing"
            className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
          />
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${severityStyle(draft.severity)}`}
          >
            {draft.severity}
          </span>
          {typeof draft.confidence === 'number' && (
            <span
              title={`AI confidence: ${draft.confidence}%`}
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${confidenceBadgeClass(draft.confidence)}`}
            >
              {draft.confidence}%
            </span>
          )}
          {(draft.source === 'human' || isConsensus || showEngineBadge) && (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
              {draft.source === 'human' ? (
                'human'
              ) : isConsensus ? (
                <>
                  <GitCompareArrows className="h-2.5 w-2.5 text-[var(--rh-accent)]" />
                  Consensus · {draft.harnessIds.join('+')}
                </>
              ) : (
                <>
                  <Sparkles className="h-2.5 w-2.5" />
                  {draft.harnessIds.join('+') || 'ai'}
                </>
              )}
            </span>
          )}
          <span className="font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
            {formatDraftLineRange(draft.line, draft.startLine)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {onQuote && (
            <button
              type="button"
              onClick={() => onQuote(draft)}
              title="Quote this draft into the AI chat bar"
              aria-label="Quote draft for AI"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--rh-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-muted)] transition hover:border-[var(--rh-accent-border)] hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]"
            >
              <Quote className="h-2.5 w-2.5" />
              Quote
            </button>
          )}
          <button
            type="button"
            disabled={editing || saving}
            onClick={() => void handleToggleNitPrefix()}
            title="Toggle nit: prefix"
            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
              hasNitPrefix
                ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-400'
                : 'border-[var(--rh-border)] text-[var(--rh-muted)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
            }`}
          >
            nit:
          </button>
          {!editing && (
            <button
              type="button"
              onClick={() => {
                setText(draft.body);
                setEditing(true);
              }}
              title="Edit draft comment"
              aria-label="Edit draft comment"
              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void runDraftMutation(() => onDelete(draft.id))}
            title="Delete draft"
            aria-label="Delete draft"
            className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-500"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-2 flex items-start justify-between gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-400"
        >
          <span className="min-w-0 break-words">{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="shrink-0 rounded p-0.5 hover:bg-rose-500/15"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {editing ? (
        <div className="mt-2 space-y-1.5">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={Math.min(12, Math.max(3, text.split('\n').length + 1))}
            autoFocus
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSave();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
                setText(draft.body);
              }
            }}
            className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2 font-sans text-xs text-[var(--rh-text)] focus:border-[var(--rh-accent)]"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--rh-muted)]">
            <div className="flex items-center gap-2">
              {draft.side === 'RIGHT' && (
                <button
                  type="button"
                  onClick={() => {
                    const seed =
                      originalLines && originalLines.length > 0
                        ? originalLines.join('\n')
                        : '';
                    const block = `\`\`\`suggestion\n${seed}\n\`\`\``;
                    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${block}` : block));
                  }}
                  title="Insert GitHub suggestion block"
                  className="rounded border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-accent-border)] hover:text-[var(--rh-accent)]"
                >
                  + Suggestion
                </button>
              )}
              <span>⌘/Ctrl+Enter to save · Esc to cancel</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setText(draft.body);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--rh-border-strong)] px-2 py-0.5 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)]"
              >
                <X className="h-3 w-3" /> Cancel
              </button>
              <button
                type="button"
                disabled={saving || !text.trim()}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-0.5 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
              >
                <Check className="h-3 w-3" /> Save
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <DraftBodyView
            body={draft.body}
            line={draft.line}
            startLine={draft.startLine}
            side={draft.side}
            originalLines={originalLines}
            willDegrade={willDegradeSuggestion}
            className="mt-1.5 cursor-text font-sans text-[12.5px] leading-relaxed text-[var(--rh-text)]"
            onTextClick={() => {
              setText(draft.body);
              setEditing(true);
            }}
          />
          {harnessMessageEntries.length > 1 && (
            <div className="mt-2 border-t border-[var(--rh-border)] pt-2">
              <button
                type="button"
                onClick={() => setOriginalsOpen((open) => !open)}
                aria-expanded={originalsOpen}
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                {originalsOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>
                  Compare {harnessMessageEntries.length} agent originals
                </span>
              </button>
              {originalsOpen && (
                <div className="mt-1.5 space-y-1.5">
                  {harnessMessageEntries.map(([harnessId, message]) => {
                    const isActive = draft.body.trim() === message.trim();
                    return (
                      <div
                        key={harnessId}
                        className={`rounded-md border px-2.5 py-1.5 ${
                          isActive
                            ? 'border-emerald-500/30 bg-emerald-500/6'
                            : 'border-[var(--rh-border)] bg-[var(--rh-bg)]'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.25 font-mono text-[10px] font-medium text-[var(--rh-text-secondary)]">
                            {harnessId}
                          </span>
                          {isActive ? (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.25 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                              Active
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void runDraftMutation(() =>
                                  onUpdate(draft.id, {
                                    body: message,
                                    isNit: /^\s*nit:\s*/i.test(message),
                                  }),
                                )
                              }
                              className="rounded border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-1.5 py-0.25 text-[10px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-accent-border)] hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]"
                            >
                              Use this
                            </button>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-[var(--rh-text-secondary)]">
                          {message}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
