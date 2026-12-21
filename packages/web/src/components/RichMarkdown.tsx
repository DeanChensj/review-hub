import {
  Check,
  Code2,
  Copy,
  Maximize2,
  RotateCcw,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createSafeMarkdownHtml,
  splitMermaidSegments,
} from '../lib/markdown.js';
import {
  enhanceBeforeAfterMermaid,
  getMermaidThemeConfig,
} from '../lib/mermaid-style.js';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(scale * 100) / 100));
}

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
  const [zoomScale, setZoomScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const label = useMemo(() => detectMermaidDiagramLabel(code), [code]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    setSvg(null);
    setError(null);
    setShowSource(false);
    setZoomed(false);
  }, [code]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const id = `rh-mermaid-${Math.random().toString(36).slice(2, 10)}`;
      let fallbackId: string | null = null;
      try {
        const mermaid = (await import('mermaid')).default;
        const themeConfig = getMermaidThemeConfig(theme);
        mermaid.initialize({
          startOnLoad: false,
          suppressErrorRendering: true,
          ...themeConfig,
          securityLevel: 'strict',
          flowchart: {
            useMaxWidth: true,
            htmlLabels: true,
            nodeSpacing: 28,
            rankSpacing: 34,
            padding: 10,
          },
        });
        const enhanced = enhanceBeforeAfterMermaid(code, theme);
        let rendered;
        try {
          rendered = await mermaid.render(id, enhanced.code);
        } catch (renderErr) {
          document.getElementById(`d${id}`)?.remove();
          if (!enhanced.enhanced) {
            throw renderErr;
          }
          fallbackId = `rh-mermaid-fb-${Math.random().toString(36).slice(2, 10)}`;
          rendered = await mermaid.render(fallbackId, code);
        }
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        document.getElementById(`d${id}`)?.remove();
        if (fallbackId) {
          document.getElementById(`d${fallbackId}`)?.remove();
        }
        if (!cancelled) {
          setSvg(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        document.getElementById(`d${id}`)?.remove();
        if (fallbackId) {
          document.getElementById(`d${fallbackId}`)?.remove();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, theme]);

  useEffect(() => {
    if (!zoomed) return;
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    dragRef.current = null;
  }, [zoomed]);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setZoomed(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoomScale((s) => clampZoom(s + ZOOM_STEP));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoomScale((s) => clampZoom(s - ZOOM_STEP));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoomScale(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed]);

  useEffect(() => {
    if (!zoomed) return;
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoomScale((s) => clampZoom(s + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomed]);

  const handleResetView = () => {
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setPan({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copyTimerRef.current = null;
        }, 1800);
      })
      .catch(() => {});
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
          ) : svg && !zoomed ? (
            <div
              className="overflow-x-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[420px] [&_svg]:w-auto [&_svg]:max-w-full"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : svg && zoomed ? (
            <div className="py-6 text-center text-xs text-[var(--rh-muted)]">
              Viewing diagram fullscreen...
            </div>
          ) : (
            <div className="py-4 text-center text-xs text-[var(--rh-muted)]">
              Rendering diagram...
            </div>
          )}
        </div>
      </div>

      {zoomed && svg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px] sm:p-6"
          onClick={() => setZoomed(false)}
        >
          <div
            className="rh-popover-in flex h-[88vh] w-[92vw] flex-col overflow-hidden rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-4 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <Workflow className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                <span className="truncate text-xs font-semibold text-[var(--rh-text)]">
                  {label}
                </span>
                <span className="hidden text-[11px] text-[var(--rh-muted)] sm:inline">
                  Scroll to zoom · Drag to pan
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoomScale((s) => clampZoom(s - ZOOM_STEP))}
                  disabled={zoomScale <= MIN_ZOOM}
                  title="Zoom out (-)"
                  aria-label="Zoom out"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-40"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[3rem] text-center font-mono text-[11px] tabular-nums text-[var(--rh-text-secondary)]">
                  {Math.round(zoomScale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomScale((s) => clampZoom(s + ZOOM_STEP))}
                  disabled={zoomScale >= MAX_ZOOM}
                  title="Zoom in (+)"
                  aria-label="Zoom in"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-40"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  title="Reset zoom and position (0)"
                  aria-label="Reset zoom and position"
                  className="ml-1 inline-flex h-7 items-center gap-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 text-[11px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  title="Close (Esc)"
                  aria-label="Close zoomed diagram"
                  className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div
              ref={viewportRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`relative flex flex-1 touch-none items-center justify-center overflow-hidden bg-[var(--rh-bg)]/40 p-6 select-none ${
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomScale})`,
                  transformOrigin: 'center center',
                }}
                className={`pointer-events-none flex w-full items-center justify-center will-change-transform [&_svg]:h-auto [&_svg]:max-h-[76vh] [&_svg]:w-full [&_svg]:max-w-[82vw] ${
                  isDragging ? '' : 'transition-transform duration-75 ease-out'
                }`}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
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
