import type { HarnessModelOption } from '@review-hub/shared';
import { Check, ChevronDown, Loader2, RefreshCw, Search } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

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

interface SelectableItem {
  id: string;
  label: string;
  subtitle?: string;
  title?: string;
  isDefault?: boolean;
  isFallback?: boolean;
}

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
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const showSearch = models.length > 6;

  // Reset open/filter state when switching engine
  useEffect(() => {
    setOpen(false);
    setFilter('');
    setHighlightedIndex(0);
  }, [harnessId]);

  useEffect(() => {
    if (!open) {
      setFilter('');
      return;
    }
    if (showSearch) {
      // Focus search box after popover mounts
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const items = useMemo<SelectableItem[]>(() => {
    const q = filter.trim().toLowerCase();
    const out: SelectableItem[] = [];

    if (!q || 'default model'.includes(q) || harnessId.toLowerCase().includes(q)) {
      out.push({
        id: '',
        label: 'Default model',
        subtitle: `Use ${harnessId} default`,
        isDefault: true,
      });
    }

    const inModels = value !== '' && models.some((m) => m.id === value);
    if (value !== '' && !inModels && (!q || value.toLowerCase().includes(q))) {
      out.push({
        id: value,
        label: value,
        subtitle: 'Saved selection (not in current list)',
        isFallback: true,
      });
    }

    for (const m of models) {
      if (q) {
        const hay = `${m.label}\n${m.id}\n${m.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push({
        id: m.id,
        label: m.label,
        subtitle: m.label !== m.id || m.description ? m.id : undefined,
        title: m.description,
      });
    }

    return out;
  }, [models, filter, harnessId, value]);

  // Keep highlightedIndex valid & aligned with active value when opening
  useEffect(() => {
    if (!open) return;
    if (filter.trim()) {
      setHighlightedIndex(0);
      return;
    }
    const activeIdx = items.findIndex((item) => item.id === value);
    setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0);
  }, [open, filter, items, value]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-model-idx="${highlightedIndex}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIndex]);

  const selectedLabel = useMemo(() => {
    if (!value) return 'Default model';
    const matched = models.find((m) => m.id === value);
    return matched?.label ?? value;
  }, [models, value]);

  const commitSelection = (modelId: string) => {
    onChange(modelId);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length > 0) {
        setHighlightedIndex((i) => (i + 1) % items.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) {
        setHighlightedIndex((i) => (i - 1 + items.length) % items.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = items[highlightedIndex];
      if (target) {
        commitSelection(target.id);
      }
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
          Model
        </span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || disabled}
          title="Refresh available models"
          aria-label="Refresh available models"
          className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Select model for ${harnessId}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-left text-xs text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span
          className={`truncate ${
            value ? 'font-medium text-[var(--rh-text)]' : 'text-[var(--rh-text-secondary)]'
          }`}
        >
          {selectedLabel}
        </span>
        {loading && models.length === 0 ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--rh-muted)]" />
        ) : (
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)] transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {open && (
        <div
          className="rh-popover-in absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-popover)]"
          onKeyDown={handleKeyDown}
        >
          {showSearch && (
            <div className="border-b border-[var(--rh-border)] p-1.5">
              <div className="flex items-center gap-1.5 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 focus-within:border-[var(--rh-accent)]">
                <Search className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter models..."
                  className="w-full bg-transparent text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div
            ref={listRef}
            role="listbox"
            aria-label={`${harnessId} models`}
            className="max-h-56 overflow-y-auto p-1"
          >
            {items.map((item, idx) => {
              const selected = item.id === value;
              const highlighted = idx === highlightedIndex;
              return (
                <button
                  key={item.id || '__default__'}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-model-idx={idx}
                  title={item.title}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => commitSelection(item.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition ${
                    highlighted
                      ? 'bg-[var(--rh-surface-hover)] text-[var(--rh-text)]'
                      : 'text-[var(--rh-text-secondary)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-[11px] ${
                        selected
                          ? 'font-semibold text-[var(--rh-accent)]'
                          : 'font-medium text-[var(--rh-text)]'
                      }`}
                    >
                      {item.label}
                    </div>
                    {item.subtitle && (
                      <div className="truncate font-mono text-[10px] text-[var(--rh-muted)]">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                  {selected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  )}
                </button>
              );
            })}

            {loading && models.length === 0 && (
              <div className="flex items-center gap-2 px-2 py-2 text-[11px] text-[var(--rh-muted)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Loading models...</span>
              </div>
            )}

            {!loading && models.length === 0 && !error && (
              <div className="px-2 py-1.5 text-[11px] text-[var(--rh-muted)]">
                No models discovered for {harnessId}.
              </div>
            )}

            {!loading && filter.trim() && items.length === 0 && (
              <div className="px-2 py-2 text-[11px] text-[var(--rh-muted)]">
                No models match &ldquo;{filter.trim()}&rdquo;.
              </div>
            )}

            {error && (
              <div className="mt-0.5 flex items-center justify-between gap-2 border-t border-[var(--rh-border)] px-2 py-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                <span className="truncate" title={error}>
                  {error}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRefresh();
                  }}
                  className="shrink-0 font-medium underline hover:opacity-80"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
