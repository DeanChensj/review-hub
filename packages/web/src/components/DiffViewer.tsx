import {
  type CommentSeverity,
  type CommentSide,
  type DiffFile,
  type DraftComment,
  isGeneratedOrLockfilePath,
  type ReviewThread,
} from '@review-hub/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeDraftPlacements,
  buildSplitRows,
  computeDefaultCollapsedFiles,
  getOriginalDiffLines,
  type ParsedDiffLine,
  type ParsedHunk,
  parsePatchHunks,
  sortDiffFilesByDrafts,
  type SplitDiffRow,
} from '../lib/diff.js';
import type { DiffQuote, DiffQuoteInput } from '../lib/diff-quotes.js';
import { DiffHunkTable } from './diff/DiffHunkTable.js';
import { DiffThreadBox } from './diff/DiffThreadBox.js';
import { DiffToolbar } from './diff/DiffToolbar.js';
import { InlineDraftComposer } from './diff/InlineDraftComposer.js';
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
  sidebarOpen?: boolean;
  onCollapseSidebarForSplit?: () => void;
  onActiveFileChange?: (filePath: string) => void;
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

const NARROW_SPLIT_THRESHOLD_PX = 720;
const HARD_MIN_SPLIT_PX = 560;
const DIFF_VIEW_MODE_STORAGE_KEY = 'rh-diff-view-mode';

function readStoredDiffViewMode(): 'split' | 'unified' {
  try {
    const saved = localStorage.getItem(DIFF_VIEW_MODE_STORAGE_KEY);
    if (saved === 'split' || saved === 'unified') {
      return saved;
    }
  } catch {
    // ignore storage access errors
  }
  return 'unified';
}

function statusBadge(status: DiffFile['status']): { label: string; cls: string } {
  switch (status) {
    case 'added':
      return {
        label: 'A',
        cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      };
    case 'removed':
      return {
        label: 'D',
        cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
      };
    case 'renamed':
      return { label: 'R', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' };
    default:
      return {
        label: 'M',
        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
      };
  }
}

function formatDiffLine(line: ParsedDiffLine): string {
  const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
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
  sidebarOpen,
  onCollapseSidebarForSplit,
  onActiveFileChange,
  onAddQuote,
  onCreateDraft,
  onUpdateDraft,
  onDeleteDraft,
}) => {
  const [preferredMode, setPreferredMode] = useState<'split' | 'unified'>(
    readStoredDiffViewMode,
  );
  useEffect(() => {
    try {
      localStorage.setItem(DIFF_VIEW_MODE_STORAGE_KEY, preferredMode);
    } catch {
      // ignore storage quota/access errors
    }
  }, [preferredMode]);
  const [containerWidth, setContainerWidth] = useState(0);
  const [collapsedOverrides, setCollapsedOverrides] = useState<
    Record<string, boolean>
  >({});
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [composerTarget, setComposerTarget] = useState<{
    file: string;
    line: number;
    side: CommentSide;
  } | null>(null);
  const [snappingDraftId, setSnappingDraftId] = useState<string | null>(null);
  const [snapErrorByDraftId, setSnapErrorByDraftId] = useState<
    Record<string, string>
  >({});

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

  const canAutoCollapseForSplit = Boolean(sidebarOpen && onCollapseSidebarForSplit);
  const isTooNarrowForSplit =
    containerWidth > 0 &&
    containerWidth <
      (canAutoCollapseForSplit ? NARROW_SPLIT_THRESHOLD_PX : HARD_MIN_SPLIT_PX);
  const splitDisabled =
    containerWidth > 0 &&
    containerWidth < HARD_MIN_SPLIT_PX &&
    !canAutoCollapseForSplit;
  const viewMode: 'split' | 'unified' = isTooNarrowForSplit
    ? 'unified'
    : preferredMode;
  const handleSelectViewMode = useCallback(
    (mode: 'split' | 'unified') => {
      setPreferredMode(mode);
      if (mode === 'split' && isTooNarrowForSplit && canAutoCollapseForSplit) {
        onCollapseSidebarForSplit!();
      }
    },
    [isTooNarrowForSplit, canAutoCollapseForSplit, onCollapseSidebarForSplit],
  );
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

  const draftCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of drafts) counts.set(d.file, (counts.get(d.file) ?? 0) + 1);
    return counts;
  }, [drafts]);

  const threadCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of threads) {
      if (t.path) {
        counts.set(t.path, (counts.get(t.path) ?? 0) + 1);
      }
    }
    return counts;
  }, [threads]);

  const filesSignature = useMemo(
    () => files.map((f) => f.path).join('\0'),
    [files],
  );
  const prevFilesSignatureRef = useRef(filesSignature);
  useEffect(() => {
    if (prevFilesSignatureRef.current !== filesSignature) {
      prevFilesSignatureRef.current = filesSignature;
      setCollapsedOverrides({});
    }
  }, [filesSignature]);

  const sortedFiles = useMemo(
    () => sortDiffFilesByDrafts(files, draftCountByFile),
    [files, draftCountByFile],
  );

  const draftPlacements = useMemo(
    () => analyzeDraftPlacements(drafts, sortedFiles),
    [drafts, sortedFiles],
  );

  const defaultCollapsed = useMemo(
    () =>
      computeDefaultCollapsedFiles(
        sortedFiles,
        draftCountByFile,
        threadCountByFile,
      ),
    [sortedFiles, draftCountByFile, threadCountByFile],
  );

  const isFileCollapsed = useCallback(
    (path: string) => collapsedOverrides[path] ?? defaultCollapsed[path] ?? false,
    [collapsedOverrides, defaultCollapsed],
  );

  const hasCollapsedFiles = useMemo(
    () => sortedFiles.some((f) => isFileCollapsed(f.path)),
    [sortedFiles, isFileCollapsed],
  );

  const handleExpandAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const f of sortedFiles) next[f.path] = false;
    setCollapsedOverrides(next);
  }, [sortedFiles]);

  const handleCollapseAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const f of sortedFiles) next[f.path] = true;
    setCollapsedOverrides(next);
  }, [sortedFiles]);

  const parsedFileByPath = useMemo(() => {
    const map = new Map<
      string,
      {
        hunks: Array<{ hunk: ParsedHunk; splitRows: SplitDiffRow[] }>;
        renderedKeys: Set<string>;
      }
    >();
    for (const file of files) {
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
        return { hunk, splitRows: buildSplitRows(hunk.lines) };
      });
      map.set(file.path, { hunks: splitHunks, renderedKeys });
    }
    return map;
  }, [files]);

  const outOfHunkDraftsByFile = useMemo(() => {
    const map = new Map<string, DraftComment[]>();
    for (const d of drafts) {
      const parsed = parsedFileByPath.get(d.file);
      if (!parsed) continue;
      if (!parsed.renderedKeys.has(`${d.file}:${d.line}:${d.side}`)) {
        const list = map.get(d.file);
        if (list) list.push(d);
        else map.set(d.file, [d]);
      }
    }
    return map;
  }, [drafts, parsedFileByPath]);

  const parsedFiles = useMemo(
    () =>
      sortedFiles.map((file) => ({
        file,
        hunks: parsedFileByPath.get(file.path)?.hunks ?? [],
        outOfHunkDrafts: outOfHunkDraftsByFile.get(file.path) ?? [],
      })),
    [sortedFiles, parsedFileByPath, outOfHunkDraftsByFile],
  );

  const snippetByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const [filePath, parsed] of parsedFileByPath.entries()) {
      for (const { hunk } of parsed.hunks) {
        for (const l of hunk.lines) {
          const text = formatDiffLine(l);
          if (l.leftLine !== null) map.set(`${filePath}:LEFT:${l.leftLine}`, text);
          if (l.type !== 'del' && l.rightLine !== null) {
            map.set(`${filePath}:RIGHT:${l.rightLine}`, text);
          }
        }
      }
    }
    return map;
  }, [parsedFileByPath]);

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

  const handleStartComment = useCallback(
    (filePath: string, side: CommentSide, lineNum: number) => {
      setComposerTarget({ file: filePath, side, line: lineNum });
    },
    [],
  );

  const handleSubmitComposer = useCallback(
    async (input: {
      file: string;
      line: number;
      side: CommentSide;
      severity: CommentSeverity;
      body: string;
    }) => {
      if (!onCreateDraft) return;
      await onCreateDraft(input);
      setComposerTarget(null);
    },
    [onCreateDraft],
  );

  const handleSnapOutOfHunkDraft = useCallback(
    async (draft: DraftComment, nextLine: number, nextSide: CommentSide) => {
      setSnappingDraftId(draft.id);
      setSnapErrorByDraftId((prev) => {
        if (!(draft.id in prev)) return prev;
        const next = { ...prev };
        delete next[draft.id];
        return next;
      });
      try {
        await onUpdateDraft(draft.id, { line: nextLine, side: nextSide });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setSnapErrorByDraftId((prev) => ({ ...prev, [draft.id]: msg }));
      } finally {
        setSnappingDraftId((cur) => (cur === draft.id ? null : cur));
      }
    },
    [onUpdateDraft],
  );

  const handleQuoteDraft = useCallback(
    (draft: DraftComment) => {
      if (!onAddQuote) return;
      onAddQuote({
        file: draft.file,
        side: draft.side,
        startLine: draft.line,
        endLine: draft.line,
        snippet: snippetByKey.get(`${draft.file}:${draft.side}:${draft.line}`) ?? '',
        draftBody: draft.body,
      });
    },
    [onAddQuote, snippetByKey],
  );

  const filePathSet = useMemo(
    () => new Set(sortedFiles.map((f) => f.path)),
    [sortedFiles],
  );
  const unmatchedFileDrafts = useMemo(
    () => drafts.filter((d) => !filePathSet.has(d.file)),
    [drafts, filePathSet],
  );

  const orderedDrafts = useMemo(() => {
    const fileOrder = new Map(sortedFiles.map((f, idx) => [f.path, idx]));
    return [...drafts].sort((a, b) => {
      const fa = fileOrder.get(a.file) ?? Number.MAX_SAFE_INTEGER;
      const fb = fileOrder.get(b.file) ?? Number.MAX_SAFE_INTEGER;
      if (fa !== fb) return fa - fb;
      if (a.line !== b.line) return a.line - b.line;
      if (a.side !== b.side) return a.side === 'LEFT' ? -1 : 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [drafts, sortedFiles]);

  const scrollToElementById = useCallback(
    (elementId: string, block: ScrollLogicalPosition = 'center') => {
      const attempt = (tries: number) => {
        const el = document.getElementById(elementId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block });
          return;
        }
        if (tries > 0) requestAnimationFrame(() => attempt(tries - 1));
      };
      requestAnimationFrame(() => attempt(4));
    },
    [],
  );

  const jumpToDraft = useCallback(
    (draft: DraftComment) => {
      setCollapsedOverrides((prev) =>
        prev[draft.file] === false ? prev : { ...prev, [draft.file]: false },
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
      setCollapsedOverrides((prev) =>
        prev[filePath] === false ? prev : { ...prev, [filePath]: false },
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

  useEffect(() => {
    if (!jumpTarget || jumpTarget.seq === lastJumpSeqRef.current) return;
    lastJumpSeqRef.current = jumpTarget.seq;
    if (autoScrollKey !== undefined) lastAutoScrollKeyRef.current = autoScrollKey;

    if (jumpTarget.draftId) {
      const match = orderedDrafts.find((d) => d.id === jumpTarget.draftId);
      if (match) {
        jumpToDraft(match);
        return;
      }
    }
    if (jumpTarget.file && jumpTarget.line !== undefined && jumpTarget.side) {
      setCollapsedOverrides((prev) =>
        prev[jumpTarget.file!] === false
          ? prev
          : { ...prev, [jumpTarget.file!]: false },
      );
      setActiveFilePath(jumpTarget.file);
      onActiveFileChange?.(jumpTarget.file);
      scrollToElementById(
        `diff-line-${jumpTarget.file}:${jumpTarget.side}:${jumpTarget.line}`,
        'center',
      );
      return;
    }
    if (jumpTarget.file) jumpToFile(jumpTarget.file);
  }, [
    jumpTarget,
    autoScrollKey,
    orderedDrafts,
    jumpToDraft,
    jumpToFile,
    onActiveFileChange,
    scrollToElementById,
  ]);

  useEffect(() => {
    if (autoScrollKey === undefined || autoScrollKey === lastAutoScrollKeyRef.current) {
      return;
    }
    lastAutoScrollKeyRef.current = autoScrollKey;
    const first = orderedDrafts[0];
    if (first) jumpToDraft(first);
    else setActiveDraftId(null);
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
      activeDraftId !== null && orderedDrafts.some((d) => d.id === activeDraftId);
    const nextIdx = !hasActive
      ? delta === 1
        ? 0
        : orderedDrafts.length - 1
      : (activeDraftIndex + delta + orderedDrafts.length) % orderedDrafts.length;
    const target = orderedDrafts[nextIdx];
    if (target) jumpToDraft(target);
  };

  const renderAttachmentRow = (
    key: string,
    colSpan: number,
    filePath: string,
    leftLine: number | null,
    rightLine: number | null,
  ) => {
    const items: React.ReactNode[] = [];
    for (const side of ['LEFT', 'RIGHT'] as const) {
      const line = side === 'LEFT' ? leftLine : rightLine;
      if (line === null) continue;
      (threadsByKey.get(`${filePath}:${line}:${side}`) ?? []).forEach((t) =>
        items.push(<DiffThreadBox key={`t-${t.id}`} thread={t} />),
      );
      (draftsByKey.get(`${filePath}:${line}:${side}`) ?? []).forEach((d) => {
        const placement = draftPlacements.get(d.id);
        const origLines = getOriginalDiffLines(
          files,
          d.file,
          d.side,
          d.line,
          d.startLine,
        );
        const willDegrade =
          d.side === 'LEFT' ||
          placement?.inHunk === false ||
          Boolean(placement?.rangeInvalid);
        items.push(
          <InlineDraftStrip
            key={`d-${d.id}`}
            draft={d}
            highlighted={d.id === activeDraftId}
            showEngineBadge={showEngineBadges}
            originalLines={origLines}
            willDegradeSuggestion={willDegrade}
            onUpdate={onUpdateDraft}
            onDelete={onDeleteDraft}
            onQuote={onAddQuote ? handleQuoteDraft : undefined}
          />,
        );
      });
      if (
        onCreateDraft &&
        composerTarget &&
        composerTarget.file === filePath &&
        composerTarget.side === side &&
        composerTarget.line === line
      ) {
        const origLine = getOriginalDiffLines(files, filePath, side, line)?.[0];
        items.push(
          <InlineDraftComposer
            key={`composer-${filePath}:${side}:${line}`}
            file={filePath}
            line={line}
            side={side}
            originalLineContent={origLine}
            onSubmit={handleSubmitComposer}
            onCancel={() => setComposerTarget(null)}
          />,
        );
      }
    }
    if (items.length === 0) return null;
    return (
      <tr key={key} className="bg-[var(--rh-bg)]">
        <td colSpan={colSpan} className="p-0">
          <div
            className="sticky left-0 px-3 py-1.5"
            style={
              attachmentMaxWidth ? { maxWidth: `${attachmentMaxWidth}px` } : undefined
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
      <DiffToolbar
        files={sortedFiles}
        draftCountByFile={draftCountByFile}
        activeFilePath={activeFilePath}
        onJumpToFile={jumpToFile}
        hasCollapsedFiles={hasCollapsedFiles}
        onExpandAll={handleExpandAll}
        onCollapseAll={handleCollapseAll}
        orderedDraftCount={orderedDrafts.length}
        activeDraftIndex={activeDraftIndex}
        onStepDraft={stepDraft}
        isNarrow={isTooNarrowForSplit}
        splitDisabled={splitDisabled}
        willCollapseSidebar={isTooNarrowForSplit && canAutoCollapseForSplit}
        viewMode={viewMode}
        onSetPreferredMode={handleSelectViewMode}
      />

      <div className="space-y-3 p-3.5">
        {parsedFiles.map(({ file, hunks, outOfHunkDrafts }) => {
          const collapsed = isFileCollapsed(file.path);
          const badge = statusBadge(file.status);
          const fileDraftCount = draftCountByFile.get(file.path) ?? 0;
          const isGenerated = isGeneratedOrLockfilePath(file.path);

          return (
            <section
              key={file.path}
              id={`diff-file-${file.path}`}
              className="overflow-hidden rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)]"
            >
              <button
                type="button"
                onClick={() =>
                  setCollapsedOverrides((prev) => ({
                    ...prev,
                    [file.path]: !isFileCollapsed(file.path),
                  }))
                }
                className={`flex w-full items-center justify-between bg-[var(--rh-surface-2)]/55 px-3 py-2 text-left transition hover:bg-[var(--rh-surface-2)] ${
                  collapsed ? '' : 'border-b border-[var(--rh-border)]'
                }`}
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
                  {isGenerated && (
                    <span className="shrink-0 text-[10px] text-[var(--rh-muted)]">
                      generated
                    </span>
                  )}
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
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    <span>File-level / out-of-hunk drafts</span>
                    <span className="font-normal normal-case tracking-normal text-[var(--rh-muted)]">
                      Outside diff hunk — will merge into review body on publish unless snapped
                    </span>
                  </div>
                  {outOfHunkDrafts.map((d) => {
                    const placement = draftPlacements.get(d.id);
                    const snapLine = placement?.nearestLine;
                    const snapError = snapErrorByDraftId[d.id];
                    const isSnapping = snappingDraftId === d.id;
                    return (
                      <div key={`ooh-${d.id}`}>
                        {snapLine !== undefined && (
                          <div className="mb-1 flex flex-wrap items-center justify-end gap-2">
                            {snapError && (
                              <span className="text-[10.5px] text-rose-600 dark:text-rose-400">
                                Failed to snap: {snapError}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isSnapping}
                              title={
                                placement?.nearestLineContent?.trim()
                                  ? `L${snapLine}: ${placement.nearestLineContent.trim()}`
                                  : `Snap to line ${snapLine}`
                              }
                              onClick={() =>
                                void handleSnapOutOfHunkDraft(
                                  d,
                                  snapLine,
                                  placement?.nearestSide ?? d.side,
                                )
                              }
                              className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-200"
                            >
                              {isSnapping
                                ? 'Snapping...'
                                : `Snap L${d.line} → L${snapLine}`}
                            </button>
                          </div>
                        )}
                        <InlineDraftStrip
                          draft={d}
                          highlighted={d.id === activeDraftId}
                          showEngineBadge={showEngineBadges}
                          willDegradeSuggestion={true}
                          onUpdate={onUpdateDraft}
                          onDelete={onDeleteDraft}
                          onQuote={onAddQuote ? handleQuoteDraft : undefined}
                        />
                      </div>
                    );
                  })}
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
                  <DiffHunkTable
                    key={hIdx}
                    filePath={file.path}
                    hIdx={hIdx}
                    hunkHeader={hunk.header}
                    hunkLines={hunk.lines}
                    splitRows={splitRows}
                    viewMode={viewMode}
                    quotes={quotes}
                    canQuote={Boolean(onAddQuote)}
                    onLineNumberClick={handleLineNumberClick}
                    onStartComment={onCreateDraft ? handleStartComment : undefined}
                    renderAttachmentRow={renderAttachmentRow}
                  />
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
