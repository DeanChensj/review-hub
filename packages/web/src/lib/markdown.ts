import { marked } from 'marked';

export interface MarkdownSegment {
  type: 'markdown' | 'mermaid';
  content: string;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(rawHref: string | null | undefined): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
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

export function createSafeMarkdownHtml(md: string): string {
  const renderer = new marked.Renderer();

  // Escape raw HTML tags to prevent XSS from untrusted PR/agent content.
  renderer.html = ({ text }) => escapeHtml(text);

  // Restrict links to safe protocols and add noopener noreferrer.
  renderer.link = function ({ href, title, tokens }) {
    const safeHref = sanitizeUrl(href);
    const body = this.parser.parseInline(tokens);
    if (!safeHref) {
      return body;
    }
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return `<a href="${escapeHtml(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${body}</a>`;
  };

  // Restrict images to http/https only.
  renderer.image = ({ href, title, text }) => {
    const safeSrc = sanitizeUrl(href);
    if (!safeSrc || safeSrc.startsWith('mailto:')) {
      return escapeHtml(text || '');
    }
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(text || '')}"${titleAttr} />`;
  };

  return marked.parse(md, {
    renderer,
    async: false,
    breaks: true,
    gfm: true,
  }) as string;
}

export function splitMermaidSegments(markdown: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const regex = /```mermaid\s*\n([\s\S]*?)```/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'markdown',
        content: markdown.slice(lastIndex, match.index),
      });
    }
    segments.push({
      type: 'mermaid',
      content: (match[1] ?? '').trim(),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < markdown.length) {
    segments.push({
      type: 'markdown',
      content: markdown.slice(lastIndex),
    });
  }

  return segments;
}
