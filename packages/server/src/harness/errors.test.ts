import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyHarnessError,
  DEFAULT_HARNESS_IDLE_TIMEOUT_MS,
  formatIdleTimeoutDuration,
  resolveIdleTimeoutMs,
} from './errors.js';

describe('harness error helpers', () => {
  const origEnv = process.env.REVIEW_HUB_IDLE_TIMEOUT_MS;

  afterEach(() => {
    if (origEnv === undefined) {
      delete process.env.REVIEW_HUB_IDLE_TIMEOUT_MS;
    } else {
      process.env.REVIEW_HUB_IDLE_TIMEOUT_MS = origEnv;
    }
  });

  it('classifies QUOTA, TRANSIENT, and PERMANENT errors accurately', () => {
    expect(classifyHarnessError('HTTP 429: Too Many Requests')).toBe('QUOTA');
    expect(classifyHarnessError('Monthly quota exceeded for account')).toBe('QUOTA');
    expect(classifyHarnessError('insufficient_quota: check billing')).toBe('QUOTA');
    expect(
      classifyHarnessError(
        'ACP RPC error (-32603): Internal error: turn failed: Insufficient Balance (request_id: abc)',
      ),
    ).toBe('QUOTA');

    expect(
      classifyHarnessError('Claude idle timeout: no output for 180s'),
    ).toBe('TRANSIENT');
    expect(classifyHarnessError('connect ECONNRESET')).toBe('TRANSIENT');
    expect(classifyHarnessError('503 Service Unavailable')).toBe('TRANSIENT');

    expect(classifyHarnessError('Unknown harness flag --bogus')).toBe('PERMANENT');
    expect(classifyHarnessError('Permission denied reading repo')).toBe('PERMANENT');
  });

  it('resolves idle timeout from explicit option, env var, or default', () => {
    delete process.env.REVIEW_HUB_IDLE_TIMEOUT_MS;
    expect(resolveIdleTimeoutMs()).toBe(DEFAULT_HARNESS_IDLE_TIMEOUT_MS);
    expect(resolveIdleTimeoutMs(0)).toBe(0);
    expect(resolveIdleTimeoutMs(5000)).toBe(5000);

    process.env.REVIEW_HUB_IDLE_TIMEOUT_MS = '45000';
    expect(resolveIdleTimeoutMs()).toBe(45000);
    expect(resolveIdleTimeoutMs(1200)).toBe(1200);

    process.env.REVIEW_HUB_IDLE_TIMEOUT_MS = 'invalid';
    expect(resolveIdleTimeoutMs()).toBe(DEFAULT_HARNESS_IDLE_TIMEOUT_MS);

    expect(formatIdleTimeoutDuration(50)).toBe('50ms');
    expect(formatIdleTimeoutDuration(180_000)).toBe('180s');
  });
});
