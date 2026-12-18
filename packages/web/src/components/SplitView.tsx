import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import React from 'react';
import { DiffJumpTarget, DiffViewer } from './DiffViewer.js';

interface SplitViewProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  showEngineBadges?: boolean;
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
  showEngineBadges = false,
  jumpTarget,
  autoScrollKey,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--rh-bg)]">
      <DiffViewer
        files={files}
        drafts={drafts}
        threads={threads}
        showEngineBadges={showEngineBadges}
        jumpTarget={jumpTarget}
        autoScrollKey={autoScrollKey}
        onCreateDraft={onCreateDraft}
        onUpdateDraft={onUpdateDraft}
        onDeleteDraft={onDeleteDraft}
      />
    </div>
  );
};
