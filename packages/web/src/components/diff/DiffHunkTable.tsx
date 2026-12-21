import type { CommentSide } from '@review-hub/shared';
import { MessageSquarePlus, Sparkles } from 'lucide-react';
import React, { useMemo } from 'react';
import {
  computeUnifiedWordDiffs,
  type ParsedDiffLine,
  type SplitDiffRow,
  type WordSegment,
} from '../../lib/diff.js';
import { DiffQuote, isLineQuoted } from '../../lib/diff-quotes.js';
import {
  detectSyntaxLang,
  mergeWordDiffAndSyntax,
  type SyntaxLang,
} from '../../lib/syntax.js';

function renderCodeLine(
  content: string,
  words: WordSegment[] | undefined,
  highlightVar: string | null,
  lang: SyntaxLang | null,
) {
  if (!content) return '';
  const runs = mergeWordDiffAndSyntax(content, words, lang);
  if (runs.length === 1 && runs[0]!.token === 'plain' && !(runs[0]!.changed && highlightVar)) {
    return content;
  }
  return runs.map((run, i) => {
    const cls = run.token !== 'plain' ? `rh-syn-${run.token}` : '';
    const isChanged = run.changed && Boolean(highlightVar);
    if (!cls && !isChanged) {
      return <React.Fragment key={i}>{run.text}</React.Fragment>;
    }
    return (
      <span
        key={i}
        style={isChanged ? { backgroundColor: highlightVar! } : undefined}
        className={`${cls}${isChanged ? ' rounded-[2px]' : ''}`}
      >
        {run.text}
      </span>
    );
  });
}

function codeCellPadding(
  hasQuote: boolean,
  hasComment: boolean,
  noneClass: string,
): string {
  if (hasQuote && hasComment) return 'pl-11';
  if (hasQuote || hasComment) return 'pl-6';
  return noneClass;
}

interface LineHoverActionsProps {
  canQuote: boolean;
  isQuoted: boolean;
  onQuote?: (e: React.MouseEvent) => void;
  onComment?: () => void;
  lineNum: number;
  sideLabel?: string;
  visibilityClass: string;
}

const LineHoverActions: React.FC<LineHoverActionsProps> = ({
  canQuote,
  isQuoted,
  onQuote,
  onComment,
  lineNum,
  sideLabel,
  visibilityClass,
}) => {
  if (!((canQuote && onQuote) || onComment)) return null;
  return (
    <span className="absolute left-1 top-0.5 flex items-center gap-0.5">
      {canQuote && onQuote && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuote(e);
          }}
          title="Quote line for AI · Shift+Click for range"
          aria-label={`Quote line ${lineNum} for AI`}
          className={`inline-flex h-4 w-4 items-center justify-center rounded bg-[var(--rh-accent)] text-white shadow-xs transition hover:opacity-95 focus:opacity-100 ${
            isQuoted ? 'opacity-90' : `opacity-0 ${visibilityClass}`
          }`}
        >
          <Sparkles className="h-2.5 w-2.5" />
        </button>
      )}
      {onComment && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onComment();
          }}
          title={
            sideLabel
              ? `Add private draft comment (${sideLabel})`
              : 'Add private draft comment'
          }
          aria-label={`Add draft comment on line ${lineNum}`}
          className={`inline-flex h-4 w-4 items-center justify-center rounded border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] text-[var(--rh-text-secondary)] shadow-xs transition hover:border-[var(--rh-accent)] hover:text-[var(--rh-accent)] focus:opacity-100 opacity-0 ${visibilityClass}`}
        >
          <MessageSquarePlus className="h-2.5 w-2.5" />
        </button>
      )}
    </span>
  );
};

interface DiffHunkTableProps {
  filePath: string;
  hIdx: number;
  hunkHeader: string;
  hunkLines: ParsedDiffLine[];
  splitRows: SplitDiffRow[];
  viewMode: 'split' | 'unified';
  quotes: DiffQuote[];
  canQuote: boolean;
  onLineNumberClick: (
    e: React.MouseEvent,
    filePath: string,
    side: CommentSide,
    lineNum: number,
    hunkLines: readonly ParsedDiffLine[],
    hIdx: number,
  ) => void;
  onStartComment?: (
    filePath: string,
    side: CommentSide,
    lineNum: number,
  ) => void;
  renderAttachmentRow: (
    key: string,
    colSpan: number,
    filePath: string,
    leftLine: number | null,
    rightLine: number | null,
  ) => React.ReactNode;
}

function lineCellClass(
  filePath: string,
  side: CommentSide,
  lineNum: number | null,
  quotes: DiffQuote[],
  canQuote: boolean,
  bgClass = '',
): string {
  const quoted = lineNum !== null && isLineQuoted(quotes, filePath, side, lineNum);
  const stateCls = quoted
    ? 'bg-[var(--rh-accent-soft)] font-semibold text-[var(--rh-accent)]'
    : `text-[var(--rh-muted)] ${bgClass}`;
  const hoverCls =
    lineNum !== null && canQuote
      ? 'cursor-pointer hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]'
      : '';
  return `select-none border-r border-[var(--rh-border)] px-1.5 text-right align-top text-[11px] tabular-nums transition-colors ${stateCls} ${hoverCls}`;
}

export const DiffHunkTable: React.FC<DiffHunkTableProps> = ({
  filePath,
  hIdx,
  hunkHeader,
  hunkLines,
  splitRows,
  viewMode,
  quotes,
  canQuote,
  onLineNumberClick,
  onStartComment,
  renderAttachmentRow,
}) => {
  const syntaxLang = useMemo(() => detectSyntaxLang(filePath), [filePath]);
  const unifiedWordDiffs = useMemo(
    () => (viewMode === 'unified' ? computeUnifiedWordDiffs(hunkLines) : null),
    [viewMode, hunkLines],
  );

  return (
  <div className="border-t border-[var(--rh-border)] first:border-t-0">
    <div className="bg-[var(--rh-surface-2)]/40 px-3 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
      {hunkHeader}
    </div>
    <div className="overflow-x-auto">
      {viewMode === 'unified' ? (
        <table className="min-w-full border-collapse font-mono text-[12px] leading-5">
          <tbody>
            {hunkLines.map((line: ParsedDiffLine, lIdx: number) => {
              const targetLine = line.rightLine ?? line.leftLine;
              const targetSide: CommentSide = line.type === 'del' ? 'LEFT' : 'RIGHT';
              const rowBgClass =
                line.type === 'add'
                  ? 'bg-[var(--rh-add-bg)]'
                  : line.type === 'del'
                    ? 'bg-[var(--rh-del-bg)]'
                    : 'hover:bg-[var(--rh-row-hover)]';
              const prefix =
                line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';

              return (
                <React.Fragment key={lIdx}>
                  <tr
                    className={`group transition-colors ${rowBgClass}`}
                  >
                    <td
                      id={
                        line.leftLine !== null
                          ? `diff-line-${filePath}:LEFT:${line.leftLine}`
                          : undefined
                      }
                      onClick={
                        line.leftLine !== null && canQuote
                          ? (e) =>
                              onLineNumberClick(
                                e,
                                filePath,
                                'LEFT',
                                line.leftLine!,
                                hunkLines,
                                hIdx,
                              )
                          : undefined
                      }
                      title={
                        line.leftLine !== null && canQuote
                          ? 'Click to quote line for AI · Shift+Click for range'
                          : undefined
                      }
                      className={`w-11 min-w-[2.75rem] ${lineCellClass(filePath, 'LEFT', line.leftLine, quotes, canQuote)}`}
                    >
                      {line.leftLine ?? ''}
                    </td>
                    <td
                      id={
                        line.rightLine !== null
                          ? `diff-line-${filePath}:RIGHT:${line.rightLine}`
                          : undefined
                      }
                      onClick={
                        line.rightLine !== null && canQuote
                          ? (e) =>
                              onLineNumberClick(
                                e,
                                filePath,
                                'RIGHT',
                                line.rightLine!,
                                hunkLines,
                                hIdx,
                              )
                          : undefined
                      }
                      title={
                        line.rightLine !== null && canQuote
                          ? 'Click to quote line for AI · Shift+Click for range'
                          : undefined
                      }
                      className={`w-11 min-w-[2.75rem] ${lineCellClass(filePath, 'RIGHT', line.rightLine, quotes, canQuote)}`}
                    >
                      {line.rightLine ?? ''}
                    </td>
                    <td
                      className={`relative whitespace-pre py-0.5 pr-2.5 align-top ${codeCellPadding(
                        canQuote && targetLine !== null,
                        Boolean(onStartComment) && targetLine !== null,
                        'px-2.5',
                      )}`}
                    >
                      {targetLine !== null && (
                        <LineHoverActions
                          canQuote={canQuote}
                          isQuoted={isLineQuoted(
                            quotes,
                            filePath,
                            targetSide,
                            targetLine,
                          )}
                          onQuote={
                            canQuote
                              ? (e) =>
                                  onLineNumberClick(
                                    e,
                                    filePath,
                                    targetSide,
                                    targetLine,
                                    hunkLines,
                                    hIdx,
                                  )
                              : undefined
                          }
                          onComment={
                            onStartComment
                              ? () => onStartComment(filePath, targetSide, targetLine)
                              : undefined
                          }
                          lineNum={targetLine}
                          visibilityClass="group-hover:opacity-100"
                        />
                      )}
                      <span className="inline-block w-3 select-none opacity-60">{prefix}</span>
                      {renderCodeLine(
                        line.content,
                        unifiedWordDiffs?.get(lIdx),
                        line.type === 'add'
                          ? 'var(--rh-add-word)'
                          : line.type === 'del'
                            ? 'var(--rh-del-word)'
                            : null,
                        syntaxLang,
                      )}
                    </td>
                  </tr>
                  {renderAttachmentRow(
                    `att-${lIdx}`,
                    3,
                    filePath,
                    line.leftLine,
                    line.type !== 'del' ? line.rightLine : null,
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      ) : (
        <table className="w-full table-fixed border-collapse font-mono text-[12px] leading-5">
          <colgroup>
            <col className="w-10" />
            <col className="w-1/2" />
            <col className="w-10" />
            <col className="w-1/2" />
          </colgroup>
          <tbody>
            {splitRows.map((row, rIdx) => {
              const leftLineNum = row.left?.leftLine ?? null;
              const rightLineNum = row.right?.rightLine ?? null;
              const leftBgClass =
                row.left?.type === 'del'
                  ? 'bg-[var(--rh-del-bg)]'
                  : 'group-hover:bg-[var(--rh-row-hover)]';
              const rightBgClass =
                row.right?.type === 'add'
                  ? 'bg-[var(--rh-add-bg)]'
                  : 'group-hover:bg-[var(--rh-row-hover)]';

              return (
                <React.Fragment key={rIdx}>
                  <tr className="group">
                    <td
                      id={
                        leftLineNum !== null
                          ? `diff-line-${filePath}:LEFT:${leftLineNum}`
                          : undefined
                      }
                      onClick={
                        leftLineNum !== null && canQuote
                          ? (e) =>
                              onLineNumberClick(
                                e,
                                filePath,
                                'LEFT',
                                leftLineNum,
                                hunkLines,
                                hIdx,
                              )
                          : undefined
                      }
                      title={
                        leftLineNum !== null && canQuote
                          ? 'Click to quote line for AI · Shift+Click for range'
                          : undefined
                      }
                      className={lineCellClass(
                        filePath,
                        'LEFT',
                        leftLineNum,
                        quotes,
                        canQuote,
                        leftBgClass,
                      )}
                    >
                      {leftLineNum ?? ''}
                    </td>
                    <td
                      className={`group/left relative whitespace-pre-wrap [overflow-wrap:anywhere] border-r border-[var(--rh-border)] py-0.5 pr-2 align-top transition-colors ${codeCellPadding(
                        canQuote && leftLineNum !== null,
                        Boolean(onStartComment) && leftLineNum !== null,
                        'px-2',
                      )} ${leftBgClass}`}
                    >
                      {leftLineNum !== null && (
                        <LineHoverActions
                          canQuote={canQuote}
                          isQuoted={isLineQuoted(
                            quotes,
                            filePath,
                            'LEFT',
                            leftLineNum,
                          )}
                          onQuote={
                            canQuote
                              ? (e) =>
                                  onLineNumberClick(
                                    e,
                                    filePath,
                                    'LEFT',
                                    leftLineNum,
                                    hunkLines,
                                    hIdx,
                                  )
                              : undefined
                          }
                          onComment={
                            onStartComment
                              ? () => onStartComment(filePath, 'LEFT', leftLineNum)
                              : undefined
                          }
                          lineNum={leftLineNum}
                          sideLabel="LEFT"
                          visibilityClass="group-hover:opacity-100"
                        />
                      )}
                      {row.left
                        ? renderCodeLine(
                            row.left.content,
                            row.leftWords,
                            row.left.type === 'del' ? 'var(--rh-del-word)' : null,
                            syntaxLang,
                          )
                        : ''}
                    </td>

                    <td
                      id={
                        rightLineNum !== null
                          ? `diff-line-${filePath}:RIGHT:${rightLineNum}`
                          : undefined
                      }
                      onClick={
                        rightLineNum !== null && canQuote
                          ? (e) =>
                              onLineNumberClick(
                                e,
                                filePath,
                                'RIGHT',
                                rightLineNum,
                                hunkLines,
                                hIdx,
                              )
                          : undefined
                      }
                      title={
                        rightLineNum !== null && canQuote
                          ? 'Click to quote line for AI · Shift+Click for range'
                          : undefined
                      }
                      className={lineCellClass(
                        filePath,
                        'RIGHT',
                        rightLineNum,
                        quotes,
                        canQuote,
                        rightBgClass,
                      )}
                    >
                      {rightLineNum ?? ''}
                    </td>
                    <td
                      className={`group/right relative whitespace-pre-wrap [overflow-wrap:anywhere] py-0.5 pr-2 align-top transition-colors ${codeCellPadding(
                        canQuote && rightLineNum !== null,
                        Boolean(onStartComment) && rightLineNum !== null,
                        'px-2',
                      )} ${rightBgClass}`}
                    >
                      {rightLineNum !== null && (
                        <LineHoverActions
                          canQuote={canQuote}
                          isQuoted={isLineQuoted(
                            quotes,
                            filePath,
                            'RIGHT',
                            rightLineNum,
                          )}
                          onQuote={
                            canQuote
                              ? (e) =>
                                  onLineNumberClick(
                                    e,
                                    filePath,
                                    'RIGHT',
                                    rightLineNum,
                                    hunkLines,
                                    hIdx,
                                  )
                              : undefined
                          }
                          onComment={
                            onStartComment
                              ? () => onStartComment(filePath, 'RIGHT', rightLineNum)
                              : undefined
                          }
                          lineNum={rightLineNum}
                          sideLabel="RIGHT"
                          visibilityClass="group-hover:opacity-100"
                        />
                      )}
                      {row.right
                        ? renderCodeLine(
                            row.right.content,
                            row.rightWords,
                            row.right.type === 'add' ? 'var(--rh-add-word)' : null,
                            syntaxLang,
                          )
                        : ''}
                    </td>
                  </tr>
                  {renderAttachmentRow(
                    `att-${rIdx}`,
                    4,
                    filePath,
                    leftLineNum,
                    rightLineNum,
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  </div>
  );
};
