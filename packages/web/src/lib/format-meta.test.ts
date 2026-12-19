import { describe, expect, it } from 'vitest';
import {
  computePrSize,
  formatRelativeTime,
  isStackedBaseRef,
} from './format-meta.js';

describe('format-meta', () => {
  it('computes T-shirt PR size tiers accurately', () => {
    expect(computePrSize(4, 6).tier).toBe('XS');
    expect(computePrSize(10, 1).tier).toBe('S');
    expect(computePrSize(50, 0).tier).toBe('S');
    expect(computePrSize(120, 80).tier).toBe('M');
    expect(computePrSize(200, 1).tier).toBe('L');
    expect(computePrSize(300, 200).tier).toBe('L');
    expect(computePrSize(400, 101)).toMatchObject({
      tier: 'XL',
      total: 501,
      shortLabel: 'XL · 501L',
    });
  });

  it('formats compact relative timestamps', () => {
    const now = Date.parse('2026-12-18T20:00:00Z');
    expect(formatRelativeTime('2026-12-18T19:59:30Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-12-18T19:28:00Z', now)).toBe('32m ago');
    expect(formatRelativeTime('2026-12-18T14:00:00Z', now)).toBe('6h ago');
    expect(formatRelativeTime('2026-12-16T20:00:00Z', now)).toBe('2d ago');
    expect(formatRelativeTime('2026-12-04T20:00:00Z', now)).toBe('2w ago');
    expect(formatRelativeTime('2026-10-01T20:00:00Z', now)).toBe('2mo ago');
    expect(formatRelativeTime('invalid', now)).toBe('');
  });

  it('detects stacked base branches', () => {
    expect(isStackedBaseRef('main')).toBe(false);
    expect(isStackedBaseRef('master')).toBe(false);
    expect(isStackedBaseRef('develop')).toBe(false);
    expect(isStackedBaseRef('feat/parent-layer')).toBe(true);
    expect(isStackedBaseRef('')).toBe(false);
  });
});
