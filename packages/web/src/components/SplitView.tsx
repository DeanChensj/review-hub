import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import {
  ChevronDown,
  ChevronUp,
  FileCode2,
  ListChecks,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { DiffViewer } from './DiffViewer.js';

interface SplitViewProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  hideFileTree?: boolean;
  onCreateDraft: (input: {
    file: string;
    line: number;
    side: CommentSide;
    severity: CommentSeverity;
    body: string;
  }) => Promise<void>;
  onUpdateDraft: (
    draftId: string,
    patch: Partial<Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity'>>,
  ) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
}

export const SplitView: React.FC<SplitViewProps> = ({
  files,
  drafts,
  threads,
  hideFileTree = false,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [checklistOpen, setChecklistOpen] = useState(true);

  const draftCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of drafts) {
      if (!d.enabled) continue;
      counts.set(d.file, (counts.get(d.file) ?? 0) + 1);
    }
    return counts;
  }, [drafts]);

  const jumpToFile = (filePath: string) => {
    setActiveFilePath(filePath);
    const el = document.getElementById(`diff-file-${filePath}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const jumpToLine = (file: string, side: CommentSide, line: number) => {
    setActiveFilePath(file);
    const el = document.getElementById(`diff-line-${file}:${side}:${line}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      jumpToFile(file);
    }
  };

  const enabledCount = drafts.filter((d) => d.enabled).length;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--rh-bg)]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* File Tree */}
        {!hideFileTree && (
          <div className="flex w-56 shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)]">
            <div className="border-b border-[var(--rh-border)] px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
              Files ({files.length})
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {files.map((file) => {
                const count = draftCountByFile.get(file.path) ?? 0;
                const active = activeFilePath === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => jumpToFile(file.path)}
                    title={file.path}
                    className={`flex w-full items-center justify-between gap-1 rounded px-2 py-1 text-left text-xs transition ${
                      active
                        ? 'bg-[var(--rh-accent)]/15 text-[var(--rh-accent)] font-medium'
                        : 'hover:bg-[var(--rh-surface-2)] text-[var(--rh-text)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                      <span className="truncate font-mono text-[11px]">
                        {file.path.split('/').pop()}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                      {count > 0 && (
                        <span className="rounded bg-[var(--rh-accent)]/15 px-1 text-[var(--rh-accent)]">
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
              })}
            </div>
          </div>
        )}

        {/* Diff Viewer */}
        <div className="min-w-0 flex-1 overflow-y-auto">
          <DiffViewer
            files={files}
            drafts={drafts}
            threads={threads}
            activeFilePath={activeFilePath}
            onCreateDraft={onCreateDraft}
            onUpdateDraft={onUpdateDraft}
            onDeleteDraft={onDeleteDraft}
          />
        </div>
      </div>

      {/* Bottom Action Plan Checklist */}
      <div className="shrink-0 border-t border-[var(--rh-border)] bg-[var(--rh-surface)]">
        <button
          type="button"
          onClick={() => setChecklistOpen((o) => !o)}
          className="flex w-full items-center justify-between px-3 py-1.5 text-xs font-medium hover:bg-[var(--rh-surface-2)]/70"
        >
          <span className="inline-flex items-center gap-2">
            <ListChecks className="h-3.5 w-3.5 text-[var(--rh-accent)]" />
            Action Plan Checklist
            <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--rh-muted)]">
              {enabledCount}/{drafts.length} enabled
            </span>
          </span>
          {checklistOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
          )}
        </button>

        {checklistOpen && (
          <div className="max-h-40 overflow-y-auto border-t border-[var(--rh-border)] divide-y divide-[var(--rh-border)]">
            {drafts.length === 0 ? (
              <div className="px-3 py-2 text-xs text-[var(--rh-muted)]">
                No private draft comments yet. Run AI review or hover any diff line to add one.
              </div>
            ) : (
              drafts.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-[var(--rh-surface-2)]/50"
                >
                  <input
                    type="checkbox"
                    checked={d.enabled}
                    onChange={(e) =>
                      void onUpdateDraft(d.id, { enabled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                  />
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      d.severity === 'blocking'
                        ? 'bg-rose-500/15 text-rose-500'
                        : d.severity === 'style'
                          ? 'bg-sky-500/15 text-sky-500'
                          : 'bg-amber-500/15 text-amber-500'
                    }`}
                  >
                    {d.severity}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToLine(d.file, d.side, d.line)}
                    className="shrink-0 font-mono text-[11px] text-[var(--rh-accent)] hover:underline"
                  >
                    {d.file}:{d.line}
                  </button>
                  <span className="min-w-0 flex-1 truncate text-[var(--rh-text)]">
                    {d.body}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
