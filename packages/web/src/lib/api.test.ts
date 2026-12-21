import { afterEach, describe, expect, it, vi } from 'vitest';
import { addWatchedRepo, ApiError, publishReview, subscribeEvents } from './api.js';
import {
  demoCreateHumanDraft,
  demoFetchHealth,
  demoFetchInbox,
  demoFetchPullRequestBundle,
  demoPublishReview,
  demoUpdateDraft,
} from './demo-api.js';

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

describe('publishReview keepUnpublishedDrafts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('forwards keepUnpublishedDrafts in POST /publish-review JSON body', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            result: {
              reviewId: 'r-1',
              state: 'COMMENT',
              publishedCommentCount: 1,
              resolvedThreadCount: 0,
            },
            drafts: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await publishReview('acme', 'app', 42, {
      action: 'COMMENT',
      body: 'Partial pass',
      draftIds: ['d-1'],
      keepUnpublishedDrafts: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      action: 'COMMENT',
      body: 'Partial pass',
      draftIds: ['d-1'],
      keepUnpublishedDrafts: true,
    });
  });

  it('retains unchecked AI drafts in demoPublishReview only when keepUnpublishedDrafts is true', async () => {
    const inbox = await demoFetchInbox(250, 'all');
    const targetPr = inbox.prs.find((p) => p.activeDraftCount >= 2);
    expect(targetPr).toBeDefined();
    if (!targetPr) return;

    const bundle = await demoFetchPullRequestBundle(
      targetPr.owner,
      targetPr.repo,
      targetPr.number,
    );
    const aiDrafts = bundle.drafts.filter((d) => d.source !== 'human');
    expect(aiDrafts.length).toBeGreaterThanOrEqual(2);
    const [firstAi, secondAi] = aiDrafts;
    if (!firstAi || !secondAi) return;

    // Disable secondAi and add an unchecked human draft to verify human drafts stay untouched
    await demoUpdateDraft(secondAi.id, { enabled: false });
    const { draft: humanDraft } = await demoCreateHumanDraft(
      targetPr.owner,
      targetPr.repo,
      targetPr.number,
      {
        file: firstAi.file,
        line: firstAi.line,
        side: 'RIGHT',
        severity: 'nit',
        body: 'Human note to keep',
      },
    );
    await demoUpdateDraft(humanDraft.id, { enabled: false });

    // Partial publish with keepUnpublishedDrafts: true keeps secondAi locally
    const kept = await demoPublishReview(
      targetPr.owner,
      targetPr.repo,
      targetPr.number,
      {
        action: 'COMMENT',
        body: 'Pass 1',
        draftIds: [firstAi.id],
        keepUnpublishedDrafts: true,
      },
    );
    expect(kept.drafts.some((d) => d.id === secondAi.id)).toBe(true);
    expect(kept.drafts.some((d) => d.id === humanDraft.id)).toBe(true);

    // Final publish without keepUnpublishedDrafts drops unchecked AI draft but keeps human draft
    const dropped = await demoPublishReview(
      targetPr.owner,
      targetPr.repo,
      targetPr.number,
      {
        action: 'COMMENT',
        body: 'Pass 2',
        draftIds: [],
      },
    );
    expect(dropped.drafts.some((d) => d.id === secondAi.id)).toBe(false);
    expect(dropped.drafts.some((d) => d.id === humanDraft.id)).toBe(true);
  });
});
