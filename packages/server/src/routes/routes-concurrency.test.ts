import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CrossCheckResult, LocalWorkspaceTarget, PullRequestDiff, ReviewHubConfig, StreamEvent } from '@review-hub/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import type { DeltaVerifier } from '../core/delta.js';
import type { ReviewRunner } from '../core/review-runner.js';
import type { WorktreeManager } from '../core/worktree.js';
import type { ForgeProvider } from '../forge/provider.js';
import { HarnessRegistry } from '../harness/driver.js';
import type { LocalGitSource } from '../local/git.js';
import { ReviewHubStore } from '../store/db.js';
import { ActiveJob, decodeRouteParam, RouteContext, runTrackedJob, withConfigMutationLock } from './context.js';
import { handleDraftRoutes } from './drafts.js';
import { handleInboxRoutes } from './inbox.js';
import { handleLocalRoutes } from './local.js';
import { handlePrRoutes } from './prs.js';
import { handleSessionRoutes } from './sessions.js';

interface MockResponse {
  status: number;
  body: unknown;
  res: ServerResponse;
}

function makeReq(body?: unknown): IncomingMessage {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  return stream as unknown as IncomingMessage;
}

function makeRes(): MockResponse {
  const state: MockResponse = {
    status: 200,
    body: null,
    res: {
      writeHead(code: number) {
        state.status = code;
        return this;
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) {
          const text = chunk.toString();
          try {
            state.body = JSON.parse(text);
          } catch {
            state.body = text;
          }
        }
        return this;
      },
    } as unknown as ServerResponse,
  };
  return state;
}

function makeBaseContext(
  tmpHome: string,
  store: ReviewHubStore,
  overrides: Partial<RouteContext> = {},
): RouteContext {
  const config: ReviewHubConfig = {
    linkedRepos: {},
    watchedRepos: [],
    localRepos: [],
    customAcpHarnesses: [],
    rubricGlobs: ['AGENTS.md'],
  };
  return {
    version: '0.1.1',
    demoMode: false,
    forge: {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'alice', host: 'github.com' };
      },
      async listReviewRequests() {
        return [];
      },
      async getPullRequest(owner, repo, number) {
        return {
          id: `github:${owner}/${repo}#${number}`,
          forge: 'github',
          owner,
          repo,
          number,
          title: 'PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'bob' },
          baseRef: 'main',
          headRef: 'feat/x',
          baseSha: '1111111',
          headSha: '2222222',
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'NONE',
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_1',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: '1111111',
          headSha: '2222222',
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('unused');
      },
      async listReviewThreads() {
        return [];
      },
      async savePendingReview() {
        throw new Error('unused');
      },
      async publishReview() {
        throw new Error('unused');
      },
      async resolveReviewThread() {},
      parsePrUrl() {
        return null;
      },
    } as ForgeProvider,
    store,
    worktrees: {
      getWorktreePath: (o: string, r: string, n: number) => `/tmp/wt/${o}/${r}/${n}`,
    } as unknown as WorktreeManager,
    harnesses: new HarnessRegistry(),
    config,
    configHomeDir: tmpHome,
    runner: {
      async reviewPullRequest() {
        return {};
      },
      async reviewLocalTarget() {
        return {};
      },
      async crossCheckPullRequest() {
        return {};
      },
      async crossCheckLocalTarget() {
        return {};
      },
      async chatPullRequest() {
        return {};
      },
      async chatLocalTarget() {
        return {};
      },
      async sendFollowUp() {
        return {};
      },
    } as unknown as ReviewRunner,
    deltaVerifier: {
      async verifyFixes() {
        return {};
      },
      async verifyLocalFixes() {
        return {};
      },
    } as unknown as DeltaVerifier,
    activeJobs: new Map<string, ActiveJob>(),
    localGit: {
      async resolveGitRepoRoot(p: string) {
        return p;
      },
      async discoverTargets() {
        return [];
      },
      async inspectWorktree(repoPath: string): Promise<{ target: LocalWorkspaceTarget; diff: PullRequestDiff }> {
        const target: LocalWorkspaceTarget = {
          id: 'local:abcdef012345:12345678',
          workspaceId: 'abcdef012345',
          repoName: 'demo',
          repoPath,
          isWorktree: false,
          branch: 'feat/local',
          baseRef: 'main',
          baseSha: '1111111',
          headSha: '2222222',
          snapshotId: 'snap2222',
          diffMode: 'uncommitted',
          availableDiffModes: ['uncommitted'],
          aheadCount: 0,
          dirtyFileCount: 1,
          untrackedFileCount: 0,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          isDefaultBranch: false,
          updatedAt: '2026-12-20T00:00:00Z',
        };
        return {
          target,
          diff: {
            prId: target.id,
            baseSha: target.baseSha,
            headSha: target.snapshotId,
            rawDiff: '+const a = 1;',
            files: [
              { path: 'a.ts', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
            ],
          },
        };
      },
    } as unknown as LocalGitSource,
    initialLocalPaths: [],
    localWorkspacePaths: new Map([['abcdef012345', '/tmp/demo-local']]),
    broadcast: () => undefined,
    ...overrides,
  };
}

describe('route concurrency, locking, and cancellation', () => {
  let tmpHome: string;
  let store: ReviewHubStore;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'rh-routes-'));
    store = new ReviewHubStore(':memory:');
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tmpHome, { recursive: true, force: true });
  });

  it('deduplicates batch-review PRs, respects shutdownSignal, and truncates float limit', async () => {
    let seenLimit = -1;
    const reviewed: number[] = [];
    const shutdownController = new AbortController();

    const ctx = makeBaseContext(tmpHome, store, {
      shutdownSignal: shutdownController.signal,
      forge: {
        ...makeBaseContext(tmpHome, store).forge,
        async listReviewRequests(opts) {
          seenLimit = opts?.limit ?? -1;
          return [];
        },
      },
      runner: {
        ...makeBaseContext(tmpHome, store).runner,
        async reviewPullRequest(opts) {
          reviewed.push(opts.number);
          if (opts.number === 1) {
            shutdownController.abort();
          }
          return {} as never;
        },
      } as unknown as ReviewRunner,
    });

    const getRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'GET',
      '/api/inbox',
      new URL('http://127.0.0.1/api/inbox?limit=12.9'),
      makeReq(),
      getRes.res,
    );
    expect(getRes.status).toBe(200);
    expect(seenLimit).toBe(12);

    const batchRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/batch-review',
      new URL('http://127.0.0.1/api/inbox/batch-review'),
      makeReq({
        prs: [
          { owner: 'acme', repo: 'app', number: 1 },
          { owner: 'ACME', repo: 'app', number: 1 },
          { owner: 'acme', repo: 'app', number: 2 },
          { owner: 'acme', repo: 'app', number: 3 },
          { owner: 'acme', repo: 'app', number: 4 },
        ],
      }),
      batchRes.res,
    );
    expect(batchRes.status).toBe(202);
    expect((batchRes.body as { count: number }).count).toBe(4);

    await new Promise((r) => setTimeout(r, 40));
    expect(reviewed).not.toContain(4);
    expect(reviewed.filter((n) => n === 1)).toHaveLength(1);
  });

  it('tracks all sessionIds on ActiveJob for cancel, returns 409 on concurrent follow-up, and avoids duplicate session_error', async () => {
    const events: Array<StreamEvent | Record<string, unknown>> = [];
    const ctx = makeBaseContext(tmpHome, store, {
      broadcast: (ev) => events.push(ev),
    });

    const jobController = new AbortController();
    ctx.activeJobs.set('cc-job', {
      controller: jobController,
      prId: 'github:acme/app#1',
      kind: 'crosscheck',
      startedAt: new Date().toISOString(),
    });
    const trackedPromise = runTrackedJob(ctx, 'cc-job', 'github:acme/app#1', async (onEvent) => {
      onEvent({ type: 'session_started', sessionId: 's-1', prId: 'github:acme/app#1', harnessId: 'agy' });
      onEvent({ type: 'session_started', sessionId: 's-2', prId: 'github:acme/app#1', harnessId: 'codex' });
      expect(ctx.activeJobs.get('cc-job')?.sessionIds?.has('s-1')).toBe(true);
      expect(ctx.activeJobs.get('cc-job')?.sessionIds?.has('s-2')).toBe(true);
    });
    await trackedPromise;

    // Re-add running crosscheck job and cancel via first sessionId (even though job.sessionId is overwritten by s-2)
    const cancelCtrl = new AbortController();
    ctx.activeJobs.set('cc-job-2', {
      controller: cancelCtrl,
      sessionId: 's-2',
      sessionIds: new Set(['s-1', 's-2']),
      prId: 'github:acme/app#1',
      kind: 'crosscheck',
      startedAt: new Date().toISOString(),
    });
    const cancelRes = makeRes();
    await handleSessionRoutes(ctx, 'POST', '/api/sessions/s-1/cancel', makeReq(), cancelRes.res);
    expect(cancelRes.body).toEqual({ cancelled: true });
    expect(cancelCtrl.signal.aborted).toBe(true);
    ctx.activeJobs.delete('cc-job-2');

    // Concurrent follow-up guard (running session status)
    const runningSess = store.createSession({
      prId: 'github:acme/app#1',
      headSha: '2222222',
      harnessId: 'agy',
      externalSessionId: 'ext-1',
      mode: 'full',
      status: 'running',
    });
    await expect(
      handleSessionRoutes(
        ctx,
        'POST',
        `/api/sessions/${runningSess.id}/followup`,
        makeReq({ question: 'hi' }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Avoid duplicate session_error when runner already emitted session_error
    const completedSess = store.createSession({
      prId: 'github:acme/app#1',
      headSha: '2222222',
      harnessId: 'agy',
      externalSessionId: 'ext-2',
      mode: 'full',
      status: 'completed',
    });
    ctx.runner = {
      ...ctx.runner,
      async sendFollowUp(opts) {
        opts.onEvent?.({ type: 'session_error', sessionId: opts.sessionId, error: 'boom' });
        throw new Error('boom');
      },
    } as unknown as ReviewRunner;

    events.length = 0;
    const fuRes = makeRes();
    await handleSessionRoutes(
      ctx,
      'POST',
      `/api/sessions/${completedSess.id}/followup`,
      makeReq({ question: 'hi' }),
      fuRes.res,
    );
    expect(fuRes.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(events.filter((e) => e.type === 'session_error')).toHaveLength(1);
  });

  it('rejects concurrent review/verify/crosscheck jobs on the same PR or local target with 409', async () => {
    const ctx = makeBaseContext(tmpHome, store);
    ctx.activeJobs.set('job-pr', {
      controller: new AbortController(),
      prId: 'github:acme/app#5',
      kind: 'review',
      startedAt: new Date().toISOString(),
    });

    await expect(
      handlePrRoutes(ctx, 'POST', '/api/prs/acme/app/5/review', makeReq({}), makeRes().res),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      handlePrRoutes(
        ctx,
        'POST',
        '/api/prs/acme/app/5/crosscheck',
        makeReq({ harnessIds: ['agy', 'codex'] }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      handlePrRoutes(
        ctx,
        'POST',
        '/api/prs/acme/app/5/verify-fixes',
        makeReq({ baseSha: '1111111' }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });

    ctx.activeJobs.set('job-local', {
      controller: new AbortController(),
      prId: 'local:abcdef012345:12345678',
      kind: 'crosscheck',
      startedAt: new Date().toISOString(),
    });
    await expect(
      handleLocalRoutes(
        ctx,
        'POST',
        '/api/local/targets/abcdef012345/review',
        new URL('http://127.0.0.1/api/local/targets/abcdef012345/review'),
        makeReq({}),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('serializes concurrent config mutations across watchedRepos and localRepos', async () => {
    const ctx = makeBaseContext(tmpHome, store);
    await Promise.all([
      handleInboxRoutes(
        ctx,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/one' }),
        makeRes().res,
      ),
      handleInboxRoutes(
        ctx,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/two' }),
        makeRes().res,
      ),
      handleLocalRoutes(
        ctx,
        'POST',
        '/api/local/repos',
        new URL('http://127.0.0.1/api/local/repos'),
        makeReq({ path: '/tmp/repo-a' }),
        makeRes().res,
      ),
      handleLocalRoutes(
        ctx,
        'POST',
        '/api/local/repos',
        new URL('http://127.0.0.1/api/local/repos'),
        makeReq({ path: '/tmp/repo-b' }),
        makeRes().res,
      ),
    ]);

    const saved = await loadConfig(tmpHome);
    expect(saved.watchedRepos.sort()).toEqual(['acme/one', 'acme/two']);
    expect(saved.localRepos.sort()).toEqual(['/tmp/repo-a', '/tmp/repo-b']);
  });

  it('returns 400 Invalid URL encoding for malformed route params', async () => {
    const ctx = makeBaseContext(tmpHome, store);
    expect(() => decodeRouteParam('%E0%A4%A')).toThrow(/Invalid URL encoding/);

    await expect(
      handleLocalRoutes(
        ctx,
        'GET',
        '/api/local/targets/%E0%A4%A',
        new URL('http://127.0.0.1/api/local/targets/%E0%A4%A'),
        makeReq(),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 400, message: 'Invalid URL encoding' });

    await expect(
      handleSessionRoutes(ctx, 'POST', '/api/sessions/%E0%A4%A/cancel', makeReq(), makeRes().res),
    ).rejects.toMatchObject({ status: 400, message: 'Invalid URL encoding' });

    await expect(
      handleDraftRoutes(ctx, 'DELETE', '/api/drafts/%E0%A4%A', makeReq(), makeRes().res),
    ).rejects.toMatchObject({ status: 400, message: 'Invalid URL encoding' });
  });

  it('blocks exclusive routes during an active batch job and skips conflicting PRs in runBatchReviews', async () => {
    const events: Array<StreamEvent | Record<string, unknown>> = [];
    const reviewed: number[] = [];
    const ctx = makeBaseContext(tmpHome, store, {
      broadcast: (ev) => events.push(ev),
      runner: {
        ...makeBaseContext(tmpHome, store).runner,
        async reviewPullRequest(opts) {
          reviewed.push(opts.number);
          return {} as never;
        },
      } as unknown as ReviewRunner,
    });

    ctx.activeJobs.set('batch-existing', {
      controller: new AbortController(),
      prId: 'github:acme/app#10',
      kind: 'batch',
      startedAt: new Date().toISOString(),
    });

    // Active 'batch' job must block review/crosscheck/verify-fixes with 409
    await expect(
      handlePrRoutes(ctx, 'POST', '/api/prs/acme/app/10/review', makeReq({}), makeRes().res),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      handlePrRoutes(
        ctx,
        'POST',
        '/api/prs/acme/app/10/crosscheck',
        makeReq({ harnessIds: ['agy', 'codex'] }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      handlePrRoutes(
        ctx,
        'POST',
        '/api/prs/acme/app/10/verify-fixes',
        makeReq({ baseSha: '1111111' }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Batch review skips PR #10 (emits status: 'skipped') and proceeds with PR #11
    const batchRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/batch-review',
      new URL('http://127.0.0.1/api/inbox/batch-review'),
      makeReq({
        prs: [
          { owner: 'acme', repo: 'app', number: 10 },
          { owner: 'acme', repo: 'app', number: 11 },
        ],
      }),
      batchRes.res,
    );
    expect(batchRes.status).toBe(202);

    await new Promise((r) => setTimeout(r, 40));
    expect(reviewed).toEqual([11]);
    expect(events).toContainEqual({
      type: 'batch_progress',
      batchId: (batchRes.body as { batchId: string }).batchId,
      prId: 'github:acme/app#10',
      status: 'skipped',
    });
    expect(events).toContainEqual({
      type: 'batch_progress',
      batchId: (batchRes.body as { batchId: string }).batchId,
      prId: 'github:acme/app#11',
      status: 'completed',
    });
  });

  it('serializes config mutations across distinct RouteContext objects sharing the same home dir', async () => {
    const ctx1 = makeBaseContext(tmpHome, store, {
      configHomeDir: tmpHome,
    });
    const ctx2 = makeBaseContext(tmpHome, store, {
      configHomeDir: path.join(tmpHome, '.'),
    });

    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = withConfigMutationLock(ctx1, async () => {
      events.push('start-1');
      await firstBlocked;
      events.push('end-1');
    });
    const p2 = withConfigMutationLock(ctx2, async () => {
      events.push('start-2');
      events.push('end-2');
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual(['start-1']);
    releaseFirst();
    await Promise.all([p1, p2]);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);

    // Also verify distinct contexts sharing the same config object persist both mutations
    const sharedConfig = ctx1.config;
    const ctxB = makeBaseContext(tmpHome, store, {
      config: sharedConfig,
      configHomeDir: path.join(tmpHome, '.'),
    });
    await Promise.all([
      handleInboxRoutes(
        ctx1,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/alpha' }),
        makeRes().res,
      ),
      handleLocalRoutes(
        ctxB,
        'POST',
        '/api/local/repos',
        new URL('http://127.0.0.1/api/local/repos'),
        makeReq({ path: '/tmp/repo-gamma' }),
        makeRes().res,
      ),
    ]);

    const saved = await loadConfig(tmpHome);
    expect(saved.watchedRepos).toEqual(['acme/alpha']);
    expect(saved.localRepos).toEqual(['/tmp/repo-gamma']);
  });

  it('rejects verify-fixes synchronously with 400 when short SHA matches headSha/snapshotId', async () => {
    const fullHead = '2222222aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const fullSnap = 'abcd1234ef567890abcd1234ef567890abcd1234';
    const baseCtx = makeBaseContext(tmpHome, store);
    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        async getPullRequest(owner, repo, number) {
          const pr = await baseCtx.forge.getPullRequest(owner, repo, number);
          return { ...pr, headSha: fullHead };
        },
      },
      localGit: {
        ...baseCtx.localGit,
        async inspectWorktree(repoPath: string) {
          const res = await baseCtx.localGit.inspectWorktree(repoPath);
          return {
            ...res,
            target: { ...res.target, snapshotId: fullSnap },
          };
        },
      } as unknown as LocalGitSource,
    });

    store.upsertPrState('github:acme/app#7', { lastReviewedSha: fullHead.slice(0, 7) });
    await expect(
      handlePrRoutes(ctx, 'POST', '/api/prs/acme/app/7/verify-fixes', makeReq({}), makeRes().res),
    ).rejects.toMatchObject({ status: 400 });

    store.upsertPrState('local:abcdef012345:12345678', { lastReviewedSha: fullSnap.slice(0, 7).toUpperCase() });
    await expect(
      handleLocalRoutes(
        ctx,
        'POST',
        '/api/local/targets/abcdef012345/verify-fixes',
        new URL('http://127.0.0.1/api/local/targets/abcdef012345/verify-fixes'),
        makeReq({}),
        makeRes().res,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('hydrates POST /api/inbox/resolve-pr and batches active draft counts in inbox and local routes', async () => {
    const prId1 = 'github:acme/app#42';
    const prId2 = 'github:acme/app#43';
    const localId1 = 'local:abcdef012345:11111111';
    const localId2 = 'local:fedcba987654:22222222';

    store.upsertPrState(prId1, {
      lastReviewedSha: '1111111',
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
      latestVerdict: 'Needs Work',
    });
    store.createDraft({
      prId: prId1,
      file: 'a.ts',
      line: 1,
      body: 'active draft',
      source: 'human',
      enabled: true,
    });
    store.createDraft({
      prId: prId1,
      file: 'a.ts',
      line: 2,
      body: 'disabled draft',
      source: 'human',
      enabled: false,
    });
    store.createDraft({
      prId: localId1,
      file: 'b.ts',
      line: 3,
      body: 'local draft',
      source: 'human',
      enabled: true,
    });
    store.upsertPrState(localId1, {
      lastReviewedSha: 'snap-old',
      lastReviewedAt: '2026-12-20T10:00:00.000Z',
    });
    store.upsertPrState(localId2, {
      lastReviewedSha: 'snap-same',
      lastReviewedAt: '2026-12-20T12:00:00.000Z',
    });

    const baseCtx = makeBaseContext(tmpHome, store);
    const prSummary = async (number: number, headSha: string) => ({
      ...(await baseCtx.forge.getPullRequest('acme', 'app', number)),
      headSha,
    });
    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        parsePrUrl() {
          return { owner: 'acme', repo: 'app', number: 42 };
        },
        async getPullRequest(owner, repo, number) {
          const pr = await baseCtx.forge.getPullRequest(owner, repo, number);
          return { ...pr, headSha: '9999999' };
        },
        async listReviewRequests() {
          return [await prSummary(42, '9999999'), await prSummary(43, '2222222')];
        },
      },
      localGit: {
        ...baseCtx.localGit,
        async discoverTargets(): Promise<LocalWorkspaceTarget[]> {
          return [
            {
              id: localId1,
              workspaceId: 'abcdef012345',
              repoName: 'demo-a',
              repoPath: '/tmp/demo-a',
              isWorktree: false,
              branch: 'feat/a',
              baseRef: 'main',
              baseSha: '1111111',
              headSha: '2222222',
              snapshotId: '',
              diffMode: 'uncommitted',
              availableDiffModes: ['uncommitted'],
              aheadCount: 0,
              dirtyFileCount: 1,
              untrackedFileCount: 0,
              additions: 1,
              deletions: 0,
              changedFiles: 1,
              isDefaultBranch: false,
              updatedAt: '2026-12-20T11:00:00.000Z',
            },
            {
              id: localId2,
              workspaceId: 'fedcba987654',
              repoName: 'demo-b',
              repoPath: '/tmp/demo-b',
              isWorktree: false,
              branch: 'feat/b',
              baseRef: 'main',
              baseSha: '1111111',
              headSha: '2222222',
              snapshotId: '',
              diffMode: 'uncommitted',
              availableDiffModes: ['uncommitted'],
              aheadCount: 0,
              dirtyFileCount: 1,
              untrackedFileCount: 0,
              additions: 1,
              deletions: 0,
              changedFiles: 1,
              isDefaultBranch: false,
              updatedAt: '2026-12-20T12:00:00.000Z',
            },
          ];
        },
      } as unknown as LocalGitSource,
    });

    const listDraftsSpy = vi.spyOn(store, 'listDraftsByPr');
    const batchCountsSpy = vi.spyOn(store, 'getActiveDraftCountsByPrIds');

    // GET /api/inbox uses batch draft count lookup instead of per-PR listDraftsByPr
    const inboxRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'GET',
      '/api/inbox',
      new URL('http://127.0.0.1/api/inbox'),
      makeReq(),
      inboxRes.res,
    );
    expect(inboxRes.status).toBe(200);
    expect(listDraftsSpy).not.toHaveBeenCalled();
    expect(batchCountsSpy).toHaveBeenCalledWith([prId1, prId2]);
    const inboxBody = inboxRes.body as {
      prs: Array<{ id: string; activeDraftCount: number; hasNewCommits: boolean }>;
    };
    expect(inboxBody.prs[0]).toMatchObject({
      id: prId1,
      activeDraftCount: 1,
      hasNewCommits: true,
    });
    expect(inboxBody.prs[1]).toMatchObject({
      id: prId2,
      activeDraftCount: 0,
      hasNewCommits: false,
    });

    // POST /api/inbox/resolve-pr returns hydrated SQLite fields alongside pr
    listDraftsSpy.mockClear();
    batchCountsSpy.mockClear();
    const resolveRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/resolve-pr',
      new URL('http://127.0.0.1/api/inbox/resolve-pr'),
      makeReq({ ref: 'https://github.com/acme/app/pull/42' }),
      resolveRes.res,
    );
    expect(resolveRes.status).toBe(200);
    expect(listDraftsSpy).not.toHaveBeenCalled();
    expect(batchCountsSpy).toHaveBeenCalledWith([prId1]);
    expect(resolveRes.body).toMatchObject({
      owner: 'acme',
      repo: 'app',
      number: 42,
      pr: { id: prId1, headSha: '9999999' },
      localState: { prId: prId1, latestVerdict: 'Needs Work' },
      activeDraftCount: 1,
      hasNewCommits: true,
    });

    // GET /api/local/targets uses batch draft count lookup and computes L1 hasNewChanges via updatedAt > lastReviewedAt
    listDraftsSpy.mockClear();
    batchCountsSpy.mockClear();
    const localRes = makeRes();
    await handleLocalRoutes(
      ctx,
      'GET',
      '/api/local/targets',
      new URL('http://127.0.0.1/api/local/targets'),
      makeReq(),
      localRes.res,
    );
    expect(localRes.status).toBe(200);
    expect(listDraftsSpy).not.toHaveBeenCalled();
    expect(batchCountsSpy).toHaveBeenCalledWith([localId1, localId2]);
    const localBody = localRes.body as {
      targets: Array<{ id: string; activeDraftCount: number; hasNewChanges: boolean }>;
    };
    expect(localBody.targets[0]).toMatchObject({
      id: localId1,
      activeDraftCount: 1,
      hasNewChanges: true,
    });
    expect(localBody.targets[1]).toMatchObject({
      id: localId2,
      activeDraftCount: 0,
      hasNewChanges: false,
    });
  });

  it('reuses getCachedViewerLogin() in PR routes and falls back to checkAuth() when missing or null', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    let cachedLogin: string | null = null;
    const checkAuthSpy = vi.fn(async () => ({
      authenticated: true,
      username: 'alice',
      host: 'github.com',
    }));
    const seenPerspectives: Array<string | undefined> = [];

    const cachedForge = {
      ...baseCtx.forge,
      checkAuth: checkAuthSpy,
      getCachedViewerLogin() {
        return cachedLogin;
      },
      async getPullRequest(owner: string, repo: string, number: number) {
        const pr = await baseCtx.forge.getPullRequest(owner, repo, number);
        cachedLogin = 'bob';
        return pr;
      },
    } as ForgeProvider;

    const ctx = makeBaseContext(tmpHome, store, {
      forge: cachedForge,
      runner: {
        ...baseCtx.runner,
        async reviewPullRequest(opts) {
          seenPerspectives.push(opts.perspective);
          return {} as never;
        },
      } as unknown as ReviewRunner,
    });

    const getRes = makeRes();
    await handlePrRoutes(ctx, 'GET', '/api/prs/acme/app/9', makeReq(), getRes.res);
    expect(getRes.status).toBe(200);
    expect(checkAuthSpy).not.toHaveBeenCalled();
    expect((getRes.body as { capabilities: { canApprove: boolean; defaultPerspective: string } }).capabilities).toMatchObject({
      canApprove: false,
      defaultPerspective: 'self',
    });

    const reviewRes = makeRes();
    await handlePrRoutes(ctx, 'POST', '/api/prs/acme/app/9/review', makeReq({}), reviewRes.res);
    expect(reviewRes.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(checkAuthSpy).not.toHaveBeenCalled();
    expect(seenPerspectives).toEqual(['self']);

    // Falls back to checkAuth() when getCachedViewerLogin() returns null
    const nullCachedCtx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        checkAuth: checkAuthSpy,
        getCachedViewerLogin() {
          return null;
        },
      } as ForgeProvider,
    });
    const fallbackRes = makeRes();
    await handlePrRoutes(nullCachedCtx, 'GET', '/api/prs/acme/app/9', makeReq(), fallbackRes.res);
    expect(fallbackRes.status).toBe(200);
    expect(checkAuthSpy).toHaveBeenCalledTimes(1);
    expect((fallbackRes.body as { capabilities: { canApprove: boolean; defaultPerspective: string } }).capabilities).toMatchObject({
      canApprove: true,
      defaultPerspective: 'peer',
    });
  });

  it('uses listReviewRequestsPage for accurate truncated flags and caps inbox limit at 250', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    const samplePr = await baseCtx.forge.getPullRequest('acme', 'app', 1);
    const seenLimits: number[] = [];
    let nextHasMore = false;
    const listReviewRequestsSpy = vi.fn(async () => [samplePr]);

    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        listReviewRequests: listReviewRequestsSpy,
        async listReviewRequestsPage(opts) {
          seenLimits.push(opts?.limit ?? -1);
          return {
            prs: [samplePr],
            hasMore: nextHasMore,
          };
        },
      } as ForgeProvider,
    });

    // Exact limit match (1 PR returned with limit=1) still reports truncated: false when hasMore is false
    const exactRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'GET',
      '/api/inbox',
      new URL('http://127.0.0.1/api/inbox?limit=1'),
      makeReq(),
      exactRes.res,
    );
    expect(exactRes.status).toBe(200);
    expect(listReviewRequestsSpy).not.toHaveBeenCalled();
    expect(exactRes.body).toMatchObject({
      limit: 1,
      truncated: false,
    });
    expect((exactRes.body as { prs: unknown[] }).prs).toHaveLength(1);

    // hasMore: true reports truncated: true and accepts limit up to 250 (capping >250 to 250)
    nextHasMore = true;
    const maxRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'GET',
      '/api/inbox',
      new URL('http://127.0.0.1/api/inbox?limit=250'),
      makeReq(),
      maxRes.res,
    );
    expect(maxRes.status).toBe(200);
    expect(maxRes.body).toMatchObject({
      limit: 250,
      truncated: true,
    });

    const overCapRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'GET',
      '/api/inbox',
      new URL('http://127.0.0.1/api/inbox?limit=999'),
      makeReq(),
      overCapRes.res,
    );
    expect(overCapRes.status).toBe(200);
    expect(overCapRes.body).toMatchObject({
      limit: 250,
      truncated: true,
    });
    expect(seenLimits).toEqual([1, 250, 250]);
  });

  it('verifies watched repos before locking, rejects missing repos with 404, persists canonicalSlug, and skips already-watched repos', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    const verifyCalls: string[] = [];
    const verifyRepository = vi.fn(async (owner: string, repo: string) => {
      verifyCalls.push(`${owner}/${repo}`);
      if (repo === 'missing') {
        return { exists: false, reason: 'Repository "acme/missing" does not exist.' };
      }
      if (repo === 'boom') {
        throw new Error('GitHub API 500');
      }
      if (repo === 'alias-repo') {
        return { exists: true, canonicalSlug: 'Acme/Canonical-Repo' };
      }
      return { exists: true, canonicalSlug: 'Acme/Canonical-Repo' };
    });

    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        verifyRepository,
      } as ForgeProvider,
    });

    // Missing repo -> 404 and config stays untouched
    await expect(
      handleInboxRoutes(
        ctx,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/missing' }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({
      status: 404,
      message: 'Repository "acme/missing" does not exist.',
    });
    expect(ctx.config.watchedRepos).toEqual([]);
    await expect(loadConfig(tmpHome)).resolves.toMatchObject({ watchedRepos: [] });

    // Unexpected error propagates without being converted to 404
    await expect(
      handleInboxRoutes(
        ctx,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/boom' }),
        makeRes().res,
      ),
    ).rejects.toThrow('GitHub API 500');
    expect(ctx.config.watchedRepos).toEqual([]);

    // Valid repo -> persists canonicalSlug
    const addRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/watched-repos',
      new URL('http://127.0.0.1/api/inbox/watched-repos'),
      makeReq({ ref: 'acme/canonical-repo' }),
      addRes.res,
    );
    expect(addRes.status).toBe(200);
    expect(addRes.body).toEqual({
      added: 'Acme/Canonical-Repo',
      watchedRepos: ['Acme/Canonical-Repo'],
    });

    // Already-watched slug (case-insensitive) skips verifyRepository completely
    verifyRepository.mockClear();
    const dupRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/watched-repos',
      new URL('http://127.0.0.1/api/inbox/watched-repos'),
      makeReq({ ref: 'ACME/canonical-repo' }),
      dupRes.res,
    );
    expect(dupRes.status).toBe(200);
    expect(dupRes.body).toEqual({
      added: 'Acme/Canonical-Repo',
      watchedRepos: ['Acme/Canonical-Repo'],
    });
    expect(verifyRepository).not.toHaveBeenCalled();

    // Alias resolving to already-watched canonicalSlug deduplicates inside lock
    const aliasRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/watched-repos',
      new URL('http://127.0.0.1/api/inbox/watched-repos'),
      makeReq({ ref: 'acme/alias-repo' }),
      aliasRes.res,
    );
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.body).toEqual({
      added: 'Acme/Canonical-Repo',
      watchedRepos: ['Acme/Canonical-Repo'],
    });
    expect(verifyRepository).toHaveBeenCalledTimes(1);

    // Verify verifyRepository does NOT hold withConfigMutationLock across network
    let releaseVerify!: () => void;
    const verifyBlocked = new Promise<void>((resolve) => {
      releaseVerify = resolve;
    });
    let verifyStarted!: () => void;
    const verifyStartedPromise = new Promise<void>((resolve) => {
      verifyStarted = resolve;
    });
    const slowCtx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        async verifyRepository() {
          verifyStarted();
          await verifyBlocked;
          return { exists: true, canonicalSlug: 'Acme/Slow-Repo' };
        },
      } as ForgeProvider,
    });

    const events: string[] = [];
    const slowWatchPromise = handleInboxRoutes(
      slowCtx,
      'POST',
      '/api/inbox/watched-repos',
      new URL('http://127.0.0.1/api/inbox/watched-repos'),
      makeReq({ ref: 'acme/slow-repo' }),
      makeRes().res,
    ).then(() => {
      events.push('watch-done');
    });

    await verifyStartedPromise;
    await withConfigMutationLock(slowCtx, async () => {
      events.push('other-lock-ran');
    });
    expect(events).toEqual(['other-lock-ran']);
    releaseVerify();
    await slowWatchPromise;
    expect(events).toEqual(['other-lock-ran', 'watch-done']);
  });

  it('skips verifyRepository when 50 repos are already watched while still returning 200 for existing watched repos', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    const verifyRepository = vi.fn(async () => ({
      exists: true,
      canonicalSlug: 'acme/extra',
    }));
    const fiftyRepos = Array.from({ length: 50 }, (_, i) => `acme/repo-${i + 1}`);
    const ctx = makeBaseContext(tmpHome, store, {
      config: {
        ...baseCtx.config,
        watchedRepos: [...fiftyRepos],
      },
      forge: {
        ...baseCtx.forge,
        verifyRepository,
      } as ForgeProvider,
    });

    // Adding a 51st repo fails fast with 400 without calling verifyRepository
    await expect(
      handleInboxRoutes(
        ctx,
        'POST',
        '/api/inbox/watched-repos',
        new URL('http://127.0.0.1/api/inbox/watched-repos'),
        makeReq({ ref: 'acme/repo-51' }),
        makeRes().res,
      ),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Maximum of 50 watched repositories reached',
    });
    expect(verifyRepository).not.toHaveBeenCalled();
    expect(ctx.config.watchedRepos).toHaveLength(50);

    // Re-adding an already-watched repo (case-insensitively) still returns 200 without calling verifyRepository
    const existingRes = makeRes();
    await handleInboxRoutes(
      ctx,
      'POST',
      '/api/inbox/watched-repos',
      new URL('http://127.0.0.1/api/inbox/watched-repos'),
      makeReq({ ref: 'ACME/REPO-1' }),
      existingRes.res,
    );
    expect(existingRes.status).toBe(200);
    expect(existingRes.body).toEqual({
      added: 'acme/repo-1',
      watchedRepos: fiftyRepos,
    });
    expect(verifyRepository).not.toHaveBeenCalled();
  });

  it('preserves unchecked drafts and skips dropped telemetry when publish-review sets keepUnpublishedDrafts: true', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    const savePendingSpy = vi.fn(async (input: { threads: unknown[] }) => ({
      reviewId: 'REV_PEND',
      state: 'PENDING',
      publishedCommentCount: input.threads.length,
      resolvedThreadCount: 0,
    }));
    const publishSpy = vi.fn(async (input: { action: string; threads: unknown[] }) => ({
      reviewId: 'REV_PUB',
      state: input.action,
      publishedCommentCount: input.threads.length,
      resolvedThreadCount: 0,
    }));
    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        async getPullRequestDiff(owner, repo, number) {
          return {
            prId: `github:${owner}/${repo}#${number}`,
            baseSha: '1111111',
            headSha: '2222222',
            rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1,2 +1,2 @@\n-const a = 0;\n+const a = 1;\n+const b = 2;',
            files: [
              {
                path: 'a.ts',
                status: 'modified',
                additions: 2,
                deletions: 1,
                isBinary: false,
                patch: '@@ -1,2 +1,2 @@\n-const a = 0;\n+const a = 1;\n+const b = 2;',
              },
            ],
          };
        },
        savePendingReview: savePendingSpy,
        publishReview: publishSpy,
      } as ForgeProvider,
    });

    const prKeepId = 'github:acme/app#88';
    const aiEnabled = store.createDraft({
      prId: prKeepId,
      file: 'a.ts',
      line: 1,
      body: 'Published AI finding',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: true,
    });
    const aiUnchecked = store.createDraft({
      prId: prKeepId,
      file: 'a.ts',
      line: 2,
      body: 'Saved for later AI finding',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: false,
    });
    const humanUnchecked = store.createDraft({
      prId: prKeepId,
      file: 'a.ts',
      line: 2,
      body: 'Saved human note',
      source: 'human',
      enabled: false,
    });

    // pending-review must not mark drafts published/dropped or record precision events
    const markSpy = vi.spyOn(store, 'markDraftsPublishedAndRecordPrecision');
    const pendRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/app/88/pending-review',
      makeReq({ body: 'WIP' }),
      pendRes.res,
    );
    expect(pendRes.status).toBe(200);
    expect(markSpy).not.toHaveBeenCalled();
    expect(store.getHarnessPrecisionStats()).toEqual([]);

    // publish-review with keepUnpublishedDrafts: true keeps unchecked drafts intact
    const partialRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/app/88/publish-review',
      makeReq({
        action: 'COMMENT',
        body: 'Partial pass',
        keepUnpublishedDrafts: true,
      }),
      partialRes.res,
    );
    expect(partialRes.status).toBe(200);
    expect(markSpy).toHaveBeenCalledWith(prKeepId, [aiEnabled.id], {
      keepUnpublishedDrafts: true,
    });
    expect(store.getDraft(aiEnabled.id)?.status).toBe('published');
    expect(store.getDraft(aiUnchecked.id)).toMatchObject({
      status: 'disabled',
      enabled: false,
    });
    expect(store.getDraft(humanUnchecked.id)).toMatchObject({
      status: 'disabled',
      enabled: false,
    });
    expect(
      (partialRes.body as { drafts: Array<{ id: string }> }).drafts.map((d) => d.id),
    ).toEqual(expect.arrayContaining([aiUnchecked.id, humanUnchecked.id]));
    expect(store.getHarnessPrecisionStats()).toEqual([
      expect.objectContaining({
        harnessId: 'agy',
        keptVerbatim: 1,
        edited: 0,
        dropped: 0,
      }),
    ]);

    // Omitting keepUnpublishedDrafts preserves existing drop behavior
    const prDefaultId = 'github:acme/app#89';
    const defaultPublished = store.createDraft({
      prId: prDefaultId,
      file: 'a.ts',
      line: 1,
      body: 'Publish me',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: true,
    });
    const defaultDropped = store.createDraft({
      prId: prDefaultId,
      file: 'a.ts',
      line: 2,
      body: 'Drop me',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: false,
    });
    const defaultRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/app/89/publish-review',
      makeReq({ action: 'COMMENT', body: 'Standard pass' }),
      defaultRes.res,
    );
    expect(defaultRes.status).toBe(200);
    expect(store.getDraft(defaultPublished.id)?.status).toBe('published');
    expect(store.getDraft(defaultDropped.id)?.status).toBe('dropped');
    expect((defaultRes.body as { drafts: unknown[] }).drafts).toEqual([]);
    expect(store.getHarnessPrecisionStats()).toEqual([
      expect.objectContaining({
        harnessId: 'agy',
        keptVerbatim: 2,
        edited: 0,
        dropped: 1,
      }),
    ]);

    // Explicit keepUnpublishedDrafts: false also drops unchecked AI drafts
    const prFalseId = 'github:acme/app#91';
    const falsePublished = store.createDraft({
      prId: prFalseId,
      file: 'a.ts',
      line: 1,
      body: 'Publish me 2',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: true,
    });
    const falseDropped = store.createDraft({
      prId: prFalseId,
      file: 'a.ts',
      line: 2,
      body: 'Drop me 2',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: false,
    });
    const falseRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/app/91/publish-review',
      makeReq({
        action: 'COMMENT',
        body: 'Explicit false pass',
        keepUnpublishedDrafts: false,
      }),
      falseRes.res,
    );
    expect(falseRes.status).toBe(200);
    expect(store.getDraft(falsePublished.id)?.status).toBe('published');
    expect(store.getDraft(falseDropped.id)?.status).toBe('dropped');
    expect(store.getHarnessPrecisionStats()).toEqual([
      expect.objectContaining({
        harnessId: 'agy',
        keptVerbatim: 3,
        edited: 0,
        dropped: 2,
      }),
    ]);
  });

  it('returns persisted localState.crossCheckResult and session diagnostics in PR and local target bundles', async () => {
    const ctx = makeBaseContext(tmpHome, store);

    const prId = 'github:acme/app#90';
    const prCrossCheck: CrossCheckResult = {
      prId,
      headSha: '2222222',
      harnessIds: ['agy', 'codex'],
      sessionIds: { agy: 's-agy', codex: 's-codex' },
      consensusFindings: [
        {
          id: 'cf-1',
          file: 'a.ts',
          line: 1,
          side: 'RIGHT',
          severity: 'blocking',
          confidence: 95,
          message: 'Null check missing',
          consensus: true,
          harnessIds: ['agy', 'codex'],
          perHarnessMessages: { agy: 'Null check missing', codex: 'Missing null guard' },
        },
      ],
      singleHarnessFindings: [],
      combinedVerdict: 'Needs Work',
      combinedRisk: 'High',
      createdAt: '2026-12-21T12:00:00.000Z',
    };
    store.upsertPrState(prId, { starred: true, lastReviewedSha: '2222222' });
    store.saveCrossCheckResult(prId, prCrossCheck);
    const prSess = store.createSession({
      prId,
      headSha: '2222222',
      harnessId: 'agy',
      mode: 'delta',
      status: 'running',
    });
    store.updateSession(prSess.id, {
      status: 'completed',
      verdict: 'LGTM with Nits',
      risk: 'Low',
      summary: 'Rebased verify complete',
      warnings: ['Configured review skill missing; fell back to auto.'],
      filteredLowConfidenceCount: 2,
      fallbackToFullDiff: true,
    });

    const prRes = makeRes();
    await handlePrRoutes(ctx, 'GET', '/api/prs/acme/app/90', makeReq(), prRes.res);
    expect(prRes.status).toBe(200);
    const prBody = prRes.body as {
      localState: { starred: boolean; lastReviewedSha: string | null; crossCheckResult?: CrossCheckResult | null };
      sessions: Array<{
        id: string;
        warnings?: string[];
        filteredLowConfidenceCount?: number;
        fallbackToFullDiff?: boolean;
      }>;
    };
    expect(prBody.localState).toMatchObject({
      starred: true,
      lastReviewedSha: '2222222',
      crossCheckResult: prCrossCheck,
    });
    expect(prBody.sessions[0]).toMatchObject({
      id: prSess.id,
      warnings: ['Configured review skill missing; fell back to auto.'],
      filteredLowConfidenceCount: 2,
      fallbackToFullDiff: true,
    });

    const localId = 'local:abcdef012345:12345678';
    const localCrossCheck: CrossCheckResult = {
      prId: localId,
      headSha: 'snap2222',
      harnessIds: ['agy', 'codex'],
      sessionIds: { agy: 'ls-agy', codex: 'ls-codex' },
      consensusFindings: [],
      singleHarnessFindings: [],
      combinedVerdict: 'LGTM',
      combinedRisk: 'Low',
      createdAt: '2026-12-21T12:05:00.000Z',
    };
    store.upsertPrState(localId, { lastReviewedSha: 'snap2222' });
    store.saveCrossCheckResult(localId, localCrossCheck);
    const localSess = store.createSession({
      prId: localId,
      headSha: 'snap2222',
      harnessId: 'codex',
      mode: 'full',
      status: 'running',
    });
    store.updateSession(localSess.id, {
      status: 'completed',
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Clean local diff',
      warnings: ['Context budget truncated 1 file'],
      filteredLowConfidenceCount: 1,
      fallbackToFullDiff: false,
    });

    const localRes = makeRes();
    await handleLocalRoutes(
      ctx,
      'GET',
      '/api/local/targets/abcdef012345',
      new URL('http://127.0.0.1/api/local/targets/abcdef012345'),
      makeReq(),
      localRes.res,
    );
    expect(localRes.status).toBe(200);
    const localBody = localRes.body as {
      localState: { lastReviewedSha: string | null; crossCheckResult?: CrossCheckResult | null };
      sessions: Array<{
        id: string;
        warnings?: string[];
        filteredLowConfidenceCount?: number;
        fallbackToFullDiff?: boolean;
      }>;
    };
    expect(localBody.localState).toMatchObject({
      lastReviewedSha: 'snap2222',
      crossCheckResult: localCrossCheck,
    });
    expect(localBody.sessions[0]).toMatchObject({
      id: localSess.id,
      warnings: ['Context budget truncated 1 file'],
      filteredLowConfidenceCount: 1,
      fallbackToFullDiff: false,
    });
  });

  it('falls back to worktree git diff on GitHub HTTP 406 across PR detail, report.html, pending-review, and publish-review', async () => {
    const baseCtx = makeBaseContext(tmpHome, store);
    const fallbackDiff: PullRequestDiff = {
      prId: 'github:acme/big#55',
      baseSha: '1111111',
      headSha: '2222222',
      rawDiff: [
        'diff --git a/src/app.ts b/src/app.ts',
        '--- a/src/app.ts',
        '+++ b/src/app.ts',
        '@@ -1,1 +1,2 @@',
        ' export const a = 1;',
        '+export const b = 2;',
      ].join('\n'),
      files: [
        {
          path: 'src/app.ts',
          status: 'modified',
          additions: 1,
          deletions: 0,
          patch: [
            'diff --git a/src/app.ts b/src/app.ts',
            '--- a/src/app.ts',
            '+++ b/src/app.ts',
            '@@ -1,1 +1,2 @@',
            ' export const a = 1;',
            '+export const b = 2;',
          ].join('\n'),
          isBinary: false,
        },
      ],
    };

    let diffError: Error = new Error(
      'GitHub REST HTTP 406 for /repos/acme/big/pulls/55: {"message":"Sorry, the diff exceeded the maximum number of lines (20000).","errors":[{"code":"too_large"}]}',
    );
    const getPrDiffFromWorktree = vi.fn(async () => fallbackDiff);
    const savePendingReview = vi.fn(async () => ({
      reviewId: 'rev-pending',
      state: 'PENDING',
      commentCount: 1,
      resolvedThreadCount: 0,
    }));
    const publishReview = vi.fn(async () => ({
      reviewId: 'rev-pub',
      state: 'COMMENTED',
      commentCount: 1,
      resolvedThreadCount: 0,
    }));

    const ctx = makeBaseContext(tmpHome, store, {
      forge: {
        ...baseCtx.forge,
        async getPullRequestDiff() {
          throw diffError;
        },
        savePendingReview,
        publishReview,
      },
      worktrees: {
        ...baseCtx.worktrees,
        getPrDiffFromWorktree,
      } as unknown as WorktreeManager,
    });

    store.createDraft({
      prId: 'github:acme/big#55',
      file: 'src/app.ts',
      line: 2,
      side: 'RIGHT',
      severity: 'nit',
      body: 'nit: check export',
      source: 'ai',
      enabled: true,
    });

    // 1. GET /api/prs/:owner/:repo/:number
    const detailRes = makeRes();
    await handlePrRoutes(ctx, 'GET', '/api/prs/acme/big/55', makeReq(), detailRes.res);
    expect(detailRes.status).toBe(200);
    expect((detailRes.body as { diff: PullRequestDiff }).diff.files[0]?.path).toBe('src/app.ts');

    // 2. GET /api/prs/:owner/:repo/:number/report.html
    const reportRes = makeRes();
    await handlePrRoutes(ctx, 'GET', '/api/prs/acme/big/55/report.html', makeReq(), reportRes.res);
    expect(reportRes.status).toBe(200);
    expect(String(reportRes.body)).toContain('src/app.ts');

    // 3. POST /api/prs/:owner/:repo/:number/pending-review
    const pendingRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/big/55/pending-review',
      makeReq({ body: 'Pending body' }),
      pendingRes.res,
    );
    expect(pendingRes.status).toBe(200);
    expect(savePendingReview).toHaveBeenCalledTimes(1);

    // 4. POST /api/prs/:owner/:repo/:number/publish-review
    const publishRes = makeRes();
    await handlePrRoutes(
      ctx,
      'POST',
      '/api/prs/acme/big/55/publish-review',
      makeReq({ action: 'COMMENT', body: 'Publish body' }),
      publishRes.res,
    );
    expect(publishRes.status).toBe(200);
    expect(publishReview).toHaveBeenCalledTimes(1);
    expect(getPrDiffFromWorktree).toHaveBeenCalledTimes(4);

    // Non-406 error must propagate without invoking worktree fallback
    getPrDiffFromWorktree.mockClear();
    diffError = new Error('GitHub REST HTTP 404 for /repos/acme/big/pulls/55: Not Found');
    await expect(
      handlePrRoutes(ctx, 'GET', '/api/prs/acme/big/55', makeReq(), makeRes().res),
    ).rejects.toThrow(/HTTP 404/);
    expect(getPrDiffFromWorktree).not.toHaveBeenCalled();
  });
});
