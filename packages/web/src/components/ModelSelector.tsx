import type { HarnessModelOption } from '@review-hub/shared';
import { List, RefreshCw } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

interface ModelSelectorProps {
  harnessId: string;
  value: string;
  onChange: (modelId: string) => void;
  models: HarnessModelOption[];
  loading: boolean;
  error?: string | null;
  onRefresh: () => void;
  disabled?: boolean;
}

const CUSTOM_SENTINEL = '__custom__';

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  harnessId,
  value,
  onChange,
  models,
  loading,
  error = null,
  onRefresh,
  disabled = false,
}) => {
  const [customMode, setCustomMode] = useState(false);
  const [draft, setDraft] = useState(value);
  const beforeCustomRef = useRef(value);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    setCustomMode(false);
    setDraft(value);
    skipBlurCommitRef.current = false;
  }, [harnessId]);

  useEffect(() => {
    if (!customMode) {
      setDraft(value);
    }
  }, [value, customMode]);

  const inModels = value !== '' && models.some((m) => m.id === value);

  const commitCustom = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    skipBlurCommitRef.current = true;
    const trimmed = draft.trim();
    setCustomMode(false);
    if (trimmed === CUSTOM_SENTINEL) {
      setDraft(beforeCustomRef.current);
      return;
    }
    if (trimmed !== value) {
      onChange(trimmed);
    }
    setDraft(trimmed);
  };

  const cancelCustom = () => {
    skipBlurCommitRef.current = true;
    setDraft(beforeCustomRef.current);
    setCustomMode(false);
  };

  return (
    <div className="group/model">
      <div className="mb-1 flex items-center justify-between">
        <label
          htmlFor={`rh-model-select-${harnessId}`}
          className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]"
        >
          Model
        </label>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || disabled}
          title="Refresh available models"
          aria-label="Refresh available models"
          className={`inline-flex h-5 w-5 items-center justify-center rounded text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40 ${
            loading
              ? 'opacity-100'
              : 'opacity-0 group-hover/model:opacity-100 focus-visible:opacity-100'
          }`}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {customMode ? (
        <div className="flex items-center gap-1.5">
          <input
            id={`rh-model-select-${harnessId}`}
            type="text"
            value={draft}
            autoFocus
            disabled={disabled}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onBlur={commitCustom}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitCustom();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancelCustom();
              }
            }}
            placeholder="Enter model ID"
            className="min-w-0 flex-1 rounded-md border border-[var(--rh-accent)] bg-[var(--rh-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)]"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCustom}
            title="Cancel and return to model list"
            aria-label="Cancel and return to model list"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]"
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <select
          id={`rh-model-select-${harnessId}`}
          aria-label={`Select model for ${harnessId}`}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            if (next === CUSTOM_SENTINEL) {
              beforeCustomRef.current = value;
              skipBlurCommitRef.current = false;
              setDraft(value);
              setCustomMode(true);
              return;
            }
            onChange(next);
          }}
          className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-xs text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] focus:border-[var(--rh-accent)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="">CLI default</option>
          {value !== '' && !inModels && <option value={value}>{value}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>Custom model…</option>
        </select>
      )}

      {loading && models.length === 0 && (
        <div className="mt-1 text-[10px] text-[var(--rh-muted)]">
          Loading models…
        </div>
      )}

      {error && (
        <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-amber-600 dark:text-amber-400">
          <span className="truncate" title={error}>
            {error}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="shrink-0 font-medium underline hover:opacity-80"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
};
