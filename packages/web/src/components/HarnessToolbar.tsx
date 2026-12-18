import type { HarnessInfo, ReviewVerdict } from '@review-hub/shared';
import {
  CheckCircle2,
  ChevronDown,
  FileCode2,
  FileText,
  GitCompareArrows,
  Loader2,
  MessageSquare,
  Play,
  Square,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

export type StageTab = 'report' | 'files';

interface HarnessToolbarProps {
  activeTab: StageTab;
  onSelectTab: (tab: StageTab) => void;
  changedFilesCount: number;
  draftCount: number;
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
  deltaAvailable?: boolean;
  lastReviewedSha?: string | null;
  onVerifyFixes?: () => Promise<void>;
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
  deltaAvailable = false,
  lastReviewedSha = null,
  onVerifyFixes,
  onRunReview,
  onCancelReview,
  onRunCrossCheck,
  chatDrawerOpen,
  onToggleChatDrawer,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickedHarnesses, setPickedHarnesses] = useState<string[]>([]);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const availableHarnesses = useMemo(
    () => harnesses.filter((h) => h.available),
    [harnesses],
  );

  useEffect(() => {
    if (!menuOpen) return;
    const defaults = new Set<string>();
    if (harnesses.some((h) => h.id === selectedHarnessId && h.available)) {
      defaults.add(selectedHarnessId);
    }
    for (const h of availableHarnesses) {
      if (defaults.size >= 2) break;
      defaults.add(h.id);
    }
    setPickedHarnesses(Array.from(defaults));
  }, [menuOpen, selectedHarnessId, harnesses, availableHarnesses]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const togglePicked = (id: string) => {
    setPickedHarnesses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const progressEntries = Object.entries(crossCheckProgress);
  const busy = isRunning || crossCheckRunning;

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--rh-border)] bg-[var(--rh-surface)] px-3 py-1.5">
      {/* 2 Clean Main Stage Tabs: Report / Files (N) */}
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
          <span>Report</span>
          {verdict && (
            <span
              className={`h-2 w-2 rounded-full ${verdictDotClass(verdict)}`}
              title={verdict}
            />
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
          <span>Files ({changedFilesCount})</span>
          {draftCount > 0 && (
            <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--rh-accent)]">
              {draftCount}
            </span>
          )}
        </button>
      </nav>

      {/* Split Button [▷ Run Review ▾] + Ask AI */}
      <div className="flex items-center gap-2">
        {progressEntries.length > 0 && (
          <div className="hidden items-center gap-1.5 rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-0.5 text-[10px] font-mono sm:inline-flex">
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

        {deltaAvailable && !busy && onVerifyFixes && (
          <button
            type="button"
            onClick={() => void onVerifyFixes()}
            title={`Incrementally verify commits since ${lastReviewedSha ? lastReviewedSha.slice(0, 7) : 'last review'}`}
            className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-500/25 dark:text-sky-300"
          >
            Verify Fixes
          </button>
        )}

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
          <div className="relative inline-flex" ref={popoverRef}>
            <button
              type="button"
              onClick={() => void onRunReview()}
              className="inline-flex items-center gap-1.5 rounded-l bg-[var(--rh-accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
            >
              <Play className="h-3 w-3" />
              <span>Run Review</span>
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              title="Configure engine, model, or multi-agent Compare"
              aria-label="Configure engine, model, or Compare"
              className="inline-flex items-center rounded-r border-l border-white/25 bg-[var(--rh-accent)] px-1.5 py-1 text-white hover:opacity-90"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-3 text-xs shadow-xl">
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--rh-muted)]">
                      Engine
                    </label>
                    <select
                      value={selectedHarnessId}
                      onChange={(e) => onSelectHarnessId(e.target.value)}
                      className="w-full rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
                    >
                      {harnesses.map((h) => (
                        <option key={h.id} value={h.id} disabled={!h.available}>
                          {h.id} {h.available ? '' : '(unavailable)'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--rh-muted)]">
                      Model Override (optional)
                    </label>
                    <input
                      type="text"
                      value={modelInput}
                      onChange={(e) => onChangeModelInput(e.target.value)}
                      placeholder="Default model"
                      className="w-full rounded border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--rh-accent)]"
                    />
                  </div>
                </div>

                <div className="my-3 border-t border-[var(--rh-border)]" />

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--rh-text)]">
                      <GitCompareArrows className="h-3.5 w-3.5 text-[var(--rh-accent)]" />
                      Compare (Cross-Check)
                    </span>
                    <span className="rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-accent)]">
                      Consensus
                    </span>
                  </div>
                  <p className="mb-2 text-[11px] leading-snug text-[var(--rh-muted)]">
                    Run 2+ engines in parallel and highlight overlapping findings.
                  </p>

                  <div className="space-y-1">
                    {harnesses.map((h) => {
                      const checked = pickedHarnesses.includes(h.id);
                      return (
                        <label
                          key={h.id}
                          className={`flex items-center justify-between rounded border px-2 py-1 ${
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
                    <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                      Install at least 2 engines to run Compare.
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={pickedHarnesses.length < 2}
                    onClick={() => {
                      setMenuOpen(false);
                      void onRunCrossCheck(pickedHarnesses);
                    }}
                    className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded border border-[var(--rh-accent)]/40 bg-[var(--rh-accent)]/10 px-2.5 py-1.5 text-xs font-medium text-[var(--rh-accent)] hover:bg-[var(--rh-accent)]/15 disabled:opacity-40"
                  >
                    <GitCompareArrows className="h-3.5 w-3.5" />
                    Run Compare ({pickedHarnesses.length})
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onToggleChatDrawer}
          title="Toggle Ask AI drawer (c)"
          className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition ${
            chatDrawerOpen
              ? 'border-[var(--rh-accent)] bg-[var(--rh-accent)]/15 text-[var(--rh-accent)]'
              : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text)] hover:border-[var(--rh-accent)]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>Ask AI</span>
          {followUpCount > 0 && (
            <span className="rounded bg-[var(--rh-surface-2)] px-1 font-mono text-[10px] text-[var(--rh-muted)]">
              {followUpCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
};
