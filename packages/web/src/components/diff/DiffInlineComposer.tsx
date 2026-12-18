import type { CommentSeverity, CommentSide } from '@review-hub/shared';
import React, { useState } from 'react';

export interface ComposerTarget {
  file: string;
  line: number;
  side: CommentSide;
}

interface DiffInlineComposerProps {
  target: ComposerTarget;
  onSubmit: (severity: CommentSeverity, body: string) => Promise<void>;
  onCancel: () => void;
}

export const DiffInlineComposer: React.FC<DiffInlineComposerProps> = ({
  target,
  onSubmit,
  onCancel,
}) => {
  const [body, setBody] = useState('');
  const [severity, setSeverity] = useState<CommentSeverity>('nit');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onSubmit(severity, trimmed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="my-1.5 rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-elevated)] p-3 font-sans text-xs shadow-[var(--rh-shadow-popover)]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] tabular-nums text-[var(--rh-muted)]">
          New private draft at {target.file}:{target.line} ({target.side})
        </span>
        <div className="inline-flex rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-0.5">
          {(['blocking', 'nit', 'style'] as const).map((opt) => {
            const active = severity === opt;
            const activeCls =
              opt === 'blocking'
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                : opt === 'style'
                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setSeverity(opt)}
                className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition ${
                  active
                    ? activeCls
                    : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        autoFocus
        placeholder="Write an inline comment... (Cmd/Ctrl+Enter to save)"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
      />
      <div className="mt-2 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-[var(--rh-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || !body.trim()}
          onClick={() => void handleSave()}
          className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
        >
          Add Draft
        </button>
      </div>
    </div>
  );
};
