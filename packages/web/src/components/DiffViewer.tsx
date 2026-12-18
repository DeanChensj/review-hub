import type {
  CommentSeverity,
  CommentSide,
  DiffFile,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileCode2,
  MessageSquare,
  Plus,
  Rows3,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSplitRows,
  ParsedDiffLine,
  parsePatchHunks,
  WordSegment,
} from '../lib/diff.js';
import {
  DiffQuote,
  DiffQuoteInput,
  isLineQuoted,
} from '../lib/diff-quotes.js';
import { InlineDraftStrip } from './InlineDraftStrip.js';

export interface DiffJumpTarget {
  draftId?: string;
  file?: string;
  line?: number;
  side?: CommentSide;
  seq: number;
}

interface DiffViewerProps {
  files: DiffFile[];
  drafts: DraftComment[];
  threads: ReviewThread[];
  quotes?: DiffQuote[];
  showEngineBadges?: boolean;
  jumpTarget?: DiffJumpTarget | null;
  autoScrollKey?: string;
  onActiveFileChange?: (filePath: string) => void;
  onAddQuote?: (input: DiffQuoteInput) => void;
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

const NARROW_SPLIT_THRESHOLD_PX = 920;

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
    <div className="my-1.5 rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-elevated)] p-3 font-sans text-xs shadow-[var(--rh-shadow-popover)]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] tabular-nums text-[var(--rh-muted)]">
          New private draft at {target.file}:{target.line} ({target.side})
        </span>
        <div className="inline-flex rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-0.5">
          {(['blocking', 'nit', 'style'] as const).map((opt) => {
            const active = severity === opt;
            const activeCls =
              opt === 'blocking'
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                : opt === 'style'
                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setSeverity(opt)}
                className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition ${
                  active
                    ? activeCls
                    : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>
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
        className="w-full rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-bg)] p-2 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
      />
      <div className="mt-2 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-[var(--rh-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || !body.trim()}
          onClick={() => void handleSave()}
          className="rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
        >
          Add Draft
        </button>
      </div>
    </div>
  );
};

const ThreadBox: React.FC<{ thread: ReviewThread }> = ({ thread }) => (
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

function formatDiffLine(line: ParsedDiffLine): string {
  const prefix =
    line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
  return `${prefix}${line.content}`;
}

function buildRangeSnippet(
  hunkLines: readonly ParsedDiffLine[],
  side: CommentSide,
  startLine: number,
  endLine: number,
): string {
  const lo = Math.min(startLine, endLine);
  const hi = Math.max(startLine, endLine);
  const matched: string[] = [];
  for (const line of hunkLines) {
    const num =
      side === 'LEFT'
        ? line.leftLine
        : line.type !== 'del'
          ? line.rightLine
          : null;
    if (num !== null && num >= lo && num <= hi) {
      matched.push(formatDiffLine(line));
    }
  }
  return matched.join('\n');
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  files,
  drafts,
  threads,
  quotes = [],
  showEngineBadges = false,
  jumpTarget,
  autoScrollKey,
  onActiveFileChange,
  onAddQuote,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [preferredMode, setPreferredMode] = useState<'split' | 'unified'>('split');
  const [containerWidth, setContainerWidth] = useState(0);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [composer, setComposer] = useState<ComposerTarget | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastJumpSeqRef = useRef<number>(-1);
  const lastAutoScrollKeyRef = useRef<string | undefined>(undefined);
  const quoteAnchorRef = useRef<{
    file: string;
    side: CommentSide;
    line: number;
    hIdx: number;
  } | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (typeof width === 'number' && width > 0) {
        setContainerWidth(Math.round(width));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isNarrow = containerWidth > 0 && containerWidth < NARROW_SPLIT_THRESHOLD_PX;
  const viewMode: 'split' | 'unified' = isNarrow ? 'unified' : preferredMode;
  const attachmentMaxWidth =
    containerWidth > 0 ? Math.max(320, containerWidth - 28) : undefined;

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

  const parsedFiles = useMemo(() => {
    return files.map((file) => {
      const hunks = file.isBinary ? [] : parsePatchHunks(file.patch);
      const renderedKeys = new Set<string>();
      const splitHunks = hunks.map((hunk) => {
        for (const l of hunk.lines) {
          if (l.leftLine !== null) {
            renderedKeys.add(`${file.path}:${l.leftLine}:LEFT`);
          }
          if (l.type !== 'del' && l.rightLine !== null) {
            renderedKeys.add(`${file.path}:${l.rightLine}:RIGHT`);
          }
        }
        return {
          hunk,
          splitRows: buildSplitRows(hunk.lines),
        };
      });

      const outOfHunkDrafts = drafts.filter(
        (d) =>
          d.file === file.path &&
          !renderedKeys.has(`${d.file}:${d.line}:${d.side}`),
      );

      return {
        file,
        hunks: splitHunks,
        outOfHunkDrafts,
      };
    });
  }, [files, drafts]);

  const snippetByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const pf of parsedFiles) {
      for (const { hunk } of pf.hunks) {
        for (const l of hunk.lines) {
          const text = formatDiffLine(l);
          if (l.leftLine !== null) {
            map.set(`${pf.file.path}:LEFT:${l.leftLine}`, text);
          }
          if (l.type !== 'del' && l.rightLine !== null) {
            map.set(`${pf.file.path}:RIGHT:${l.rightLine}`, text);
          }
        }
      }
    }
    return map;
  }, [parsedFiles]);

  const handleLineNumberClick = useCallback(
    (
      e: React.MouseEvent,
      filePath: string,
      side: CommentSide,
      lineNum: number,
      hunkLines: readonly ParsedDiffLine[],
      hIdx: number,
    ) => {
      if (!onAddQuote) return;
      const anchor = quoteAnchorRef.current;
      if (
        e.shiftKey &&
        anchor &&
        anchor.file === filePath &&
        anchor.side === side &&
        anchor.hIdx === hIdx
      ) {
        const startLine = Math.min(anchor.line, lineNum);
        const endLine = Math.max(anchor.line, lineNum);
        const snippet = buildRangeSnippet(hunkLines, side, startLine, endLine);
        onAddQuote({ file: filePath, side, startLine, endLine, snippet });
      } else {
        const snippet =
          snippetByKey.get(`${filePath}:${side}:${lineNum}`) ??
          buildRangeSnippet(hunkLines, side, lineNum, lineNum);
        onAddQuote({
          file: filePath,
          side,
          startLine: lineNum,
          endLine: lineNum,
          snippet,
        });
      }
      quoteAnchorRef.current = { file: filePath, side, line: lineNum, hIdx };
    },
    [onAddQuote, snippetByKey],
  );

  const handleQuoteDraft = useCallback(
    (draft: DraftComment) => {
      if (!onAddQuote) return;
      const snippet =
        snippetByKey.get(`${draft.file}:${draft.side}:${draft.line}`) ?? '';
      onAddQuote({
        file: draft.file,
        side: draft.side,
        startLine: draft.line,
        endLine: draft.line,
        snippet,
        draftBody: draft.body,
      });
    },
    [onAddQuote, snippetByKey],
  );

  const filePathSet = useMemo(() => new Set(files.map((f) => f.path)), [files]);

  const unmatchedFileDrafts = useMemo(
    () => drafts.filter((d) => !filePathSet.has(d.file)),
    [drafts, filePathSet],
  );

  // Order all drafts in visual top-to-bottom document order for Draft 1/N stepper
  const orderedDrafts = useMemo(() => {
    const fileOrder = new Map(files.map((f, idx) => [f.path, idx]));
    return [...drafts].sort((a, b) => {
      const fa = fileOrder.get(a.file) ?? Number.MAX_SAFE_INTEGER;
      const fb = fileOrder.get(b.file) ?? Number.MAX_SAFE_INTEGER;
      if (fa !== fb) return fa - fb;
      if (a.line !== b.line) return a.line - b.line;
      if (a.side !== b.side) return a.side === 'LEFT' ? -1 : 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [drafts, files]);

  const scrollToElementById = useCallback(
    (elementId: string, block: ScrollLogicalPosition = 'center') => {
      const attempt = (tries: number) => {
        const el = document.getElementById(elementId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block });
          return;
        }
        if (tries > 0) {
          requestAnimationFrame(() => attempt(tries - 1));
        }
      };
      requestAnimationFrame(() => attempt(4));
    },
    [],
  );

  const draftCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of drafts) {
      counts.set(d.file, (counts.get(d.file) ?? 0) + 1);
    }
    return counts;
  }, [drafts]);

  const jumpToDraft = useCallback(
    (draft: DraftComment) => {
      setCollapsedFiles((prev) =>
        prev[draft.file] ? { ...prev, [draft.file]: false } : prev,
      );
      setActiveDraftId(draft.id);
      setActiveFilePath(draft.file);
      onActiveFileChange?.(draft.file);
      scrollToElementById(`diff-draft-${draft.id}`, 'center');
    },
    [onActiveFileChange, scrollToElementById],
  );

  const jumpToFile = useCallback(
    (filePath: string) => {
      setCollapsedFiles((prev) =>
        prev[filePath] ? { ...prev, [filePath]: false } : prev,
      );
      setActiveFilePath(filePath);
      onActiveFileChange?.(filePath);
      const firstFileDraft = orderedDrafts.find((d) => d.file === filePath);
      if (firstFileDraft) {
        setActiveDraftId(firstFileDraft.id);
        scrollToElementById(`diff-draft-${firstFileDraft.id}`, 'center');
      } else {
        scrollToElementById(`diff-file-${filePath}`, 'start');
      }
    },
    [orderedDrafts, onActiveFileChange, scrollToElementById],
  );

  // Explicit jump target from Action Plan Checklist or File Strip
  useEffect(() => {
    if (!jumpTarget || jumpTarget.seq === lastJumpSeqRef.current) return;
    lastJumpSeqRef.current = jumpTarget.seq;
    // Sync autoScrollKey so switching tabs alongside an explicit jump doesn't override it
    if (autoScrollKey !== undefined) {
      lastAutoScrollKeyRef.current = autoScrollKey;
    }

    if (jumpTarget.draftId) {
      const match = orderedDrafts.find((d) => d.id === jumpTarget.draftId);
      if (match) {
        jumpToDraft(match);
        return;
      }
    }

    if (jumpTarget.file && jumpTarget.line !== undefined && jumpTarget.side) {
      setCollapsedFiles((prev) =>
        prev[jumpTarget.file!] ? { ...prev, [jumpTarget.file!]: false } : prev,
      );
      setActiveFilePath(jumpTarget.file);
      onActiveFileChange?.(jumpTarget.file);
      scrollToElementById(
        `diff-line-${jumpTarget.file}:${jumpTarget.side}:${jumpTarget.line}`,
        'center',
      );
      return;
    }

    if (jumpTarget.file) {
      jumpToFile(jumpTarget.file);
    }
  }, [
    jumpTarget,
    autoScrollKey,
    orderedDrafts,
    jumpToDraft,
    jumpToFile,
    onActiveFileChange,
    scrollToElementById,
  ]);

  // Auto-scroll to first finding when entering Changed Files tab or opening a PR on Changed Files
  useEffect(() => {
    if (autoScrollKey === undefined || autoScrollKey === lastAutoScrollKeyRef.current) {
      return;
    }
    lastAutoScrollKeyRef.current = autoScrollKey;
    const first = orderedDrafts[0];
    if (first) {
      jumpToDraft(first);
    } else {
      setActiveDraftId(null);
    }
  }, [autoScrollKey, orderedDrafts, jumpToDraft]);

  const activeDraftIndex = useMemo(() => {
    if (orderedDrafts.length === 0) return -1;
    const idx = activeDraftId
      ? orderedDrafts.findIndex((d) => d.id === activeDraftId)
      : -1;
    return idx >= 0 ? idx : 0;
  }, [orderedDrafts, activeDraftId]);

  const stepDraft = (delta: 1 | -1) => {
    if (orderedDrafts.length === 0) return;
    const hasActive =
      activeDraftId !== null &&
      orderedDrafts.some((d) => d.id === activeDraftId);
    let nextIdx: number;
    if (!hasActive) {
      nextIdx = delta === 1 ? 0 : orderedDrafts.length - 1;
    } else {
      nextIdx =
        (activeDraftIndex + delta + orderedDrafts.length) % orderedDrafts.length;
    }
    const target = orderedDrafts[nextIdx];
    if (target) {
      jumpToDraft(target);
    }
  };

  const toggleFile = (filePath: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [filePath]: !prev[filePath] }));
  };

  const buildAttachmentNodes = (
    filePath: string,
    leftLine: number | null,
    rightLine: number | null,
  ): React.ReactNode[] => {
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
            highlighted={d.id === activeDraftId}
            showEngineBadge={showEngineBadges}
            onUpdate={onUpdateDraft}
            onDelete={onDeleteDraft}
            onQuote={onAddQuote ? handleQuoteDraft : undefined}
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
            highlighted={d.id === activeDraftId}
            showEngineBadge={showEngineBadges}
            onUpdate={onUpdateDraft}
            onDelete={onDeleteDraft}
            onQuote={onAddQuote ? handleQuoteDraft : undefined}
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

    return items;
  };

  const renderAttachmentRow = (
    key: string,
    colSpan: number,
    filePath: string,
    leftLine: number | null,
    rightLine: number | null,
  ) => {
    const items = buildAttachmentNodes(filePath, leftLine, rightLine);
    if (items.length === 0) return null;
    return (
      <tr key={key} className="bg-[var(--rh-bg)]">
        <td colSpan={colSpan} className="p-0">
          <div
            className="sticky left-0 px-3 py-1.5"
            style={
              attachmentMaxWidth
                ? { maxWidth: `${attachmentMaxWidth}px` }
                : undefined
            }
          >
            {items}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div ref={rootRef} className="flex flex-col">
      {/* Single-Row Sticky Diff Bar: File Tabs + ↑ 1/5 ↓ + Split/Unified */}
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)]/95 px-3 py-1.5 backdrop-blur-md">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {files.map((file) => {
            const count = draftCountByFile.get(file.path) ?? 0;
            const active = activeFilePath === file.path;
            const fileName = file.path.split('/').pop() ?? file.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => jumpToFile(file.path)}
                title={file.path}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${
                  active
                    ? 'border-[var(--rh-border-strong)] bg-[var(--rh-surface-2)] font-medium text-[var(--rh-text)]'
                    : 'border-transparent text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                }`}
              >
                <FileCode2
                  className={`h-3 w-3 shrink-0 ${
                    active ? 'text-[var(--rh-accent)]' : 'text-[var(--rh-muted)]'
                  }`}
                />
                <span className="max-w-44 truncate font-mono">{fileName}</span>
                {count > 0 && (
                  <span className="rounded bg-[var(--rh-accent-soft)] px-1 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-accent)]">
                    {count}
                  </span>
                )}
                <span className="font-mono text-[10px] tabular-nums text-emerald-600 dark:text-emerald-400">
                  +{file.additions}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-rose-600 dark:text-rose-400">
                  -{file.deletions}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {orderedDrafts.length > 0 && (
            <div className="inline-flex items-center rounded-md border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[11px] font-medium text-[var(--rh-accent)]">
              {orderedDrafts.length > 1 && (
                <button
                  type="button"
                  onClick={() => stepDraft(-1)}
                  title="Previous finding"
                  aria-label="Previous finding"
                  className="border-r border-[var(--rh-accent-border)] px-1.5 py-1 transition hover:bg-[var(--rh-accent)]/15"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => stepDraft(1)}
                title="Jump to next finding"
                className="inline-flex items-center gap-1 px-2 py-1 font-mono tabular-nums transition hover:bg-[var(--rh-accent)]/15"
              >
                <span>
                  {activeDraftIndex + 1}/{orderedDrafts.length}
                </span>
                <ArrowDown className="h-3 w-3" />
              </button>
            </div>
          )}

          {isNarrow && (
            <span
              className="rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)]"
              title="Viewport narrower than 920px; automatically switched to Unified diff"
            >
              Auto Unified
            </span>
          )}
          <div className="inline-flex rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-0.5">
            <button
              type="button"
              disabled={isNarrow}
              onClick={() => setPreferredMode('split')}
              title={
                isNarrow
                  ? 'Widen pane (>= 920px) for Split view'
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
            <button
              type="button"
              onClick={() => setPreferredMode('unified')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                viewMode === 'unified'
                  ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
                  : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
              }`}
            >
              <Rows3 className="h-3 w-3" /> Unified
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-3 p-3.5">
        {parsedFiles.map(({ file, hunks, outOfHunkDrafts }) => {
          const collapsed = !!collapsedFiles[file.path];
          const badge = statusBadge(file.status);
          const fileDraftCount = drafts.filter((d) => d.file === file.path).length;

          return (
            <section
              key={file.path}
              id={`diff-file-${file.path}`}
              className="overflow-hidden rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)]"
            >
              <button
                type="button"
                onClick={() => toggleFile(file.path)}
                className="flex w-full items-center justify-between border-b border-[var(--rh-border)] bg-[var(--rh-surface-2)]/55 px-3 py-2 text-left transition hover:bg-[var(--rh-surface-2)]"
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
                  <span className="truncate font-mono text-xs font-medium text-[var(--rh-text)]">
                    {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                  </span>
                  {fileDraftCount > 0 && (
                    <span className="rounded bg-[var(--rh-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--rh-accent)]">
                      {fileDraftCount} draft{fileDraftCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +{file.additions}
                  </span>
                  <span className="text-rose-600 dark:text-rose-400">
                    -{file.deletions}
                  </span>
                </div>
              </button>

              {!collapsed && outOfHunkDrafts.length > 0 && (
                <div className="border-b border-[var(--rh-border)] bg-[var(--rh-bg)] px-3 py-2">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
                    File-level / out-of-hunk drafts
                  </div>
                  {outOfHunkDrafts.map((d) => (
                    <InlineDraftStrip
                      key={`ooh-${d.id}`}
                      draft={d}
                      highlighted={d.id === activeDraftId}
                      showEngineBadge={showEngineBadges}
                      onUpdate={onUpdateDraft}
                      onDelete={onDeleteDraft}
                      onQuote={onAddQuote ? handleQuoteDraft : undefined}
                    />
                  ))}
                </div>
              )}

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
                  <div
                    key={hIdx}
                    className="border-t border-[var(--rh-border)] first:border-t-0"
                  >
                    <div className="bg-[var(--rh-surface-2)]/40 px-3 py-1 font-mono text-[11px] text-[var(--rh-muted)]">
                      {hunk.header}
                    </div>

                    <div className="overflow-x-auto">
                      {viewMode === 'unified' ? (
                        <table className="w-full border-collapse font-mono text-[12px] leading-5">
                          <tbody>
                            {hunk.lines.map((line: ParsedDiffLine, lIdx: number) => {
                              const targetLine = line.rightLine ?? line.leftLine;
                              const targetSide: CommentSide =
                                line.type === 'del' ? 'LEFT' : 'RIGHT';
                              const rowBgClass =
                                line.type === 'add'
                                  ? 'bg-[var(--rh-add-bg)]'
                                  : line.type === 'del'
                                    ? 'bg-[var(--rh-del-bg)]'
                                    : 'hover:bg-[var(--rh-row-hover)]';
                              const prefix =
                                line.type === 'add'
                                  ? '+'
                                  : line.type === 'del'
                                    ? '-'
                                    : ' ';

                              return (
                                <React.Fragment key={lIdx}>
                                  <tr
                                    id={`diff-line-${file.path}:${targetSide}:${targetLine ?? 0}`}
                                    className={`group transition-colors ${rowBgClass}`}
                                  >
                                    <td
                                      onClick={
                                        line.leftLine !== null && onAddQuote
                                          ? (e) =>
                                              handleLineNumberClick(
                                                e,
                                                file.path,
                                                'LEFT',
                                                line.leftLine!,
                                                hunk.lines,
                                                hIdx,
                                              )
                                          : undefined
                                      }
                                      title={
                                        line.leftLine !== null && onAddQuote
                                          ? 'Click to quote line for AI · Shift+Click for range'
                                          : undefined
                                      }
                                      className={`w-11 min-w-[2.75rem] select-none border-r border-[var(--rh-border)] px-1.5 text-right align-top text-[11px] tabular-nums transition-colors ${
                                        line.leftLine !== null &&
                                        isLineQuoted(quotes, file.path, 'LEFT', line.leftLine)
                                          ? 'bg-[var(--rh-accent-soft)] font-semibold text-[var(--rh-accent)]'
                                          : 'text-[var(--rh-muted)]'
                                      } ${
                                        line.leftLine !== null && onAddQuote
                                          ? 'cursor-pointer hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]'
                                          : ''
                                      }`}
                                    >
                                      {line.leftLine ?? ''}
                                    </td>
                                    <td
                                      onClick={
                                        line.rightLine !== null && onAddQuote
                                          ? (e) =>
                                              handleLineNumberClick(
                                                e,
                                                file.path,
                                                'RIGHT',
                                                line.rightLine!,
                                                hunk.lines,
                                                hIdx,
                                              )
                                          : undefined
                                      }
                                      title={
                                        line.rightLine !== null && onAddQuote
                                          ? 'Click to quote line for AI · Shift+Click for range'
                                          : undefined
                                      }
                                      className={`w-11 min-w-[2.75rem] select-none border-r border-[var(--rh-border)] px-1.5 text-right align-top text-[11px] tabular-nums transition-colors ${
                                        line.rightLine !== null &&
                                        isLineQuoted(quotes, file.path, 'RIGHT', line.rightLine)
                                          ? 'bg-[var(--rh-accent-soft)] font-semibold text-[var(--rh-accent)]'
                                          : 'text-[var(--rh-muted)]'
                                      } ${
                                        line.rightLine !== null && onAddQuote
                                          ? 'cursor-pointer hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]'
                                          : ''
                                      }`}
                                    >
                                      {line.rightLine ?? ''}
                                    </td>
                                    <td className="w-6 min-w-[1.5rem] text-center align-middle">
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
                                          className="hidden rounded bg-[var(--rh-btn-primary-bg)] p-0.5 text-[var(--rh-btn-primary-text)] group-hover:inline-flex"
                                        >
                                          <Plus className="h-2.5 w-2.5" />
                                        </button>
                                      )}
                                    </td>
                                    <td className="whitespace-pre px-2 py-0.5 align-top">
                                      <span className="select-none opacity-60">
                                        {prefix}
                                      </span>
                                      {line.content}
                                    </td>
                                  </tr>
                                  {renderAttachmentRow(
                                    `att-${lIdx}`,
                                    4,
                                    file.path,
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
                                    {/* LEFT SIDE */}
                                    <td
                                      id={
                                        leftLineNum !== null
                                          ? `diff-line-${file.path}:LEFT:${leftLineNum}`
                                          : undefined
                                      }
                                      onClick={
                                        leftLineNum !== null && onAddQuote
                                          ? (e) =>
                                              handleLineNumberClick(
                                                e,
                                                file.path,
                                                'LEFT',
                                                leftLineNum,
                                                hunk.lines,
                                                hIdx,
                                              )
                                          : undefined
                                      }
                                      title={
                                        leftLineNum !== null && onAddQuote
                                          ? 'Click to quote line for AI · Shift+Click for range'
                                          : undefined
                                      }
                                      className={`select-none border-r border-[var(--rh-border)] px-1.5 text-right align-top text-[11px] tabular-nums transition-colors ${
                                        leftLineNum !== null &&
                                        isLineQuoted(quotes, file.path, 'LEFT', leftLineNum)
                                          ? 'bg-[var(--rh-accent-soft)] font-semibold text-[var(--rh-accent)]'
                                          : `text-[var(--rh-muted)] ${leftBgClass}`
                                      } ${
                                        leftLineNum !== null && onAddQuote
                                          ? 'cursor-pointer hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]'
                                          : ''
                                      }`}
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
                                            setComposer({
                                              file: file.path,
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

                                    {/* RIGHT SIDE */}
                                    <td
                                      id={
                                        rightLineNum !== null
                                          ? `diff-line-${file.path}:RIGHT:${rightLineNum}`
                                          : undefined
                                      }
                                      onClick={
                                        rightLineNum !== null && onAddQuote
                                          ? (e) =>
                                              handleLineNumberClick(
                                                e,
                                                file.path,
                                                'RIGHT',
                                                rightLineNum,
                                                hunk.lines,
                                                hIdx,
                                              )
                                          : undefined
                                      }
                                      title={
                                        rightLineNum !== null && onAddQuote
                                          ? 'Click to quote line for AI · Shift+Click for range'
                                          : undefined
                                      }
                                      className={`select-none border-r border-[var(--rh-border)] px-1.5 text-right align-top text-[11px] tabular-nums transition-colors ${
                                        rightLineNum !== null &&
                                        isLineQuoted(quotes, file.path, 'RIGHT', rightLineNum)
                                          ? 'bg-[var(--rh-accent-soft)] font-semibold text-[var(--rh-accent)]'
                                          : `text-[var(--rh-muted)] ${rightBgClass}`
                                      } ${
                                        rightLineNum !== null && onAddQuote
                                          ? 'cursor-pointer hover:bg-[var(--rh-accent-soft)] hover:text-[var(--rh-accent)]'
                                          : ''
                                      }`}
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
                                            setComposer({
                                              file: file.path,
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
                                    file.path,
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
                ))}
            </section>
          );
        })}

        {unmatchedFileDrafts.length > 0 && (
          <section className="rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] p-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--rh-muted)]">
              General / unmatched file drafts
            </div>
            {unmatchedFileDrafts.map((d) => (
              <InlineDraftStrip
                key={`unmatched-${d.id}`}
                draft={d}
                highlighted={d.id === activeDraftId}
                showEngineBadge={showEngineBadges}
                onUpdate={onUpdateDraft}
                onDelete={onDeleteDraft}
                onQuote={onAddQuote ? handleQuoteDraft : undefined}
              />
            ))}
          </section>
        )}
      </div>
    </div>
  );
};
