import type { ReviewThread } from '@review-hub/shared';
import { MessageSquare } from 'lucide-react';
import React from 'react';

interface DiffThreadBoxProps {
  thread: ReviewThread;
}

export const DiffThreadBox: React.FC<DiffThreadBoxProps> = ({ thread }) => (
  <div className="my-1.5 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/70 px-3 py-2 font-sans text-xs">
    <div className="flex items-center justify-between text-[11px] text-[var(--rh-muted)]">
      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rh-text-secondary)]">
        <MessageSquare className="h-3 w-3" />
        GitHub Thread ({thread.isResolved ? 'Resolved' : 'Unresolved'})
      </span>
      <span className="font-mono tabular-nums">
        L{thread.line ?? thread.originalLine ?? '?'}
      </span>
    </div>
    <div className="mt-1.5 space-y-1 text-[var(--rh-text-secondary)]">
      {thread.comments.map((c) => (
        <div key={c.id} className="text-xs leading-relaxed">
          <span className="font-semibold text-[var(--rh-text)]">@{c.author}: </span>
          <span className="whitespace-pre-wrap">{c.body}</span>
        </div>
      ))}
    </div>
  </div>
);
