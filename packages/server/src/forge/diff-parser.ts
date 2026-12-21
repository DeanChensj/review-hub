import {
  degradeSuggestionBlocks,
  DiffFile,
  DiffFileStatus,
  hasSuggestionBlock,
} from '@review-hub/shared';
import type { DraftThreadInput } from './provider.js';

function unquoteGitPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    const inner = trimmed.slice(1, -1);
    const bytes: number[] = [];
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i]!;
      if (ch === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1]!;
        if (/^[0-7]{3}$/.test(inner.slice(i + 1, i + 4))) {
          bytes.push(Number.parseInt(inner.slice(i + 1, i + 4), 8));
          i += 3;
          continue;
        }
        i += 1;
        switch (next) {
          case 'a':
            bytes.push(0x07);
            break;
          case 'b':
            bytes.push(0x08);
            break;
          case 'f':
            bytes.push(0x0c);
            break;
          case 'n':
            bytes.push(0x0a);
            break;
          case 'r':
            bytes.push(0x0d);
            break;
          case 't':
            bytes.push(0x09);
            break;
          case 'v':
            bytes.push(0x0b);
            break;
          case '\\':
            bytes.push(0x5c);
            break;
          case '"':
            bytes.push(0x22);
            break;
          default: {
            const cp = inner.codePointAt(i);
            const char = cp !== undefined ? String.fromCodePoint(cp) : next;
            if (cp !== undefined && cp > 0xffff) {
              i += 1;
            }
            const encoded = Buffer.from(char, 'utf8');
            for (const b of encoded) bytes.push(b);
            break;
          }
        }
      } else {
        const cp = inner.codePointAt(i);
        const char = cp !== undefined ? String.fromCodePoint(cp) : ch;
        if (cp !== undefined && cp > 0xffff) {
          i += 1;
        }
        const encoded = Buffer.from(char, 'utf8');
        for (const b of encoded) bytes.push(b);
      }
    }
    return Buffer.from(bytes).toString('utf8');
  }
  return trimmed;
}

function stripDiffPathPrefix(rawToken: string, prefix: 'a/' | 'b/'): string | null {
  const unquoted = unquoteGitPath(rawToken);
  if (unquoted.startsWith(prefix)) {
    return unquoted.slice(prefix.length);
  }
  return null;
}

function parseDiffGitHeader(line: string): { oldPath: string; newPath: string } | null {
  const prefix = 'diff --git ';
  if (!line.startsWith(prefix)) {
    return null;
  }
  const rest = line.slice(prefix.length).trim();

  // Handle all quote combinations: quoted/quoted, quoted/unquoted, unquoted/quoted, unquoted/unquoted.
  const quotedQuoted = /^"a\/((?:[^"\\]|\\.)*)"\s+"b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
  if (quotedQuoted && quotedQuoted[1] !== undefined && quotedQuoted[2] !== undefined) {
    return {
      oldPath: unquoteGitPath(`"${quotedQuoted[1]}"`),
      newPath: unquoteGitPath(`"${quotedQuoted[2]}"`),
    };
  }

  const quotedUnquoted = /^"a\/((?:[^"\\]|\\.)*)"\s+b\/(.+)$/.exec(rest);
  if (quotedUnquoted && quotedUnquoted[1] !== undefined && quotedUnquoted[2] !== undefined) {
    return {
      oldPath: unquoteGitPath(`"${quotedUnquoted[1]}"`),
      newPath: unquoteGitPath(quotedUnquoted[2]),
    };
  }

  const unquotedQuoted = /^a\/(.+?)\s+"b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
  if (unquotedQuoted && unquotedQuoted[1] !== undefined && unquotedQuoted[2] !== undefined) {
    return {
      oldPath: unquoteGitPath(unquotedQuoted[1]),
      newPath: unquoteGitPath(`"${unquotedQuoted[2]}"`),
    };
  }

  const splitIdx = rest.indexOf(' b/');
  if (rest.startsWith('a/') && splitIdx > 2) {
    return {
      oldPath: unquoteGitPath(rest.slice(2, splitIdx)),
      newPath: unquoteGitPath(rest.slice(splitIdx + 3)),
    };
  }

  return null;
}

/**
 * Splits a raw unified git diff string into normalized per-file entries with
 * status, rename metadata, binary detection, and exact hunk line counts.
 */
export function parseUnifiedDiff(rawDiff: string): DiffFile[] {
  if (!rawDiff.trim()) {
    return [];
  }

  const lines = rawDiff.split(/\r?\n/);
  const blocks: string[][] = [];
  let current: string[] | null = null;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current) {
        blocks.push(current);
      }
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) {
    blocks.push(current);
  }

  const files: DiffFile[] = [];

  for (const block of blocks) {
    const header = block[0] ?? '';
    const parsedHeader = parseDiffGitHeader(header);
    let oldPath = parsedHeader?.oldPath ?? '';
    let newPath = parsedHeader?.newPath ?? '';
    let status: DiffFileStatus = 'modified';
    let isBinary = false;
    let additions = 0;
    let deletions = 0;
    let inHunk = false;

    for (let i = 1; i < block.length; i++) {
      const line = block[i] ?? '';

      if (!inHunk) {
        if (line.startsWith('new file mode ')) {
          status = 'added';
          continue;
        }
        if (line.startsWith('deleted file mode ')) {
          status = 'removed';
          continue;
        }
        if (line.startsWith('rename from ')) {
          status = 'renamed';
          oldPath = unquoteGitPath(line.slice('rename from '.length));
          continue;
        }
        if (line.startsWith('rename to ')) {
          status = 'renamed';
          newPath = unquoteGitPath(line.slice('rename to '.length));
          continue;
        }
        if (line.startsWith('GIT binary patch') || /^Binary files .+ differ$/.test(line)) {
          isBinary = true;
          continue;
        }
        if (line.startsWith('--- ')) {
          const candidate = line.slice(4).trim();
          if (candidate === '/dev/null') {
            if (status === 'modified') {
              status = 'added';
            }
          } else {
            const stripped = stripDiffPathPrefix(candidate, 'a/');
            if (stripped !== null) {
              oldPath = stripped;
            }
          }
          continue;
        }
        if (line.startsWith('+++ ')) {
          const candidate = line.slice(4).trim();
          if (candidate === '/dev/null') {
            if (status === 'modified') {
              status = 'removed';
            }
          } else {
            const stripped = stripDiffPathPrefix(candidate, 'b/');
            if (stripped !== null) {
              newPath = stripped;
            }
          }
          continue;
        }
      }

      if (line.startsWith('@@ ')) {
        inHunk = true;
        continue;
      }

      if (inHunk) {
        if (line.startsWith('+')) {
          additions += 1;
        } else if (line.startsWith('-')) {
          deletions += 1;
        }
      }
    }

    const finalPath = status === 'removed' ? oldPath || newPath : newPath || oldPath;
    if (!finalPath) {
      continue;
    }

    const file: DiffFile = {
      path: finalPath,
      status,
      additions,
      deletions,
      patch: block.join('\n'),
      isBinary,
    };

    if (status === 'renamed' && oldPath && oldPath !== finalPath) {
      file.oldPath = oldPath;
    }

    files.push(file);
  }

  return files;
}

export interface ValidDiffFileLines {
  left: Set<number>;
  right: Set<number>;
  leftHunkByLine?: Map<number, number>;
  rightHunkByLine?: Map<number, number>;
}

const HUNK_HEADER_REGEX = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

function buildValidDiffLineIndex(files: DiffFile[]): {
  validLines: Map<string, ValidDiffFileLines>;
  oldPathToNewPath: Map<string, string>;
} {
  const validLines = new Map<string, ValidDiffFileLines>();
  const occupiedPaths = new Set<string>();
  const renameFallbacks: Array<{
    oldPath: string;
    newPath: string;
    entry: ValidDiffFileLines;
  }> = [];

  for (const file of files) {
    // Record every destination path (including binary/empty files) so a renamed
    // file's oldPath never aliases onto a newly added binary/empty file.
    occupiedPaths.add(file.path);
    if (file.isBinary || !file.patch) {
      continue;
    }

    const left = new Set<number>();
    const right = new Set<number>();
    const leftHunkByLine = new Map<number, number>();
    const rightHunkByLine = new Map<number, number>();
    const lines = file.patch.split(/\r?\n/);

    let inHunk = false;
    let hunkIndex = -1;
    let leftLine = 0;
    let rightLine = 0;

    for (const line of lines) {
      const hunkMatch = HUNK_HEADER_REGEX.exec(line);
      if (hunkMatch?.[1] && hunkMatch[3]) {
        inHunk = true;
        hunkIndex += 1;
        leftLine = Number(hunkMatch[1]);
        rightLine = Number(hunkMatch[3]);
        continue;
      }

      if (!inHunk) {
        continue;
      }

      if (line.startsWith('\\ No newline at end of file')) {
        continue;
      }
      if (line.startsWith(' ')) {
        left.add(leftLine);
        right.add(rightLine);
        leftHunkByLine.set(leftLine, hunkIndex);
        rightHunkByLine.set(rightLine, hunkIndex);
        leftLine += 1;
        rightLine += 1;
      } else if (line.startsWith('-')) {
        left.add(leftLine);
        leftHunkByLine.set(leftLine, hunkIndex);
        leftLine += 1;
      } else if (line.startsWith('+')) {
        right.add(rightLine);
        rightHunkByLine.set(rightLine, hunkIndex);
        rightLine += 1;
      }
    }

    const entry: ValidDiffFileLines = {
      left,
      right,
      leftHunkByLine,
      rightHunkByLine,
    };
    validLines.set(file.path, entry);
    if (file.oldPath && file.oldPath !== file.path) {
      renameFallbacks.push({
        oldPath: file.oldPath,
        newPath: file.path,
        entry,
      });
    }
  }

  const oldPathToNewPath = new Map<string, string>();
  for (const fallback of renameFallbacks) {
    // Never overwrite an existing destination file.path (including binary/empty)
    // with another file's oldPath.
    if (!occupiedPaths.has(fallback.oldPath)) {
      occupiedPaths.add(fallback.oldPath);
      validLines.set(fallback.oldPath, fallback.entry);
      oldPathToNewPath.set(fallback.oldPath, fallback.newPath);
    }
  }

  return { validLines, oldPathToNewPath };
}

/**
 * Extracts all line numbers visible inside unified diff hunks for each file,
 * keyed by file path (and `oldPath` fallback for renames), split by `LEFT` and `RIGHT` side.
 */
export function extractValidDiffLines(
  files: DiffFile[],
): Map<string, ValidDiffFileLines> {
  return buildValidDiffLineIndex(files).validLines;
}

export type InvalidThreadReason = 'file_not_in_diff' | 'line_outside_hunk';

export interface InvalidDiffThread {
  thread: DraftThreadInput;
  reason: InvalidThreadReason;
}

export interface PartitionedDiffThreads {
  valid: DraftThreadInput[];
  invalid: InvalidDiffThread[];
}

/**
 * Splits inline review threads into those that attach cleanly to diff hunks
 * and those whose file or (line, side) fall outside the diff.
 */
export function partitionThreadsAgainstDiff(
  threads: DraftThreadInput[],
  files: DiffFile[],
): PartitionedDiffThreads {
  if (threads.length === 0) {
    return { valid: [], invalid: [] };
  }

  const { validLines, oldPathToNewPath } = buildValidDiffLineIndex(files);
  const valid: DraftThreadInput[] = [];
  const invalid: InvalidDiffThread[] = [];

  for (const thread of threads) {
    const fileLines = validLines.get(thread.path);
    if (!fileLines) {
      invalid.push({ thread, reason: 'file_not_in_diff' });
      continue;
    }
    const sideSet = thread.side === 'LEFT' ? fileLines.left : fileLines.right;
    if (!sideSet.has(thread.line)) {
      invalid.push({ thread, reason: 'line_outside_hunk' });
      continue;
    }

    const remappedPath = oldPathToNewPath.get(thread.path);
    const effectivePath = remappedPath ?? thread.path;
    const hunkMap =
      thread.side === 'LEFT' ? fileLines.leftHunkByLine : fileLines.rightHunkByLine;
    const endHunkIdx = hunkMap?.get(thread.line);

    let effectiveStartLine: number | undefined;
    let effectiveStartSide = thread.startSide;
    let effectiveBody = thread.body;

    if (typeof thread.startLine === 'number' && thread.startLine < thread.line) {
      let rangeValid = thread.startLine >= 1 && endHunkIdx !== undefined;
      if (rangeValid && hunkMap) {
        for (let l = thread.startLine; l <= thread.line; l += 1) {
          if (hunkMap.get(l) !== endHunkIdx) {
            rangeValid = false;
            break;
          }
        }
      }
      if (rangeValid) {
        effectiveStartLine = thread.startLine;
        effectiveStartSide = thread.startSide ?? thread.side;
      } else {
        // Range spans hunks or contains missing lines: drop range and degrade any
        // suggestion block so a multi-line patch never applies onto a single line.
        effectiveStartLine = undefined;
        effectiveStartSide = undefined;
        if (hasSuggestionBlock(effectiveBody)) {
          effectiveBody = degradeSuggestionBlocks(effectiveBody, effectivePath);
        }
      }
    } else {
      effectiveStartLine = undefined;
      effectiveStartSide = undefined;
    }

    // GitHub rejects commit suggestions attached to LEFT (deletion) lines.
    if (thread.side === 'LEFT' && hasSuggestionBlock(effectiveBody)) {
      effectiveBody = degradeSuggestionBlocks(effectiveBody, effectivePath);
    }

    const nextThread: DraftThreadInput = {
      path: effectivePath,
      line: thread.line,
      side: thread.side,
      body: effectiveBody,
      ...(effectiveStartLine !== undefined
        ? {
            startLine: effectiveStartLine,
            startSide: effectiveStartSide ?? thread.side,
          }
        : {}),
    };
    valid.push(nextThread);
  }

  return { valid, invalid };
}

/**
 * Formats out-of-hunk review threads as a Markdown section suitable for
 * appending to the overall review summary body.
 */
export function formatDegradedThreadsMarkdown(
  invalid: InvalidDiffThread[],
): string {
  if (invalid.length === 0) {
    return '';
  }

  const items = invalid.map(({ thread }) => {
    const safeBody = hasSuggestionBlock(thread.body)
      ? degradeSuggestionBlocks(thread.body, thread.path)
      : thread.body;
    const lines = safeBody.trim().split(/\r?\n/);
    const first = lines[0] ?? '';
    const rangeLabel =
      typeof thread.startLine === 'number' &&
      thread.startLine >= 1 &&
      thread.startLine < thread.line
        ? `${thread.path}:${thread.startLine}-${thread.line}`
        : `${thread.path}:${thread.line}`;
    if (/^[ \t]*`{3,}/.test(first)) {
      const indented = lines.map((l) => `  ${l}`);
      return [`- **\`${rangeLabel}\`** (${thread.side}):`, ...indented].join('\n');
    }
    const rest = lines.slice(1).map((l) => `  ${l}`);
    const bullet = `- **\`${rangeLabel}\`** (${thread.side}): ${first}`;
    return rest.length > 0 ? [bullet, ...rest].join('\n') : bullet;
  });

  return `### Additional Comments (outside diff hunks)\n\n${items.join('\n')}`;
}

/**
 * Appends formatted out-of-hunk comments to a review summary body.
 */
export function appendDegradedThreadsToBody(
  baseBody: string,
  invalid: InvalidDiffThread[],
): string {
  const section = formatDegradedThreadsMarkdown(invalid);
  if (!section) {
    return baseBody;
  }
  const trimmed = baseBody.trim();
  return trimmed ? `${trimmed}\n\n${section}` : section;
}

/**
 * Validates that every inline review thread references a file and (line, side)
 * present inside the PR diff hunks, throwing before any remote mutation if invalid.
 */
export function validateThreadsAgainstDiff(
  threads: DraftThreadInput[],
  files: DiffFile[],
): DraftThreadInput[] {
  if (threads.length === 0) {
    return [];
  }

  const { valid, invalid } = partitionThreadsAgainstDiff(threads, files);
  if (invalid.length > 0) {
    const formatted = invalid.map(({ thread, reason }) =>
      reason === 'file_not_in_diff'
        ? `${thread.path}:${thread.line} (${thread.side}) — file not in diff`
        : `${thread.path}:${thread.line} (${thread.side}) — line outside diff hunks`,
    );
    throw new Error(
      `Cannot attach inline comments outside diff hunks: ${formatted.join('; ')}`,
    );
  }
  return valid;
}
