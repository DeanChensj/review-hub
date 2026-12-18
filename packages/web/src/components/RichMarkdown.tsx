import { Maximize2, X } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  createSafeMarkdownHtml,
  splitMermaidSegments,
} from '../lib/markdown.js';

const MermaidDiagram: React.FC<{ code: string; theme: 'light' | 'dark' }> = ({
  code,
  theme,
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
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

  if (error) {
    return (
      <pre className="my-2 overflow-x-auto rounded border border-[var(--rh-border)] bg-[var(--rh-surface-2)] p-2 text-[11px]">
        {code}
      </pre>
    );
  }

  return (
    <>
      <div className="group relative my-2 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] p-2">
        <button
          type="button"
          onClick={() => setZoomed(true)}
          title="Zoom Mermaid diagram fullscreen"
          className="absolute right-2 top-2 rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] p-1 text-[var(--rh-muted)] opacity-80 hover:text-[var(--rh-text)] hover:opacity-100"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        {svg ? (
          <div
            className="overflow-x-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="py-4 text-center text-xs text-[var(--rh-muted)]">
            Rendering diagram...
          </div>
        )}
      </div>

      {zoomed && svg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
          onClick={() => setZoomed(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-[92vw] overflow-auto rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              className="absolute right-3 top-3 rounded p-1 text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)]"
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
}> = ({ content, theme }) => {
  const segments = useMemo(() => splitMermaidSegments(content), [content]);
  return (
    <div className="rh-prose text-xs leading-relaxed">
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
