import {
  formatDraftLineRange,
  parseSuggestionSegments,
  type CommentSide,
} from '@review-hub/shared';
import { Check, Copy } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

interface DraftBodyViewProps {
  body: string;
  line: number;
  startLine?: number;
  side?: CommentSide;
  originalLines?: string[];
  willDegrade?: boolean;
  compact?: boolean;
  className?: string;
  onTextClick?: () => void;
}

export const DraftBodyView: React.FC<DraftBodyViewProps> = ({
  body,
  line,
  startLine,
  side = 'RIGHT',
  originalLines,
  willDegrade = false,
  compact = false,
  className = '',
  onTextClick,
}) => {
  const segments = useMemo(() => parseSuggestionSegments(body), [body]);
  const hasSuggestions = segments.some((s) => s.kind === 'suggestion');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const handleCopy = (e: React.MouseEvent, idx: number, code: string) => {
    e.stopPropagation();
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopiedIdx(idx);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          setCopiedIdx(null);
          timerRef.current = null;
        }, 1400);
      })
      .catch(() => {});
  };

  if (!hasSuggestions) {
    return (
      <div
        onClick={onTextClick}
        className={`whitespace-pre-wrap break-words ${className}`}
      >
        {body}
      </div>
    );
  }

  const lineLabel = formatDraftLineRange(line, startLine);
  const showDegradeNotice = side === 'LEFT' || willDegrade;

  return (
    <div className={`space-y-2 ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          const trimmed = seg.text.trim();
          if (!trimmed) return null;
          return (
            <div
              key={idx}
              onClick={onTextClick}
              className="whitespace-pre-wrap break-words"
            >
              {trimmed}
            </div>
          );
        }

        const isDeletion = seg.code === '';
        const newLines = isDeletion ? [] : seg.code.split('\n');
        return (
          <div
            key={idx}
            onClick={(e) => e.stopPropagation()}
            className="overflow-hidden rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/65 px-2.5 py-1 text-[10.5px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="font-medium text-[var(--rh-text-secondary)]">
                  Suggested change
                </span>
                <span className="rounded bg-[var(--rh-surface)] px-1 py-0.25 font-mono text-[9.5px] tabular-nums text-[var(--rh-muted)]">
                  {lineLabel}
                </span>
                {showDegradeNotice && (
                  <span
                    title="GitHub cannot attach commit suggestions to LEFT/out-of-hunk lines, so this will publish as a plain code block."
                    className="rounded bg-amber-500/12 px-1.5 py-0.25 text-[9.5px] font-medium text-amber-700 dark:text-amber-300"
                  >
                    Will publish as code block
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={(e) => handleCopy(e, idx, seg.code)}
                title="Copy suggested code"
                aria-label="Copy suggested code"
                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
              >
                {copiedIdx === idx ? (
                  <>
                    <Check className="h-2.5 w-2.5 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-2.5 w-2.5" />
                    {!compact && <span>Copy</span>}
                  </>
                )}
              </button>
            </div>

            <div className="overflow-x-auto font-mono text-[11.5px] leading-5">
              {originalLines && originalLines.length > 0 && (
                <div className="border-b border-[var(--rh-border)]/60">
                  {originalLines.map((oldLine, lIdx) => (
                    <div
                      key={`del-${lIdx}`}
                      className="flex bg-[var(--rh-del-bg)] px-2 text-[var(--rh-text)]"
                    >
                      <span className="mr-2 select-none text-rose-600/80 dark:text-rose-400/80">
                        -
                      </span>
                      <span className="whitespace-pre">{oldLine}</span>
                    </div>
                  ))}
                </div>
              )}
              {isDeletion ? (
                <div className="bg-[var(--rh-surface-2)]/30 px-2.5 py-1 font-sans text-[10.5px] italic text-[var(--rh-muted)]">
                  (deletes line{originalLines && originalLines.length > 1 ? 's' : ''})
                </div>
              ) : (
                newLines.map((newLine, lIdx) => (
                  <div
                    key={`add-${lIdx}`}
                    className="flex bg-[var(--rh-add-bg)] px-2 text-[var(--rh-text)]"
                  >
                    <span className="mr-2 select-none text-emerald-600/80 dark:text-emerald-400/80">
                      +
                    </span>
                    <span className="whitespace-pre">{newLine}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
