import { afterEach, describe, expect, it, vi } from 'vitest';
import { openHtmlReportInNewTab } from './export-html.js';

describe('openHtmlReportInNewTab', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns true, clears opener, and navigates when window.open returns a window', () => {
    vi.useFakeTimers();
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:mock-report');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const mockWin = {
      closed: false,
      opener: {} as Window | null,
      location: { href: '' },
      close: vi.fn(),
    } as unknown as Window;
    const openSpy = vi.fn(() => mockWin);
    vi.stubGlobal('window', {
      open: openSpy,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const opened = openHtmlReportInNewTab('<html>ok</html>');

    expect(opened).toBe(true);
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(mockWin.opener).toBeNull();
    expect(mockWin.location.href).toBe('blob:mock-report');
    expect(mockWin.close).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-report');
  });

  it('returns false and revokes blob URL when popup is blocked (window.open returns null)', () => {
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:blocked');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('window', {
      open: vi.fn(() => null),
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const opened = openHtmlReportInNewTab('<html>blocked</html>');

    expect(opened).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:blocked');
  });

  it('navigates a pre-opened window without calling window.open again', () => {
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:preopened');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const openSpy = vi.fn();
    vi.stubGlobal('window', {
      open: openSpy,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const preOpened = {
      closed: false,
      opener: {} as Window | null,
      location: { href: '' },
      close: vi.fn(),
    } as unknown as Window;

    const opened = openHtmlReportInNewTab('<html>pre</html>', preOpened);

    expect(opened).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    expect(preOpened.opener).toBeNull();
    expect(preOpened.location.href).toBe('blob:preopened');
  });

  it('closes the window and returns false if navigating fails', () => {
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:err');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('window', {
      open: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const close = vi.fn();
    const badLocation = {};
    Object.defineProperty(badLocation, 'href', {
      set() {
        throw new Error('navigation denied');
      },
    });
    const mockWin = {
      closed: false,
      opener: null,
      location: badLocation,
      close,
    } as unknown as Window;

    const opened = openHtmlReportInNewTab('<html>err</html>', mockWin);

    expect(opened).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:err');
  });
});
