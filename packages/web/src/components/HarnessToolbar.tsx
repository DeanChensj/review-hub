import type { HarnessInfo, ReviewVerdict } from '@review-hub/shared';
import {
  CheckCircle2,
  FileCode2,
  FileText,
  GitCompareArrows,
  Loader2,
  MessageSquare,
  Play,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

export type StageTab = 'report' | 'files' | 'chat';

interface HarnessToolbarProps {
  activeTab: StageTab;
  onSelectTab: (tab: StageTab) => void;
  changedFilesCount: number;
  draftCount: number;
  enabledDraftCount: number;
  followUpCount: number;
  verdict: ReviewVerdict | null;
  harnesses: HarnessInfo[];
  selectedHarnessId: string;
  onSelectHarnessId: (id: string) => void;
  modelInput: string;
  onChangeModelInput: (val: string) => void;
  isRunning: boolean;
  crossCheckRunning: boolean;
  crossCheckProgress: Record<string, 'started' | 'completed' | 'failed'>;
  onRunReview: () => Promise<void>;
  onCancelReview: () => Promise<void>;
  onRunCrossCheck: (harnessIds: string[]) => Promise<void>;
  chatDrawerOpen: boolean;
  onToggleChatDrawer: () => void;
}

function verdictDotClass(verdict: ReviewVerdict | null): string {
  switch (verdict) {
    case 'LGTM':
      return 'bg-emerald-500';
    case 'LGTM with Nits':
      return 'bg-amber-500';
    case 'Needs Work':
      return 'bg-rose-500';
    default:
      return 'bg-slate-400';
  }
}

export const HarnessToolbar: React.FC<HarnessToolbarProps> = ({
  activeTab,
  onSelectTab,
  changedFilesCount,
  draftCount,
  enabledDraftCount,
  followUpCount,
  verdict,
  harnesses,
  selectedHarnessId,
  onSelectHarnessId,
  modelInput,
  onChangeModelInput,
  isRunning,
  crossCheckRunning,
  crossCheckProgress,
  onRunReview,
  onCancelReview,
  onRunCrossCheck,
  chatDrawerOpen,
  onToggleChatDrawer,
}) => {
  const [compareOpen, setCompareOpen] = useState(false);
  const [pickedHarnesses, setPickedHarnesses] = useState<string[]>([]);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const availableHarnesses = useMemo(
    () => harnesses.filter((h) => h.available),
    [harnesses],
  );

  // Build concise label such as "codex / claude" from peer harnesses
  const comparePeersLabel = useMemo(() => {
    const others = harnesses
      .filter((h) => h.id !== selectedHarnessId)
      .map((h) => h.id);
    if (others.length === 0) return 'Cross-Check';
    return `Compare with ${others.slice(0, 2).join(' / ')}`;
  }, [harnesses, selectedHarnessId]);

  useEffect(() => {
    if (!compareOpen) return;
    const defaults = new Set<string>();
    if (harnesses.some((h) => h.id === selectedHarnessId && h.available)) {
      defaults.add(selectedHarnessId);
    }
    for (const h of availableHarnesses) {
      if (defaults.size >= 2) break;
      defaults.add(h.id);
    }
    setPickedHarnesses(Array.from(defaults));
  }, [compareOpen, selectedHarnessId, harnesses, availableHarnesses]);

  useEffect(() => {
    if (!compareOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setCompareOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [compareOpen]);

  const togglePicked = (id: string) => {
    setPickedHarnesses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const progressEntries = Object.entries(crossCheckProgress);
  const busy = isRunning || crossCheckRunning;

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3 py-1.5">
      {/* 3 Main Stage Tabs */}
      <nav className="flex items-center gap-1" aria-label="Review stage tabs">
        <button
          type="button"
          onClick={() => onSelectTab('report')}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
            activeTab === 'report'
              ? 'bg-[var(--rh-accent)]/12 text-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Review Report &amp; Plan</span>
          {verdict && (
            <span
              className={`h-2 w-2 rounded-full ${verdictDotClass(verdict)}`}
              title={verdict}
            />
          )}
          {draftCount > 0 && (
            <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
              {enabledDraftCount}/{draftCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('files')}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
            activeTab === 'files'
              ? 'bg-[var(--rh-accent)]/12 text-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]'
          }`}
        >
          <FileCode2 className="h-3.5 w-3.5" />
          <span>Changed Files ({changedFilesCount})</span>
          {draftCount > 0 && (
            <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--rh-accent)]">
              {draftCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('chat')}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
            activeTab === 'chat'
              ? 'bg-[var(--rh-accent)]/12 text-[var(--rh-accent)]'
              : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-2)] hover:text-[var(--rh-text)]'
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Chat &amp; Trace</span>
          {busy && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--rh-accent)]" />
          )}
          {!busy && followUpCount > 0 && (
            <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rh-muted)]">
              {followUpCount}
            </span>
          )}
        </button>
      </nav>

      {/* Harness Controls + Cross-Check + Drawer Toggle */}
      <div className="flex flex-wrap items-center gap-1.5">
        {progressEntries.length > 0 && (
          <div className="hidden items-center gap-1 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-0.5 text-[10px] font-mono sm:inline-flex">
            {progressEntries.map(([hid, st]) => (
              <span
                key={hid}
                className="inline-flex items-center gap-0.5 text-[var(--rh-muted)]"
              >
                {st === 'started' && (
                  <Loader2 className="h-2.5 w-2.5 animate-spin text-[var(--rh-accent)]" />
                )}
                {st === 'completed' && (
                  <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />
                )}
                {st === 'failed' && (
                  <XCircle className="h-2.5 w-2.5 text-rose-500" />
                )}
                {hid}
              </span>
            ))}
          </div>
        )}

        <select
          value={selectedHarnessId}
          onChange={(e) => onSelectHarnessId(e.target.value)}
          disabled={busy}
          title="Primary AI harness"
          className="rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)] disabled:opacity-50"
        >
          {harnesses.map((h) => (
            <option key={h.id} value={h.id} disabled={!h.available}>
              {h.id} {h.available ? '' : '(unavailable)'}
            </option>
          ))}
        </select>

        {/* + Cross-Check button right beside harness selector */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            disabled={busy}
            onClick={() => setCompareOpen((o) => !o)}
            title="Run multi-harness Cross-Check & surface consensus findings"
            className="inline-flex items-center gap-1 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-2 py-1 text-xs font-medium text-[var(--rh-accent)] hover:bg-[var(--rh-accent)]/15 disabled:opacity-45"
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            <span>+ {comparePeersLabel}</span>
          </button>

          {compareOpen && (
            <div className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-3 text-xs shadow-xl">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold text-[var(--rh-text)]">
                  Multi-Agent Cross-Check
                </span>
                <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-accent)]">
                  Consensus
                </span>
              </div>
              <p className="mb-2.5 text-[11px] leading-snug text-[var(--rh-muted)]">
                Run 2+ agents in parallel on the read-only worktree and highlight overlapping findings.
              </p>

              <div className="space-y-1.5">
                {harnesses.map((h) => {
                  const checked = pickedHarnesses.includes(h.id);
                  return (
                    <label
                      key={h.id}
                      className={`flex items-center justify-between rounded border px-2 py-1.5 ${
                        h.available
                          ? 'cursor-pointer border-[var(--rh-border)] hover:bg-[var(--rh-surface-2)]/60'
                          : 'cursor-not-allowed border-[var(--rh-border)]/60 opacity-50'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={!h.available}
                          checked={checked}
                          onChange={() => togglePicked(h.id)}
                          className="h-3.5 w-3.5 accent-[var(--rh-accent)]"
                        />
                        <span className="font-mono font-medium">{h.id}</span>
                      </span>
                      <span className="truncate pl-2 text-[10px] text-[var(--rh-muted)]">
                        {h.available ? h.label : h.reason ?? 'unavailable'}
                      </span>
                    </label>
                  );
                })}
              </div>

              {availableHarnesses.length < 2 && (
                <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
                  Install at least 2 harnesses (e.g. agy + codex or claude) to run Cross-Check.
                </p>
              )}

              <div className="mt-3 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCompareOpen(false)}
                  className="rounded border border-[var(--rh-border)] px-2.5 py-1 text-xs hover:bg-[var(--rh-surface-2)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pickedHarnesses.length < 2 || busy}
                  onClick={() => {
                    setCompareOpen(false);
                    void onRunCrossCheck(pickedHarnesses);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rh-accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
                >
                  <GitCompareArrows className="h-3 w-3" />
                  Run ({pickedHarnesses.length})
                </button>
              </div>
            </div>
          )}
        </div>

        <input
          type="text"
          value={modelInput}
          onChange={(e) => onChangeModelInput(e.target.value)}
          placeholder="Model (optional)"
          className="hidden w-28 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)] lg:block"
        />

        {busy ? (
          <button
            type="button"
            onClick={() => void onCancelReview()}
            className="inline-flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void onRunReview()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rh-accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
          >
            <Play className="h-3 w-3" />
            Run AI Review
          </button>
        )}

        {activeTab !== 'chat' && (
          <button
            type="button"
            onClick={onToggleChatDrawer}
            title="Toggle Ask AI slide-over drawer (c)"
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition ${
              chatDrawerOpen
                ? 'border-[var(--rh-accent)] bg-[var(--rh-accent)]/15 text-[var(--rh-accent)]'
                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text)] hover:border-[var(--rh-accent)]'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Ask AI</span>
          </button>
        )}
      </div>
    </div>
  );
};
