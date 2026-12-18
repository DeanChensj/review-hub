import { describe, expect, it } from 'vitest';
import { getBrowserOpenCommand } from './cli-utils.js';
import { getPackageVersion } from './version.js';

describe('cli helpers', () => {
  it('resolves browser open command for supported platforms', () => {
    expect(getBrowserOpenCommand('darwin')).toBe('open');
    expect(getBrowserOpenCommand('linux')).toBe('xdg-open');
    expect(getBrowserOpenCommand('win32')).toBeNull();
  });

  it('reads package version with a valid fallback', () => {
    const version = getPackageVersion();
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
  });
});
