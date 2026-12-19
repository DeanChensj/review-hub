export type PrSizeTier = 'XS' | 'S' | 'M' | 'L' | 'XL';

export const PR_SIZE_TIERS: readonly PrSizeTier[] = ['XS', 'S', 'M', 'L', 'XL'];

export interface PrSizeMeta {
  tier: PrSizeTier;
  total: number;
  shortLabel: string;
  badgeClass: string;
}

export function computePrSize(additions: number, deletions: number): PrSizeMeta {
  const safeAdd = Number.isFinite(additions) && additions > 0 ? additions : 0;
  const safeDel = Number.isFinite(deletions) && deletions > 0 ? deletions : 0;
  const total = safeAdd + safeDel;

  if (total <= 10) {
    return {
      tier: 'XS',
      total,
      shortLabel: `XS · ${total}L`,
      badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
    };
  }
  if (total <= 50) {
    return {
      tier: 'S',
      total,
      shortLabel: `S · ${total}L`,
      badgeClass: 'bg-sky-500/12 text-sky-700 dark:text-sky-400',
    };
  }
  if (total <= 200) {
    return {
      tier: 'M',
      total,
      shortLabel: `M · ${total}L`,
      badgeClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
    };
  }
  if (total <= 500) {
    return {
      tier: 'L',
      total,
      shortLabel: `L · ${total}L`,
      badgeClass: 'bg-orange-500/12 text-orange-700 dark:text-orange-400',
    };
  }
  return {
    tier: 'XL',
    total,
    shortLabel: `XL · ${total}L`,
    badgeClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
  };
}

export function formatRelativeTime(
  iso: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  const diffWk = Math.floor(diffDay / 7);
  if (diffWk < 5) return `${diffWk}w ago`;
  const diffMo = Math.floor(diffDay / 30);
  return `${Math.max(1, diffMo)}mo ago`;
}

const DEFAULT_BASE_BRANCHES = new Set([
  'main',
  'master',
  'develop',
  'dev',
  'trunk',
  'canary',
]);

export function isStackedBaseRef(baseRef: string | null | undefined): boolean {
  if (!baseRef) return false;
  const trimmed = baseRef.trim().toLowerCase();
  if (!trimmed) return false;
  return !DEFAULT_BASE_BRANCHES.has(trimmed);
}
