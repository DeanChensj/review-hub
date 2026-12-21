import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeEvents } from './api.js';

describe('subscribeEvents', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not invoke onStatus(true) or onStatus(false) after unsubscribe', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const statusCalls: boolean[] = [];
    const unsubscribe = subscribeEvents(
      () => {},
      (connected) => {
        statusCalls.push(connected);
      },
    );

    unsubscribe();

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
    resolveFetch(new Response(body, { status: 200 }));
    await new Promise((r) => setTimeout(r, 10));

    expect(statusCalls).toEqual([]);
  });
});
