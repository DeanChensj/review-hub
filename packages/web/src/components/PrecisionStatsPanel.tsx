import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { HarnessPrecisionStats } from '@review-hub/shared';
import { fetchPrecisionStats } from '../lib/api.js';

interface PrecisionStatsPanelProps {
  onClose: () => void;
}

export const PrecisionStatsPanel: React.FC<PrecisionStatsPanelProps> = ({
  onClose,
}) => {
  const [stats, setStats] = useState<HarnessPrecisionStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPrecisionStats();
      setStats(res.stats);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load precision stats.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = stats.reduce(
    (acc, item) => ({
      totalDrafts: acc.totalDrafts + item.totalDrafts,
      keptVerbatim: acc.keptVerbatim + item.keptVerbatim,
      edited: acc.edited + item.edited,
      dropped: acc.dropped + item.dropped,
    }),
    { totalDrafts: 0, keptVerbatim: 0, edited: 0, dropped: 0 },
  );

  const overallAcceptance =
    totals.totalDrafts > 0
      ? Math.round(
          ((totals.keptVerbatim + totals.edited) / totals.totalDrafts) * 100,
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="rh-popover-in w-full max-w-2xl rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--rh-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[var(--rh-accent)]" />
            <div>
              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                Local Harness Precision Telemetry
              </h2>
              <p className="text-[11px] text-[var(--rh-muted)]">
                Tracks how often AI draft comments are kept verbatim, edited, or
                dropped before publishing.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3 shrink-0" />
              100% Local Only
            </span>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              title="Refresh stats"
              aria-label="Refresh stats"
              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close precision stats"
              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading && stats.length === 0 ? (
            <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] px-4 py-8 text-center">
              <p className="text-xs text-[var(--rh-muted)]">
                Loading local precision stats...
              </p>
            </div>
          ) : !error && stats.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-4 py-8 text-center">
              <p className="text-xs font-medium text-[var(--rh-text)]">
                No precision telemetry recorded yet
              </p>
              <p className="mt-1 text-[11px] text-[var(--rh-muted)]">
                Run an AI review, toggle or edit inline drafts, or publish a
                review to record per-harness acceptance stats in SQLite.
              </p>
            </div>
          ) : error && stats.length === 0 ? null : (
            <>
              {/* Overall Summary Tiles */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Total Drafts
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--rh-text)]">
                    {totals.totalDrafts}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Acceptance
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {overallAcceptance}%
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Kept Verbatim
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {totals.keptVerbatim}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Edited
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {totals.edited}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                    Dropped
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {totals.dropped}
                  </div>
                </div>
              </div>

              {/* Per-Harness Breakdown */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--rh-muted)]">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em]">
                    Per-Harness Breakdown
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      Verbatim
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      Edited
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-rose-500" />
                      Dropped
                    </span>
                  </div>
                </div>

                {stats.map((row) => {
                  const total = Math.max(1, row.totalDrafts);
                  const verbatimPct = (row.keptVerbatim / total) * 100;
                  const editedPct = (row.edited / total) * 100;
                  const droppedPct = (row.dropped / total) * 100;
                  const accPct = Math.round(row.acceptanceRate * 100);

                  return (
                    <div
                      key={row.harnessId}
                      className="space-y-2 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[var(--rh-text)]">
                            {row.harnessId}
                          </span>
                          <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                            {row.totalDrafts} drafts
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {row.keptVerbatim} kept
                          </span>
                          <span className="text-amber-600 dark:text-amber-400">
                            {row.edited} edited
                          </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            {row.dropped} dropped
                          </span>
                          <span className="rounded border border-[var(--rh-border)] bg-[var(--rh-surface)] px-1.5 py-0.5 font-semibold text-[var(--rh-text)]">
                            {accPct}% kept
                          </span>
                        </div>
                      </div>

                      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--rh-surface-2)]">
                        {verbatimPct > 0 && (
                          <div
                            className="bg-emerald-500 transition-all"
                            style={{ width: `${verbatimPct}%` }}
                            title={`Kept verbatim: ${row.keptVerbatim}`}
                          />
                        )}
                        {editedPct > 0 && (
                          <div
                            className="bg-amber-500 transition-all"
                            style={{ width: `${editedPct}%` }}
                            title={`Edited: ${row.edited}`}
                          />
                        )}
                        {droppedPct > 0 && (
                          <div
                            className="bg-rose-500 transition-all"
                            style={{ width: `${droppedPct}%` }}
                            title={`Dropped: ${row.dropped}`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
