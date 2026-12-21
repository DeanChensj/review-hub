import {
  type CommentSide,
  type DiffFile,
  type DraftComment,
  isGeneratedOrLockfilePath,
} from '@review-hub/shared';

export type DiffLineType = 'context' | 'add' | 'del';

export interface ParsedDiffLine {
  type: DiffLineType;
  leftLine: number | null;
  rightLine: number | null;
  content: string;
}

export interface ParsedHunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: ParsedDiffLine[];
}

export interface WordSegment {
  text: string;
  changed: boolean;
}

export interface SplitDiffRow {
  left: ParsedDiffLine | null;
  right: ParsedDiffLine | null;
  leftWords?: WordSegment[];
  rightWords?: WordSegment[];
}

const HUNK_HEADER_REGEX = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

export function parsePatchHunks(patch: string): ParsedHunk[] {
  if (!patch.trim()) {
    return [];
  }

  const rawLines = patch.split(/\r?\n/);
  const hunks: ParsedHunk[] = [];
  let current: ParsedHunk | null = null;
  let leftLine = 0;
  let rightLine = 0;

  for (const line of rawLines) {
    const match = HUNK_HEADER_REGEX.exec(line);
    if (match?.[1] && match[3]) {
      leftLine = Number(match[1]);
      rightLine = Number(match[3]);
      current = {
        header: line,
        oldStart: leftLine,
        newStart: rightLine,
        lines: [],
      };
      hunks.push(current);
      continue;
    }

    if (!current) {
      continue;
    }

    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }

    if (line.startsWith(' ')) {
      current.lines.push({
        type: 'context',
        leftLine,
        rightLine,
        content: line.slice(1),
      });
      leftLine += 1;
      rightLine += 1;
    } else if (line.startsWith('-')) {
      current.lines.push({
        type: 'del',
        leftLine,
        rightLine: null,
        content: line.slice(1),
      });
      leftLine += 1;
    } else if (line.startsWith('+')) {
      current.lines.push({
        type: 'add',
        leftLine: null,
        rightLine,
        content: line.slice(1),
      });
      rightLine += 1;
    }
  }

  return hunks;
}

function tokenizeWords(input: string): string[] {
  if (!input) return [];
  return input.match(/[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]/g) ?? [input];
}

function mergeSegments(segments: WordSegment[]): WordSegment[] {
  const merged: WordSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

/**
 * Computes fast token/word-level intraline diff segments between a removed line
 * and an added line using LCS over tokens (bounded for huge minified lines).
 */
export function computeWordDiff(
  oldLine: string,
  newLine: string,
): { left: WordSegment[]; right: WordSegment[] } {
  if (oldLine === newLine) {
    return {
      left: [{ text: oldLine, changed: false }],
      right: [{ text: newLine, changed: false }],
    };
  }

  const a = tokenizeWords(oldLine);
  const b = tokenizeWords(newLine);

  if (a.length * b.length > 20_000) {
    return {
      left: oldLine ? [{ text: oldLine, changed: true }] : [],
      right: newLine ? [{ text: newLine, changed: true }] : [],
    };
  }

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );

  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        row[j] = 1 + (nextRow[j + 1] ?? 0);
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const leftSegs: WordSegment[] = [];
  const rightSegs: WordSegment[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      leftSegs.push({ text: a[i]!, changed: false });
      rightSegs.push({ text: b[j]!, changed: false });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      leftSegs.push({ text: a[i]!, changed: true });
      i += 1;
    } else {
      rightSegs.push({ text: b[j]!, changed: true });
      j += 1;
    }
  }
  while (i < m) {
    leftSegs.push({ text: a[i]!, changed: true });
    i += 1;
  }
  while (j < n) {
    rightSegs.push({ text: b[j]!, changed: true });
    j += 1;
  }

  return {
    left: mergeSegments(leftSegs),
    right: mergeSegments(rightSegs),
  };
}

/**
 * Aligns unified hunk lines into side-by-side rows and attaches intraline
 * word-diff highlights for paired deletion/addition blocks.
 */
export function buildSplitRows(lines: ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.type === 'context') {
      rows.push({ left: cur, right: cur });
      i += 1;
      continue;
    }

    const dels: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i]?.type === 'del') {
      dels.push(lines[i]!);
      i += 1;
    }

    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i]?.type === 'add') {
      adds.push(lines[i]!);
      i += 1;
    }

    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      const left = dels[k] ?? null;
      const right = adds[k] ?? null;
      if (left && right) {
        const words = computeWordDiff(left.content, right.content);
        rows.push({
          left,
          right,
          leftWords: words.left,
          rightWords: words.right,
        });
      } else {
        rows.push({ left, right });
      }
    }
  }

  return rows;
}

/**
 * Computes intraline word-diff segments for unified hunk lines by pairing
 * contiguous deletion and addition runs (identical pairing to `buildSplitRows`).
 * Returns a map keyed by line index into `lines`.
 */
export function computeUnifiedWordDiffs(
  lines: ParsedDiffLine[],
): Map<number, WordSegment[]> {
  const result = new Map<number, WordSegment[]>();
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.type === 'context') {
      i += 1;
      continue;
    }

    const dels: Array<{ index: number; line: ParsedDiffLine }> = [];
    while (i < lines.length && lines[i]?.type === 'del') {
      dels.push({ index: i, line: lines[i]! });
      i += 1;
    }

    const adds: Array<{ index: number; line: ParsedDiffLine }> = [];
    while (i < lines.length && lines[i]?.type === 'add') {
      adds.push({ index: i, line: lines[i]! });
      i += 1;
    }

    const pairCount = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairCount; k++) {
      const delItem = dels[k]!;
      const addItem = adds[k]!;
      const words = computeWordDiff(delItem.line.content, addItem.line.content);
      result.set(delItem.index, words.left);
      result.set(addItem.index, words.right);
    }
  }

  return result;
}

/**
 * Stably sorts diff files so files with active draft comments appear first,
 * preserving relative order within drafted and non-drafted groups.
 */
export function sortDiffFilesByDrafts(
  files: readonly DiffFile[],
  draftCountByFile: ReadonlyMap<string, number>,
): DiffFile[] {
  const drafted: DiffFile[] = [];
  const rest: DiffFile[] = [];
  for (const file of files) {
    if ((draftCountByFile.get(file.path) ?? 0) > 0) {
      drafted.push(file);
    } else {
      rest.push(file);
    }
  }
  return [...drafted, ...rest];
}

/**
 * Filters diff files by case-insensitive substring match against `file.path`.
 */
export function filterDiffFiles<T extends Pick<DiffFile, 'path'>>(
  files: readonly T[],
  query: string,
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...files];
  return files.filter((file) => file.path.toLowerCase().includes(trimmed));
}

/**
 * Computes default collapsed state per file card:
 * - Files with active drafts or review threads are never auto-collapsed.
 * - Generated/lockfile diffs without drafts or review threads are auto-collapsed by default.
 * - When any file has drafts: drafted/threaded files expanded, others collapsed.
 * - When there are 0 drafts: expand non-generated files if <= 4 files, else expand only the first non-generated file (plus any file with review threads).
 */
export function computeDefaultCollapsedFiles(
  sortedFiles: readonly DiffFile[],
  draftCountByFile: ReadonlyMap<string, number>,
  threadCountByFile?: ReadonlyMap<string, number>,
): Record<string, boolean> {
  const hasAnyDrafts = sortedFiles.some(
    (f) => (draftCountByFile.get(f.path) ?? 0) > 0,
  );
  const firstNonGeneratedIdx = sortedFiles.findIndex(
    (f) => !isGeneratedOrLockfilePath(f.path),
  );
  const result: Record<string, boolean> = {};

  sortedFiles.forEach((file, idx) => {
    const draftCount = draftCountByFile.get(file.path) ?? 0;
    const threadCount = threadCountByFile?.get(file.path) ?? 0;
    const hasAnnotation = draftCount > 0 || threadCount > 0;
    const isGenerated = isGeneratedOrLockfilePath(file.path);

    if (hasAnnotation) {
      result[file.path] = false;
      return;
    }
    if (isGenerated) {
      result[file.path] = true;
      return;
    }
    if (hasAnyDrafts) {
      result[file.path] = true;
    } else if (sortedFiles.length <= 4) {
      result[file.path] = false;
    } else {
      result[file.path] = idx !== firstNonGeneratedIdx;
    }
  });

  return result;
}

export const MAX_SNAP_DISTANCE = 5;

export interface DraftDiffPlacement {
  draftId: string;
  inHunk: boolean;
  reason?: 'file_not_in_diff' | 'line_outside_hunk';
  rangeInvalid?: boolean;
  nearestLine?: number;
  nearestSide?: CommentSide;
  nearestDistance?: number;
  nearestLineContent?: string;
}

/**
 * Extracts exact original diff line contents for `[startLine..line]` (or `[line]`)
 * on `side` when every line in the range belongs to the same hunk.
 */
export function getOriginalDiffLines(
  files: readonly DiffFile[],
  filePath: string,
  side: CommentSide,
  line: number,
  startLine?: number,
): string[] | undefined {
  const file =
    files.find((f) => f.path === filePath) ??
    files.find((f) => f.oldPath === filePath);
  if (!file || file.isBinary || !file.patch) return undefined;

  const from =
    typeof startLine === 'number' && startLine >= 1 && startLine < line
      ? startLine
      : line;
  const hunks = parsePatchHunks(file.patch);
  for (const hunk of hunks) {
    const map = new Map<number, string>();
    for (const l of hunk.lines) {
      if (side === 'LEFT' && l.leftLine !== null) {
        map.set(l.leftLine, l.content);
      } else if (side === 'RIGHT' && l.type !== 'del' && l.rightLine !== null) {
        map.set(l.rightLine, l.content);
      }
    }
    if (!map.has(line)) continue;
    const contents: string[] = [];
    let complete = true;
    for (let ln = from; ln <= line; ln += 1) {
      const content = map.get(ln);
      if (content === undefined) {
        complete = false;
        break;
      }
      contents.push(content);
    }
    if (complete) return contents;
  }
  return undefined;
}

/**
 * Checks whether each draft comment lands inside a visible unified diff hunk.
 * For out-of-hunk drafts on a file present in the diff, computes the nearest
 * valid line on the same side within `maxSnapDistance`.
 */
export function analyzeDraftPlacements(
  drafts: readonly DraftComment[],
  files: readonly DiffFile[],
  maxSnapDistance = MAX_SNAP_DISTANCE,
): Map<string, DraftDiffPlacement> {
  const fileLineMaps = new Map<
    string,
    {
      left: Map<number, string>;
      right: Map<number, string>;
      leftHunk: Map<number, number>;
      rightHunk: Map<number, number>;
    }
  >();
  const occupiedPaths = new Set<string>();
  const renameFallbacks: Array<{
    oldPath: string;
    entry: {
      left: Map<number, string>;
      right: Map<number, string>;
      leftHunk: Map<number, number>;
      rightHunk: Map<number, number>;
    };
  }> = [];

  for (const file of files) {
    // Track every destination path (including binary/empty files) so a renamed
    // file's oldPath never aliases onto a newly added binary/empty file.
    occupiedPaths.add(file.path);
    if (file.isBinary || !file.patch) continue;
    const left = new Map<number, string>();
    const right = new Map<number, string>();
    const leftHunk = new Map<number, number>();
    const rightHunk = new Map<number, number>();
    const hunks = parsePatchHunks(file.patch);
    hunks.forEach((hunk, hIdx) => {
      for (const line of hunk.lines) {
        if (line.leftLine !== null) {
          left.set(line.leftLine, line.content);
          leftHunk.set(line.leftLine, hIdx);
        }
        if (line.type !== 'del' && line.rightLine !== null) {
          right.set(line.rightLine, line.content);
          rightHunk.set(line.rightLine, hIdx);
        }
      }
    });
    const entry = { left, right, leftHunk, rightHunk };
    fileLineMaps.set(file.path, entry);
    if (file.oldPath && file.oldPath !== file.path) {
      renameFallbacks.push({ oldPath: file.oldPath, entry });
    }
  }

  for (const fallback of renameFallbacks) {
    if (!occupiedPaths.has(fallback.oldPath)) {
      occupiedPaths.add(fallback.oldPath);
      fileLineMaps.set(fallback.oldPath, fallback.entry);
    }
  }

  const placements = new Map<string, DraftDiffPlacement>();

  for (const draft of drafts) {
    const entry = fileLineMaps.get(draft.file);
    if (!entry || (entry.left.size === 0 && entry.right.size === 0)) {
      placements.set(draft.id, {
        draftId: draft.id,
        inHunk: false,
        reason: 'file_not_in_diff',
      });
      continue;
    }

    const sideMap = draft.side === 'LEFT' ? entry.left : entry.right;
    const hunkMap = draft.side === 'LEFT' ? entry.leftHunk : entry.rightHunk;
    if (sideMap.has(draft.line)) {
      let rangeInvalid = false;
      if (typeof draft.startLine === 'number' && draft.startLine < draft.line) {
        const endHunk = hunkMap.get(draft.line);
        if (draft.startLine < 1 || endHunk === undefined) {
          rangeInvalid = true;
        } else {
          for (let ln = draft.startLine; ln <= draft.line; ln += 1) {
            if (hunkMap.get(ln) !== endHunk) {
              rangeInvalid = true;
              break;
            }
          }
        }
      }
      placements.set(draft.id, {
        draftId: draft.id,
        inHunk: true,
        ...(rangeInvalid ? { rangeInvalid: true } : {}),
      });
      continue;
    }

    let best: { line: number; distance: number; content: string } | null = null;
    for (const [candidateLine, content] of sideMap.entries()) {
      const distance = Math.abs(candidateLine - draft.line);
      if (distance > maxSnapDistance) continue;
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance && candidateLine < best.line)
      ) {
        best = { line: candidateLine, distance, content };
      }
    }

    placements.set(draft.id, {
      draftId: draft.id,
      inHunk: false,
      reason: 'line_outside_hunk',
      ...(best
        ? {
            nearestLine: best.line,
            nearestSide: draft.side,
            nearestDistance: best.distance,
            nearestLineContent: best.content,
          }
        : {}),
    });
  }

  return placements;
}
