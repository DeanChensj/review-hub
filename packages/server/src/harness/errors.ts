import type { ReviewErrorKind } from '@review-hub/shared';

export const DEFAULT_HARNESS_IDLE_TIMEOUT_MS = 180_000;
export const HARNESS_KILL_GRACE_MS = 3_000;

/**
 * Resolves the idle timeout (in milliseconds) for coding agent CLI subprocesses.
 * A value of `0` disables the idle timeout.
 */
export function resolveIdleTimeoutMs(explicit?: number): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit >= 0) {
    return Math.floor(explicit);
  }
  const raw = process.env.REVIEW_HUB_IDLE_TIMEOUT_MS?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_HARNESS_IDLE_TIMEOUT_MS;
}

/**
 * Formats an idle timeout duration into a readable human string.
 */
export function formatIdleTimeoutDuration(timeoutMs: number): string {
  if (timeoutMs < 1000) {
    return `${timeoutMs}ms`;
  }
  return `${Math.max(1, Math.round(timeoutMs / 1000))}s`;
}

const QUOTA_ERROR_REGEX =
  /quota|rate[\s_-]?limit|too many requests|\b429\b|usage limit|credit|insufficient[\s_-]?(?:quota|balance|funds)|capacity|overloaded|exhausted|billing/i;

const TRANSIENT_ERROR_REGEX =
  /timed?\s*out|idle timeout|etimedout|econnreset|econnrefused|enotfound|epipe|socket hang up|network|temporarily unavailable|\b50[234]\b|service unavailable|bad gateway|gateway timeout|aborted/i;

/**
 * Classifies a harness failure message into `QUOTA`, `TRANSIENT`, or `PERMANENT`
 * so the UI can surface targeted recovery actions (Retry vs. Switch Engine).
 */
export function classifyHarnessError(message: string): ReviewErrorKind {
  if (QUOTA_ERROR_REGEX.test(message)) {
    return 'QUOTA';
  }
  if (TRANSIENT_ERROR_REGEX.test(message)) {
    return 'TRANSIENT';
  }
  return 'PERMANENT';
}
