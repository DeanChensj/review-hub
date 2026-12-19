import { DiffFile, DiffFileStatus } from '@review-hub/shared';
import type { DraftThreadInput } from './provider.js';

function unquoteGitPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function parseDiffGitHeader(line: string): { oldPath: string; newPath: string } | null {
  const prefix = 'diff --git ';
  if (!line.startsWith(prefix)) {
    return null;
  }
  const rest = line.slice(prefix.length).trim();

  // Handle standard `a/<path> b/<path>` as well as quoted paths with spaces.
  const quotedMatch = /^"a\/((?:[^"\\]|\\.)+)"\s+"b\/((?:[^"\\]|\\.)+)"$/.exec(rest);
  if (quotedMatch?.[1] && quotedMatch[2]) {
    return {
      oldPath: unquoteGitPath(`"${quotedMatch[1]}"`),
      newPath: unquoteGitPath(`"${quotedMatch[2]}"`),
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
          } else if (candidate.startsWith('a/')) {
            oldPath = unquoteGitPath(candidate.slice(2));
          }
          continue;
        }
        if (line.startsWith('+++ ')) {
          const candidate = line.slice(4).trim();
          if (candidate === '/dev/null') {
            if (status === 'modified') {
              status = 'removed';
            }
          } else if (candidate.startsWith('b/')) {
            newPath = unquoteGitPath(candidate.slice(2));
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
}

const HUNK_HEADER_REGEX = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

/**
 * Extracts all line numbers visible inside unified diff hunks for each file,
 * keyed by file path (and `oldPath` for renames), split by `LEFT` and `RIGHT` side.
 */
export function extractValidDiffLines(
  files: DiffFile[],
): Map<string, ValidDiffFileLines> {
  const result = new Map<string, ValidDiffFileLines>();

  for (const file of files) {
    if (file.isBinary || !file.patch) {
      continue;
    }

    const left = new Set<number>();
    const right = new Set<number>();
    const lines = file.patch.split(/\r?\n/);

    let inHunk = false;
    let leftLine = 0;
    let rightLine = 0;

    for (const line of lines) {
      const hunkMatch = HUNK_HEADER_REGEX.exec(line);
      if (hunkMatch?.[1] && hunkMatch[3]) {
        inHunk = true;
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
        leftLine += 1;
        rightLine += 1;
      } else if (line.startsWith('-')) {
        left.add(leftLine);
        leftLine += 1;
      } else if (line.startsWith('+')) {
        right.add(rightLine);
        rightLine += 1;
      }
    }

    const entry: ValidDiffFileLines = { left, right };
    result.set(file.path, entry);
    if (file.oldPath) {
      result.set(file.oldPath, entry);
    }
  }

  return result;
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

  const validLines = extractValidDiffLines(files);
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
    valid.push(thread);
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
    const lines = thread.body.trim().split(/\r?\n/);
    const first = lines[0] ?? '';
    const rest = lines.slice(1).map((l) => `  ${l}`);
    const bullet = `- **\`${thread.path}:${thread.line}\`** (${thread.side}): ${first}`;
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
): void {
  if (threads.length === 0) {
    return;
  }

  const { invalid } = partitionThreadsAgainstDiff(threads, files);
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
}
