export interface RawTraceInput {
  id?: string;
  kind: 'tool' | 'perm';
  label: string;
  detail?: string;
  granted?: boolean;
}

export interface FormattedTraceEntry {
  id: string;
  kind: 'tool' | 'perm';
  action: string;
  target: string;
  filePath?: string;
  granted?: boolean;
  deniedReason?: string;
}

export interface ToolTraceSummary {
  fileCount: number;
  actionCount: number;
  deniedCount: number;
  summaryText: string;
}

export function normalizeRepoRelativePath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').trim();
  const wtMatch = /\/worktrees\/[^/]+\/[^/]+\/(.+)$/.exec(cleaned);
  if (wtMatch?.[1]) {
    return wtMatch[1];
  }
  return cleaned;
}

function toLineInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const num = Number(value.trim());
    return num > 0 ? num : null;
  }
  return null;
}

function extractFilePathFromTarget(target: string): string | undefined {
  const quotedInMatch = /"\s*in\s+([^\s:"]+(?:\/[^\s:"]+)*)/.exec(target);
  const candidate = quotedInMatch?.[1] ?? target.trim();
  const withoutRange = candidate.replace(/:\d+(?:-\d+)?$/, '').trim();
  if (!withoutRange || withoutRange.includes('=') || withoutRange.startsWith('"')) {
    return undefined;
  }
  if (
    withoutRange.includes('/') ||
    /\.[a-z0-9]{1,8}$/i.test(withoutRange)
  ) {
    return withoutRange;
  }
  return undefined;
}

function formatJsonObjectDetail(obj: Record<string, unknown>): {
  target: string;
  filePath?: string;
} {
  const rawPath =
    obj.Path ??
    obj.path ??
    obj.file_path ??
    obj.filePath ??
    obj.AbsolutePath ??
    obj.TargetFile ??
    obj.file ??
    obj.filename ??
    obj.DirectoryPath ??
    obj.SearchPath ??
    obj.dir;
  const relPath =
    typeof rawPath === 'string' && rawPath.trim()
      ? normalizeRepoRelativePath(rawPath)
      : undefined;

  const start =
    toLineInt(obj.StartLine) ??
    toLineInt(obj.start_line) ??
    toLineInt(obj.startLine) ??
    toLineInt(obj.line) ??
    toLineInt(obj.Line) ??
    toLineInt(obj.offset);
  const end =
    toLineInt(obj.EndLine) ??
    toLineInt(obj.end_line) ??
    toLineInt(obj.endLine);
  const limit = toLineInt(obj.limit);

  let rangeSuffix = '';
  if (start !== null && end !== null && end >= start) {
    rangeSuffix = `:${start}-${end}`;
  } else if (start !== null && limit !== null && obj.offset !== undefined) {
    rangeSuffix = `:${start}-${start + limit - 1}`;
  } else if (start !== null) {
    rangeSuffix = `:${start}`;
  }

  const queryVal = obj.Query ?? obj.query ?? obj.pattern ?? obj.regex ?? obj.glob;
  const query = typeof queryVal === 'string' && queryVal.trim() ? queryVal.trim() : undefined;

  if (query && relPath) {
    return { target: `"${query}" in ${relPath}`, filePath: relPath };
  }
  if (query) {
    return { target: `"${query}"` };
  }
  if (relPath) {
    return { target: `${relPath}${rangeSuffix}`, filePath: relPath };
  }

  const cmdVal = obj.command ?? obj.CommandLine ?? obj.cmd;
  if (typeof cmdVal === 'string' && cmdVal.trim()) {
    return { target: normalizeRepoRelativePath(cmdVal) };
  }

  const pairs = Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .slice(0, 3)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? normalizeRepoRelativePath(v) : String(v)}`);

  return { target: pairs.join(' · ') };
}

function normalizeActionLabel(label: string, kind: 'tool' | 'perm'): string {
  const clean = normalizeRepoRelativePath(label)
    .replace(/^(ALLOW|DENY)\s+/i, '')
    .trim();
  if (kind === 'perm') {
    return clean || 'permission';
  }
  return clean || 'tool';
}

/**
 * Formats a tool call or permission trace item into human-readable repo-relative
 * path/range notation (never raw JSON).
 */
export function formatToolTraceEntry(
  item: RawTraceInput,
  index = 0,
): FormattedTraceEntry {
  const action = normalizeActionLabel(item.label, item.kind);
  const rawDetail = item.detail?.trim() ?? '';

  if (item.kind === 'perm') {
    return {
      id: item.id ?? `trace-${index}`,
      kind: 'perm',
      action,
      target: item.granted ? 'allowed (read-only)' : 'blocked (mutating)',
      granted: item.granted,
      deniedReason: !item.granted ? rawDetail || undefined : undefined,
    };
  }

  if (rawDetail.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(rawDetail);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const formatted = formatJsonObjectDetail(
          parsed as Record<string, unknown>,
        );
        return {
          id: item.id ?? `trace-${index}`,
          kind: 'tool',
          action,
          target: formatted.target,
          filePath: formatted.filePath,
        };
      }
    } catch {
      // Truncated JSON string; extract Path/StartLine/EndLine via regex so raw JSON is never shown
      const pathMatch = /"(?:Path|path|file_path|filePath|AbsolutePath|TargetFile|file|DirectoryPath|SearchPath)"\s*:\s*"([^"]+)"/.exec(
        rawDetail,
      );
      const startMatch = /"(?:StartLine|start_line|startLine|line|offset)"\s*:\s*(\d+)/.exec(
        rawDetail,
      );
      const endMatch = /"(?:EndLine|end_line|endLine)"\s*:\s*(\d+)/.exec(
        rawDetail,
      );
      const queryMatch = /"(?:Query|query|pattern|regex)"\s*:\s*"([^"]+)"/.exec(
        rawDetail,
      );
      const rel = pathMatch?.[1] ? normalizeRepoRelativePath(pathMatch[1]) : '';
      const range = startMatch?.[1]
        ? endMatch?.[1]
          ? `:${startMatch[1]}-${endMatch[1]}`
          : `:${startMatch[1]}`
        : '';
      const target = queryMatch?.[1]
        ? rel
          ? `"${queryMatch[1]}" in ${rel}`
          : `"${queryMatch[1]}"`
        : rel
          ? `${rel}${range}`
          : 'inspected worktree';
      return {
        id: item.id ?? `trace-${index}`,
        kind: 'tool',
        action,
        target,
        filePath: rel || undefined,
      };
    }
  }

  const normalizedTarget = normalizeRepoRelativePath(rawDetail);
  const filePath =
    extractFilePathFromTarget(normalizedTarget) ??
    extractFilePathFromTarget(action);

  return {
    id: item.id ?? `trace-${index}`,
    kind: 'tool',
    action,
    target: normalizedTarget,
    filePath,
  };
}

export function summarizeToolTrace(
  entries: FormattedTraceEntry[],
): ToolTraceSummary {
  const uniqueFiles = new Set<string>();
  let actionCount = 0;
  let deniedCount = 0;

  for (const e of entries) {
    if (e.kind === 'tool') {
      actionCount += 1;
      if (e.filePath) {
        uniqueFiles.add(e.filePath);
      }
    } else if (e.kind === 'perm' && e.granted === false) {
      deniedCount += 1;
    }
  }

  const fileCount = uniqueFiles.size;
  const base =
    fileCount > 0
      ? `Inspected ${fileCount} ${fileCount === 1 ? 'file' : 'files'} in read-only worktree`
      : `Ran ${actionCount} read-only ${actionCount === 1 ? 'check' : 'checks'} in worktree`;
  const summaryText =
    deniedCount > 0 ? `${base} · ${deniedCount} blocked` : base;

  return {
    fileCount,
    actionCount,
    deniedCount,
    summaryText,
  };
}
