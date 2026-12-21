import {
  type HtmlReviewReportInput,
  normalizeMermaidSource,
  renderHtmlReviewReport,
  stripRedundantReportHeader,
} from '@review-hub/shared';
import { splitMermaidSegments } from './markdown.js';
import {
  enhanceBeforeAfterMermaid,
  getMermaidThemeConfig,
} from './mermaid-style.js';

async function renderMermaidSvgsForMarkdown(
  markdown: string,
  theme: 'light' | 'dark',
): Promise<Record<string, string>> {
  const mermaidBlocks = splitMermaidSegments(markdown)
    .filter((seg) => seg.type === 'mermaid')
    .map((seg) => normalizeMermaidSource(seg.content))
    .filter(Boolean);

  const uniqueBlocks = Array.from(new Set(mermaidBlocks));
  if (uniqueBlocks.length === 0) {
    return {};
  }

  let mermaid: typeof import('mermaid').default;
  try {
    mermaid = (await import('mermaid')).default;
  } catch {
    return {};
  }

  const themeConfig = getMermaidThemeConfig(theme);
  // Match the standalone offline HTML report's system font stack so Mermaid
  // measures foreignObject label boxes against the font actually available offline.
  const offlineFontFamily =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "SF Pro Text", Helvetica, Arial, sans-serif';
  mermaid.initialize({
    startOnLoad: false,
    suppressErrorRendering: true,
    ...themeConfig,
    themeVariables: {
      ...themeConfig.themeVariables,
      fontFamily: offlineFontFamily,
    },
    securityLevel: 'strict',
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
      nodeSpacing: 28,
      rankSpacing: 34,
      padding: 10,
    },
  });

  const removeTempNode = (nodeId: string) => {
    if (typeof document !== 'undefined') {
      document.getElementById(`d${nodeId}`)?.remove();
    }
  };

  const out: Record<string, string> = {};
  for (const code of uniqueBlocks) {
    const enhanced = enhanceBeforeAfterMermaid(code, theme);
    const id = `rh-export-mermaid-${Math.random().toString(36).slice(2, 10)}`;
    let fallbackId: string | null = null;
    try {
      const rendered = await mermaid.render(id, enhanced.code);
      out[code] = rendered.svg;
    } catch {
      removeTempNode(id);
      if (enhanced.enhanced) {
        try {
          fallbackId = `rh-export-mermaid-fb-${Math.random().toString(36).slice(2, 10)}`;
          const rendered = await mermaid.render(fallbackId, code);
          out[code] = rendered.svg;
        } catch {
          if (fallbackId) {
            removeTempNode(fallbackId);
          }
          // Leave absent so html-report renders the styled Mermaid source fallback card
        }
      }
    } finally {
      removeTempNode(id);
      if (fallbackId) {
        removeTempNode(fallbackId);
      }
    }
  }
  return out;
}

export async function buildInteractiveHtmlReport(
  input: Omit<HtmlReviewReportInput, 'mermaidSvgs'>,
): Promise<string> {
  const theme = input.theme === 'dark' ? 'dark' : 'light';
  const cleanedWalkthrough = stripRedundantReportHeader(
    input.walkthroughMarkdown,
    {
      summary: input.summary,
      verdict: input.verdict,
      risk: input.risk,
    },
  );
  const mermaidSvgs = cleanedWalkthrough
    ? await renderMermaidSvgsForMarkdown(cleanedWalkthrough, theme)
    : {};

  return renderHtmlReviewReport({
    ...input,
    theme,
    mermaidSvgs,
  });
}

export function downloadHtmlReport(html: string, filename: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openHtmlReportInNewTab(
  html: string,
  existingWindow?: Window | null,
): boolean {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win =
    existingWindow === undefined ? window.open('', '_blank') : existingWindow;
  if (!win || win.closed) {
    URL.revokeObjectURL(url);
    return false;
  }
  try {
    win.opener = null;
  } catch {
    // Ignore restricted opener assignment
  }
  try {
    win.location.href = url;
  } catch {
    try {
      win.close();
    } catch {
      // Ignore close errors
    }
    URL.revokeObjectURL(url);
    return false;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
