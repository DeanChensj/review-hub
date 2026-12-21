import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LocalWorkspaceTarget, PullRequestDiff, ReviewHubConfig, StreamEvent } from '@review-hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import type { DeltaVerifier } from '../core/delta.js';
import type { ReviewRunner } from '../core/review-runner.js';
import type { WorktreeManager } from '../core/worktree.js';
import type { ForgeProvider } from '../forge/provider.js';
import { HarnessRegistry } from '../harness/driver.js';
import type { LocalGitSource } from '../local/git.js';
import { ReviewHubStore } from '../store/db.js';
import { ActiveJob, decodeRouteParam, RouteContext, runTrackedJob } from './context.js';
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
});
