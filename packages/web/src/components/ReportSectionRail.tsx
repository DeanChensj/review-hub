import React, { useCallback, useEffect, useRef, useState } from 'react';

interface SectionEntry {
  key: string;
  label: string;
  level: 1 | 2;
  element: HTMLElement;
}

interface ReportSectionRailProps {
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  contentKey: string;
}

function collectSections(container: HTMLDivElement): SectionEntry[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    '[data-report-section], .rh-prose h2, .rh-prose h3',
  );
  const entries: SectionEntry[] = [];
  nodes.forEach((el, idx) => {
    const explicit = el.dataset.reportSection?.trim();
    const label = explicit || el.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (!label) return;
    const isSubheading = !explicit && el.tagName === 'H3';
    entries.push({
      key: `${idx}:${label}`,
      label,
      level: isSubheading ? 2 : 1,
      element: el,
    });
  });
  return entries;
}

export const ReportSectionRail: React.FC<ReportSectionRailProps> = ({
  scrollContainerRef,
  contentKey,
}) => {
  const [sections, setSections] = useState<SectionEntry[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const rafRef = useRef<number | null>(null);

  const recomputeActive = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || sections.length === 0) return;
    if (container.scrollTop <= 8) {
      setActiveIndex(0);
      return;
    }
    if (
      container.scrollTop + container.clientHeight >=
      container.scrollHeight - 8
    ) {
      setActiveIndex(sections.length - 1);
      return;
    }
    const containerTop = container.getBoundingClientRect().top;
    const activationY = containerTop + Math.min(120, container.clientHeight * 0.25);

    let nextActive = 0;
    for (let i = 0; i < sections.length; i++) {
      const entry = sections[i];
      if (!entry) continue;
      if (entry.element.getBoundingClientRect().top <= activationY) {
        nextActive = i;
      } else {
        break;
      }
    }
    setActiveIndex(nextActive);
  }, [scrollContainerRef, sections]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      setSections([]);
      return;
    }

    const sync = () => {
      const next = collectSections(container);
      setSections(next);
    };
    sync();

    if (typeof MutationObserver === 'undefined') {
      return;
    }
    const observer = new MutationObserver(() => {
      sync();
    });
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [scrollContainerRef, contentKey]);

  useEffect(() => {
    recomputeActive();
    const container = scrollContainerRef.current;
    if (!container || sections.length < 2) return;

    const onScroll = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        recomputeActive();
      });
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scrollContainerRef, sections, recomputeActive]);

  if (sections.length < 2) {
    return null;
  }

  const jumpTo = (entry: SectionEntry, idx: number) => {
    setActiveIndex(idx);
    entry.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <nav
      aria-label="Report sections"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setExpanded(false);
        }
      }}
      className="pointer-events-auto absolute right-2.5 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-end gap-1.5 lg:flex"
    >
      {expanded && (
        <div className="rh-popover-in absolute right-7 top-1/2 max-h-[65vh] w-56 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)]/96 p-1.5 shadow-[var(--rh-shadow-popover)] backdrop-blur-md">
          <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
            Sections ({sections.length})
          </div>
          {sections.map((entry, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => jumpTo(entry, idx)}
                className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] transition ${
                  entry.level === 2 ? 'pl-4' : ''
                } ${
                  active
                    ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                    : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                }`}
              >
                <span className="truncate">{entry.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-col items-end gap-1.5 rounded-full py-2 pl-2 pr-0.5">
        {sections.map((entry, idx) => {
          const active = idx === activeIndex;
          return (
            <button
              key={entry.key}
              type="button"
              onClick={() => jumpTo(entry, idx)}
              title={entry.label}
              aria-label={`Jump to ${entry.label}`}
              aria-current={active ? 'location' : undefined}
              className="group flex h-2.5 items-center justify-end"
            >
              <span
                className={`block h-[2px] rounded-full transition-all ${
                  active
                    ? 'w-5 bg-[var(--rh-accent)]'
                    : entry.level === 2
                      ? 'w-2.5 bg-[var(--rh-border-strong)] group-hover:w-3.5 group-hover:bg-[var(--rh-text-secondary)]'
                      : 'w-4 bg-[var(--rh-border-strong)] group-hover:w-5 group-hover:bg-[var(--rh-text-secondary)]'
                }`}
              />
            </button>
          );
        })}
      </div>

      <span className="rounded bg-[var(--rh-surface)]/85 px-1 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
        {activeIndex + 1}/{sections.length}
      </span>
    </nav>
  );
};
