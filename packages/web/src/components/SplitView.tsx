import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import React from 'react';
import type { DiffQuote, DiffQuoteInput } from '../lib/diff-quotes.js';
import { DiffJumpTarget, DiffViewer } from './DiffViewer.js';

interface SplitViewProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  quotes?: DiffQuote[];
  showEngineBadges?: boolean;
  jumpTarget?: DiffJumpTarget | null;
  autoScrollKey?: string;
  sidebarOpen?: boolean;
  onCollapseSidebarForSplit?: () => void;
  onAddQuote?: (input: DiffQuoteInput) => void;
  onCreateDraft?: (input: {
    file: string;
    line: number;
    side: CommentSide;
    severity: CommentSeverity;
    body: string;
  }) => Promise<void>;
  onUpdateDraft: (
    draftId: string,
    patch: Partial<
      Pick<
        DraftComment,
        'body' | 'isNit' | 'enabled' | 'severity' | 'line' | 'side'
      >
    >,
  ) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
}

export const SplitView: React.FC<SplitViewProps> = ({
  files,
  drafts,
  threads,
  quotes,
  showEngineBadges = false,
  jumpTarget,
  autoScrollKey,
  sidebarOpen,
  onCollapseSidebarForSplit,
  onAddQuote,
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
        quotes={quotes}
        showEngineBadges={showEngineBadges}
        jumpTarget={jumpTarget}
        autoScrollKey={autoScrollKey}
        sidebarOpen={sidebarOpen}
        onCollapseSidebarForSplit={onCollapseSidebarForSplit}
        onAddQuote={onAddQuote}
        onCreateDraft={onCreateDraft}
        onUpdateDraft={onUpdateDraft}
        onDeleteDraft={onDeleteDraft}
      />
    </div>
  );
};
