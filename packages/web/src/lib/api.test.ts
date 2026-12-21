import { afterEach, describe, expect, it, vi } from 'vitest';
import { addWatchedRepo, ApiError, subscribeEvents } from './api.js';
import { demoFetchHealth, demoFetchInbox } from './demo-api.js';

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

describe('demoFetchInbox pagination semantics', () => {
  it('sets truncated strictly when matched PRs exceed limit and allows up to 250', async () => {
    const all = await demoFetchInbox(250, 'all');
    expect(all.limit).toBe(250);
    expect(all.truncated).toBe(false);
    expect(all.prs.length).toBeGreaterThan(1);

    const exact = await demoFetchInbox(all.prs.length, 'all');
    expect(exact.prs).toHaveLength(all.prs.length);
    expect(exact.truncated).toBe(false);

    const smaller = await demoFetchInbox(all.prs.length - 1, 'all');
    expect(smaller.prs).toHaveLength(all.prs.length - 1);
    expect(smaller.truncated).toBe(true);

    const clamped = await demoFetchInbox(500, 'all');
    expect(clamped.limit).toBe(250);
    expect(clamped.truncated).toBe(false);
  });

  it('matches server demo-runtime scope semantics for requested, authored, and my_repos', async () => {
    const health = await demoFetchHealth();
    const viewer = health.auth.username ?? '';
    expect(viewer.length).toBeGreaterThan(0);

    const [all, requested, authored, myRepos] = await Promise.all([
      demoFetchInbox(250, 'all'),
      demoFetchInbox(250, 'requested'),
      demoFetchInbox(250, 'authored'),
      demoFetchInbox(250, 'my_repos'),
    ]);

    expect(requested.prs.every((pr) => pr.author.login !== viewer)).toBe(true);
    expect(authored.prs.every((pr) => pr.author.login === viewer)).toBe(true);
    expect(requested.prs.length + authored.prs.length).toBe(all.prs.length);

    const watchedSet = new Set(
      (myRepos.watchedRepos ?? []).map((slug) => slug.toLowerCase()),
    );
    expect(
      myRepos.prs.every(
        (pr) =>
          watchedSet.size === 0 ||
          watchedSet.has(`${pr.owner}/${pr.repo}`.toLowerCase()) ||
          pr.owner.toLowerCase() === viewer.toLowerCase(),
      ),
    ).toBe(true);
  });
});

describe('addWatchedRepo error surfacing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('surfaces server 404 message as ApiError for nonexistent repos', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: 'Repository "ghost/repo" was not found or is not accessible.',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    await expect(addWatchedRepo('ghost/repo')).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'Repository "ghost/repo" was not found or is not accessible.',
    });
    try {
      await addWatchedRepo('ghost/repo');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });
});
