import { Check, Code2, Copy, Maximize2, Workflow, X } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  createSafeMarkdownHtml,
  splitMermaidSegments,
} from '../lib/markdown.js';

export function detectMermaidDiagramLabel(code: string): string {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));
  const first = (lines[0] ?? '').toLowerCase();
  if (first.startsWith('flowchart') || first.startsWith('graph')) return 'Flowchart';
  if (first.startsWith('sequencediagram')) return 'Sequence Diagram';
  if (first.startsWith('statediagram')) return 'State Diagram';
  if (first.startsWith('classdiagram')) return 'Class Diagram';
  if (first.startsWith('erdiagram')) return 'ER Diagram';
  if (first.startsWith('gantt')) return 'Gantt Chart';
  if (first.startsWith('pie')) return 'Pie Chart';
  if (first.startsWith('mindmap')) return 'Mindmap';
  if (first.startsWith('timeline')) return 'Timeline';
  return 'Diagram';
}

const MermaidDiagram: React.FC<{ code: string; theme: 'light' | 'dark' }> = ({
  code,
  theme,
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  const label = useMemo(() => detectMermaidDiagramLabel(code), [code]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
          flowchart: {
            useMaxWidth: true,
            htmlLabels: true,
            nodeSpacing: 28,
            rankSpacing: 34,
            padding: 10,
          },
        });
        const id = `rh-mermaid-${Math.random().toString(36).slice(2, 10)}`;
        const rendered = await mermaid.render(id, code);
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, theme]);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <>
      <div className="my-3 overflow-hidden rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface-2)]/40">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)]/75 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[var(--rh-text-secondary)]">
            <Workflow className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
            <span className="truncate">{label}</span>
            {error && (
              <span className="shrink-0 rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                Render error
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!error && (
              <>
                <button
                  type="button"
                  onClick={() => setZoomed(true)}
                  disabled={!svg || showSource}
                  title="Expand diagram fullscreen"
                  aria-label="Expand diagram fullscreen"
                  className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-40"
                >
                  <Maximize2 className="h-3 w-3" />
                  <span>Expand</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSource((v) => !v)}
                  aria-pressed={showSource}
                  title={showSource ? 'Show rendered diagram' : 'Show Mermaid source'}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                    showSource
                      ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
                      : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  <span>{showSource ? 'Diagram' : 'Source'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCopy}
              title="Copy Mermaid source"
              aria-label="Copy Mermaid source"
              className="inline-flex items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="p-3">
          {error || showSource ? (
            <pre className="m-0 overflow-x-auto rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--rh-text-secondary)]">
              {code}
            </pre>
          ) : svg ? (
            <div
              className="overflow-x-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[420px] [&_svg]:w-auto [&_svg]:max-w-full"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : (
            <div className="py-4 text-center text-xs text-[var(--rh-muted)]">
              Rendering diagram...
            </div>
          )}
        </div>
      </div>

      {zoomed && svg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-[2px]"
          onClick={() => setZoomed(false)}
        >
          <div
            className="rh-popover-in relative max-h-[90vh] max-w-[92vw] overflow-auto rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-6 shadow-[var(--rh-shadow-modal)]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="Close zoomed diagram"
              className="absolute right-3 top-3 rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <X className="h-4 w-4" />
            </button>
            <div dangerouslySetInnerHTML={{ __html: svg }} />
          </div>
        </div>
      )}
    </>
  );
};

export const RichMarkdown: React.FC<{
  content: string;
  theme: 'light' | 'dark';
  size?: 'report' | 'compact';
}> = ({ content, theme, size = 'report' }) => {
  const segments = useMemo(() => splitMermaidSegments(content), [content]);
  return (
    <div
      className={`rh-prose ${size === 'compact' ? 'rh-prose-compact' : 'rh-prose-report'}`}
    >
      {segments.map((seg, idx) =>
        seg.type === 'mermaid' ? (
          <MermaidDiagram key={idx} code={seg.content} theme={theme} />
        ) : (
          <div
            key={idx}
            dangerouslySetInnerHTML={{ __html: createSafeMarkdownHtml(seg.content) }}
          />
        ),
      )}
    </div>
  );
};
