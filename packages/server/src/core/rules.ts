import fs from 'node:fs/promises';
import path from 'node:path';

export interface DiscoveredRuleFile {
  relativePath: string;
  content: string;
  truncated: boolean;
}

export interface DiscoverRepoRulesOptions {
  worktreePath: string;
  changedFiles?: string[];
  rubricGlobs?: string[];
  maxTotalBytes?: number;
}

export interface DiscoverRepoRulesResult {
  files: DiscoveredRuleFile[];
  combinedPromptSection: string;
}

const DEFAULT_RUBRIC_GLOBS = ['AGENTS.md', 'CLAUDE.md', '.github/review*.md'];
const DEFAULT_MAX_BYTES = 24_576;

function isInsideRoot(realRoot: string, realTarget: string): boolean {
  if (realTarget === realRoot) {
    return true;
  }
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  return realTarget.startsWith(prefix);
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}

async function resolveGlobCandidates(
  rootPath: string,
  pattern: string,
): Promise<string[]> {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('..')) {
    return [];
  }

  if (!normalized.includes('*') && !normalized.includes('?')) {
    return [path.join(rootPath, normalized)];
  }

  const dirPart = path.posix.dirname(normalized);
  const basePattern = path.posix.basename(normalized);
  const searchDir = dirPart === '.' ? rootPath : path.join(rootPath, dirPart);
  const regex = globToRegex(basePattern);

  try {
    const entries = await fs.readdir(searchDir, { withFileTypes: true });
    return entries
      .filter((e) => (e.isFile() || e.isSymbolicLink()) && regex.test(e.name))
      .map((e) => path.join(searchDir, e.name))
      .sort();
  } catch {
    return [];
  }
}

export async function discoverRepoRules(
  opts: DiscoverRepoRulesOptions,
): Promise<DiscoverRepoRulesResult> {
  const maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_MAX_BYTES;
  const rubricGlobs =
    opts.rubricGlobs && opts.rubricGlobs.length > 0
      ? opts.rubricGlobs
      : DEFAULT_RUBRIC_GLOBS;

  let realRoot: string;
  try {
    realRoot = await fs.realpath(opts.worktreePath);
  } catch {
    return { files: [], combinedPromptSection: '' };
  }

  const candidatePaths: string[] = [];
  for (const pattern of rubricGlobs) {
    const resolved = await resolveGlobCandidates(realRoot, pattern);
    candidatePaths.push(...resolved);
  }

  // Also walk ancestor directories of changed files up to worktree root for nested AGENTS.md / CLAUDE.md
  if (opts.changedFiles && opts.changedFiles.length > 0) {
    const seenDirs = new Set<string>();
    for (const relFile of opts.changedFiles) {
      let dir = path.posix.dirname(relFile.replace(/\\/g, '/'));
      while (dir && dir !== '.' && !dir.startsWith('..')) {
        if (!seenDirs.has(dir)) {
          seenDirs.add(dir);
          candidatePaths.push(path.join(realRoot, dir, 'AGENTS.md'));
          candidatePaths.push(path.join(realRoot, dir, 'CLAUDE.md'));
        }
        const parent = path.posix.dirname(dir);
        if (parent === dir) {
          break;
        }
        dir = parent;
      }
    }
  }

  const seenRealPaths = new Set<string>();
  const files: DiscoveredRuleFile[] = [];
  let usedBytes = 0;

  for (const candidate of candidatePaths) {
    if (usedBytes >= maxTotalBytes) {
      break;
    }

    let realFile: string;
    try {
      realFile = await fs.realpath(candidate);
    } catch {
      continue;
    }

    // Security guardrail: reject symlinks pointing outside the PR worktree.
    if (!isInsideRoot(realRoot, realFile)) {
      continue;
    }
    if (seenRealPaths.has(realFile)) {
      continue;
    }
    seenRealPaths.add(realFile);

    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(realFile);
    } catch {
      continue;
    }
    if (!stat.isFile()) {
      continue;
    }

    let content: string;
    try {
      content = await fs.readFile(realFile, 'utf8');
    } catch {
      continue;
    }
    if (!content.trim()) {
      continue;
    }

    const relativePath = path.relative(realRoot, realFile).replace(/\\/g, '/');
    const remaining = maxTotalBytes - usedBytes;
    const byteLen = Buffer.byteLength(content, 'utf8');
    let truncated = false;

    if (byteLen > remaining) {
      const buf = Buffer.from(content, 'utf8');
      let end = Math.max(0, remaining);
      // Avoid splitting a multi-byte UTF-8 sequence mid-codepoint.
      while (end > 0 && end < buf.length && ((buf[end] ?? 0) & 0xc0) === 0x80) {
        end -= 1;
      }
      const slice = buf.subarray(0, end).toString('utf8');
      content = `${slice}\n\n[Truncated due to ${maxTotalBytes}-byte review rules budget]`;
      truncated = true;
      usedBytes = maxTotalBytes;
    } else {
      usedBytes += byteLen;
    }

    files.push({ relativePath, content, truncated });
  }

  if (files.length === 0) {
    return { files, combinedPromptSection: '' };
  }

  const sections = files.map(
    (f) => `### ${f.relativePath}\n\`\`\`markdown\n${f.content.trim()}\n\`\`\``,
  );

  return {
    files,
    combinedPromptSection: `## Repository Review Rules & Rubrics\nFollow these repository-specific guidelines discovered in the checked-out PR:\n\n${sections.join('\n\n')}`,
  };
}
