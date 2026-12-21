import type { DiffFile } from '@review-hub/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileCode2,
  Rows3,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { filterDiffFiles } from '../../lib/diff.js';

interface DiffToolbarProps {
  files: DiffFile[];
  draftCountByFile: Map<string, number>;
  activeFilePath: string | null;
  onJumpToFile: (filePath: string) => void;
  hasCollapsedFiles: boolean;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  orderedDraftCount: number;
  activeDraftIndex: number;
  onStepDraft: (delta: 1 | -1) => void;
  isNarrow: boolean;
  splitDisabled?: boolean;
  willCollapseSidebar?: boolean;
  viewMode: 'split' | 'unified';
  onSetPreferredMode: (mode: 'split' | 'unified') => void;
}

function statusBadge(status: DiffFile['status']): { label: string; cls: string } {
  switch (status) {
    case 'added':
      return {
        label: 'A',
        cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      };
    case 'removed':
      return {
        label: 'D',
        cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
      };
    case 'renamed':
      return { label: 'R', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' };
    default:
      return {
        label: 'M',
        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
      };
  }
}

export const DiffToolbar: React.FC<DiffToolbarProps> = ({
  files,
  draftCountByFile,
  activeFilePath,
  onJumpToFile,
  hasCollapsedFiles,
  onExpandAll,
  onCollapseAll,
  orderedDraftCount,
  activeDraftIndex,
  onStepDraft,
  isNarrow,
  splitDisabled,
  willCollapseSidebar = false,
  viewMode,
  onSetPreferredMode,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const showFileFilter = files.length > 10;

  useEffect(() => {
    if (!menuOpen) {
      setFileFilter('');
      return;
    }
    if (showFileFilter) {
      requestAnimationFrame(() => {
        filterInputRef.current?.focus();
      });
    }
    const onPointerDown = (e: PointerEvent) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        !menuRef.current.contains(e.target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, showFileFilter]);

  const filteredFiles = useMemo(
    () => (showFileFilter ? filterDiffFiles(files, fileFilter) : files),
    [files, fileFilter, showFileFilter],
  );

  const { totalAdditions, totalDeletions } = useMemo(() => {
    let adds = 0;
    let dels = 0;
    for (const f of files) {
      adds += f.additions;
      dels += f.deletions;
    }
    return { totalAdditions: adds, totalDeletions: dels };
  }, [files]);

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)]/95 px-3 py-1.5 backdrop-blur-md">
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              menuOpen
                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text)] hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)]'
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
            <span className="tabular-nums">
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-emerald-600 dark:text-emerald-400">
              +{totalAdditions}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-rose-600 dark:text-rose-400">
              -{totalDeletions}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Jump to changed file"
              className="rh-popover-in absolute left-0 top-full z-30 mt-1.5 flex max-h-80 w-80 flex-col rounded-lg border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] text-xs shadow-[var(--rh-shadow-popover)]"
            >
              {showFileFilter && (
                <div className="shrink-0 border-b border-[var(--rh-border)] p-1.5">
                  <input
                    ref={filterInputRef}
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setMenuOpen(false);
                      } else if (e.key === 'Enter' && filteredFiles[0]) {
                        e.preventDefault();
                        onJumpToFile(filteredFiles[0].path);
                        setMenuOpen(false);
                      }
                    }}
                    placeholder="Filter files…"
                    aria-label="Filter changed files"
                    className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent-border)] focus:outline-none"
                  />
                </div>
              )}
              <div className="overflow-y-auto p-1">
                {filteredFiles.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--rh-muted)]">
                    No matching files
                  </div>
                ) : (
                  filteredFiles.map((file) => {
                    const count = draftCountByFile.get(file.path) ?? 0;
                    const active = activeFilePath === file.path;
                    const badge = statusBadge(file.status);
                    const slashIdx = file.path.lastIndexOf('/');
                    const dir = slashIdx >= 0 ? file.path.slice(0, slashIdx + 1) : '';
                    const base = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onJumpToFile(file.path);
                          setMenuOpen(false);
                        }}
                        title={file.path}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition ${
                          active
                            ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                            : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold leading-none ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="min-w-0 truncate font-mono text-[11px]">
                            {dir && (
                              <span className="text-[var(--rh-muted)]">{dir}</span>
                            )}
                            <span className="font-medium text-[var(--rh-text)]">
                              {base}
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                          {count > 0 && (
                            <span className="rounded bg-[var(--rh-accent-soft)] px-1 font-semibold text-[var(--rh-accent)]">
                              {count}
                            </span>
                          )}
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +{file.additions}
                          </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            -{file.deletions}
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {(files.length > 1 || hasCollapsedFiles) && (
          <button
            type="button"
            onClick={hasCollapsedFiles ? onExpandAll : onCollapseAll}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] font-medium text-[var(--rh-muted)] transition hover:border-[var(--rh-border)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            {hasCollapsedFiles ? (
              <>
                <ChevronsUpDown className="h-3 w-3" />
                <span>Expand all</span>
              </>
            ) : (
              <>
                <ChevronsDownUp className="h-3 w-3" />
                <span>Collapse all</span>
              </>
            )}
          </button>
        )}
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
            title="Viewport narrower than 720px; automatically switched to Unified diff"
          >
            Auto Unified
          </span>
        )}
        <div className="inline-flex rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-0.5">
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
          <button
            type="button"
            disabled={splitDisabled ?? isNarrow}
            onClick={() => onSetPreferredMode('split')}
            title={
              (splitDisabled ?? isNarrow)
                ? 'Widen pane (>= 560px) for Split view'
                : willCollapseSidebar
                  ? 'Switch to Split diff (collapses sidebar)'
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
        </div>
      </div>
    </div>
  );
};
