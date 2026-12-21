import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ConversationRailTurn {
  id: string;
  turnNumber: number;
  label: string;
  isStreaming?: boolean;
}

interface ConversationTurnRailProps {
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  turns: ConversationRailTurn[];
  onBeforeJump?: () => void;
}

function findTurnElement(
  container: HTMLDivElement,
  turnId: string,
): HTMLElement | null {
  const nodes = container.querySelectorAll<HTMLElement>('[data-turn-id]');
  for (const el of nodes) {
    if (el.dataset.turnId === turnId) {
      return el;
    }
  }
  return null;
}

export const ConversationTurnRail: React.FC<ConversationTurnRailProps> = ({
  scrollContainerRef,
  turns,
  onBeforeJump,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const rafRef = useRef<number | null>(null);

  const recomputeActive = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || turns.length === 0) return;

    if (container.scrollTop <= 8) {
      setActiveIndex(0);
      return;
    }
    if (
      container.scrollTop + container.clientHeight >=
      container.scrollHeight - 8
    ) {
      setActiveIndex(turns.length - 1);
      return;
    }

    const containerTop = container.getBoundingClientRect().top;
    const activationY = containerTop + Math.min(120, container.clientHeight * 0.25);

    let nextActive = 0;
    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i];
      if (!turn) continue;
      const el = findTurnElement(container, turn.id);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= activationY) {
        nextActive = i;
      } else {
        break;
      }
    }
    setActiveIndex(nextActive);
  }, [scrollContainerRef, turns]);

  useEffect(() => {
    setActiveIndex((cur) => Math.min(cur, Math.max(0, turns.length - 1)));
    recomputeActive();
    const container = scrollContainerRef.current;
    if (!container || turns.length < 2) return;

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
  }, [scrollContainerRef, turns, recomputeActive]);

  if (turns.length < 2) {
    return null;
  }

  const jumpTo = (turn: ConversationRailTurn, idx: number) => {
    setActiveIndex(idx);
    const container = scrollContainerRef.current;
    if (!container) return;
    const el = findTurnElement(container, turn.id);
    if (el) {
      onBeforeJump?.();
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const clampedActive = Math.min(activeIndex, turns.length - 1);

  return (
    <nav
      aria-label="Conversation turns"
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
        <div className="absolute right-full top-1/2 -translate-y-1/2 pr-2">
          <div className="rh-popover-in max-h-[65vh] w-64 overflow-y-auto rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)]/96 p-1.5 shadow-[var(--rh-shadow-popover)] backdrop-blur-md">
            <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Turns ({turns.length})
            </div>
            {turns.map((turn, idx) => {
              const active = idx === clampedActive;
              return (
                <button
                  key={turn.id}
                  type="button"
                  onClick={() => jumpTo(turn, idx)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] transition ${
                    active
                      ? 'bg-[var(--rh-accent-soft)] font-medium text-[var(--rh-accent)]'
                      : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                  }`}
                >
                  <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums text-[var(--rh-muted)]">
                    T{turn.turnNumber}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{turn.label}</span>
                  {turn.isStreaming && (
                    <span
                      aria-label="Streaming"
                      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--rh-accent)]"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col items-end gap-1.5 rounded-full py-2 pl-2 pr-0.5">
        {turns.map((turn, idx) => {
          const active = idx === clampedActive;
          return (
            <button
              key={turn.id}
              type="button"
              onClick={() => jumpTo(turn, idx)}
              title={`Turn ${turn.turnNumber}: ${turn.label}`}
              aria-label={`Jump to Turn ${turn.turnNumber}: ${turn.label}`}
              aria-current={active ? 'location' : undefined}
              className="group flex h-2.5 items-center justify-end"
            >
              <span
                className={`block h-[2px] rounded-full transition-all ${
                  active
                    ? 'w-5 bg-[var(--rh-accent)]'
                    : 'w-3.5 bg-[var(--rh-border-strong)] group-hover:w-5 group-hover:bg-[var(--rh-text-secondary)]'
                }`}
              />
            </button>
          );
        })}
      </div>

      <span className="rounded bg-[var(--rh-surface)]/85 px-1 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
        {clampedActive + 1}/{turns.length}
      </span>
    </nav>
  );
};
