import { stripRedundantReportHeader } from './report-utils.js';
import type {
  CommentSide,
  CrossCheckResult,
  DiffFile,
  DraftComment,
  LinkedIssue,
  ReviewContextSource,
  ReviewVerdict,
  RiskLevel,
} from './types.js';

export interface HtmlReviewReportInput {
  targetKind: 'pr' | 'local';
  title: string;
  subtitle?: string;
  url?: string;
  author?: string;
  baseRef: string;
  headRef: string;
  headSha: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  verdict: ReviewVerdict | null;
  risk: RiskLevel | null;
  summary: string | null;
  walkthroughMarkdown: string;
  drafts: DraftComment[];
  diffFiles?: DiffFile[];
  linkedIssues?: LinkedIssue[];
  contextSources?: ReviewContextSource[];
  crossCheckResult?: CrossCheckResult | null;
  harnessId?: string;
  model?: string | null;
  generatedAt?: string;
  theme?: 'light' | 'dark';
  mermaidSvgs?: Record<string, string>;
}

export interface HtmlReportFilenameInput {
  targetKind: 'pr' | 'local';
  owner?: string;
  repo?: string;
  number?: number;
  repoName?: string;
  branch?: string;
  headSha?: string;
}

export interface DiffContextSnippetLine {
  type: 'add' | 'del' | 'context';
  oldLine: number | null;
  newLine: number | null;
  text: string;
  isTarget: boolean;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeReportUrl(rawHref: string | null | undefined): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#')) {
    return /^#[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeMermaidSource(code: string): string {
  return code.replace(/\r\n/g, '\n').trim();
}

export const REVIEW_HUB_REPO_URL = 'https://github.com/DeanChensj/review-hub';

const BRAND_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96" fill="none">
  <defs>
    <linearGradient id="rh-brand-bg" x1="8" y1="4" x2="88" y2="92" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1B2332" />
      <stop offset="100%" stop-color="#0D1117" />
    </linearGradient>
    <linearGradient id="rh-brand-accent" x1="22" y1="22" x2="68" y2="74" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#58A6FF" />
      <stop offset="100%" stop-color="#1F6FEB" />
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="88" height="88" rx="22" fill="url(#rh-brand-bg)" />
  <rect x="4.75" y="4.75" width="86.5" height="86.5" rx="21.25" stroke="#30363D" stroke-width="1.5" />
  <path d="M32 28V68" stroke="#F0F6FC" stroke-width="6" stroke-linecap="round" />
  <path d="M64 38V44C64 52.8366 56.8366 60 48 60H32" stroke="url(#rh-brand-accent)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="32" cy="28" r="7" fill="#0D1117" stroke="#F0F6FC" stroke-width="4.5" />
  <circle cx="32" cy="68" r="7" fill="#0D1117" stroke="#F0F6FC" stroke-width="4.5" />
  <circle cx="64" cy="30" r="7" fill="#0D1117" stroke="#58A6FF" stroke-width="4.5" />
  <circle cx="69" cy="67" r="14" fill="#238636" stroke="#0D1117" stroke-width="3" />
  <path d="M63.5 67.2L67.3 71L74.8 63.2" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

const BRAND_LOGO_FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(BRAND_LOGO_SVG)}`;

const BLOCKED_SVG_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'meta',
  'link',
  'base',
  'applet',
  'form',
  'input',
  'textarea',
  'button',
  'select',
  'audio',
  'video',
  'source',
  'track',
  'noscript',
  'xmp',
  'noembed',
  'noframes',
  'plaintext',
  'template',
  'animate',
  'set',
  'animatemotion',
  'animatetransform',
]);

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  nbsp: '\u00a0',
};

function decodeHtmlEntities(input: string): string {
  let current = input;
  for (let pass = 0; pass < 2; pass++) {
    const next = current.replace(
      /&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));?/gi,
      (match, hex?: string, dec?: string, named?: string) => {
        if (hex) {
          const code = Number.parseInt(hex, 16);
          if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
            return String.fromCodePoint(code);
          }
          return match;
        }
        if (dec) {
          const code = Number.parseInt(dec, 10);
          if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
            return String.fromCodePoint(code);
          }
          return match;
        }
        if (named) {
          const lower = named.toLowerCase();
          if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
            return NAMED_HTML_ENTITIES[lower]!;
          }
        }
        return match;
      },
    );
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

function hasUnsafeUriScheme(compactLower: string): boolean {
  return (
    compactLower.startsWith('javascript:') ||
    compactLower.startsWith('vbscript:') ||
    compactLower.startsWith('data:text/html') ||
    compactLower.startsWith('data:image/svg')
  );
}

function hasUnsafeCss(rawCss: string): boolean {
  const decoded = decodeHtmlEntities(rawCss);
  const cleaned = decoded
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/[\u0000-\u001f]+/g, '');
  if (cleaned.includes('\\')) return true;
  if (/@\s*import\b/i.test(cleaned)) return true;
  if (/expression\s*\(/i.test(cleaned)) return true;
  if (/image-set\s*\(/i.test(cleaned)) return true;
  if (/(?:javascript|vbscript)\s*:/i.test(cleaned)) return true;
  if (/data\s*:\s*(?:text\/html|image\/svg)/i.test(cleaned)) return true;
  const urlPattern = /url\s*\(([^)]*)(?:\)|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = urlPattern.exec(cleaned)) !== null) {
    const target = (m[1] ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
    if (!target.startsWith('#')) {
      return true;
    }
  }
  return false;
}

const UNQUOTED_ATTR_FORBIDDEN_RE = /["'`<>\/=]/;

function isAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(ch: string): boolean {
  return isAsciiLetter(ch) || /[0-9:_-]/.test(ch);
}

function isAttrNameStartChar(ch: string): boolean {
  return isAsciiLetter(ch) || ch === '_' || ch === ':';
}

function isAttrNameChar(ch: string): boolean {
  return isAsciiLetter(ch) || /[0-9_.:-]/.test(ch);
}

interface ParsedStartTag {
  tag: string;
  attrs: Array<{ name: string; value: string }>;
  selfClosing: boolean;
  endPos: number;
}

/**
 * Single-pass strict SVG/HTML start-tag tokenizer that eliminates
 * quote-tracking differentials between tag scanning and attribute parsing.
 */
function parseStartTag(markup: string, lt: number): ParsedStartTag | null {
  const len = markup.length;
  let i = lt + 1;
  if (i >= len || !isAsciiLetter(markup[i]!)) {
    return null;
  }

  const tagStart = i;
  while (i < len && isTagNameChar(markup[i]!)) {
    i += 1;
  }
  const tag = markup.slice(tagStart, i).toLowerCase();
  const attrs: Array<{ name: string; value: string }> = [];
  const seenAttrNames = new Set<string>();

  while (i < len) {
    let sawWhitespace = false;
    while (i < len && /\s/.test(markup[i]!)) {
      sawWhitespace = true;
      i += 1;
    }
    if (i >= len) {
      return null;
    }

    if (markup[i] === '>') {
      return { tag, attrs, selfClosing: false, endPos: i + 1 };
    }
    if (markup[i] === '/' && markup[i + 1] === '>') {
      return { tag, attrs, selfClosing: true, endPos: i + 2 };
    }

    if (!sawWhitespace) {
      return null;
    }

    if (!isAttrNameStartChar(markup[i]!)) {
      return null;
    }
    const nameStart = i;
    while (i < len && isAttrNameChar(markup[i]!)) {
      i += 1;
    }
    const name = markup.slice(nameStart, i);
    const nameLower = name.toLowerCase();
    if (seenAttrNames.has(nameLower)) {
      return null;
    }
    seenAttrNames.add(nameLower);

    while (i < len && /\s/.test(markup[i]!)) {
      i += 1;
    }
    if (i >= len) {
      return null;
    }

    let value = '';
    if (markup[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(markup[i]!)) {
        i += 1;
      }
      if (i >= len) {
        return null;
      }
      const ch = markup[i]!;
      if (ch === '"' || ch === "'") {
        i += 1;
        const valStart = i;
        const closeQuote = markup.indexOf(ch, valStart);
        if (closeQuote === -1) {
          return null;
        }
        value = markup.slice(valStart, closeQuote);
        i = closeQuote + 1;
        if (i < len && !/[\s/>]/.test(markup[i]!)) {
          return null;
        }
      } else {
        const valStart = i;
        while (i < len && !/\s/.test(markup[i]!) && markup[i] !== '>') {
          i += 1;
        }
        value = markup.slice(valStart, i);
        if (!value || UNQUOTED_ATTR_FORBIDDEN_RE.test(value)) {
          return null;
        }
      }
    } else if (!/[\s/>]/.test(markup[i]!)) {
      return null;
    }

    attrs.push({ name, value });
  }

  return null;
}

function scanRawTextElement(
  markup: string,
  startPos: number,
  tagName: 'style' | 'title',
): { content: string; endPos: number } | null {
  const closeRe = new RegExp(`</${tagName}(?=[\\s/>])`, 'gi');
  closeRe.lastIndex = startPos;
  const closeMatch = closeRe.exec(markup);
  if (!closeMatch) {
    return null;
  }
  const closeGt = markup.indexOf('>', closeMatch.index);
  if (closeGt === -1) {
    return null;
  }
  const closeInner = markup.slice(closeMatch.index + 2, closeGt);
  if (closeInner.trim().toLowerCase() !== tagName) {
    return null;
  }
  return {
    content: markup.slice(startPos, closeMatch.index),
    endPos: closeGt + 1,
  };
}

function sanitizeSvgMarkup(svg: string | undefined): string | null {
  if (!svg) return null;
  const trimmed = svg.trim();
  if (!trimmed) return null;

  const tagStack: string[] = [];
  let pos = 0;
  let rootOpened = false;
  let rootClosed = false;
  let svgDepth = 0;
  let foreignObjectDepth = 0;

  while (pos < trimmed.length) {
    const lt = trimmed.indexOf('<', pos);
    if (lt === -1) {
      const trailing = trimmed.slice(pos);
      if (trailing.trim().length > 0) {
        return null;
      }
      break;
    }

    if (lt > pos && tagStack.length === 0) {
      const text = trimmed.slice(pos, lt);
      if (text.trim().length > 0) {
        return null;
      }
    }

    if (trimmed.startsWith('<!--', lt)) {
      if (trimmed.startsWith('<!-->', lt) || trimmed.startsWith('<!--->', lt)) {
        return null;
      }
      const commentEnd = trimmed.indexOf('-->', lt + 4);
      if (commentEnd === -1) return null;
      if (trimmed.slice(lt + 4, commentEnd).includes('>')) {
        return null;
      }
      pos = commentEnd + 3;
      continue;
    }

    if (trimmed.startsWith('<![CDATA[', lt)) {
      return null;
    }

    if (trimmed.startsWith('<?', lt)) {
      if (rootOpened || !/^<\?xml\b/i.test(trimmed.slice(lt))) {
        return null;
      }
      const piEnd = trimmed.indexOf('?>', lt + 2);
      if (piEnd === -1) return null;
      if (trimmed.slice(lt + 2, piEnd).includes('>')) {
        return null;
      }
      pos = piEnd + 2;
      continue;
    }

    if (trimmed.startsWith('<!', lt)) {
      return null;
    }

    if (trimmed.startsWith('</', lt)) {
      const gt = trimmed.indexOf('>', lt + 2);
      if (gt === -1) return null;
      const closeName = trimmed.slice(lt + 2, gt).trim().toLowerCase();
      if (!closeName || tagStack.length === 0) {
        return null;
      }
      const expected = tagStack[tagStack.length - 1];
      if (expected !== closeName) {
        return null;
      }
      tagStack.pop();
      if (closeName === 'foreignobject') {
        foreignObjectDepth -= 1;
      }
      if (closeName === 'svg') {
        svgDepth -= 1;
        if (svgDepth === 0) {
          rootClosed = true;
        }
      }
      pos = gt + 1;
      continue;
    }

    if (rootClosed) {
      return null;
    }

    const parsed = parseStartTag(trimmed, lt);
    if (!parsed) {
      return null;
    }
    const { tag, attrs, selfClosing, endPos } = parsed;

    if (!rootOpened) {
      if (tag !== 'svg') {
        return null;
      }
      rootOpened = true;
    }

    if (BLOCKED_SVG_TAGS.has(tag)) {
      return null;
    }

    if ((tag === 'style' || tag === 'title') && foreignObjectDepth > 0) {
      return null;
    }

    for (const attr of attrs) {
      const attrLower = attr.name.toLowerCase();
      if (/^on[a-z]+$/.test(attrLower) || attrLower === 'srcdoc') {
        return null;
      }
      const decodedVal = decodeHtmlEntities(attr.value);
      const compactLower = decodedVal
        .replace(/[\s\u0000-\u001f]+/g, '')
        .toLowerCase();

      if (attrLower === 'style' && hasUnsafeCss(decodedVal)) {
        return null;
      }
      if (attrLower === 'href' || attrLower === 'xlink:href') {
        if (hasUnsafeUriScheme(compactLower)) {
          return null;
        }
        if (tag === 'a') {
          if (!sanitizeReportUrl(decodedVal)) {
            return null;
          }
        } else if (!decodedVal.trim().startsWith('#')) {
          return null;
        }
      }
      if (
        attrLower === 'src' ||
        attrLower === 'data' ||
        attrLower === 'action' ||
        attrLower === 'formaction' ||
        attrLower === 'poster'
      ) {
        if (hasUnsafeUriScheme(compactLower)) {
          return null;
        }
        if (
          (attrLower === 'src' || attrLower === 'data') &&
          !decodedVal.trim().startsWith('#')
        ) {
          return null;
        }
      }
    }

    if (tag === 'style' && !selfClosing) {
      const scanned = scanRawTextElement(trimmed, endPos, 'style');
      if (!scanned) {
        return null;
      }
      if (
        scanned.content.includes('<') ||
        scanned.content.includes('<!--') ||
        hasUnsafeCss(scanned.content)
      ) {
        return null;
      }
      pos = scanned.endPos;
      continue;
    }

    if (tag === 'title' && !selfClosing) {
      const scanned = scanRawTextElement(trimmed, endPos, 'title');
      if (!scanned) {
        return null;
      }
      if (scanned.content.includes('<')) {
        return null;
      }
      pos = scanned.endPos;
      continue;
    }

    if (tag === 'svg') {
      if (selfClosing) {
        if (svgDepth === 0) {
          rootClosed = true;
        }
      } else {
        svgDepth += 1;
      }
    }

    if (!selfClosing && !VOID_HTML_TAGS.has(tag)) {
      tagStack.push(tag);
      if (tag === 'foreignobject') {
        foreignObjectDepth += 1;
      }
    }

    pos = endPos;
  }

  if (!rootOpened || !rootClosed || svgDepth !== 0 || tagStack.length !== 0) {
    return null;
  }

  return trimmed;
}

function slugSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function buildHtmlReportFilename(input: HtmlReportFilenameInput): string {
  const sha = input.headSha ? `-${slugSegment(input.headSha.slice(0, 7), 'sha')}` : '';
  if (input.targetKind === 'local') {
    const repo = slugSegment(input.repoName ?? 'local', 'local');
    const branch = slugSegment(input.branch ?? 'worktree', 'worktree');
    return `review-${repo}-${branch}${sha}.html`;
  }
  const owner = slugSegment(input.owner ?? 'repo', 'repo');
  const repo = slugSegment(input.repo ?? 'pr', 'pr');
  const num = typeof input.number === 'number' && input.number > 0 ? input.number : 'report';
  return `review-${owner}-${repo}-${num}${sha}.html`;
}

function detectMermaidLabel(code: string): string {
  const first =
    code
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('%%'))
      ?.toLowerCase() ?? '';
  if (first.startsWith('flowchart') || first.startsWith('graph')) return 'Flowchart';
  if (first.startsWith('sequencediagram')) return 'Sequence Diagram';
  if (first.startsWith('statediagram')) return 'State Diagram';
  if (first.startsWith('classdiagram')) return 'Class Diagram';
  if (first.startsWith('erdiagram')) return 'ER Diagram';
  if (first.startsWith('gantt')) return 'Gantt Chart';
  if (first.startsWith('pie')) return 'Pie Chart';
  if (first.startsWith('mindmap')) return 'Mindmap';
  if (first.startsWith('timeline')) return 'Timeline';
  return 'Mermaid Diagram';
}

function slugifyHeading(text: string, counts: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/[`*_~]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 64) || 'section';
  const prev = counts.get(base) ?? 0;
  counts.set(base, prev + 1);
  return prev === 0 ? `sec-${base}` : `sec-${base}-${prev}`;
}

function renderInlineMarkdown(raw: string): string {
  // Tokenize code spans first so markers inside backticks stay literal.
  const parts: string[] = [];
  let i = 0;
  let buffer = '';

  const flushText = (text: string) => {
    if (!text) return;
    let out = escapeHtml(text);
    // Tokenize links before emphasis regexes so URLs containing __, *, or ~~ are never mutated.
    const linkTokens: string[] = [];
    out = out.replace(
      /\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
      (_m, label: string, href: string, title?: string) => {
        const unescapedHref = href.replace(/&amp;/g, '&');
        const safe = sanitizeReportUrl(unescapedHref);
        const renderedLabel = label
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
          .replace(/~~([^~]+)~~/g, '<del>$1</del>')
          .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
        if (!safe) {
          return renderedLabel;
        }
        const titleAttr = title ? ` title="${title}"` : '';
        const targetAttr = safe.startsWith('#')
          ? ''
          : ' target="_blank" rel="noopener noreferrer"';
        const token = `\u0000L${linkTokens.length}\u0000`;
        linkTokens.push(
          `<a href="${escapeHtml(safe)}"${titleAttr}${targetAttr}>${renderedLabel}</a>`,
        );
        return token;
      },
    );
    // Bold **text** or word-bounded __text__
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, '$1<strong>$2</strong>');
    // Strikethrough ~~text~~
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    // Italic *text*
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    // Restore tokenized links without touching href attributes
    out = out.replace(/\u0000L(\d+)\u0000/g, (_m, idxStr: string) => {
      return linkTokens[Number(idxStr)] ?? '';
    });
    parts.push(out);
  };

  while (i < raw.length) {
    if (raw[i] === '`') {
      let tickLen = 1;
      while (raw[i + tickLen] === '`') tickLen += 1;
      const closeMarker = '`'.repeat(tickLen);
      const closeIdx = raw.indexOf(closeMarker, i + tickLen);
      if (closeIdx !== -1) {
        flushText(buffer);
        buffer = '';
        const codeText = raw.slice(i + tickLen, closeIdx);
        parts.push(`<code class="rh-inline-code">${escapeHtml(codeText)}</code>`);
        i = closeIdx + tickLen;
        continue;
      }
    }
    buffer += raw[i];
    i += 1;
  }
  flushText(buffer);
  return parts.join('');
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
    } else if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((cell) => {
    const starts = cell.startsWith(':');
    const ends = cell.endsWith(':');
    if (starts && ends) return 'center';
    if (ends) return 'right';
    return 'left';
  });
}

interface MarkdownRenderContext {
  codeCounter: number;
  diagramCounter: number;
  slugCounts: Map<string, number>;
  collectHeadings: boolean;
  svgTheme: 'light' | 'dark';
}

interface MarkdownRenderResult {
  html: string;
  headings: Array<{ level: number; text: string; id: string }>;
}

function createMarkdownRenderContext(
  svgTheme: 'light' | 'dark',
): MarkdownRenderContext {
  const slugCounts = new Map<string, number>([
    ['summary', 1],
    ['findings', 1],
    ['walkthrough', 1],
    ['files', 1],
  ]);
  return {
    codeCounter: 0,
    diagramCounter: 0,
    slugCounts,
    collectHeadings: true,
    svgTheme,
  };
}

function renderMarkdownDocument(
  markdown: string,
  ctx: MarkdownRenderContext,
  mermaidSvgs?: Record<string, string>,
): MarkdownRenderResult {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  const headings: Array<{ level: number; text: string; id: string }> = [];

  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / Mermaid block
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`~]*)\s*(.*)$/.exec(trimmed);
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1];
      const fenceChar = marker[0]!;
      const fenceLen = marker.length;
      const lang = (fenceMatch[2] ?? '').trim().toLowerCase();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const curLine = lines[i] ?? '';
        const closeRe = new RegExp(`^\\s*${fenceChar === '~' ? '~' : '`'}{${fenceLen},}\\s*$`);
        if (closeRe.test(curLine)) {
          i += 1;
          break;
        }
        bodyLines.push(curLine);
        i += 1;
      }
      const codeBody = bodyLines.join('\n');

      if (lang === 'mermaid') {
        ctx.diagramCounter += 1;
        const normalized = normalizeMermaidSource(codeBody);
        const label = detectMermaidLabel(normalized);
        const safeSvg = sanitizeSvgMarkup(mermaidSvgs?.[normalized]);
        const diagramId = `rh-diag-${ctx.diagramCounter}`;
        if (safeSvg) {
          htmlParts.push(
            [
              `<figure class="rh-mermaid-card" data-diagram-id="${diagramId}">`,
              `<figcaption class="rh-code-head">`,
              `<span class="rh-code-lang">${escapeHtml(label)}</span>`,
              `<span class="rh-code-actions">`,
              `<button type="button" class="rh-mini-btn" data-action="expand-diagram" data-target="${diagramId}">Expand</button>`,
              `<button type="button" class="rh-mini-btn" data-action="toggle-diagram-source" data-target="${diagramId}">Source</button>`,
              `<button type="button" class="rh-mini-btn" data-action="copy-code" data-target="${diagramId}-src">Copy</button>`,
              `</span>`,
              `</figcaption>`,
              `<div class="rh-mermaid-canvas" data-role="canvas" data-svg-theme="${ctx.svgTheme}">${safeSvg}</div>`,
              `<pre class="rh-code-pre rh-hidden" data-role="source"><code id="${diagramId}-src">${escapeHtml(normalized)}</code></pre>`,
              `</figure>`,
            ].join(''),
          );
        } else {
          htmlParts.push(
            [
              `<figure class="rh-mermaid-card rh-mermaid-fallback">`,
              `<figcaption class="rh-code-head">`,
              `<span class="rh-code-lang">${escapeHtml(label)} <span class="rh-muted-tag">Mermaid source</span></span>`,
              `<span class="rh-code-actions">`,
              `<button type="button" class="rh-mini-btn" data-action="copy-code" data-target="${diagramId}-src">Copy</button>`,
              `</span>`,
              `</figcaption>`,
              `<pre class="rh-code-pre"><code id="${diagramId}-src">${escapeHtml(normalized)}</code></pre>`,
              `</figure>`,
            ].join(''),
          );
        }
      } else {
        ctx.codeCounter += 1;
        const codeId = `rh-code-${ctx.codeCounter}`;
        const langLabel = lang || 'text';
        htmlParts.push(
          [
            `<div class="rh-code-block">`,
            `<div class="rh-code-head">`,
            `<span class="rh-code-lang">${escapeHtml(langLabel)}</span>`,
            `<button type="button" class="rh-mini-btn" data-action="copy-code" data-target="${codeId}">Copy</button>`,
            `</div>`,
            `<pre class="rh-code-pre"><code id="${codeId}">${escapeHtml(codeBody)}</code></pre>`,
            `</div>`,
          ].join(''),
        );
      }
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      htmlParts.push('<hr class="rh-hr" />');
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch?.[1] && headingMatch[2]) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].trim();
      const id = slugifyHeading(rawText, ctx.slugCounts);
      if (ctx.collectHeadings && level <= 3) {
        headings.push({
          level,
          text: rawText.replace(/[`*_~]/g, ''),
          id,
        });
      }
      htmlParts.push(`<h${level} id="${id}" class="rh-h${level}">${renderInlineMarkdown(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1] ?? '')
    ) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1] ?? '');
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? '';
        if (!rowLine.trim() || !rowLine.includes('|')) {
          break;
        }
        rows.push(splitTableRow(rowLine));
        i += 1;
      }
      const thead = headers
        .map(
          (cell, idx) =>
            `<th style="text-align:${alignments[idx] ?? 'left'}">${renderInlineMarkdown(cell)}</th>`,
        )
        .join('');
      const tbody = rows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, idx) =>
                  `<td style="text-align:${alignments[idx] ?? 'left'}">${renderInlineMarkdown(row[idx] ?? '')}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('');
      htmlParts.push(
        `<div class="rh-table-wrap"><table class="rh-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`,
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test((lines[i] ?? '').trim())) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const prevCollectHeadings = ctx.collectHeadings;
      ctx.collectHeadings = false;
      const inner = renderMarkdownDocument(
        quoteLines.join('\n'),
        ctx,
        mermaidSvgs,
      );
      ctx.collectHeadings = prevCollectHeadings;
      htmlParts.push(`<blockquote class="rh-blockquote">${inner.html}</blockquote>`);
      continue;
    }

    // Unordered or Task List
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      let isTaskList = false;
      while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? '').trim())) {
        let itemText = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '');
        i += 1;
        // Gather indented continuation lines
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? '') &&
          !/^\s*[-*+]\s+/.test(lines[i] ?? '')
        ) {
          itemText += ` ${(lines[i] ?? '').trim()}`;
          i += 1;
        }
        const taskMatch = /^\[( |x|X|!|\?)\]\s+(.*)$/.exec(itemText);
        if (taskMatch?.[1] && taskMatch[2] !== undefined) {
          isTaskList = true;
          const mark = taskMatch[1].toLowerCase();
          const badge =
            mark === 'x'
              ? '<span class="rh-task-mark rh-task-done" aria-label="checked">✓</span>'
              : mark === '!'
                ? '<span class="rh-task-mark rh-task-warn" aria-label="warning">!</span>'
                : mark === '?'
                  ? '<span class="rh-task-mark rh-task-q" aria-label="question">?</span>'
                  : '<span class="rh-task-mark rh-task-open" aria-label="unchecked"></span>';
          items.push(`<li class="rh-task-item">${badge}<span>${renderInlineMarkdown(taskMatch[2])}</span></li>`);
        } else {
          items.push(`<li>${renderInlineMarkdown(itemText)}</li>`);
        }
      }
      htmlParts.push(
        `<ul class="${isTaskList ? 'rh-task-list' : 'rh-list'}">${items.join('')}</ul>`,
      );
      continue;
    }

    // Ordered List
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test((lines[i] ?? '').trim())) {
        let itemText = (lines[i] ?? '').trim().replace(/^\d+[.)]\s+/, '');
        i += 1;
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? '') &&
          !/^\s*\d+[.)]\s+/.test(lines[i] ?? '')
        ) {
          itemText += ` ${(lines[i] ?? '').trim()}`;
          i += 1;
        }
        items.push(`<li>${renderInlineMarkdown(itemText)}</li>`);
      }
      htmlParts.push(`<ol class="rh-list rh-olist">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (stop before another block construct)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? '';
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (
        paraLines.length > 0 &&
        (/^(#{1,6})\s+/.test(curTrim) ||
          /^(`{3,}|~{3,})/.test(curTrim) ||
          /^>\s?/.test(curTrim) ||
          /^[-*+]\s+/.test(curTrim) ||
          /^\d+[.)]\s+/.test(curTrim) ||
          /^(?:---+|\*\*\*+|___+)$/.test(curTrim))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }
    htmlParts.push(`<p class="rh-p">${paraLines.map((l) => renderInlineMarkdown(l)).join('<br />')}</p>`);
  }

  return { html: htmlParts.join('\n'), headings };
}

interface ParsedPatchLine extends DiffContextSnippetLine {
  hunkIndex: number;
}

function parsePatchLines(patch: string): ParsedPatchLine[] {
  const out: ParsedPatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let hunkIndex = -1;

  const lines = patch.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  for (const line of lines) {
    const hunkMatch = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line);
    if (hunkMatch?.[1] && hunkMatch[2]) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      inHunk = true;
      hunkIndex += 1;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('\\')) continue;
    if (line.startsWith('+')) {
      out.push({
        type: 'add',
        oldLine: null,
        newLine,
        text: line.slice(1),
        isTarget: false,
        hunkIndex,
      });
      newLine += 1;
    } else if (line.startsWith('-')) {
      out.push({
        type: 'del',
        oldLine,
        newLine: null,
        text: line.slice(1),
        isTarget: false,
        hunkIndex,
      });
      oldLine += 1;
    } else {
      out.push({
        type: 'context',
        oldLine,
        newLine,
        text: line.startsWith(' ') ? line.slice(1) : line,
        isTarget: false,
        hunkIndex,
      });
      oldLine += 1;
      newLine += 1;
    }
  }
  return out;
}

export function extractDiffSnippet(
  diffFiles: DiffFile[] | undefined,
  filePath: string,
  targetLine: number,
  side: CommentSide,
  radius = 4,
): DiffContextSnippetLine[] {
  if (!diffFiles || diffFiles.length === 0) return [];
  const file =
    diffFiles.find((f) => f.path === filePath) ??
    diffFiles.find((f) => f.oldPath === filePath);
  if (!file || !file.patch) return [];

  const parsed = parsePatchLines(file.patch);
  const idx = parsed.findIndex((entry) =>
    side === 'LEFT' ? entry.oldLine === targetLine : entry.newLine === targetLine,
  );
  if (idx === -1) return [];

  const targetHunk = parsed[idx]!.hunkIndex;
  let hunkStart = idx;
  while (hunkStart > 0 && parsed[hunkStart - 1]!.hunkIndex === targetHunk) {
    hunkStart -= 1;
  }
  let hunkEnd = idx + 1;
  while (hunkEnd < parsed.length && parsed[hunkEnd]!.hunkIndex === targetHunk) {
    hunkEnd += 1;
  }

  const start = Math.max(hunkStart, idx - radius);
  const end = Math.min(hunkEnd, idx + radius + 1);
  return parsed.slice(start, end).map((entry, offset) => ({
    type: entry.type,
    oldLine: entry.oldLine,
    newLine: entry.newLine,
    text: entry.text,
    isTarget: start + offset === idx,
  }));
}

function verdictTone(verdict: ReviewVerdict | null): string {
  if (verdict === 'LGTM') return 'emerald';
  if (verdict === 'LGTM with Nits') return 'amber';
  if (verdict === 'Needs Work') return 'rose';
  return 'muted';
}

function riskTone(risk: RiskLevel | null): string {
  if (risk === 'Low') return 'emerald';
  if (risk === 'Medium') return 'amber';
  if (risk === 'High') return 'rose';
  return 'muted';
}

function confidenceTone(confidence: number): string {
  if (confidence >= 90) return 'emerald';
  if (confidence >= 80) return 'sky';
  return 'amber';
}

function renderSnippetHtml(lines: DiffContextSnippetLine[]): string {
  if (lines.length === 0) return '';
  const rows = lines
    .map((l) => {
      const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
      const num = l.type === 'del' ? (l.oldLine ?? '') : (l.newLine ?? l.oldLine ?? '');
      const cls = `rh-diff-line rh-diff-${l.type}${l.isTarget ? ' rh-diff-target' : ''}`;
      return `<div class="${cls}"><span class="rh-diff-num">${escapeHtml(String(num))}</span><span class="rh-diff-sig">${prefix}</span><span class="rh-diff-code">${escapeHtml(l.text)}</span></div>`;
    })
    .join('');
  return `<div class="rh-diff-snippet">${rows}</div>`;
}

const REPORT_CSS = `
:root {
  color-scheme: light;
  --rh-bg: #f6f8fa;
  --rh-surface: #ffffff;
  --rh-surface-2: #eff2f5;
  --rh-surface-hover: rgba(31, 35, 40, 0.04);
  --rh-border: rgba(31, 35, 40, 0.12);
  --rh-border-strong: rgba(31, 35, 40, 0.22);
  --rh-text: #1f2328;
  --rh-text-secondary: #3b434b;
  --rh-muted: #656d76;
  --rh-accent: #0969da;
  --rh-accent-soft: rgba(9, 105, 218, 0.09);
  --rh-emerald-bg: rgba(31, 136, 61, 0.11);
  --rh-emerald-fg: #1a7f37;
  --rh-amber-bg: rgba(191, 135, 0, 0.13);
  --rh-amber-fg: #9a6700;
  --rh-rose-bg: rgba(207, 34, 46, 0.11);
  --rh-rose-fg: #cf222e;
  --rh-sky-bg: rgba(9, 105, 218, 0.11);
  --rh-sky-fg: #0969da;
  --rh-add-bg: #dafbe1;
  --rh-del-bg: #ffebe9;
  --rh-target-ring: rgba(9, 105, 218, 0.35);
  --rh-code-bg: #f6f8fa;
  --rh-shadow: 0 1px 2px rgba(31, 35, 40, 0.04), 0 8px 24px -12px rgba(31, 35, 40, 0.08);
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --rh-bg: #0d1117;
  --rh-surface: #161b22;
  --rh-surface-2: #21262d;
  --rh-surface-hover: rgba(177, 186, 196, 0.08);
  --rh-border: #30363d;
  --rh-border-strong: #3d444d;
  --rh-text: #e6edf3;
  --rh-text-secondary: #c9d1d9;
  --rh-muted: #8b949e;
  --rh-accent: #4493f8;
  --rh-accent-soft: rgba(56, 139, 253, 0.16);
  --rh-emerald-bg: rgba(46, 160, 67, 0.16);
  --rh-emerald-fg: #3fb950;
  --rh-amber-bg: rgba(210, 153, 34, 0.18);
  --rh-amber-fg: #d29922;
  --rh-rose-bg: rgba(248, 81, 73, 0.16);
  --rh-rose-fg: #f85149;
  --rh-sky-bg: rgba(56, 139, 253, 0.16);
  --rh-sky-fg: #58a6ff;
  --rh-add-bg: rgba(46, 160, 67, 0.15);
  --rh-del-bg: rgba(248, 81, 73, 0.15);
  --rh-target-ring: rgba(88, 166, 255, 0.45);
  --rh-code-bg: #0d1117;
  --rh-shadow: 0 1px 2px rgba(1, 4, 9, 0.3), 0 10px 30px -12px rgba(1, 4, 9, 0.55);
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--rh-bg);
  color: var(--rh-text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "SF Pro Text", system-ui, sans-serif;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}
code, pre, .rh-mono {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace;
}
a { color: var(--rh-accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.rh-hidden { display: none !important; }
.rh-topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  border-bottom: 1px solid var(--rh-border);
  background: color-mix(in srgb, var(--rh-surface) 92%, transparent);
  backdrop-filter: blur(10px);
}
.rh-topbar-inner {
  max-width: 1240px;
  margin: 0 auto;
  padding: 10px 20px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
}
.rh-brand-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 320px;
}
.rh-logo {
  width: 26px;
  height: 26px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.rh-logo svg {
  width: 100%;
  height: 100%;
  display: block;
}
.rh-title-wrap { min-width: 0; }
.rh-doc-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -0.015em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rh-meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--rh-muted);
}
.rh-stat-add { color: var(--rh-emerald-fg); font-weight: 600; }
.rh-stat-del { color: var(--rh-rose-fg); font-weight: 600; }
.rh-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.rh-btn {
  appearance: none;
  border: 1px solid var(--rh-border-strong);
  background: var(--rh-surface);
  color: var(--rh-text-secondary);
  border-radius: 7px;
  padding: 5px 10px;
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}
.rh-btn:hover { background: var(--rh-surface-hover); color: var(--rh-text); }
.rh-mini-btn {
  appearance: none;
  border: 1px solid var(--rh-border);
  background: var(--rh-surface);
  color: var(--rh-muted);
  border-radius: 5px;
  padding: 2px 7px;
  font-size: 10.5px;
  font-weight: 550;
  cursor: pointer;
}
.rh-mini-btn:hover { border-color: var(--rh-border-strong); color: var(--rh-text); }
.rh-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.rh-tone-emerald { background: var(--rh-emerald-bg); color: var(--rh-emerald-fg); }
.rh-tone-amber { background: var(--rh-amber-bg); color: var(--rh-amber-fg); }
.rh-tone-rose { background: var(--rh-rose-bg); color: var(--rh-rose-fg); }
.rh-tone-sky { background: var(--rh-sky-bg); color: var(--rh-sky-fg); }
.rh-tone-muted { background: var(--rh-surface-2); color: var(--rh-muted); }
.rh-layout {
  max-width: 1240px;
  margin: 0 auto;
  padding: 22px 20px 56px;
  display: grid;
  grid-template-columns: 230px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
.rh-layout.rh-layout-compact {
  max-width: 860px;
  grid-template-columns: 1fr;
}
.rh-sidebar {
  position: sticky;
  top: 72px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.rh-side-card {
  border: 1px solid var(--rh-border);
  background: var(--rh-surface);
  border-radius: 12px;
  padding: 14px;
}
.rh-side-label {
  font-size: 10.5px;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--rh-muted);
  margin-bottom: 8px;
}
.rh-toc {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rh-toc a {
  display: block;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--rh-text-secondary);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rh-toc a:hover { background: var(--rh-surface-hover); color: var(--rh-text); }
.rh-toc a.rh-toc-sub { padding-left: 18px; font-size: 11.5px; color: var(--rh-muted); }
.rh-metric-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.rh-metric {
  border-radius: 8px;
  background: var(--rh-surface-2);
  padding: 8px 10px;
}
.rh-metric-val {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.rh-metric-key { font-size: 10.5px; color: var(--rh-muted); margin-top: 2px; }
.rh-main { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.rh-card {
  border: 1px solid var(--rh-border);
  background: var(--rh-surface);
  border-radius: 14px;
  box-shadow: var(--rh-shadow);
  overflow: hidden;
}
.rh-card-pad { padding: 20px 22px; }
.rh-card-head {
  padding: 13px 22px;
  border-bottom: 1px solid var(--rh-border);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.rh-section-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
}
.rh-summary-text {
  margin: 12px 0 0;
  font-size: 15px;
  line-height: 1.62;
  color: var(--rh-text);
}
.rh-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.rh-issue-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--rh-border);
  background: var(--rh-bg);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11.5px;
  color: var(--rh-text-secondary);
}
.rh-context-details {
  margin-top: 14px;
  border-radius: 8px;
  background: var(--rh-surface-2);
  padding: 8px 12px;
  font-size: 11.5px;
}
.rh-context-details summary {
  cursor: pointer;
  color: var(--rh-muted);
  font-weight: 550;
}
.rh-context-list {
  margin: 8px 0 0;
  padding-left: 16px;
  color: var(--rh-text-secondary);
}
.rh-filter-bar {
  padding: 10px 22px;
  border-bottom: 1px solid var(--rh-border);
  background: color-mix(in srgb, var(--rh-surface-2) 55%, transparent);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  font-size: 11.5px;
}
.rh-filter-group { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.rh-filter-label { color: var(--rh-muted); margin-right: 4px; font-weight: 550; }
.rh-chip-btn {
  appearance: none;
  border: 1px solid var(--rh-border);
  background: var(--rh-surface);
  color: var(--rh-text-secondary);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 550;
  cursor: pointer;
}
.rh-chip-btn.active {
  border-color: var(--rh-accent);
  background: var(--rh-accent-soft);
  color: var(--rh-accent);
}
.rh-findings-list { padding: 14px 22px 20px; display: flex; flex-direction: column; gap: 12px; }
.rh-finding {
  border: 1px solid var(--rh-border);
  border-left-width: 3px;
  border-radius: 10px;
  background: var(--rh-bg);
  overflow: hidden;
  break-inside: avoid;
}
.rh-finding[data-severity="blocking"] { border-left-color: #cf222e; }
.rh-finding[data-severity="nit"] { border-left-color: #bf8700; }
.rh-finding[data-severity="style"] { border-left-color: #0969da; }
.rh-finding[data-enabled="false"] { opacity: 0.62; }
.rh-finding-head {
  padding: 9px 14px;
  border-bottom: 1px solid var(--rh-border);
  background: var(--rh-surface);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rh-finding-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.rh-file-ref { font-size: 11.5px; font-weight: 600; color: var(--rh-accent); }
.rh-finding-body {
  padding: 11px 14px;
  font-size: 13px;
  line-height: 1.58;
  color: var(--rh-text);
}
.rh-finding-body p:first-child { margin-top: 0; }
.rh-finding-body p:last-child { margin-bottom: 0; }
.rh-diff-snippet {
  border-top: 1px solid var(--rh-border);
  background: var(--rh-code-bg);
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.5;
}
.rh-diff-line { display: flex; align-items: stretch; padding: 0 10px 0 0; white-space: pre; }
.rh-diff-add { background: var(--rh-add-bg); }
.rh-diff-del { background: var(--rh-del-bg); }
.rh-diff-target { box-shadow: inset 3px 0 0 var(--rh-accent), inset 0 0 0 1px var(--rh-target-ring); }
.rh-diff-num {
  width: 44px;
  flex: none;
  padding: 0 8px;
  text-align: right;
  color: var(--rh-muted);
  user-select: none;
  font-variant-numeric: tabular-nums;
}
.rh-diff-sig { width: 16px; flex: none; text-align: center; color: var(--rh-muted); user-select: none; }
.rh-diff-code { flex: 1; padding-right: 12px; }
.rh-prose { font-size: 13.5px; line-height: 1.66; color: var(--rh-text-secondary); }
.rh-h1, .rh-h2, .rh-h3, .rh-h4, .rh-h5, .rh-h6 {
  color: var(--rh-text);
  letter-spacing: -0.015em;
  margin: 1.35em 0 0.5em;
  scroll-margin-top: 76px;
}
.rh-prose > :first-child { margin-top: 0; }
.rh-h1 { font-size: 19px; }
.rh-h2 { font-size: 16px; padding-bottom: 5px; border-bottom: 1px solid var(--rh-border); }
.rh-h3 { font-size: 14px; }
.rh-h4, .rh-h5, .rh-h6 { font-size: 13px; }
.rh-p { margin: 0 0 0.8em; }
.rh-inline-code {
  background: var(--rh-surface-2);
  border: 1px solid var(--rh-border);
  border-radius: 4px;
  padding: 1px 5px;
  font-size: 0.88em;
  color: var(--rh-text);
}
.rh-list { margin: 0 0 0.85em; padding-left: 22px; }
.rh-list li { margin: 0.25em 0; }
.rh-task-list { margin: 0 0 0.85em; padding-left: 4px; list-style: none; }
.rh-task-item { display: flex; align-items: flex-start; gap: 8px; margin: 0.35em 0; }
.rh-task-mark {
  flex: none;
  width: 17px;
  height: 17px;
  margin-top: 3px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
}
.rh-task-done { background: var(--rh-emerald-bg); color: var(--rh-emerald-fg); }
.rh-task-warn { background: var(--rh-amber-bg); color: var(--rh-amber-fg); }
.rh-task-q { background: var(--rh-sky-bg); color: var(--rh-sky-fg); }
.rh-task-open { border: 1.5px solid var(--rh-border-strong); }
.rh-blockquote {
  margin: 0.8em 0;
  padding: 8px 14px;
  border-left: 3px solid var(--rh-border-strong);
  background: var(--rh-surface-2);
  border-radius: 0 6px 6px 0;
}
.rh-hr { border: 0; border-top: 1px solid var(--rh-border); margin: 1.2em 0; }
.rh-table-wrap { overflow-x: auto; margin: 0.9em 0; }
.rh-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.rh-table th, .rh-table td {
  border: 1px solid var(--rh-border);
  padding: 7px 10px;
  vertical-align: top;
}
.rh-table th {
  background: var(--rh-surface-2);
  color: var(--rh-text);
  font-weight: 650;
}
.rh-code-block, .rh-mermaid-card {
  margin: 0.95em 0;
  border: 1px solid var(--rh-border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--rh-code-bg);
  break-inside: avoid;
}
.rh-code-head {
  padding: 6px 12px;
  border-bottom: 1px solid var(--rh-border);
  background: var(--rh-surface-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--rh-text-secondary);
}
.rh-code-actions { display: flex; align-items: center; gap: 5px; }
.rh-muted-tag { font-weight: 500; color: var(--rh-muted); margin-left: 6px; }
.rh-code-pre {
  margin: 0;
  padding: 12px 14px;
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.55;
  color: var(--rh-text);
}
.rh-mermaid-canvas { padding: 14px; overflow-x: auto; text-align: center; }
.rh-mermaid-canvas[data-svg-theme="dark"],
.rh-modal-body[data-svg-theme="dark"] { background: #0d1117; }
.rh-mermaid-canvas[data-svg-theme="light"],
.rh-modal-body[data-svg-theme="light"] { background: #ffffff; }
.rh-mermaid-canvas svg { max-width: 100%; height: auto; margin: 0 auto; }
.rh-mermaid-canvas svg foreignObject,
.rh-modal-body svg foreignObject { overflow: visible; }
.rh-files-details > summary {
  cursor: pointer;
  list-style: none;
  padding: 13px 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
  font-weight: 650;
}
.rh-files-details > summary::-webkit-details-marker { display: none; }
.rh-files-details[open] > summary { border-bottom: 1px solid var(--rh-border); }
.rh-files-body { padding: 14px 22px 18px; }
.rh-empty { padding: 16px 22px 20px; font-size: 12.5px; color: var(--rh-muted); }
.rh-footer {
  max-width: 1240px;
  margin: 0 auto;
  padding: 18px 20px 36px;
  border-top: 1px solid var(--rh-border);
  font-size: 11.5px;
  color: var(--rh-muted);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 10px;
  text-align: center;
}
.rh-footer.rh-footer-compact {
  max-width: 860px;
}
.rh-footer-sep {
  opacity: 0.5;
}
@media (max-width: 640px) {
  .rh-footer {
    flex-direction: column;
    gap: 4px;
  }
  .rh-footer-sep {
    display: none;
  }
}
.rh-footer a {
  color: inherit;
  font-weight: 500;
  text-decoration: underline;
  text-decoration-color: var(--rh-border-strong);
  text-underline-offset: 2px;
}
.rh-footer a:hover {
  color: var(--rh-accent);
  text-decoration-color: currentColor;
}
.rh-modal {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(1, 4, 9, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.rh-modal-inner {
  width: min(94vw, 1280px);
  max-height: 90vh;
  border-radius: 12px;
  border: 1px solid var(--rh-border-strong);
  background: var(--rh-surface);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.rh-modal-body { padding: 20px; overflow: auto; text-align: center; }
.rh-modal-body svg { max-width: none; height: auto; }
@media (max-width: 900px) {
  .rh-layout { grid-template-columns: 1fr; }
  .rh-sidebar { position: static; }
}
@media print {
  :root, :root[data-theme="dark"] {
    color-scheme: light;
    --rh-bg: #ffffff;
    --rh-surface: #ffffff;
    --rh-surface-2: #f6f8fa;
    --rh-border: #d0d7de;
    --rh-border-strong: #afb8c1;
    --rh-text: #1f2328;
    --rh-text-secondary: #24292f;
    --rh-muted: #57606a;
    --rh-code-bg: #f6f8fa;
    --rh-shadow: none;
  }
  .rh-topbar { position: static; backdrop-filter: none; }
  .rh-actions, .rh-filter-bar, .rh-code-actions, .rh-mini-btn, .rh-sidebar, .rh-modal { display: none !important; }
  .rh-layout { grid-template-columns: 1fr; padding: 12px 0; }
  .rh-card { box-shadow: none; break-inside: auto; }
  .rh-mermaid-canvas[data-svg-theme="dark"] {
    background: #0d1117 !important;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
}
`;

// Kept free of any literal closing script tag.
const REPORT_SCRIPT = `
(function () {
  var root = document.documentElement;
  var themeBtn = document.getElementById('rh-theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      themeBtn.textContent = next === 'dark' ? 'Light mode' : 'Dark mode';
    });
  }
  var printBtn = document.getElementById('rh-print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', function () {
      document.querySelectorAll('details').forEach(function (d) { d.open = true; });
      window.print();
    });
  }
  var expandBtn = document.getElementById('rh-toggle-details');
  function syncDetailsToggle() {
    if (!expandBtn) return;
    var all = Array.prototype.slice.call(document.querySelectorAll('details'));
    if (all.length === 0) {
      expandBtn.classList.add('rh-hidden');
      return;
    }
    expandBtn.classList.remove('rh-hidden');
    var anyClosed = all.some(function (d) { return !d.open; });
    expandBtn.textContent = anyClosed ? 'Expand all' : 'Collapse all';
  }
  if (expandBtn) {
    expandBtn.addEventListener('click', function () {
      var all = Array.prototype.slice.call(document.querySelectorAll('details'));
      var anyClosed = all.some(function (d) { return !d.open; });
      all.forEach(function (d) { d.open = anyClosed; });
      syncDetailsToggle();
    });
  }
  document.querySelectorAll('details').forEach(function (d) {
    d.addEventListener('toggle', syncDetailsToggle);
  });
  syncDetailsToggle();
  var filterState = { severity: 'all', confidence: 'all', status: 'all' };
  function applyFilters() {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.rh-finding'));
    var shown = 0;
    cards.forEach(function (card) {
      var sev = card.getAttribute('data-severity') || '';
      var confAttr = card.getAttribute('data-confidence');
      var conf = confAttr === null || confAttr === '' ? null : Number(confAttr);
      var enabled = card.getAttribute('data-enabled') === 'true';
      var ok = true;
      if (filterState.severity !== 'all' && sev !== filterState.severity) ok = false;
      if (filterState.status === 'enabled' && !enabled) ok = false;
      if (filterState.confidence === '90' && (conf === null || conf < 90)) ok = false;
      card.classList.toggle('rh-hidden', !ok);
      if (ok) shown += 1;
    });
    var counter = document.getElementById('rh-findings-count');
    if (counter) {
      counter.textContent = shown === cards.length ? cards.length + ' total' : shown + ' of ' + cards.length;
    }
    var empty = document.getElementById('rh-filter-empty');
    if (empty) {
      empty.classList.toggle('rh-hidden', shown > 0 || cards.length === 0);
    }
  }
  document.querySelectorAll('.rh-chip-btn[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var group = btn.getAttribute('data-filter');
      var val = btn.getAttribute('data-value');
      if (!group || !val) return;
      filterState[group] = val;
      document.querySelectorAll('.rh-chip-btn[data-filter="' + group + '"]').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      applyFilters();
    });
  });
  var modal = document.getElementById('rh-modal');
  var modalBody = document.getElementById('rh-modal-body');
  var modalTitle = document.getElementById('rh-modal-title');
  var modalClose = document.getElementById('rh-modal-close');
  function closeModal() {
    if (modal) modal.classList.add('rh-hidden');
    if (modalBody) modalBody.innerHTML = '';
  }
  if (modalClose) modalClose.addEventListener('click', closeModal);
  if (modal) {
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeModal();
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeModal();
  });
  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    var action = target.getAttribute('data-action');
    if (!action) return;
    var id = target.getAttribute('data-target');
    if (action === 'copy-code' && id) {
      var el = document.getElementById(id);
      if (el && navigator.clipboard) {
        navigator.clipboard.writeText(el.textContent || '').then(function () {
          var prev = target.textContent;
          target.textContent = 'Copied';
          setTimeout(function () { target.textContent = prev; }, 1200);
        });
      }
    } else if (action === 'toggle-diagram-source' && id) {
      var fig = document.querySelector('[data-diagram-id="' + id + '"]');
      if (!fig) return;
      var canvas = fig.querySelector('[data-role="canvas"]');
      var src = fig.querySelector('[data-role="source"]');
      if (!canvas || !src) return;
      var showSrc = !src.classList.contains('rh-hidden');
      src.classList.toggle('rh-hidden', showSrc);
      canvas.classList.toggle('rh-hidden', !showSrc);
      target.textContent = showSrc ? 'Source' : 'Diagram';
    } else if (action === 'expand-diagram' && id) {
      var card = document.querySelector('[data-diagram-id="' + id + '"]');
      if (!card || !modal || !modalBody) return;
      var canvasEl = card.querySelector('[data-role="canvas"]');
      var svg = canvasEl ? canvasEl.querySelector('svg') : null;
      var cap = card.querySelector('.rh-code-lang');
      if (!svg) return;
      modalBody.innerHTML = '';
      var svgTheme = canvasEl ? canvasEl.getAttribute('data-svg-theme') : '';
      if (svgTheme) {
        modalBody.setAttribute('data-svg-theme', svgTheme);
      } else {
        modalBody.removeAttribute('data-svg-theme');
      }
      modalBody.appendChild(svg.cloneNode(true));
      if (modalTitle) modalTitle.textContent = cap ? (cap.textContent || 'Diagram') : 'Diagram';
      modal.classList.remove('rh-hidden');
    }
  });
  applyFilters();
})();
`;

export function renderHtmlReviewReport(input: HtmlReviewReportInput): string {
  const initialTheme = input.theme === 'dark' ? 'dark' : 'light';
  const safeExternalUrl = sanitizeReportUrl(input.url);
  const shortSha = input.headSha ? input.headSha.slice(0, 7) : '';
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const mdCtx = createMarkdownRenderContext(initialTheme);
  const cleanedWalkthrough = stripRedundantReportHeader(input.walkthroughMarkdown, {
    summary: input.summary,
    verdict: input.verdict,
    risk: input.risk,
  });
  const walkthroughRendered = cleanedWalkthrough
    ? renderMarkdownDocument(cleanedWalkthrough, mdCtx, input.mermaidSvgs)
    : { html: '', headings: [] };

  const blockingCount = input.drafts.filter((d) => d.severity === 'blocking').length;
  const nitCount = input.drafts.filter((d) => d.severity === 'nit').length;
  const styleCount = input.drafts.filter((d) => d.severity === 'style').length;
  const confidences = input.drafts
    .map((d) => d.confidence)
    .filter((v): v is number => typeof v === 'number');
  const hasConfidence = confidences.length > 0;
  const hasHighConfSplit =
    input.drafts.some((d) => typeof d.confidence === 'number' && d.confidence >= 90) &&
    input.drafts.some((d) => typeof d.confidence !== 'number' || d.confidence < 90);
  const distinctSeverityCount =
    Number(blockingCount > 0) + Number(nitCount > 0) + Number(styleCount > 0);
  const hasSeveritySplit = distinctSeverityCount > 1;
  const hasDisabled = input.drafts.some((d) => !d.enabled);
  const showFilterBar =
    input.drafts.length >= 4 &&
    (hasSeveritySplit || hasHighConfSplit || hasDisabled);
  const isCompactLayout =
    input.drafts.length <= 2 &&
    walkthroughRendered.headings.length <= 2 &&
    Math.max(input.diffFiles?.length ?? 0, input.changedFiles) <= 3;
  const avgConfidence = hasConfidence
    ? Math.round(confidences.reduce((sum, n) => sum + n, 0) / confidences.length)
    : null;
  const consensusCount =
    input.crossCheckResult?.consensusFindings.length ??
    input.drafts.filter((d) => d.source === 'consensus' || d.harnessIds.length > 1).length;

  const findingCountByFile = new Map<string, number>();
  for (const d of input.drafts) {
    findingCountByFile.set(d.file, (findingCountByFile.get(d.file) ?? 0) + 1);
  }

  const tocLinks: string[] = [
    '<a href="#sec-summary">Executive Summary</a>',
    `<a href="#sec-findings">Findings (${input.drafts.length})</a>`,
  ];
  if (walkthroughRendered.html) {
    tocLinks.push('<a href="#sec-walkthrough">Walkthrough</a>');
    const headings = walkthroughRendered.headings.slice(0, 12);
    for (let idx = 0; idx < headings.length; idx++) {
      const h = headings[idx]!;
      if (idx === 0 && /^(architecture\s+)?walkthrough$/i.test(h.text.trim())) {
        continue;
      }
      tocLinks.push(
        `<a href="#${escapeHtml(h.id)}" class="${h.level >= 3 ? 'rh-toc-sub' : ''}">${escapeHtml(h.text)}</a>`,
      );
    }
  }
  if (input.diffFiles && input.diffFiles.length > 0) {
    tocLinks.push(`<a href="#sec-files">Changed Files (${input.diffFiles.length})</a>`);
  }

  const metricsHtml = [
    `<div class="rh-metric"><div class="rh-metric-val" style="color:var(--rh-rose-fg)">${blockingCount}</div><div class="rh-metric-key">Blocking</div></div>`,
    `<div class="rh-metric"><div class="rh-metric-val" style="color:var(--rh-amber-fg)">${nitCount}</div><div class="rh-metric-key">Nits</div></div>`,
    styleCount > 0
      ? `<div class="rh-metric"><div class="rh-metric-val" style="color:var(--rh-sky-fg)">${styleCount}</div><div class="rh-metric-key">Style</div></div>`
      : `<div class="rh-metric"><div class="rh-metric-val">${input.changedFiles}</div><div class="rh-metric-key">Files</div></div>`,
    avgConfidence !== null
      ? `<div class="rh-metric"><div class="rh-metric-val" style="color:var(--rh-emerald-fg)">${avgConfidence}%</div><div class="rh-metric-key">Avg Confidence</div></div>`
      : `<div class="rh-metric"><div class="rh-metric-val">${consensusCount}</div><div class="rh-metric-key">Consensus</div></div>`,
  ].join('');

  const linkedIssuesHtml =
    input.linkedIssues && input.linkedIssues.length > 0
      ? `<div class="rh-chip-row">${input.linkedIssues
          .map((issue) => {
            const safeIssueUrl = sanitizeReportUrl(issue.url);
            const label = `#${issue.number} ${issue.title}`;
            const tag = issue.relation === 'closing' ? 'closes' : 'ref';
            const inner = `<span class="rh-mono">#${issue.number}</span><span>${escapeHtml(issue.title)}</span><span class="rh-pill rh-tone-muted">${tag}</span>`;
            return safeIssueUrl
              ? `<a class="rh-issue-chip" href="${escapeHtml(safeIssueUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(label)}">${inner}</a>`
              : `<span class="rh-issue-chip">${inner}</span>`;
          })
          .join('')}</div>`
      : '';

  const contextHtml =
    input.contextSources && input.contextSources.length > 0
      ? `<details class="rh-context-details"><summary>Review context loaded (${input.contextSources.length})</summary><ul class="rh-context-list">${input.contextSources
          .map(
            (src) =>
              `<li><span class="rh-pill rh-tone-${src.source === 'user' ? 'sky' : 'muted'}">${escapeHtml(src.source)}</span> <span class="rh-mono">${escapeHtml(src.path)}</span>${src.reason ? ` — ${escapeHtml(src.reason)}` : ''}</li>`,
          )
          .join('')}</ul></details>`
      : '';

  const findingCardsHtml = input.drafts
    .map((d) => {
      const sevTone =
        d.severity === 'blocking' ? 'rose' : d.severity === 'style' ? 'sky' : 'amber';
      const confBadge =
        typeof d.confidence === 'number'
          ? `<span class="rh-pill rh-tone-${confidenceTone(d.confidence)} rh-mono" title="AI confidence score">${d.confidence}%</span>`
          : '';
      const sourceLabel =
        d.source === 'consensus' || d.harnessIds.length > 1
          ? `Consensus · ${d.harnessIds.join('+')}`
          : d.source === 'human'
            ? 'human'
            : d.harnessIds.join('+') || 'ai';
      const disabledBadge = !d.enabled
        ? '<span class="rh-pill rh-tone-muted">disabled</span>'
        : '';
      const snippet = extractDiffSnippet(input.diffFiles, d.file, d.line, d.side, 4);
      mdCtx.collectHeadings = false;
      const renderedBody = renderMarkdownDocument(d.body, mdCtx).html;

      return [
        `<article class="rh-finding" data-severity="${escapeHtml(d.severity)}" data-confidence="${typeof d.confidence === 'number' ? d.confidence : ''}" data-enabled="${d.enabled ? 'true' : 'false'}">`,
        `<header class="rh-finding-head">`,
        `<div class="rh-finding-meta">`,
        `<span class="rh-pill rh-tone-${sevTone}">${escapeHtml(d.severity.toUpperCase())}</span>`,
        confBadge,
        `<span class="rh-file-ref rh-mono">${escapeHtml(d.file)}:${d.line}</span>`,
        `<span class="rh-pill rh-tone-muted rh-mono">${escapeHtml(d.side)}</span>`,
        disabledBadge,
        `</div>`,
        `<span class="rh-pill rh-tone-muted rh-mono">${escapeHtml(sourceLabel)}</span>`,
        `</header>`,
        `<div class="rh-finding-body rh-prose">${renderedBody}</div>`,
        renderSnippetHtml(snippet),
        `</article>`,
      ].join('');
    })
    .join('\n');

  const filesTableHtml =
    input.diffFiles && input.diffFiles.length > 0
      ? `<section id="sec-files" class="rh-card">
          <details class="rh-files-details" open>
            <summary>
              <span>Changed Files (${input.diffFiles.length})</span>
              <span class="rh-meta-line"><span class="rh-stat-add">+${input.additions}</span><span class="rh-stat-del">-${input.deletions}</span></span>
            </summary>
            <div class="rh-files-body rh-table-wrap">
              <table class="rh-table">
                <thead><tr><th style="text-align:left">File</th><th style="text-align:left">Status</th><th style="text-align:right">Changes</th><th style="text-align:right">Findings</th></tr></thead>
                <tbody>
                  ${input.diffFiles
                    .map((f) => {
                      const count = findingCountByFile.get(f.path) ?? 0;
                      const stTone =
                        f.status === 'added'
                          ? 'emerald'
                          : f.status === 'removed'
                            ? 'rose'
                            : f.status === 'renamed'
                              ? 'sky'
                              : 'muted';
                      return `<tr>
                        <td class="rh-mono">${escapeHtml(f.path)}${f.oldPath ? ` <span style="color:var(--rh-muted)">← ${escapeHtml(f.oldPath)}</span>` : ''}</td>
                        <td><span class="rh-pill rh-tone-${stTone}">${escapeHtml(f.status)}</span></td>
                        <td class="rh-mono" style="text-align:right"><span class="rh-stat-add">+${f.additions}</span> <span class="rh-stat-del">-${f.deletions}</span></td>
                        <td class="rh-mono" style="text-align:right">${count > 0 ? `<span class="rh-pill rh-tone-sky">${count}</span>` : '<span style="color:var(--rh-muted)">—</span>'}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          </details>
        </section>`
      : '';

  const titleMarkup = safeExternalUrl
    ? `<a href="${escapeHtml(safeExternalUrl)}" target="_blank" rel="noopener noreferrer" style="color:inherit">${escapeHtml(input.title)}</a>`
    : escapeHtml(input.title);

  return `<!DOCTYPE html>
<html lang="en" data-theme="${initialTheme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" type="image/svg+xml" href="${BRAND_LOGO_FAVICON_DATA_URI}" />
  <title>${escapeHtml(input.title)} — Review Hub Report</title>
  <style>${REPORT_CSS}</style>
</head>
<body>
  <header class="rh-topbar">
    <div class="rh-topbar-inner">
      <div class="rh-brand-row">
        <a class="rh-logo" href="${REVIEW_HUB_REPO_URL}" target="_blank" rel="noopener noreferrer" title="Review Hub on GitHub" aria-label="Review Hub on GitHub">${BRAND_LOGO_SVG}</a>
        <div class="rh-title-wrap">
          <h1 class="rh-doc-title">${titleMarkup}</h1>
          <div class="rh-meta-line">
            <span>${input.targetKind === 'local' ? 'Local Self-Review' : 'Pull Request Review'}</span>
            ${input.subtitle ? `<span>· ${escapeHtml(input.subtitle)}</span>` : ''}
            ${input.author ? `<span>· @${escapeHtml(input.author)}</span>` : ''}
            <span class="rh-mono">${escapeHtml(input.headRef)} → ${escapeHtml(input.baseRef)}</span>
            ${shortSha ? `<span class="rh-mono">${escapeHtml(shortSha)}</span>` : ''}
            <span class="rh-stat-add">+${input.additions}</span>
            <span class="rh-stat-del">-${input.deletions}</span>
            <span>${input.changedFiles} file${input.changedFiles === 1 ? '' : 's'}</span>
          </div>
        </div>
      </div>
      <div class="rh-actions">
        ${input.verdict ? `<span class="rh-pill rh-tone-${verdictTone(input.verdict)}">${escapeHtml(input.verdict)}</span>` : ''}
        ${input.risk ? `<span class="rh-pill rh-tone-${riskTone(input.risk)}">Risk: ${escapeHtml(input.risk)}</span>` : ''}
        <button type="button" class="rh-btn" id="rh-toggle-details">Collapse all</button>
        <button type="button" class="rh-btn" id="rh-theme-toggle">${initialTheme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <button type="button" class="rh-btn" id="rh-print-btn">Print / PDF</button>
      </div>
    </div>
  </header>

  <div class="rh-layout${isCompactLayout ? ' rh-layout-compact' : ''}">
    ${
      isCompactLayout
        ? ''
        : `<aside class="rh-sidebar">
      <div class="rh-side-card">
        <div class="rh-side-label">Snapshot</div>
        <div class="rh-metric-grid">${metricsHtml}</div>
      </div>
      <div class="rh-side-card">
        <div class="rh-side-label">Contents</div>
        <nav class="rh-toc" aria-label="Report table of contents">${tocLinks.join('')}</nav>
      </div>
    </aside>`
    }

    <main class="rh-main">
      <section id="sec-summary" class="rh-card">
        <div class="rh-card-pad">
          <div class="rh-meta-line" style="gap:8px">
            ${input.verdict ? `<span class="rh-pill rh-tone-${verdictTone(input.verdict)}">${escapeHtml(input.verdict)}</span>` : ''}
            ${input.risk ? `<span class="rh-pill rh-tone-${riskTone(input.risk)}">Risk: ${escapeHtml(input.risk)}</span>` : ''}
            ${input.harnessId ? `<span class="rh-pill rh-tone-muted rh-mono">Engine: ${escapeHtml(input.harnessId)}${input.model ? ` · ${escapeHtml(input.model)}` : ''}</span>` : ''}
            ${input.crossCheckResult ? `<span class="rh-pill rh-tone-sky rh-mono">Cross-Check: ${escapeHtml(input.crossCheckResult.harnessIds.join(' + '))} (${input.crossCheckResult.consensusFindings.length} consensus)</span>` : ''}
          </div>
          ${input.summary ? `<p class="rh-summary-text">${renderInlineMarkdown(input.summary)}</p>` : `<p class="rh-summary-text" style="color:var(--rh-muted)">No executive summary recorded for this review yet.</p>`}
          ${linkedIssuesHtml}
          ${contextHtml}
        </div>
      </section>

      <section id="sec-findings" class="rh-card">
        <div class="rh-card-head">
          <h2 class="rh-section-title">Findings</h2>
          <span class="rh-pill rh-tone-muted rh-mono" id="rh-findings-count">${input.drafts.length} total</span>
        </div>
        ${
          input.drafts.length > 0
            ? `${
                showFilterBar
                  ? `<div class="rh-filter-bar">
                ${
                  hasSeveritySplit
                    ? `<div class="rh-filter-group">
                  <span class="rh-filter-label">Severity:</span>
                  <button type="button" class="rh-chip-btn active" data-filter="severity" data-value="all">All</button>
                  ${blockingCount > 0 ? '<button type="button" class="rh-chip-btn" data-filter="severity" data-value="blocking">Blocking</button>' : ''}
                  ${nitCount > 0 ? '<button type="button" class="rh-chip-btn" data-filter="severity" data-value="nit">Nit</button>' : ''}
                  ${styleCount > 0 ? '<button type="button" class="rh-chip-btn" data-filter="severity" data-value="style">Style</button>' : ''}
                </div>`
                    : ''
                }
                ${
                  hasHighConfSplit
                    ? `<div class="rh-filter-group">
                        <span class="rh-filter-label">Confidence:</span>
                        <button type="button" class="rh-chip-btn active" data-filter="confidence" data-value="all">All</button>
                        <button type="button" class="rh-chip-btn" data-filter="confidence" data-value="90">≥90%</button>
                      </div>`
                    : ''
                }
                ${
                  hasDisabled
                    ? `<div class="rh-filter-group">
                        <span class="rh-filter-label">Status:</span>
                        <button type="button" class="rh-chip-btn active" data-filter="status" data-value="all">All</button>
                        <button type="button" class="rh-chip-btn" data-filter="status" data-value="enabled">Enabled</button>
                      </div>`
                    : ''
                }
              </div>`
                  : ''
              }
              <div class="rh-findings-list">${findingCardsHtml}</div>
              <div id="rh-filter-empty" class="rh-empty rh-hidden">No findings match the current filter criteria.</div>`
            : `<div class="rh-empty">No inline draft findings recorded for this review.</div>`
        }
      </section>

      ${
        walkthroughRendered.html
          ? `<section id="sec-walkthrough" class="rh-card">
              <div class="rh-card-head">
                <h2 class="rh-section-title">Architecture Walkthrough</h2>
              </div>
              <div class="rh-card-pad rh-prose">${walkthroughRendered.html}</div>
            </section>`
          : ''
      }

      ${filesTableHtml}
    </main>
  </div>

  <footer class="rh-footer${isCompactLayout ? ' rh-footer-compact' : ''}">
    <span>Reviewed locally with <a href="${REVIEW_HUB_REPO_URL}" target="_blank" rel="noopener noreferrer">Review Hub</a> — 100% offline, zero external telemetry.</span>
    <span class="rh-footer-sep" aria-hidden="true">·</span>
    <span class="rh-mono">${escapeHtml(generatedAt)}</span>
  </footer>

  <div id="rh-modal" class="rh-modal rh-hidden" role="dialog" aria-modal="true" aria-label="Expanded diagram">
    <div class="rh-modal-inner">
      <div class="rh-code-head">
        <span id="rh-modal-title">Diagram</span>
        <button type="button" class="rh-mini-btn" id="rh-modal-close">Close (Esc)</button>
      </div>
      <div id="rh-modal-body" class="rh-modal-body"></div>
    </div>
  </div>

  <script>${REPORT_SCRIPT}</script>
</body>
</html>
`;
}
