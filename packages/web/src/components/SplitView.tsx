import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import { ChevronDown, ChevronRight, FileCode2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { DiffJumpTarget, DiffViewer } from './DiffViewer.js';

interface SplitViewProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  jumpTarget?: DiffJumpTarget | null;
  autoScrollKey?: string;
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
  jumpTarget,
  autoScrollKey,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [filesStripOpen, setFilesStripOpen] = useState(true);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [localJumpTarget, setLocalJumpTarget] = useState<DiffJumpTarget | null>(
    null,
  );

  const effectiveJumpTarget = useMemo(() => {
    if (!jumpTarget && !localJumpTarget) return null;
    if (!jumpTarget) return localJumpTarget;
    if (!localJumpTarget) return jumpTarget;
    return jumpTarget.seq >= localJumpTarget.seq ? jumpTarget : localJumpTarget;
  }, [jumpTarget, localJumpTarget]);

  const draftCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of drafts) {
      counts.set(d.file, (counts.get(d.file) ?? 0) + 1);
    }
    return counts;
  }, [drafts]);

  const handleClickFilePill = (filePath: string) => {
    setActiveFilePath(filePath);
    setLocalJumpTarget({
      file: filePath,
      seq: Date.now() + Math.random(),
    });
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--rh-bg)]">
      {/* Lightweight Collapsible File Jump Strip */}
      <div className="shrink-0 border-b border-[var(--rh-border)] bg-[var(--rh-surface)]">
        <button
          type="button"
          onClick={() => setFilesStripOpen((o) => !o)}
          className="flex w-full items-center justify-between px-3 py-1 text-left text-[11px] font-medium text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]/60"
        >
          <span className="inline-flex items-center gap-1.5">
            {filesStripOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span className="font-semibold uppercase tracking-wider">
              Files ({files.length})
            </span>
            {activeFilePath && (
              <span className="hidden truncate font-mono text-[11px] text-[var(--rh-text)] sm:inline">
                · {activeFilePath}
              </span>
            )}
          </span>
          <span className="font-mono text-[10px]">
            {drafts.length} finding{drafts.length === 1 ? '' : 's'}
          </span>
        </button>

        {filesStripOpen && files.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--rh-border)]/70 px-3 py-1.5">
            {files.map((file) => {
              const count = draftCountByFile.get(file.path) ?? 0;
              const active = activeFilePath === file.path;
              const fileName = file.path.split('/').pop() ?? file.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => handleClickFilePill(file.path)}
                  title={file.path}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] transition ${
                    active
                      ? 'border-[var(--rh-accent)] bg-[var(--rh-accent)]/12 font-medium text-[var(--rh-accent)]'
                      : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text)] hover:border-[var(--rh-accent)]/50'
                  }`}
                >
                  <FileCode2 className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                  <span className="max-w-44 truncate font-mono">{fileName}</span>
                  {count > 0 && (
                    <span className="rounded bg-[var(--rh-accent)]/15 px-1 font-mono text-[10px] font-semibold text-[var(--rh-accent)]">
                      {count}
                    </span>
                  )}
                  <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                    +{file.additions}
                  </span>
                  <span className="font-mono text-[10px] text-rose-600 dark:text-rose-400">
                    -{file.deletions}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Full-Width Diff Viewer */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <DiffViewer
          files={files}
          drafts={drafts}
          threads={threads}
          jumpTarget={effectiveJumpTarget}
          autoScrollKey={autoScrollKey}
          onActiveFileChange={setActiveFilePath}
          onCreateDraft={onCreateDraft}
          onUpdateDraft={onUpdateDraft}
          onDeleteDraft={onDeleteDraft}
        />
      </div>
    </div>
  );
};
