import type { DiffFile } from '@review-hub/shared';
import { ArrowDown, ArrowUp, Columns2, FileCode2, Rows3 } from 'lucide-react';
import React from 'react';

interface DiffToolbarProps {
  files: DiffFile[];
  draftCountByFile: Map<string, number>;
  activeFilePath: string | null;
  onJumpToFile: (filePath: string) => void;
  orderedDraftCount: number;
  activeDraftIndex: number;
  onStepDraft: (delta: 1 | -1) => void;
  isNarrow: boolean;
  viewMode: 'split' | 'unified';
  onSetPreferredMode: (mode: 'split' | 'unified') => void;
}

export const DiffToolbar: React.FC<DiffToolbarProps> = ({
  files,
  draftCountByFile,
  activeFilePath,
  onJumpToFile,
  orderedDraftCount,
  activeDraftIndex,
  onStepDraft,
  isNarrow,
  viewMode,
  onSetPreferredMode,
}) => (
  <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)]/95 px-3 py-1.5 backdrop-blur-md">
    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      {files.map((file) => {
        const count = draftCountByFile.get(file.path) ?? 0;
        const active = activeFilePath === file.path;
        const fileName = file.path.split('/').pop() ?? file.path;
        return (
          <button
            key={file.path}
            type="button"
            onClick={() => onJumpToFile(file.path)}
            title={file.path}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${
              active
                ? 'border-[var(--rh-border-strong)] bg-[var(--rh-surface-2)] font-medium text-[var(--rh-text)]'
                : 'border-transparent text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            <FileCode2
              className={`h-3 w-3 shrink-0 ${
                active ? 'text-[var(--rh-accent)]' : 'text-[var(--rh-muted)]'
              }`}
            />
            <span className="max-w-44 truncate font-mono">{fileName}</span>
            {count > 0 && (
              <span className="rounded bg-[var(--rh-accent-soft)] px-1 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-accent)]">
                {count}
              </span>
            )}
            <span className="font-mono text-[10px] tabular-nums text-emerald-600 dark:text-emerald-400">
              +{file.additions}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-rose-600 dark:text-rose-400">
              -{file.deletions}
            </span>
          </button>
        );
      })}
    </div>

    <div className="flex shrink-0 items-center gap-2">
      {orderedDraftCount > 0 && (
        <div className="inline-flex items-center rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[11px] font-medium text-[var(--rh-accent)]">
          {orderedDraftCount > 1 && (
            <button
              type="button"
              onClick={() => onStepDraft(-1)}
              title="Previous finding"
              aria-label="Previous finding"
              className="border-r border-[var(--rh-accent-border)] px-1.5 py-1 transition hover:bg-[var(--rh-accent)]/15"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onStepDraft(1)}
            title="Jump to next finding"
            className="inline-flex items-center gap-1 px-2 py-1 font-mono tabular-nums transition hover:bg-[var(--rh-accent)]/15"
          >
            <span>
              {activeDraftIndex + 1}/{orderedDraftCount}
            </span>
            <ArrowDown className="h-3 w-3" />
          </button>
        </div>
      )}

      {isNarrow && (
        <span
          className="rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)]"
          title="Viewport narrower than 920px; automatically switched to Unified diff"
        >
          Auto Unified
        </span>
      )}
      <div className="inline-flex rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-0.5">
        <button
          type="button"
          disabled={isNarrow}
          onClick={() => onSetPreferredMode('split')}
          title={
            isNarrow
              ? 'Widen pane (>= 920px) for Split view'
              : 'Side-by-side Split diff'
          }
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-40 ${
            viewMode === 'split'
              ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
              : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
          }`}
        >
          <Columns2 className="h-3 w-3" /> Split
        </button>
        <button
          type="button"
          onClick={() => onSetPreferredMode('unified')}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
            viewMode === 'unified'
              ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
              : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
          }`}
        >
          <Rows3 className="h-3 w-3" /> Unified
        </button>
      </div>
    </div>
  </div>
);
