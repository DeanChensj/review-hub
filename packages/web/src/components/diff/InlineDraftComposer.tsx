import type { CommentSeverity, CommentSide } from '@review-hub/shared';
import { Check, MessageSquarePlus, X } from 'lucide-react';
import React, { useState } from 'react';

interface InlineDraftComposerProps {
  file: string;
  line: number;
  side: CommentSide;
  originalLineContent?: string;
  onSubmit: (input: {
    file: string;
    line: number;
    side: CommentSide;
    severity: CommentSeverity;
    body: string;
  }) => Promise<void>;
  onCancel: () => void;
}

const SEVERITIES: Array<{ value: CommentSeverity; label: string; activeCls: string }> = [
  {
    value: 'blocking',
    label: 'blocking',
    activeCls:
      'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  },
  {
    value: 'nit',
    label: 'nit',
    activeCls:
      'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  {
    value: 'style',
    label: 'style',
    activeCls:
      'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
];

export const InlineDraftComposer: React.FC<InlineDraftComposerProps> = ({
  file,
  line,
  side,
  originalLineContent,
  onSubmit,
  onCancel,
}) => {
  const [severity, setSeverity] = useState<CommentSeverity>('nit');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (saving) return;
    const trimmed = body.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        file,
        line,
        side,
        severity,
        body: trimmed,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="my-1.5 rounded-lg border border-l-[3px] border-[var(--rh-accent-border)] border-l-[var(--rh-accent)] bg-[var(--rh-surface)] px-3 py-2.5 font-sans text-xs shadow-xs"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rh-text)]">
            <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--rh-accent)]" />
            New private draft
          </span>
          <span className="font-mono text-[10.5px] tabular-nums text-[var(--rh-muted)]">
            L{line} ({side})
          </span>
          <div className="inline-flex items-center gap-1">
            {SEVERITIES.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setSeverity(opt.value)}
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition ${
                  severity === opt.value
                    ? opt.activeCls
                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel inline comment"
          className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        autoFocus
        placeholder="Write a private draft comment (stays local until you save/publish)..."
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="mt-2 w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2 font-sans text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
      />

      {error && (
        <div className="mt-1.5 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--rh-muted)]">
        <div className="flex items-center gap-2">
          {side === 'RIGHT' && (
            <button
              type="button"
              onClick={() => {
                const seed = originalLineContent ?? '';
                const block = `\`\`\`suggestion\n${seed}\n\`\`\``;
                setBody((prev) => (prev.trim() ? `${prev.trimEnd()}\n${block}` : block));
              }}
              title="Insert GitHub suggestion block"
              className="rounded border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-accent-border)] hover:text-[var(--rh-accent)]"
            >
              + Suggestion
            </button>
          )}
          <span>⌘/Ctrl+Enter to add · Esc to cancel</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--rh-border-strong)] px-2 py-1 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !body.trim()}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
          >
            <Check className="h-3 w-3" />
            {saving ? 'Adding...' : 'Add Draft'}
          </button>
        </div>
      </div>
    </div>
  );
};
