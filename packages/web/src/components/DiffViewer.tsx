import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  MessageSquare,
  Plus,
  Rows3,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  buildSplitRows,
  ParsedDiffLine,
  parsePatchHunks,
  WordSegment,
} from '../lib/diff.js';
import { InlineDraftStrip } from './InlineDraftStrip.js';

interface DiffViewerProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  activeFilePath: string | null;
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

interface ComposerTarget {
  file: string;
  line: number;
  side: CommentSide;
}

function statusBadge(status: DiffFile['status']): { label: string; cls: string } {
  switch (status) {
    case 'added':
      return { label: 'A', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' };
    case 'removed':
      return { label: 'D', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' };
    case 'renamed':
      return { label: 'R', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' };
    default:
      return { label: 'M', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' };
  }
}

function renderSegments(
  segments: WordSegment[] | undefined,
  fallback: string,
  highlightVar: string,
) {
  if (!segments) {
    return fallback;
  }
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

const InlineComposer: React.FC<{
  target: ComposerTarget;
  onSubmit: (severity: CommentSeverity, body: string) => Promise<void>;
  onCancel: () => void;
}> = ({ target, onSubmit, onCancel }) => {
  const [body, setBody] = useState('');
  const [severity, setSeverity] = useState<CommentSeverity>('nit');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onSubmit(severity, trimmed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="my-1 rounded border border-[var(--rh-accent)] bg-[var(--rh-surface)] p-2.5 text-xs">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="font-mono text-[11px] text-[var(--rh-muted)]">
          New private draft at {target.file}:{target.line} ({target.side})
        </span>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value as CommentSeverity)}
          className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-1.5 py-0.5 text-[11px]"
        >
          <option value="blocking">blocking</option>
          <option value="nit">nit</option>
          <option value="style">style</option>
        </select>
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        autoFocus
        placeholder="Write an inline comment... (Cmd/Ctrl+Enter to save)"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2 text-xs outline-none focus:border-[var(--rh-accent)]"
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-[var(--rh-border)] px-2 py-0.5 text-xs hover:bg-[var(--rh-surface-2)]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || !body.trim()}
          onClick={() => void handleSave()}
          className="rounded bg-[var(--rh-accent)] px-2.5 py-0.5 text-xs font-medium text-white disabled:opacity-40"
        >
          Add Draft
        </button>
      </div>
    </div>
  );
};

const ThreadBox: React.FC<{ thread: ReviewThread }> = ({ thread }) => (
  <div className="my-1 rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/70 px-2.5 py-1.5 text-xs">
    <div className="flex items-center justify-between text-[11px] text-[var(--rh-muted)]">
      <span className="inline-flex items-center gap-1 font-medium">
        <MessageSquare className="h-3 w-3" />
        GitHub Thread ({thread.isResolved ? 'Resolved' : 'Unresolved'})
      </span>
      <span className="font-mono">
        L{thread.line ?? thread.originalLine ?? '?'}
      </span>
    </div>
    <div className="mt-1 space-y-1">
      {thread.comments.map((c) => (
        <div key={c.id} className="text-xs">
          <span className="font-semibold">@{c.author}: </span>
          <span className="whitespace-pre-wrap">{c.body}</span>
        </div>
      ))}
    </div>
  </div>
);

export const DiffViewer: React.FC<DiffViewerProps> = ({
  files,
  drafts,
  threads,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [viewMode, setViewMode] = useState<'split' | 'unified'>('split');
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [composer, setComposer] = useState<ComposerTarget | null>(null);

  const draftsByKey = useMemo(() => {
    const map = new Map<string, DraftComment[]>();
    for (const d of drafts) {
      const key = `${d.file}:${d.line}:${d.side}`;
      const list = map.get(key);
      if (list) list.push(d);
      else map.set(key, [d]);
    }
    return map;
  }, [drafts]);

  const threadsByKey = useMemo(() => {
    const map = new Map<string, ReviewThread[]>();
    for (const t of threads) {
      const line = t.line ?? t.originalLine;
      if (!line) continue;
      const side = t.side ?? 'RIGHT';
      const key = `${t.path}:${line}:${side}`;
      const list = map.get(key);
      if (list) list.push(t);
      else map.set(key, [t]);
    }
    return map;
  }, [threads]);

  const parsedFiles = useMemo(
    () =>
      files.map((file) => {
        const hunks = file.isBinary ? [] : parsePatchHunks(file.patch);
        return {
          file,
          hunks: hunks.map((hunk) => ({
            hunk,
            splitRows: buildSplitRows(hunk.lines),
          })),
        };
      }),
    [files],
  );

  const toggleFile = (filePath: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [filePath]: !prev[filePath] }));
  };

  const renderLineAttachments = (
    filePath: string,
    leftLine: number | null,
    rightLine: number | null,
  ) => {
    const items: React.ReactNode[] = [];
    if (leftLine !== null) {
      const ts = threadsByKey.get(`${filePath}:${leftLine}:LEFT`) ?? [];
      const ds = draftsByKey.get(`${filePath}:${leftLine}:LEFT`) ?? [];
      ts.forEach((t) => items.push(<ThreadBox key={`t-${t.id}`} thread={t} />));
      ds.forEach((d) =>
        items.push(
          <InlineDraftStrip
            key={`d-${d.id}`}
            draft={d}
            onUpdate={onUpdateDraft}
            onDelete={onDeleteDraft}
          />,
        ),
      );
      if (
        composer &&
        composer.file === filePath &&
        composer.line === leftLine &&
        composer.side === 'LEFT'
      ) {
        items.push(
          <InlineComposer
            key="composer-left"
            target={composer}
            onCancel={() => setComposer(null)}
            onSubmit={async (severity, body) => {
              await onCreateDraft({ ...composer, severity, body });
              setComposer(null);
            }}
          />,
        );
      }
    }

    if (rightLine !== null) {
      const ts = threadsByKey.get(`${filePath}:${rightLine}:RIGHT`) ?? [];
      const ds = draftsByKey.get(`${filePath}:${rightLine}:RIGHT`) ?? [];
      ts.forEach((t) => items.push(<ThreadBox key={`t-${t.id}`} thread={t} />));
      ds.forEach((d) =>
        items.push(
          <InlineDraftStrip
            key={`d-${d.id}`}
            draft={d}
            onUpdate={onUpdateDraft}
            onDelete={onDeleteDraft}
          />,
        ),
      );
      if (
        composer &&
        composer.file === filePath &&
        composer.line === rightLine &&
        composer.side === 'RIGHT'
      ) {
        items.push(
          <InlineComposer
            key="composer-right"
            target={composer}
            onCancel={() => setComposer(null)}
            onSubmit={async (severity, body) => {
              await onCreateDraft({ ...composer, severity, body });
              setComposer(null);
            }}
          />,
        );
      }
    }

    if (items.length === 0) return null;
    return <div className="bg-[var(--rh-bg)] px-3 py-1">{items}</div>;
  };

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3 py-1.5">
        <span className="text-xs font-medium text-[var(--rh-muted)]">
          Changed Files ({files.length})
        </span>
        <div className="inline-flex rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
              viewMode === 'split'
                ? 'bg-[var(--rh-accent)] text-white'
                : 'text-[var(--rh-muted)]'
            }`}
          >
            <Columns2 className="h-3 w-3" /> Split
          </button>
          <button
            type="button"
            onClick={() => setViewMode('unified')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
              viewMode === 'unified'
                ? 'bg-[var(--rh-accent)] text-white'
                : 'text-[var(--rh-muted)]'
            }`}
          >
            <Rows3 className="h-3 w-3" /> Unified
          </button>
        </div>
      </div>

      <div className="space-y-3 p-3">
        {parsedFiles.map(({ file, hunks }) => {
          const collapsed = !!collapsedFiles[file.path];
          const badge = statusBadge(file.status);

          return (
            <section
              key={file.path}
              id={`diff-file-${file.path}`}
              className="overflow-hidden rounded border border-[var(--rh-border)] bg-[var(--rh-surface)]"
            >
              <button
                type="button"
                onClick={() => toggleFile(file.path)}
                className="flex w-full items-center justify-between border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/60 px-3 py-1.5 text-left hover:bg-[var(--rh-surface-2)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {collapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  <span className="truncate font-mono text-xs font-medium">
                    {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +{file.additions}
                  </span>
                  <span className="text-rose-600 dark:text-rose-400">
                    -{file.deletions}
                  </span>
                </div>
              </button>

              {!collapsed && file.isBinary && (
                <div className="p-3 text-xs text-[var(--rh-muted)]">
                  Binary file diff omitted.
                </div>
              )}

              {!collapsed && !file.isBinary && hunks.length === 0 && (
                <div className="p-3 text-xs text-[var(--rh-muted)]">
                  No text hunk changes.
                </div>
              )}

              {!collapsed &&
                !file.isBinary &&
                hunks.map(({ hunk, splitRows }, hIdx) => (
                  <div key={hIdx} className="border-t border-[var(--rh-border)] first:border-t-0">
                    <div className="bg-[var(--rh-surface-2)]/40 px-3 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
                      {hunk.header}
                    </div>

                    {viewMode === 'unified' ? (
                      <div className="font-mono text-[12px] leading-5">
                        {hunk.lines.map((line: ParsedDiffLine, lIdx: number) => {
                          const targetLine = line.rightLine ?? line.leftLine;
                          const targetSide: CommentSide =
                            line.type === 'del' ? 'LEFT' : 'RIGHT';
                          const rowBg =
                            line.type === 'add'
                              ? 'var(--rh-add-bg)'
                              : line.type === 'del'
                                ? 'var(--rh-del-bg)'
                                : 'transparent';
                          const prefix =
                            line.type === 'add'
                              ? '+'
                              : line.type === 'del'
                                ? '-'
                                : ' ';

                          return (
                            <React.Fragment key={lIdx}>
                              <div
                                id={`diff-line-${file.path}:${targetSide}:${targetLine ?? 0}`}
                                style={{ backgroundColor: rowBg }}
                                className="group flex items-stretch hover:brightness-95 dark:hover:brightness-110"
                              >
                                <span className="w-11 shrink-0 select-none border-r border-[var(--rh-border)] px-1.5 text-right text-[11px] text-[var(--rh-muted)]">
                                  {line.leftLine ?? ''}
                                </span>
                                <span className="w-11 shrink-0 select-none border-r border-[var(--rh-border)] px-1.5 text-right text-[11px] text-[var(--rh-muted)]">
                                  {line.rightLine ?? ''}
                                </span>
                                <span className="flex w-6 shrink-0 items-center justify-center">
                                  {targetLine !== null && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setComposer({
                                          file: file.path,
                                          line: targetLine,
                                          side: targetSide,
                                        })
                                      }
                                      title="Add private draft on this line"
                                      className="hidden rounded bg-[var(--rh-accent)] p-0.5 text-white group-hover:inline-flex"
                                    >
                                      <Plus className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </span>
                                <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2 py-0.5">
                                  <span className="select-none opacity-60">{prefix}</span>
                                  {line.content}
                                </pre>
                              </div>
                              {renderLineAttachments(
                                file.path,
                                line.leftLine,
                                line.type !== 'del' ? line.rightLine : null,
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="font-mono text-[12px] leading-5">
                        {splitRows.map((row, rIdx) => {
                          const leftLineNum = row.left?.leftLine ?? null;
                          const rightLineNum = row.right?.rightLine ?? null;
                          const leftBg =
                            row.left?.type === 'del'
                              ? 'var(--rh-del-bg)'
                              : 'transparent';
                          const rightBg =
                            row.right?.type === 'add'
                              ? 'var(--rh-add-bg)'
                              : 'transparent';

                          return (
                            <React.Fragment key={rIdx}>
                              <div className="grid grid-cols-2 divide-x divide-[var(--rh-border)]">
                                {/* LEFT SIDE */}
                                <div
                                  id={
                                    leftLineNum !== null
                                      ? `diff-line-${file.path}:LEFT:${leftLineNum}`
                                      : undefined
                                  }
                                  style={{ backgroundColor: leftBg }}
                                  className="group flex min-w-0 items-stretch"
                                >
                                  <span className="w-10 shrink-0 select-none border-r border-[var(--rh-border)] px-1.5 text-right text-[11px] text-[var(--rh-muted)]">
                                    {leftLineNum ?? ''}
                                  </span>
                                  <span className="flex w-5 shrink-0 items-center justify-center">
                                    {leftLineNum !== null && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setComposer({
                                            file: file.path,
                                            line: leftLineNum,
                                            side: 'LEFT',
                                          })
                                        }
                                        title="Add draft on LEFT line"
                                        className="hidden rounded bg-[var(--rh-accent)] p-0.5 text-white group-hover:inline-flex"
                                      >
                                        <Plus className="h-2.5 w-2.5" />
                                      </button>
                                    )}
                                  </span>
                                  <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2 py-0.5">
                                    {row.left
                                      ? renderSegments(
                                          row.leftWords,
                                          row.left.content,
                                          'var(--rh-del-word)',
                                        )
                                      : ''}
                                  </pre>
                                </div>

                                {/* RIGHT SIDE */}
                                <div
                                  id={
                                    rightLineNum !== null
                                      ? `diff-line-${file.path}:RIGHT:${rightLineNum}`
                                      : undefined
                                  }
                                  style={{ backgroundColor: rightBg }}
                                  className="group flex min-w-0 items-stretch"
                                >
                                  <span className="w-10 shrink-0 select-none border-r border-[var(--rh-border)] px-1.5 text-right text-[11px] text-[var(--rh-muted)]">
                                    {rightLineNum ?? ''}
                                  </span>
                                  <span className="flex w-5 shrink-0 items-center justify-center">
                                    {rightLineNum !== null && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setComposer({
                                            file: file.path,
                                            line: rightLineNum,
                                            side: 'RIGHT',
                                          })
                                        }
                                        title="Add draft on RIGHT line"
                                        className="hidden rounded bg-[var(--rh-accent)] p-0.5 text-white group-hover:inline-flex"
                                      >
                                        <Plus className="h-2.5 w-2.5" />
                                      </button>
                                    )}
                                  </span>
                                  <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2 py-0.5">
                                    {row.right
                                      ? renderSegments(
                                          row.rightWords,
                                          row.right.content,
                                          'var(--rh-add-word)',
                                        )
                                      : ''}
                                  </pre>
                                </div>
                              </div>
                              {renderLineAttachments(
                                file.path,
                                leftLineNum,
                                rightLineNum,
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
            </section>
          );
        })}
      </div>
    </div>
  );
};
