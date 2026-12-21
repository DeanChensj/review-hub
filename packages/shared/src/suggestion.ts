export type SuggestionSegment =
  | { kind: 'text'; text: string }
  | { kind: 'suggestion'; code: string; fenceLength: number };

const OPENING_SUGGESTION_FENCE_RE = /^([ \t]*)(`{3,})[ \t]*suggestion[ \t]*$/i;

function isClosingFenceLine(line: string, minLength: number): boolean {
  const match = /^[ \t]*(`{3,})[ \t]*$/.exec(line);
  return Boolean(match?.[1] && match[1].length >= minLength);
}

/**
 * Splits a review comment body into plain-text segments and GitHub-native
 * `suggestion` fenced code blocks using a line-by-line state machine.
 * Preserves exact leading/trailing spaces inside suggestion code lines so
 * indentation stays faithful for one-click commits.
 */
export function parseSuggestionSegments(body: string): SuggestionSegment[] {
  if (!body) {
    return [];
  }

  const lines = body.split(/\r?\n/);
  const segments: SuggestionSegment[] = [];
  let textLines: string[] = [];
  let i = 0;

  const flushText = () => {
    if (textLines.length === 0) return;
    segments.push({ kind: 'text', text: textLines.join('\n') });
    textLines = [];
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const openMatch = OPENING_SUGGESTION_FENCE_RE.exec(line);
    if (!openMatch?.[2]) {
      textLines.push(line);
      i += 1;
      continue;
    }

    const fenceLength = openMatch[2].length;
    let closeIdx = -1;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (isClosingFenceLine(lines[j]!, fenceLength)) {
        closeIdx = j;
        break;
      }
    }

    if (closeIdx === -1) {
      // Unclosed fence: treat remaining lines safely as plain text.
      textLines.push(line);
      i += 1;
      continue;
    }

    flushText();
    const codeLines = lines.slice(i + 1, closeIdx);
    segments.push({
      kind: 'suggestion',
      code: codeLines.join('\n'),
      fenceLength,
    });
    i = closeIdx + 1;
  }

  flushText();
  return segments;
}

export function hasSuggestionBlock(body: string): boolean {
  if (!body || !/suggestion/i.test(body)) {
    return false;
  }
  return parseSuggestionSegments(body).some((seg) => seg.kind === 'suggestion');
}

const EXT_TO_FENCE_LANG: Record<string, string> = {
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'tsx',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  rb: 'ruby',
  php: 'php',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  swift: 'swift',
  sh: 'sh',
  bash: 'bash',
  zsh: 'zsh',
  css: 'css',
  scss: 'scss',
  html: 'html',
  xml: 'xml',
  svg: 'xml',
  json: 'json',
  jsonc: 'jsonc',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  md: 'markdown',
  mdx: 'mdx',
  sql: 'sql',
  graphql: 'graphql',
  gql: 'graphql',
};

export function inferFenceLangFromPath(filePath?: string): string {
  if (!filePath) return '';
  const base = filePath.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  const ext = base.slice(dot + 1).toLowerCase();
  return EXT_TO_FENCE_LANG[ext] ?? '';
}

/**
 * Downgrades valid GitHub `suggestion` blocks into ordinary fenced code blocks
 * (preserving fence length and exact line indentation) for contexts where GitHub
 * rejects commit suggestions (e.g. LEFT-side lines, cross-hunk ranges, or
 * out-of-hunk comments merged into the top-level review body).
 */
export function degradeSuggestionBlocks(
  body: string,
  filePath?: string,
): string {
  if (!body || !/suggestion/i.test(body)) {
    return body;
  }

  const lines = body.split(/\r?\n/);
  const lang = inferFenceLangFromPath(filePath);
  const out: string[] = [];
  let changed = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const openMatch = OPENING_SUGGESTION_FENCE_RE.exec(line);
    if (!openMatch?.[2]) {
      out.push(line);
      i += 1;
      continue;
    }

    const leadingWs = openMatch[1] ?? '';
    const fence = openMatch[2];
    let closeIdx = -1;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (isClosingFenceLine(lines[j]!, fence.length)) {
        closeIdx = j;
        break;
      }
    }

    if (closeIdx === -1) {
      out.push(line);
      i += 1;
      continue;
    }

    changed = true;
    out.push(`${leadingWs}${fence}${lang}`);
    for (let j = i + 1; j <= closeIdx; j += 1) {
      out.push(lines[j]!);
    }
    i = closeIdx + 1;
  }

  return changed ? out.join('\n') : body;
}

export function formatDraftLineRange(line: number, startLine?: number): string {
  if (typeof startLine === 'number' && startLine >= 1 && startLine < line) {
    return `L${startLine}–L${line}`;
  }
  return `L${line}`;
}
