import type { CommentSide } from '@review-hub/shared';
import { Plus } from 'lucide-react';
import React from 'react';
import type { ParsedDiffLine, SplitDiffRow, WordSegment } from '../../lib/diff.js';
import { DiffQuote, isLineQuoted } from '../../lib/diff-quotes.js';

function renderSegments(
  segments: WordSegment[] | undefined,
  fallback: string,
  highlightVar: string,
) {
  if (!segments) return fallback;
  return segments.map((seg, i) =>
    seg.changed ? (
      <span
        key={i}
        style={{ backgroundColor: highlightVar }}
        className="rounded-[2px]"
      >
        {seg.text}
      </span>
    ) : (
      <React.Fragment key={i}>{seg.text}</React.Fragment>
    ),
  );
}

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
  onOpenComposer: (target: { file: string; line: number; side: CommentSide }) => void;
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
  onOpenComposer,
  renderAttachmentRow,
}) => (
  <div className="border-t border-[var(--rh-border)] first:border-t-0">
    <div className="bg-[var(--rh-surface-2)]/40 px-3 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
      {hunkHeader}
    </div>
    <div className="overflow-x-auto">
      {viewMode === 'unified' ? (
        <table className="w-full border-collapse font-mono text-[12px] leading-5">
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
                    id={`diff-line-${filePath}:${targetSide}:${targetLine ?? 0}`}
                    className={`group transition-colors ${rowBgClass}`}
                  >
                    <td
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
                    <td className="w-6 min-w-[1.5rem] text-center align-middle">
                      {targetLine !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenComposer({
                              file: filePath,
                              line: targetLine,
                              side: targetSide,
                            })
                          }
                          title="Add private draft on this line"
                          className="hidden rounded bg-[var(--rh-btn-primary-bg)] p-0.5 text-[var(--rh-btn-primary-text)] group-hover:inline-flex"
                        >
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </td>
                    <td className="whitespace-pre px-2 py-0.5 align-top">
                      <span className="select-none opacity-60">{prefix}</span>
                      {line.content}
                    </td>
                  </tr>
                  {renderAttachmentRow(
                    `att-${lIdx}`,
                    4,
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
            <col className="w-5" />
            <col className="w-1/2" />
            <col className="w-10" />
            <col className="w-5" />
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
                      className={`text-center align-middle transition-colors ${leftBgClass}`}
                    >
                      {leftLineNum !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenComposer({
                              file: filePath,
                              line: leftLineNum,
                              side: 'LEFT',
                            })
                          }
                          title="Add draft on LEFT line"
                          className="hidden rounded bg-[var(--rh-btn-primary-bg)] p-0.5 text-[var(--rh-btn-primary-text)] group-hover:inline-flex"
                        >
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </td>
                    <td
                      className={`whitespace-pre-wrap [overflow-wrap:anywhere] border-r border-[var(--rh-border)] px-2 py-0.5 align-top transition-colors ${leftBgClass}`}
                    >
                      {row.left
                        ? renderSegments(
                            row.leftWords,
                            row.left.content,
                            'var(--rh-del-word)',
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
                      className={`text-center align-middle transition-colors ${rightBgClass}`}
                    >
                      {rightLineNum !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenComposer({
                              file: filePath,
                              line: rightLineNum,
                              side: 'RIGHT',
                            })
                          }
                          title="Add draft on RIGHT line"
                          className="hidden rounded bg-[var(--rh-btn-primary-bg)] p-0.5 text-[var(--rh-btn-primary-text)] group-hover:inline-flex"
                        >
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </td>
                    <td
                      className={`whitespace-pre-wrap [overflow-wrap:anywhere] px-2 py-0.5 align-top transition-colors ${rightBgClass}`}
                    >
                      {row.right
                        ? renderSegments(
                            row.rightWords,
                            row.right.content,
                            'var(--rh-add-word)',
                          )
                        : ''}
                    </td>
                  </tr>
                  {renderAttachmentRow(
                    `att-${rIdx}`,
                    6,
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
