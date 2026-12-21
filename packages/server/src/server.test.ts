import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerPendingReviewInfo } from '@review-hub/shared';
import { WorktreeManager } from './core/worktree.js';
import {
  ForgeProvider,
  ListReviewRequestsOptions,
  PendingReviewExistsError,
} from './forge/provider.js';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from './harness/driver.js';
import { ReviewHubServer } from './server.js';
import { ReviewHubStore } from './store/db.js';

const execFile = promisify(nodeExecFile);

describe('ReviewHubServer', () => {
  let tmpRoot: string;
  let staticDir: string;
  let localRepo: string;
  let headSha: string;
  let store: ReviewHubStore;
  let server: ReviewHubServer;
  let baseUrl: string;
  let token: string;
  let pendingSavedCount = 0;
  let lastPendingInput: { body?: string; threads: Array<{ path: string; line: number }> } | null = null;
  let publishedCalls = 0;
  let lastPublishInput: { body: string; threads: Array<{ path: string; line: number }> } | null = null;
  let inboxCallOpts: ListReviewRequestsOptions[] = [];
  let modelFetchCalls = 0;
  let recordedModelsByHarness: Record<string, string | undefined> = {};
  let recordedPromptByHarness: Record<string, string | undefined> = {};
  let prReviewStateOverride: 'NONE' | 'CHANGES_REQUESTED' | null = null;
  let prViewerReviewedShaOverride: string | undefined;
  let prViewerPendingReviewOverride: ViewerPendingReviewInfo | undefined;
  let throwPendingRaceError: ViewerPendingReviewInfo | null = null;
  let lastReplaceExistingPending: boolean | undefined;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-srv-'));
    staticDir = path.join(tmpRoot, 'web-dist');
    await fs.mkdir(staticDir, { recursive: true });
    await fs.writeFile(
      path.join(staticDir, 'index.html'),
      '<!doctype html><html><head><title>Test</title></head><body><div id="root"></div></body></html>',
    );

    localRepo = path.join(tmpRoot, 'repo');
    await fs.mkdir(localRepo, { recursive: true });
    await execFile('git', ['init', '-b', 'main', localRepo]);
    await execFile('git', ['-C', localRepo, 'config', 'user.email', 't@example.com']);
    await execFile('git', ['-C', localRepo, 'config', 'user.name', 'Tester']);
    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 1;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'init']);
    headSha = (
      await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])
    ).stdout.trim();

    store = new ReviewHubStore(':memory:');
    pendingSavedCount = 0;
    lastPendingInput = null;
    publishedCalls = 0;
    lastPublishInput = null;
    inboxCallOpts = [];
    modelFetchCalls = 0;
    recordedModelsByHarness = {};
    recordedPromptByHarness = {};
    prReviewStateOverride = null;
    prViewerReviewedShaOverride = undefined;
    prViewerPendingReviewOverride = undefined;
    throwPendingRaceError = null;
    lastReplaceExistingPending = undefined;

    const mockForge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
      },
      async listReviewRequests(opts) {
        inboxCallOpts.push(opts ?? {});
        return [
          {
            id: 'github:acme/app#7',
            forge: 'github',
            owner: 'acme',
            repo: 'app',
            number: 7,
            title: 'Test PR #7',
            url: 'https://github.com/acme/app/pull/7',
            state: 'OPEN',
            isDraft: false,
            author: { login: 'alice' },
            baseRef: 'main',
            headRef: 'feat/test',
            baseSha: headSha,
            headSha,
            additions: 1,
            deletions: 0,
            changedFiles: 1,
            ciStatus: 'SUCCESS',
            reviewState: 'NONE',
            createdAt: '2026-12-17T00:00:00Z',
            updatedAt: '2026-12-17T00:00:00Z',
            labels: [],
          },
        ];
      },
      async getPullRequest(owner, repo, number) {
        return {
          id: `github:${owner}/${repo}#${number}`,
          forge: 'github',
          owner,
          repo,
          number,
          title: 'Test PR #7',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/test',
          baseSha: headSha,
          headSha,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: prReviewStateOverride ?? 'NONE',
          ...(prViewerReviewedShaOverride
            ? { viewerReviewedSha: prViewerReviewedShaOverride }
            : {}),
          ...(prViewerPendingReviewOverride
            ? { viewerPendingReview: prViewerPendingReviewOverride }
            : {}),
          createdAt: '2026-12-17T00:00:00Z',
          updatedAt: '2026-12-17T00:00:00Z',
          labels: [],
          body: 'PR body',
          nodeId: 'PR_7',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-export const a = 0;\n+export const a = 1;',
          files: [
            {
              path: 'a.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              isBinary: false,
              patch:
                'diff --git a/a.ts b/a.ts\n@@ -1,1 +1,1 @@\n-export const a = 0;\n+export const a = 1;',
            },
          ],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        return {
          prId: `github:${owner}/${repo}#7`,
          baseSha: base,
          headSha: head,
          rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;',
          files: [
            {
              path: 'a.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              isBinary: false,
              patch:
                'diff --git a/a.ts b/a.ts\n@@ -1,1 +1,1 @@\n-export const a = 1;\n+export const a = 2;',
            },
          ],
        };
      },
      async listReviewThreads() {
        return [];
      },
      async savePendingReview(input) {
        if (throwPendingRaceError && !input.replaceExistingPending) {
          throw new PendingReviewExistsError(throwPendingRaceError);
        }
        pendingSavedCount = input.threads.length;
        lastPendingInput = { body: input.body, threads: input.threads };
        lastReplaceExistingPending = input.replaceExistingPending;
        return {
          reviewId: 'REV_PENDING_1',
          state: 'PENDING',
          publishedCommentCount: input.threads.length,
          resolvedThreadCount: 0,
        };
      },
      async publishReview(input) {
        if (throwPendingRaceError && !input.replaceExistingPending) {
          throw new PendingReviewExistsError(throwPendingRaceError);
        }
        publishedCalls += 1;
        lastPublishInput = { body: input.body, threads: input.threads };
        lastReplaceExistingPending = input.replaceExistingPending;
        return {
          reviewId: 'REV_PUB_1',
          state: input.action,
          publishedCommentCount: input.threads.length,
          resolvedThreadCount: input.resolveThreadIds?.length ?? 0,
        };
      },
      async resolveReviewThread() {},
      parsePrUrl() {
        return { owner: 'acme', repo: 'app', number: 7, host: 'github.com' };
      },
    };

    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async listModels() {
        modelFetchCalls += 1;
        return [
          { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
          { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
        ];
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        recordedModelsByHarness.agy = opts.model;
        recordedPromptByHarness.agy = opts.prompt;
        yield { type: 'session_id', sessionId: 'ext-srv-1' };
        yield {
          type: 'text_delta',
          delta:
            'Walkthrough.\n```json:review_action_plan\n{"verdict":"LGTM with Nits","risk":"Low","summary":"Looks good.","draft_comments":[{"file":"a.ts","line":1,"side":"RIGHT","severity":"nit","message":"nit: document export"}]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-srv-1' };
        if (opts.prompt.includes('Delta Verify Fixes')) {
          yield {
            type: 'text_delta',
            delta:
              'Delta verification answer.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Fixes verified.","draft_comments":[],"resolve_thread_ids":["TH_1"]}\n```',
          };
        } else {
          yield {
            type: 'text_delta',
            delta:
              'Follow-up answer.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Verified clean.","draft_comments":[]}\n```',
          };
        }
        yield { type: 'done', fullText: '' };
      },
    };

    const mockCodexDriver: HarnessDriver = {
      id: 'codex',
      label: 'Mock Codex',
      kind: 'codex',
      async detect() {
        return { available: true, version: '0.1.0' };
      },
      async listModels() {
        return [{ id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' }];
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        recordedModelsByHarness.codex = opts.model;
        yield { type: 'session_id', sessionId: 'ext-codex-1' };
        yield {
          type: 'text_delta',
          delta:
            'Codex walkthrough.\n```json:review_action_plan\n{"verdict":"Needs Work","risk":"Medium","summary":"Risk noted.","draft_comments":[{"file":"a.ts","line":1,"side":"RIGHT","severity":"blocking","message":"Blocking issue found."}]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);
    harnesses.register(mockCodexDriver);

    server = new ReviewHubServer({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: true,
      },
      configHomeDir: path.join(tmpRoot, 'rh-home'),
      userHomeDir: path.join(tmpRoot, 'user-home'),
      port: 0,
      token: 'test-session-token-1234',
      staticDir,
    });

    const info = await server.start();
    baseUrl = info.url;
    token = info.token;
  });

  afterEach(async () => {
    await server.close();
    store.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('enforces Bearer auth, Origin, and Sec-Fetch-Site guardrails and injects token into HTML', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('cache-control')).toBe('no-store');
    const html = await htmlRes.text();
    expect(html).toContain(`<meta name="review-hub-token" content="${token}" />`);

    const unauth = await fetch(`${baseUrl}/api/health`);
    expect(unauth.status).toBe(401);

    const badOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://evil.example',
      },
    });
    expect(badOrigin.status).toBe(403);

    const badFetchSite = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(badFetchSite.status).toBe(403);

    const okRes = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: baseUrl,
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(okRes.status).toBe(200);
    const health = (await okRes.json()) as {
      ok: boolean;
      version?: string;
      auth: { username: string };
    };
    expect(health.ok).toBe(true);
    expect(typeof health.version).toBe('string');
    expect(health.version?.length).toBeGreaterThan(0);
    expect(health.auth.username).toBe('tester');
    expect(health).not.toHaveProperty('precisionStats');

    const malformedUrl = await fetch(`${baseUrl}/%E0%A4%A`);
    expect(malformedUrl.status).toBe(400);

    const badBatch = await fetch(`${baseUrl}/api/inbox/batch-review`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prs: [{ owner: '../evil', repo: 'app', number: 1 }],
      }),
    });
    expect(badBatch.status).toBe(400);

    const badPrRoute = await fetch(`${baseUrl}/api/prs/..%2Fbad/app/7`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    expect(badPrRoute.status).toBe(400);
  });

  it('supports inbox, starring, drafts CRUD, SSE live review, follow-up, and GitHub pending/publish', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const inboxRes = await fetch(`${baseUrl}/api/inbox`, { headers: authHeaders });
    expect(inboxRes.status).toBe(200);
    const inboxData = (await inboxRes.json()) as { prs: Array<{ id: string }> };
    expect(inboxData.prs[0]?.id).toBe('github:acme/app#7');

    // Star PR
    const starRes = await fetch(`${baseUrl}/api/prs/acme/app/7/star`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ starred: true }),
    });
    expect(starRes.status).toBe(200);

    // Connect SSE stream and trigger AI review
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);

    const reviewRes = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(reviewRes.status).toBe(202);

    // Read SSE until session_completed arrives
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let completedSessionId = '';
    while (!completedSessionId) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      if (sseBuf.includes('"session_completed"')) {
        const match = /"sessionId":"([^"]+)"/.exec(sseBuf);
        if (match?.[1]) {
          completedSessionId = match[1];
        }
      }
    }
    sseController.abort();
    expect(completedSessionId).toBeTruthy();

    // Create a human draft, save pending review, then publish
    const createDraftRes = await fetch(`${baseUrl}/api/prs/acme/app/7/drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        file: 'a.ts',
        line: 1,
        side: 'RIGHT',
        severity: 'blocking',
        body: 'Human comment',
      }),
    });
    expect(createDraftRes.status).toBe(201);

    const pendingRes = await fetch(`${baseUrl}/api/prs/acme/app/7/pending-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ body: 'WIP pending' }),
    });
    expect(pendingRes.status).toBe(200);
    expect(pendingSavedCount).toBe(2);

    const publishRes = await fetch(`${baseUrl}/api/prs/acme/app/7/publish-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'COMMENT',
        body: 'Final review body',
        resolveThreadIds: [],
      }),
    });
    expect(publishRes.status).toBe(200);
    expect(publishedCalls).toBe(1);

    const statsRes = await fetch(`${baseUrl}/api/stats/precision`, {
      headers: authHeaders,
    });
    const statsJson = (await statsRes.json()) as {
      stats: Array<{ harnessId: string; keptVerbatim: number }>;
    };
    expect(statsJson.stats[0]).toMatchObject({
      harnessId: 'agy',
      keptVerbatim: 1,
    });

    // PR bundle includes worktreePath
    const bundleRes = await fetch(`${baseUrl}/api/prs/acme/app/7`, {
      headers: authHeaders,
    });
    expect(bundleRes.status).toBe(200);
    const bundleData = (await bundleRes.json()) as { worktreePath?: string };
    expect(bundleData.worktreePath).toMatch(/acme--app[\\/]+pr-7$/);

    // Follow-up endpoint rejects mismatched harnessId (thread-locked)
    const mismatchRes = await fetch(
      `${baseUrl}/api/sessions/${completedSessionId}/followup`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ question: 'Switch harness?', harnessId: 'codex' }),
      },
    );
    expect(mismatchRes.status).toBe(409);

    // Follow-up endpoint accepts matching harnessId
    const followRes = await fetch(
      `${baseUrl}/api/sessions/${completedSessionId}/followup`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ question: 'Re-check line 1?', harnessId: 'agy' }),
      },
    );
    expect(followRes.status).toBe(202);

    // Cross-check endpoint
    const ccSseController = new AbortController();
    const ccSseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ccSseController.signal,
    });
    expect(ccSseRes.status).toBe(200);

    const ccRes = await fetch(`${baseUrl}/api/prs/acme/app/7/crosscheck`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessIds: ['agy', 'codex'] }),
    });
    expect(ccRes.status).toBe(202);

    const ccReader = ccSseRes.body!.getReader();
    let ccBuf = '';
    while (!ccBuf.includes('"crosscheck_completed"')) {
      const { value, done } = await ccReader.read();
      if (done) break;
      ccBuf += decoder.decode(value, { stream: true });
    }
    ccSseController.abort();
    expect(ccBuf).toContain('"crosscheck_completed"');
  });

  it('supports Delta Verify Fixes status and incremental verification endpoint', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Run initial review at sha1
    const sse1Controller = new AbortController();
    const sse1Res = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sse1Controller.signal,
    });
    const r1 = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(r1.status).toBe(202);

    const reader1 = sse1Res.body!.getReader();
    const decoder = new TextDecoder();
    let buf1 = '';
    while (!buf1.includes('"session_completed"')) {
      const { value, done } = await reader1.read();
      if (done) break;
      buf1 += decoder.decode(value, { stream: true });
    }
    sse1Controller.abort();

    const firstSha = headSha;

    // Head unchanged -> deltaInfo.available = false and POST /verify-fixes returns 400
    const bundle1 = (await (
      await fetch(`${baseUrl}/api/prs/acme/app/7`, { headers: authHeaders })
    ).json()) as {
      deltaInfo?: { available: boolean; lastReviewedSha: string | null; headSha: string };
    };
    expect(bundle1.deltaInfo).toEqual({
      available: false,
      lastReviewedSha: firstSha,
      headSha: firstSha,
    });

    const badVerify = await fetch(`${baseUrl}/api/prs/acme/app/7/verify-fixes`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(badVerify.status).toBe(400);

    // Advance localRepo + headSha to commit #2
    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 2;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'second commit']);
    headSha = (
      await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])
    ).stdout.trim();

    const bundle2 = (await (
      await fetch(`${baseUrl}/api/prs/acme/app/7`, { headers: authHeaders })
    ).json()) as {
      deltaInfo?: { available: boolean; lastReviewedSha: string | null; headSha: string };
    };
    expect(bundle2.deltaInfo).toEqual({
      available: true,
      lastReviewedSha: firstSha,
      headSha,
    });

    const invalidBaseRes = await fetch(`${baseUrl}/api/prs/acme/app/7/verify-fixes`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy', baseSha: '../../evil' }),
    });
    expect(invalidBaseRes.status).toBe(400);

    // Run Delta Verify Fixes -> 202 + session_completed with mode: 'delta'
    const sse2Controller = new AbortController();
    const sse2Res = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sse2Controller.signal,
    });
    const verifyRes = await fetch(`${baseUrl}/api/prs/acme/app/7/verify-fixes`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(verifyRes.status).toBe(202);
    const verifyStartBody = (await verifyRes.json()) as {
      started: boolean;
      jobId: string;
      prId: string;
      fromSha: string;
      headSha: string;
    };
    expect(verifyStartBody).toEqual({
      started: true,
      jobId: expect.any(String),
      prId: 'github:acme/app#7',
      fromSha: firstSha,
      headSha,
    });

    const reader2 = sse2Res.body!.getReader();
    let buf2 = '';
    while (!buf2.includes('"session_completed"')) {
      const { value, done } = await reader2.read();
      if (done) break;
      buf2 += decoder.decode(value, { stream: true });
    }
    sse2Controller.abort();

    const bundle3 = (await (
      await fetch(`${baseUrl}/api/prs/acme/app/7`, { headers: authHeaders })
    ).json()) as {
      sessions: Array<{ id: string; mode: string; headSha: string }>;
      messagesBySession: Record<string, Array<{ role: string; content: string }>>;
      localState: { lastReviewedSha: string | null } | null;
      deltaInfo?: { available: boolean };
      suggestedResolveThreadIds?: string[];
    };
    expect(bundle3.sessions[0]?.mode).toBe('delta');
    expect(bundle3.sessions[0]?.headSha).toBe(headSha);
    expect(bundle3.localState?.lastReviewedSha).toBe(headSha);
    expect(bundle3.deltaInfo?.available).toBe(false);
    expect(bundle3.suggestedResolveThreadIds).toEqual(['TH_1']);
    const priorFull = bundle3.sessions.find((s) => s.mode === 'full');
    expect(priorFull).toBeDefined();
    expect(bundle3.messagesBySession[priorFull!.id]?.length).toBeGreaterThanOrEqual(2);
    expect(bundle3.messagesBySession[bundle3.sessions[0]!.id]?.length).toBeGreaterThanOrEqual(2);

    // Advance headSha again -> suggestedResolveThreadIds resets to [] for the new commit
    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 3;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'third commit']);
    headSha = (
      await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])
    ).stdout.trim();

    const bundle4 = (await (
      await fetch(`${baseUrl}/api/prs/acme/app/7`, { headers: authHeaders })
    ).json()) as {
      deltaInfo?: { available: boolean; lastReviewedSha: string | null; headSha: string };
      suggestedResolveThreadIds?: string[];
    };
    expect(bundle4.deltaInfo?.available).toBe(true);
    expect(bundle4.suggestedResolveThreadIds).toEqual([]);
  });

  it('supports inbox scopes and watchedRepos add/delete persistence', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const badScope = await fetch(`${baseUrl}/api/inbox?scope=bogus`, {
      headers: authHeaders,
    });
    expect(badScope.status).toBe(400);

    const addShort = await fetch(`${baseUrl}/api/inbox/watched-repos`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ref: 'oss/upstream' }),
    });
    expect(addShort.status).toBe(200);
    expect(await addShort.json()).toEqual({
      added: 'oss/upstream',
      watchedRepos: ['oss/upstream'],
    });

    const addDupUrl = await fetch(`${baseUrl}/api/inbox/watched-repos`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ref: 'https://github.com/OSS/upstream' }),
    });
    expect(addDupUrl.status).toBe(200);
    expect(await addDupUrl.json()).toEqual({
      added: 'oss/upstream',
      watchedRepos: ['oss/upstream'],
    });

    const badRepo = await fetch(`${baseUrl}/api/inbox/watched-repos`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ref: 'oss/upstream#12' }),
    });
    expect(badRepo.status).toBe(400);

    const scopedRes = await fetch(`${baseUrl}/api/inbox?scope=my_repos`, {
      headers: authHeaders,
    });
    expect(scopedRes.status).toBe(200);
    const scopedBody = (await scopedRes.json()) as {
      scope: string;
      watchedRepos: string[];
      limit: number;
      truncated: boolean;
    };
    expect(scopedBody.scope).toBe('my_repos');
    expect(scopedBody.watchedRepos).toEqual(['oss/upstream']);
    expect(scopedBody.limit).toBe(30);
    expect(scopedBody.truncated).toBe(false);
    expect(inboxCallOpts.at(-1)).toEqual({
      limit: 30,
      scope: 'my_repos',
      watchedRepos: ['oss/upstream'],
    });

    const cappedRes = await fetch(`${baseUrl}/api/inbox?limit=1`, {
      headers: authHeaders,
    });
    expect(cappedRes.status).toBe(200);
    const cappedBody = (await cappedRes.json()) as {
      limit: number;
      truncated: boolean;
    };
    expect(cappedBody.limit).toBe(1);
    expect(cappedBody.truncated).toBe(true);

    const persisted1 = JSON.parse(
      await fs.readFile(path.join(tmpRoot, 'rh-home', 'config.json'), 'utf8'),
    ) as { watchedRepos: string[] };
    expect(persisted1.watchedRepos).toEqual(['oss/upstream']);

    const delRes = await fetch(
      `${baseUrl}/api/inbox/watched-repos/OSS/upstream`,
      {
        method: 'DELETE',
        headers: authHeaders,
      },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({
      removed: 'OSS/upstream',
      watchedRepos: [],
    });

    const persisted2 = JSON.parse(
      await fs.readFile(path.join(tmpRoot, 'rh-home', 'config.json'), 'utf8'),
    ) as { watchedRepos: string[] };
    expect(persisted2.watchedRepos).toEqual([]);
  });

  it('supports direct PR chat endpoint without prior review', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);

    const chatRes = await fetch(`${baseUrl}/api/prs/acme/app/7/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ question: 'Where is a exported?', harnessId: 'agy' }),
    });
    expect(chatRes.status).toBe(202);
    const chatData = (await chatRes.json()) as {
      started: boolean;
      jobId: string;
      prId: string;
    };
    expect(chatData).toMatchObject({
      started: true,
      prId: 'github:acme/app#7',
    });

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    while (!sseBuf.includes('"session_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
    }
    sseController.abort();
    expect(sseBuf).toContain('"mode":"chat"');

    const chatSessionIdMatch = /"sessionId":"([^"]+)"/.exec(sseBuf);
    expect(chatSessionIdMatch?.[1]).toBeTruthy();
    const chatMessages = store.listSessionMessages(chatSessionIdMatch![1]!);
    expect(chatMessages[0]).toMatchObject({
      role: 'user',
      content: 'Where is a exported?',
    });
  });

  it('serves GET /api/harnesses/:id/models with auth, 404, caching, and ?refresh=1', async () => {
    const unauth = await fetch(`${baseUrl}/api/harnesses/agy/models`);
    expect(unauth.status).toBe(401);

    const authHeaders = { Authorization: `Bearer ${token}` };

    const badId = await fetch(`${baseUrl}/api/harnesses/..%2Fevil/models`, {
      headers: authHeaders,
    });
    expect(badId.status).toBe(400);

    const missing = await fetch(`${baseUrl}/api/harnesses/unknown/models`, {
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);

    const res1 = await fetch(`${baseUrl}/api/harnesses/agy/models`, {
      headers: authHeaders,
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      harnessId: 'agy',
      models: [
        { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
        { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
      ],
    });
    expect(modelFetchCalls).toBe(1);

    // Cached call
    const res2 = await fetch(`${baseUrl}/api/harnesses/agy/models`, {
      headers: authHeaders,
    });
    expect(res2.status).toBe(200);
    expect(modelFetchCalls).toBe(1);

    // Bypass cache with ?refresh=1
    const res3 = await fetch(`${baseUrl}/api/harnesses/agy/models?refresh=1`, {
      headers: authHeaders,
    });
    expect(res3.status).toBe(200);
    expect(modelFetchCalls).toBe(2);
  });

  it('routes per-harness models map on POST /api/prs/:o/:r/:n/crosscheck', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);

    const res = await fetch(`${baseUrl}/api/prs/acme/app/7/crosscheck`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        harnessIds: ['agy', 'codex'],
        models: {
          agy: 'gemini-4-neon-high',
          codex: 'gpt-6.3-astra',
        },
      }),
    });
    expect(res.status).toBe(202);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    while (!sseBuf.includes('"crosscheck_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
    }
    sseController.abort();

    expect(recordedModelsByHarness).toEqual({
      agy: 'gemini-4-neon-high',
      codex: 'gpt-6.3-astra',
    });
  });

  it('supports local self-review lifecycle: add repo, inspect, review, followup, draft, verify-fixes', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Pin the temp git repo created in beforeEach
    const addRes = await fetch(`${baseUrl}/api/local/repos`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ path: localRepo }),
    });
    expect(addRes.status).toBe(200);
    const added = (await addRes.json()) as {
      added: string;
      workspaceId: string;
      localRepos: string[];
      targets: Array<{ workspaceId: string; changedFiles: number; pinned: boolean }>;
    };
    expect(added.workspaceId).toMatch(/^[0-9a-f]{12}$/);
    expect(added.targets.some((t) => t.workspaceId === added.workspaceId)).toBe(false);
    expect(added.localRepos).toContain(added.added);

    // Clean workspaces remain directly inspectable without 404
    const cleanBundleRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}`,
      { headers: authHeaders },
    );
    expect(cleanBundleRes.status).toBe(200);
    const cleanBundle = (await cleanBundleRes.json()) as {
      diff: { files: Array<{ path: string }> };
    };
    expect(cleanBundle.diff.files).toEqual([]);

    // Create a local edit so there is a diff to review
    await fs.writeFile(
      path.join(localRepo, 'a.ts'),
      'export const a = 2;\nexport const b = 3;\n',
    );

    const listRes = await fetch(`${baseUrl}/api/local/targets`, {
      headers: authHeaders,
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      targets: Array<{
        workspaceId: string;
        changedFiles: number;
        id: string;
        snapshotId: string;
        pinned: boolean;
      }>;
    };
    const localTarget = listJson.targets.find((t) => t.workspaceId === added.workspaceId);
    expect(localTarget?.changedFiles).toBe(1);
    expect(localTarget?.snapshotId).toBe('');
    expect(localTarget?.pinned).toBe(true);

    // L3 base ref candidates endpoint
    const refsRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}/refs`,
      { headers: authHeaders },
    );
    expect(refsRes.status).toBe(200);
    const refsJson = (await refsRes.json()) as { refs: string[]; currentBaseRef: string };
    expect(refsJson.currentBaseRef).toBe('main');
    expect(Array.isArray(refsJson.refs)).toBe(true);

    // Inspect local target bundle (L2 full diff + snapshotId)
    const bundleRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}`,
      { headers: authHeaders },
    );
    expect(bundleRes.status).toBe(200);
    const bundle = (await bundleRes.json()) as {
      kind: string;
      capabilities: {
        canPublishToForge: boolean;
        canRefreshDiff: boolean;
        canApprove: boolean;
        defaultPerspective: string;
      };
      diff: { files: Array<{ path: string }> };
    };
    expect(bundle.kind).toBe('local');
    expect(bundle.capabilities).toEqual({
      canPublishToForge: false,
      canResolveThreads: false,
      canRefreshDiff: true,
      canApprove: false,
      defaultPerspective: 'self',
    });
    expect(bundle.diff.files.map((f) => f.path)).toEqual(['a.ts']);

    // Add human draft on local target
    const draftRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}/drafts`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          file: 'a.ts',
          line: 2,
          side: 'RIGHT',
          severity: 'nit',
          body: 'Double check export b',
        }),
      },
    );
    expect(draftRes.status).toBe(201);

    // Invalid base ref returns 400 (not 500) on POST local actions
    const badBaseRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}/review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ harnessId: 'agy', base: 'nonexistent-ref-xyz' }),
      },
    );
    expect(badBaseRes.status).toBe(400);

    // Run local review via SSE
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';

    const reviewRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}/review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ harnessId: 'agy' }),
      },
    );
    expect(reviewRes.status).toBe(202);
    while (!sseBuf.includes('"session_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
    }

    const postReviewBundle = (await (
      await fetch(`${baseUrl}/api/local/targets/${added.workspaceId}`, {
        headers: authHeaders,
      })
    ).json()) as {
      sessions: Array<{ id: string; externalSessionId: string | null }>;
      localState: { lastReviewedSha: string | null } | null;
      deltaInfo: { available: boolean };
    };
    expect(postReviewBundle.sessions.length).toBeGreaterThan(0);
    expect(postReviewBundle.localState?.lastReviewedSha).toBeTruthy();
    expect(postReviewBundle.deltaInfo.available).toBe(false);

    // Follow-up Q&A on local session uses saved workspace_path
    const sessionId = postReviewBundle.sessions[0]!.id;
    sseBuf = '';
    const followUpRes = await fetch(
      `${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/followup`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ question: 'Is b exported properly?' }),
      },
    );
    expect(followUpRes.status).toBe(202);
    while (!sseBuf.includes('"session_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
    }

    // Edit local file to trigger snapshot delta and run verify-fixes
    await fs.writeFile(
      path.join(localRepo, 'a.ts'),
      'export const a = 2;\nexport const b = 42;\n',
    );
    const verifyRes = await fetch(
      `${baseUrl}/api/local/targets/${added.workspaceId}/verify-fixes`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ harnessId: 'agy' }),
      },
    );
    expect(verifyRes.status).toBe(202);
    sseBuf = '';
    while (!sseBuf.includes('"session_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
    }
    sseController.abort();

    // Unpin local repo
    const delRes = await fetch(
      `${baseUrl}/api/local/repos/${added.workspaceId}`,
      { method: 'DELETE', headers: authHeaders },
    );
    expect(delRes.status).toBe(200);
  });

  it('auto-degrades out-of-hunk drafts into review body on pending and publish', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const validDraftRes = await fetch(`${baseUrl}/api/prs/acme/app/7/drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        file: 'a.ts',
        line: 1,
        side: 'RIGHT',
        severity: 'nit',
        body: 'Inline valid comment',
      }),
    });
    expect(validDraftRes.status).toBe(201);

    const oohDraftRes = await fetch(`${baseUrl}/api/prs/acme/app/7/drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        file: 'a.ts',
        line: 99,
        side: 'RIGHT',
        severity: 'blocking',
        body: 'Out of hunk issue',
      }),
    });
    expect(oohDraftRes.status).toBe(201);

    const pendingRes = await fetch(`${baseUrl}/api/prs/acme/app/7/pending-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ body: 'WIP summary' }),
    });
    expect(pendingRes.status).toBe(200);
    const pendingJson = (await pendingRes.json()) as {
      result: { publishedCommentCount: number; degradedCommentCount?: number };
    };
    expect(pendingJson.result).toMatchObject({
      publishedCommentCount: 1,
      degradedCommentCount: 1,
    });
    expect(lastPendingInput?.threads).toHaveLength(1);
    expect(lastPendingInput?.threads[0]?.line).toBe(1);
    expect(lastPendingInput?.body).toContain('WIP summary');
    expect(lastPendingInput?.body).toContain('### Additional Comments (outside diff hunks)');
    expect(lastPendingInput?.body).toContain('`a.ts:99`');
    expect(lastPendingInput?.body).toContain('Out of hunk issue');

    const publishRes = await fetch(`${baseUrl}/api/prs/acme/app/7/publish-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'COMMENT',
        body: 'Final summary',
        resolveThreadIds: [],
      }),
    });
    expect(publishRes.status).toBe(200);
    const publishJson = (await publishRes.json()) as {
      result: { publishedCommentCount: number; degradedCommentCount?: number };
      drafts: Array<{ id: string }>;
    };
    expect(publishJson.result).toMatchObject({
      publishedCommentCount: 1,
      degradedCommentCount: 1,
    });
    expect(publishJson.drafts).toEqual([]);
    expect(lastPublishInput?.threads).toHaveLength(1);
    expect(lastPublishInput?.body).toContain('Final summary');
    expect(lastPublishInput?.body).toContain('Out of hunk issue');
  });

  it('invokes worktree GC on server startup and tears down cleanly on close', async () => {
    const gcManager = new WorktreeManager({ homeDir: path.join(tmpRoot, 'gc-home') });
    const gcSpy = vi
      .spyOn(gcManager, 'gcWorktrees')
      .mockResolvedValue({ removedPaths: [], keptCount: 0 });
    const gcStore = new ReviewHubStore(':memory:');
    const gcServer = new ReviewHubServer({
      forge: {
        name: 'github',
        async checkAuth() {
          return { authenticated: true, username: 't', host: 'github.com' };
        },
        async listReviewRequests() {
          return [];
        },
        async getPullRequest() {
          throw new Error('unused');
        },
        async getPullRequestDiff() {
          throw new Error('unused');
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
      },
      store: gcStore,
      worktrees: gcManager,
      harnesses: new HarnessRegistry(),
      config: {
        linkedRepos: {},
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
      },
      configHomeDir: path.join(tmpRoot, 'gc-home'),
      port: 0,
      staticDir,
      worktreeGcMaxAgeMs: 1000,
      worktreeGcMaxCount: 2,
      worktreeGcIntervalMs: 60_000,
    });

    await gcServer.start();
    await new Promise((r) => setImmediate(r));
    expect(gcSpy).toHaveBeenCalledTimes(1);
    expect(gcSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        maxAgeMs: 1000,
        maxCount: 2,
        protectedPaths: expect.any(Set),
      }),
    );

    await gcServer.close();
    gcStore.close();
  });

  it('exposes activeJobs on GET /api/health and GET /api/jobs behind Bearer auth', async () => {
    const unauth = await fetch(`${baseUrl}/api/jobs`);
    expect(unauth.status).toBe(401);

    const authHeaders = { Authorization: `Bearer ${token}` };
    const jobsRes = await fetch(`${baseUrl}/api/jobs`, { headers: authHeaders });
    expect(jobsRes.status).toBe(200);
    expect(await jobsRes.json()).toEqual({ jobs: [] });

    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: authHeaders,
    });
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { activeJobs?: unknown[] };
    expect(health.activeJobs).toEqual([]);
  });

  it('falls back to viewerReviewedSha for deltaInfo and verify-fixes on externally reviewed PRs', async () => {
    const oldSha = '1111111111111111111111111111111111111111';
    prReviewStateOverride = 'CHANGES_REQUESTED';
    prViewerReviewedShaOverride = oldSha;
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const bundleRes = await fetch(`${baseUrl}/api/prs/acme/app/7`, {
      headers: authHeaders,
    });
    expect(bundleRes.status).toBe(200);
    const bundle = (await bundleRes.json()) as {
      deltaInfo?: { available: boolean; lastReviewedSha: string | null; headSha: string };
    };
    expect(bundle.deltaInfo).toEqual({
      available: true,
      lastReviewedSha: oldSha,
      headSha,
    });

    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);

    const verifyRes = await fetch(`${baseUrl}/api/prs/acme/app/7/verify-fixes`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(verifyRes.status).toBe(202);
    const started = (await verifyRes.json()) as {
      started: boolean;
      fromSha: string;
      headSha: string;
    };
    expect(started.started).toBe(true);
    expect(started.fromSha).toBe(oldSha);
    expect(started.headSha).toBe(headSha);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (!buf.includes('"session_completed"') && !buf.includes('"job_failed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
    sseController.abort();
    expect(buf).toContain('"session_completed"');

    // Ensure runTrackedJob finishes deleting the active job before afterEach cleans tmpRoot
    for (let i = 0; i < 40; i++) {
      const jobsRes = await fetch(`${baseUrl}/api/jobs`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const jobsBody = (await jobsRes.json()) as { jobs: unknown[] };
      if (jobsBody.jobs.length === 0) break;
      await new Promise((r) => setTimeout(r, 25));
    }
  });

  it('rejects overly long pre-review focus strings with 400', async () => {
    const res = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ focus: 'x'.repeat(2001) }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects pending/publish review with 409 HEAD_SHA_MISMATCH on stale expectedHeadSha and 400 on invalid SHA', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    const createDraftRes = await fetch(`${baseUrl}/api/prs/acme/app/7/drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        file: 'a.ts',
        line: 1,
        side: 'RIGHT',
        severity: 'nit',
        body: 'Check value',
      }),
    });
    expect(createDraftRes.status).toBe(201);
    const { draft } = (await createDraftRes.json()) as { draft: { id: string } };

    const invalidShaRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'hi',
          expectedHeadSha: 'not-a-sha!',
        }),
      },
    );
    expect(invalidShaRes.status).toBe(400);

    const staleSha = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    const pendingRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/pending-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          body: 'draft',
          draftIds: [draft.id],
          expectedHeadSha: staleSha,
        }),
      },
    );
    expect(pendingRes.status).toBe(409);
    expect(await pendingRes.json()).toMatchObject({
      code: 'HEAD_SHA_MISMATCH',
      expectedHeadSha: staleSha,
      currentHeadSha: headSha,
    });
    expect(pendingSavedCount).toBe(0);

    const publishRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'publish',
          draftIds: [draft.id],
          expectedHeadSha: staleSha,
        }),
      },
    );
    expect(publishRes.status).toBe(409);
    expect(await publishRes.json()).toMatchObject({
      code: 'HEAD_SHA_MISMATCH',
      expectedHeadSha: staleSha,
      currentHeadSha: headSha,
    });
    expect(publishedCalls).toBe(0);
    expect(store.listDraftsByPr('github:acme/app#7').find((d) => d.id === draft.id)?.status).toBe('active');
  });

  it('requires explicit confirmation (replaceExistingPending) before overwriting an existing GitHub PENDING review', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    prViewerPendingReviewOverride = {
      id: 'REV_EXISTING_PENDING',
      url: 'https://github.com/acme/app/pull/7#pullrequestreview-10',
      commentCount: 2,
      bodyPreview: 'Existing draft',
    };

    const blockedPending = await fetch(
      `${baseUrl}/api/prs/acme/app/7/pending-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          body: 'New draft',
          expectedHeadSha: headSha,
        }),
      },
    );
    expect(blockedPending.status).toBe(409);
    expect(await blockedPending.json()).toMatchObject({
      code: 'PENDING_REVIEW_EXISTS',
      pendingReview: prViewerPendingReviewOverride,
    });
    expect(pendingSavedCount).toBe(0);

    const blockedPublish = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'Publish note',
          expectedHeadSha: headSha,
        }),
      },
    );
    expect(blockedPublish.status).toBe(409);
    expect(await blockedPublish.json()).toMatchObject({
      code: 'PENDING_REVIEW_EXISTS',
      pendingReview: prViewerPendingReviewOverride,
    });
    expect(publishedCalls).toBe(0);

    const allowedPublish = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'Publish note',
          expectedHeadSha: headSha,
          replaceExistingPending: true,
        }),
      },
    );
    expect(allowedPublish.status).toBe(200);
    expect(publishedCalls).toBe(1);
    expect(lastReplaceExistingPending).toBe(true);
  });

  it('converts race-condition PendingReviewExistsError from forge into 409 PENDING_REVIEW_EXISTS', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    // Simulate a draft created on GitHub after getPullRequest returned no viewerPendingReview
    prViewerPendingReviewOverride = undefined;
    throwPendingRaceError = {
      id: 'REV_RACE_PENDING',
      url: 'https://github.com/acme/app/pull/7#pullrequestreview-99',
      commentCount: 1,
      bodyPreview: 'Created concurrently on GitHub',
    };

    const pendingRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/pending-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          body: 'New draft',
          expectedHeadSha: headSha,
        }),
      },
    );
    expect(pendingRes.status).toBe(409);
    expect(await pendingRes.json()).toMatchObject({
      code: 'PENDING_REVIEW_EXISTS',
      pendingReview: throwPendingRaceError,
    });
    expect(pendingSavedCount).toBe(0);

    const publishRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'Publish note',
          expectedHeadSha: headSha,
        }),
      },
    );
    expect(publishRes.status).toBe(409);
    expect(await publishRes.json()).toMatchObject({
      code: 'PENDING_REVIEW_EXISTS',
      pendingReview: throwPendingRaceError,
    });
    expect(publishedCalls).toBe(0);

    const retryPublishRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/publish-review`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'COMMENT',
          body: 'Publish note',
          expectedHeadSha: headSha,
          replaceExistingPending: true,
        }),
      },
    );
    expect(retryPublishRes.status).toBe(200);
    expect(publishedCalls).toBe(1);
    expect(lastReplaceExistingPending).toBe(true);
  });

  it('serves authenticated self-contained HTML report for PRs with XSS escaping', async () => {
    const unauth = await fetch(`${baseUrl}/api/prs/acme/app/7/report.html`);
    expect(unauth.status).toBe(401);

    const authHeaders = { Authorization: `Bearer ${token}` };
    const reportRes = await fetch(
      `${baseUrl}/api/prs/acme/app/7/report.html?download=1&theme=dark`,
      { headers: authHeaders },
    );
    expect(reportRes.status).toBe(200);
    expect(reportRes.headers.get('content-type')).toContain('text/html');
    expect(reportRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(reportRes.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
    expect(reportRes.headers.get('content-disposition')).toContain(
      'attachment; filename="review-acme-app-7-',
    );
    const html = await reportRes.text();
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('acme/app#7');
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });

  it('rejects DNS-rebinding Host headers on static and API routes and sets anti-framing headers on index.html', async () => {
    const http = await import('node:http');
    const port = new URL(baseUrl).port;

    const sendRawHost = (pathName: string, hostHeader: string | undefined) =>
      new Promise<number>((resolve, reject) => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
        };
        if (hostHeader !== undefined) {
          headers.Host = hostHeader;
        }
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: Number(port),
            path: pathName,
            method: 'GET',
            headers,
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on('error', reject);
        req.end();
      });

    expect(await sendRawHost('/api/health', 'evil.example:4317')).toBe(403);
    expect(await sendRawHost('/', 'evil.example:4317')).toBe(403);
    expect(await sendRawHost('/api/health', `localhost:${port}`)).toBe(200);
    expect(await sendRawHost('/api/health', `127.0.0.1:${port}`)).toBe(200);
    expect(await sendRawHost('/api/health', `[::1]:${port}`)).toBe(200);

    const indexRes = await fetch(`${baseUrl}/`);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get('x-frame-options')).toBe('DENY');
    expect(indexRes.headers.get('content-security-policy')).toBe(
      "frame-ancestors 'none'",
    );
  });

  it('aborts shutdownSignal on server.close() and allows bare loopback Host headers on port 80', async () => {
    const internal = server as unknown as {
      routeContext: { shutdownSignal?: AbortSignal };
      boundPort: number;
      assertHostHeader(req: { headers: Record<string, string | undefined> }): void;
    };
    const signal = internal.routeContext.shutdownSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    const prevPort = internal.boundPort;
    internal.boundPort = 80;
    try {
      expect(() => internal.assertHostHeader({ headers: { host: '127.0.0.1' } })).not.toThrow();
      expect(() => internal.assertHostHeader({ headers: { host: 'localhost' } })).not.toThrow();
      expect(() => internal.assertHostHeader({ headers: { host: '[::1]' } })).not.toThrow();
      expect(() => internal.assertHostHeader({ headers: { host: 'evil.example' } })).toThrow();
    } finally {
      internal.boundPort = prevPort;
    }

    await server.close();
    expect(signal?.aborted).toBe(true);
  });

  it('supports listing, configuring, validating, and applying local/repo review skills', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Add a repo skill and commit it so PR worktree contains it
    const skillDir = path.join(localRepo, '.claude/skills/custom-security');
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: custom-security\ndescription: Custom security audit rubric\n---\n# Custom Security Skill\nCheck SSRF and auth tokens.\n',
    );
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add custom security skill']);
    headSha = (
      await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])
    ).stdout.trim();

    // Add a local skill file inside tmpRoot
    const localSkillFile = path.join(tmpRoot, 'my-local-skill.md');
    await fs.writeFile(
      localSkillFile,
      '---\nname: my-local-skill\ndescription: Personal review rubric\n---\n# My Local Skill\n',
    );

    // GET /api/skills returns default auto config
    const listRes = await fetch(`${baseUrl}/api/skills`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      defaultReviewSkill: { mode: string };
      repoReviewSkills: Record<string, unknown>;
      skills: Array<{ source: string; path: string; label: string }>;
    };
    expect(listJson.defaultReviewSkill.mode).toBe('auto');
    expect(listJson.repoReviewSkills).toEqual({});

    // Reject invalid extraSkillDirs and traversal repo skill paths
    const badExtraRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ extraSkillDirs: [path.join(tmpRoot, 'does-not-exist')] }),
    });
    expect(badExtraRes.status).toBe(400);

    const badRepoSkillRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        defaultReviewSkill: { mode: 'skill', source: 'repo', path: '../secret.md' },
      }),
    });
    expect(badRepoSkillRes.status).toBe(400);

    // Persist extraSkillDirs + local default skill
    const saveRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        extraSkillDirs: [localSkillFile],
        defaultReviewSkill: { mode: 'skill', source: 'local', path: localSkillFile },
      }),
    });
    expect(saveRes.status).toBe(200);
    const savedJson = (await saveRes.json()) as {
      defaultReviewSkill: { mode: string; source?: string; path?: string };
      extraSkillDirs: string[];
      skills: Array<{ source: string; path: string; label: string }>;
    };
    expect(savedJson.defaultReviewSkill.mode).toBe('skill');
    expect(savedJson.defaultReviewSkill.source).toBe('local');
    expect(savedJson.extraSkillDirs).toEqual([localSkillFile]);
    expect(savedJson.skills.some((s) => s.source === 'local' && s.label === 'my-local-skill')).toBe(true);

    // Discover PR repo skills via linkedRepo before worktree exists
    const prSkillsRes = await fetch(
      `${baseUrl}/api/skills?owner=acme&repo=app&number=7`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(prSkillsRes.status).toBe(200);
    const prSkillsJson = (await prSkillsRes.json()) as {
      skills: Array<{ source: string; path: string; label: string }>;
    };
    expect(
      prSkillsJson.skills.some(
        (s) => s.source === 'repo' && s.path === '.claude/skills/custom-security/SKILL.md',
      ),
    ).toBe(true);
    expect(prSkillsJson.skills.some((s) => s.source === 'local' && s.label === 'my-local-skill')).toBe(true);

    // Discover local workspace repo skills
    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 2;\n');
    const addLocalRes = await fetch(`${baseUrl}/api/local/repos`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ path: localRepo }),
    });
    expect(addLocalRes.status).toBe(200);
    const addLocalJson = (await addLocalRes.json()) as { workspaceId: string };
    const wsSkillsRes = await fetch(
      `${baseUrl}/api/skills?workspaceId=${addLocalJson.workspaceId}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(wsSkillsRes.status).toBe(200);
    const wsSkillsJson = (await wsSkillsRes.json()) as {
      skills: Array<{ source: string; path: string; label: string }>;
    };
    expect(wsSkillsJson.skills.some((s) => s.source === 'repo' && s.path === '.claude/skills/custom-security/SKILL.md')).toBe(true);
    expect(wsSkillsJson.skills.some((s) => s.source === 'local' && s.label === 'my-local-skill')).toBe(true);

    // Invalid workspaceId returns 400
    const badWsSkillsRes = await fetch(
      `${baseUrl}/api/skills?workspaceId=invalid!`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(badWsSkillsRes.status).toBe(400);

    // Trigger PR review with explicit repo skill & reject invalid traversal path
    const badTrigger = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        harnessId: 'agy',
        reviewSkill: { mode: 'skill', source: 'repo', path: '../escape.md' },
      }),
    });
    expect(badTrigger.status).toBe(400);

    const triggerRes = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        harnessId: 'agy',
        reviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: '.claude/skills/custom-security/SKILL.md',
        },
      }),
    });
    expect(triggerRes.status).toBe(202);

    // Wait briefly for the mock review session to complete
    let completedSession: ReturnType<ReviewHubStore['listSessionsByPr']>[number] | undefined;
    for (let i = 0; i < 40; i++) {
      const sessions = store.listSessionsByPr('github:acme/app#7');
      if (sessions[0]?.status === 'completed') {
        completedSession = sessions[0];
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(completedSession).toBeDefined();
    expect(recordedPromptByHarness.agy).toContain('Check SSRF and auth tokens.');
    expect(recordedPromptByHarness.agy).not.toContain(
      '## Default Review Rubric (Karpathy Principles & Evidence Gate)',
    );
    expect(completedSession?.contextSources).toContainEqual(
      expect.objectContaining({
        path: '.claude/skills/custom-security/SKILL.md',
        source: 'repo',
        kind: 'skill',
        reason: 'selected review skill',
      }),
    );

    // Ad-hoc chat still succeeds when defaultReviewSkill points to a missing repo file
    const missingDefaultRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        defaultReviewSkill: { mode: 'skill', source: 'repo', path: 'missing-review.md' },
      }),
    });
    expect(missingDefaultRes.status).toBe(200);
    const chatRes = await fetch(`${baseUrl}/api/prs/acme/app/7/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ question: 'Quick check?', harnessId: 'agy' }),
    });
    expect(chatRes.status).toBe(202);
    let chatDone = false;
    for (let i = 0; i < 40; i++) {
      const sessions = store.listSessionsByPr('github:acme/app#7');
      if (sessions.some((s) => s.mode === 'chat' && s.status === 'completed')) {
        chatDone = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(chatDone).toBe(true);

    // Reject invalid repoKey and traversal repo skill path for repoReviewSkill
    const badRepoKeyRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        repoReviewSkill: { repoKey: '../bad/repo', skill: { mode: 'builtin' } },
      }),
    });
    expect(badRepoKeyRes.status).toBe(400);

    const badRepoOverridePathRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        repoReviewSkill: {
          repoKey: 'acme/app',
          skill: { mode: 'skill', source: 'repo', path: '../secret.md' },
        },
      }),
    });
    expect(badRepoOverridePathRes.status).toBe(400);

    // Persist per-repo review skill for PR repo (mixed case) and local workspace
    const setPrRepoSkillRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        defaultReviewSkill: { mode: 'builtin' },
        repoReviewSkill: {
          repoKey: 'Acme/App',
          skill: {
            mode: 'skill',
            source: 'repo',
            path: '.claude/skills/custom-security/SKILL.md',
          },
        },
      }),
    });
    expect(setPrRepoSkillRes.status).toBe(200);
    const setPrRepoJson = (await setPrRepoSkillRes.json()) as {
      repoReviewSkills: Record<string, unknown>;
    };
    expect(setPrRepoJson.repoReviewSkills).toEqual({
      'acme/app': {
        mode: 'skill',
        source: 'repo',
        path: '.claude/skills/custom-security/SKILL.md',
      },
    });

    const localRepoKey = `local:${addLocalJson.workspaceId.toUpperCase()}`;
    const setLocalRepoSkillRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        repoReviewSkill: {
          repoKey: localRepoKey,
          skill: { mode: 'skill', source: 'local', path: localSkillFile },
        },
      }),
    });
    expect(setLocalRepoSkillRes.status).toBe(200);
    const setLocalRepoJson = (await setLocalRepoSkillRes.json()) as {
      repoReviewSkills: Record<string, unknown>;
    };
    expect(setLocalRepoJson.repoReviewSkills[`local:${addLocalJson.workspaceId}`]).toEqual({
      mode: 'skill',
      source: 'local',
      path: expect.stringContaining('my-local-skill.md'),
    });

    // Trigger PR review WITHOUT reviewSkill -> automatically applies repoReviewSkills['acme/app'] over defaultReviewSkill
    const existingBeforeRepoDefault = new Set(
      store.listSessionsByPr('github:acme/app#7').map((s) => s.id),
    );
    recordedPromptByHarness.agy = '';
    const autoRepoTriggerRes = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(autoRepoTriggerRes.status).toBe(202);
    let repoDefaultSession: ReturnType<ReviewHubStore['listSessionsByPr']>[number] | undefined;
    for (let i = 0; i < 40; i++) {
      const sessions = store.listSessionsByPr('github:acme/app#7');
      const created = sessions.find(
        (s) => !existingBeforeRepoDefault.has(s.id) && s.status === 'completed',
      );
      if (created) {
        repoDefaultSession = created;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(repoDefaultSession).toBeDefined();
    expect(recordedPromptByHarness.agy).toContain('Check SSRF and auth tokens.');

    // Explicit reviewSkill in request body still overrides repoReviewSkills
    const existingBeforeExplicit = new Set(
      store.listSessionsByPr('github:acme/app#7').map((s) => s.id),
    );
    recordedPromptByHarness.agy = '';
    const explicitTriggerRes = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        harnessId: 'agy',
        reviewSkill: { mode: 'builtin' },
      }),
    });
    expect(explicitTriggerRes.status).toBe(202);
    let explicitSession: ReturnType<ReviewHubStore['listSessionsByPr']>[number] | undefined;
    for (let i = 0; i < 40; i++) {
      const sessions = store.listSessionsByPr('github:acme/app#7');
      const created = sessions.find(
        (s) => !existingBeforeExplicit.has(s.id) && s.status === 'completed',
      );
      if (created) {
        explicitSession = created;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(explicitSession).toBeDefined();
    expect(recordedPromptByHarness.agy).not.toContain('Check SSRF and auth tokens.');
    expect(recordedPromptByHarness.agy).toContain(
      '## Default Review Rubric (Karpathy Principles & Evidence Gate)',
    );

    // Clear repoReviewSkill with skill: null -> falls back to defaultReviewSkill (builtin)
    const clearPrRepoSkillRes = await fetch(`${baseUrl}/api/skills`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        repoReviewSkill: { repoKey: 'acme/app', skill: null },
      }),
    });
    expect(clearPrRepoSkillRes.status).toBe(200);
    const clearPrRepoJson = (await clearPrRepoSkillRes.json()) as {
      repoReviewSkills: Record<string, unknown>;
    };
    expect(clearPrRepoJson.repoReviewSkills['acme/app']).toBeUndefined();

    const existingBeforeFallback = new Set(
      store.listSessionsByPr('github:acme/app#7').map((s) => s.id),
    );
    recordedPromptByHarness.agy = '';
    const fallbackTriggerRes = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'agy' }),
    });
    expect(fallbackTriggerRes.status).toBe(202);
    let fallbackSession: ReturnType<ReviewHubStore['listSessionsByPr']>[number] | undefined;
    for (let i = 0; i < 40; i++) {
      const sessions = store.listSessionsByPr('github:acme/app#7');
      const created = sessions.find(
        (s) => !existingBeforeFallback.has(s.id) && s.status === 'completed',
      );
      if (created) {
        fallbackSession = created;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(fallbackSession).toBeDefined();
    expect(recordedPromptByHarness.agy).not.toContain('Check SSRF and auth tokens.');
    expect(recordedPromptByHarness.agy).toContain(
      '## Default Review Rubric (Karpathy Principles & Evidence Gate)',
    );
  });

  it('updates and clears defaultHarness/defaultModels via PATCH /api/config/defaults and applies precedence on reviews', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const badHarness = await fetch(`${baseUrl}/api/config/defaults`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ defaultHarness: 'nonexistent' }),
    });
    expect(badHarness.status).toBe(400);

    const badModelKey = await fetch(`${baseUrl}/api/config/defaults`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ defaultModels: { nonexistent: 'm1' } }),
    });
    expect(badModelKey.status).toBe(400);

    const patchRes = await fetch(`${baseUrl}/api/config/defaults`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        defaultHarness: 'codex',
        defaultModels: { codex: 'o4-mini', agy: 'gemini-pro' },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      config: { defaultHarness?: string; defaultModels?: Record<string, string> };
    };
    expect(patched.config.defaultHarness).toBe('codex');
    expect(patched.config.defaultModels).toEqual({
      codex: 'o4-mini',
      agy: 'gemini-pro',
    });

    // Omitting model uses config.defaultModels.codex
    const r1 = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'codex' }),
    });
    expect(r1.status).toBe(202);
    const started1 = (await r1.json()) as { jobId: string };
    const jobsRes = await fetch(`${baseUrl}/api/jobs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const jobsBody = (await jobsRes.json()) as {
      jobs: Array<{ jobId: string; harnessId?: string; model?: string }>;
    };
    const activeJob = jobsBody.jobs.find((j) => j.jobId === started1.jobId);
    expect(activeJob?.harnessId).toBe('codex');
    expect(activeJob?.model).toBe('o4-mini');

    await vi.waitFor(() => {
      expect(recordedModelsByHarness.codex).toBe('o4-mini');
    });

    // Passing model: "" explicitly overrides config default to CLI default
    await vi.waitFor(async () => {
      const jr = await fetch(`${baseUrl}/api/jobs`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const jb = (await jr.json()) as { jobs: Array<{ jobId: string }> };
      expect(jb.jobs).toHaveLength(0);
    });
    const r2 = await fetch(`${baseUrl}/api/prs/acme/app/7/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessId: 'codex', model: '' }),
    });
    expect(r2.status).toBe(202);
    await vi.waitFor(() => {
      expect(recordedModelsByHarness.codex).toBeUndefined();
    });

    // Clearing defaultModels entry with null removes the key
    const clearRes = await fetch(`${baseUrl}/api/config/defaults`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ defaultModels: { agy: null } }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as {
      config: { defaultModels?: Record<string, string> };
    };
    expect(cleared.config.defaultModels).toEqual({ codex: 'o4-mini' });
  });

  it('does not mark active running sessions failed when a second server hits EADDRINUSE', async () => {
    const active = store.createSession({
      prId: 'github:acme/app#77',
      headSha,
      harnessId: 'agy',
      mode: 'full',
      status: 'running',
    });

    const duplicate = new ReviewHubServer({
      forge: {
        name: 'github',
        async checkAuth() {
          return { authenticated: true, username: 'reviewer1', host: 'github.com' };
        },
        async listReviewRequests() {
          return [];
        },
        async getPullRequest() {
          throw new Error('unused');
        },
        async getPullRequestDiff() {
          throw new Error('unused');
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
        async resolveReviewThread() {
          throw new Error('unused');
        },
        parsePrUrl() {
          return null;
        },
      },
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'dup-home') }),
      harnesses: new HarnessRegistry(),
      config: {
        linkedRepos: {},
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
      },
      port: server.port,
      worktreeGcIntervalMs: 0,
    });

    await expect(duplicate.start()).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(store.getSession(active.id)?.status).toBe('running');
  });

  it('uses listReviewRequestsPage for accurate truncated, accepts limit up to 250, and validates watchedRepos via verifyRepository', async () => {
    let nextHasMore = false;
    const seenLimits: number[] = [];
    const verifyCalls: string[] = [];

    const pagedServer = new ReviewHubServer({
      forge: {
        name: 'github',
        async checkAuth() {
          return { authenticated: true, username: 'tester', host: 'github.com' };
        },
        async listReviewRequests() {
          throw new Error('should prefer listReviewRequestsPage');
        },
        async listReviewRequestsPage(opts) {
          seenLimits.push(opts?.limit ?? -1);
          return {
            prs: [
              {
                id: 'github:acme/app#7',
                forge: 'github',
                owner: 'acme',
                repo: 'app',
                number: 7,
                title: 'Test PR #7',
                url: 'https://github.com/acme/app/pull/7',
                state: 'OPEN',
                isDraft: false,
                author: { login: 'alice' },
                baseRef: 'main',
                headRef: 'feat/test',
                baseSha: headSha,
                headSha,
                additions: 1,
                deletions: 0,
                changedFiles: 1,
                ciStatus: 'SUCCESS',
                reviewState: 'NONE',
                createdAt: '2026-12-17T00:00:00Z',
                updatedAt: '2026-12-17T00:00:00Z',
                labels: [],
              },
            ],
            hasMore: nextHasMore,
          };
        },
        async verifyRepository(owner, repo) {
          verifyCalls.push(`${owner}/${repo}`);
          if (repo === 'nonexistent') {
            return { exists: false, reason: 'Repository acme/nonexistent not found.' };
          }
          return { exists: true, canonicalSlug: 'Acme/Real-Repo' };
        },
        async getPullRequest() {
          throw new Error('unused');
        },
        async getPullRequestDiff() {
          throw new Error('unused');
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
      },
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'paged-home') }),
      harnesses: new HarnessRegistry(),
      config: {
        linkedRepos: {},
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
      },
      configHomeDir: path.join(tmpRoot, 'paged-home'),
      port: 0,
      worktreeGcIntervalMs: 0,
    });

    try {
      const info = await pagedServer.start();
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        'Content-Type': 'application/json',
      };

      const exactRes = await fetch(`${info.url}/api/inbox?limit=1`, {
        headers: authHeaders,
      });
      expect(exactRes.status).toBe(200);
      expect(await exactRes.json()).toMatchObject({
        limit: 1,
        truncated: false,
      });

      nextHasMore = true;
      const capRes = await fetch(`${info.url}/api/inbox?limit=300`, {
        headers: authHeaders,
      });
      expect(capRes.status).toBe(200);
      expect(await capRes.json()).toMatchObject({
        limit: 250,
        truncated: true,
      });
      expect(seenLimits).toEqual([1, 250]);

      // Non-existent repo -> 404 without mutating config
      const missingRes = await fetch(`${info.url}/api/inbox/watched-repos`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ref: 'acme/nonexistent' }),
      });
      expect(missingRes.status).toBe(404);
      expect(await missingRes.json()).toEqual({
        error: 'Repository acme/nonexistent not found.',
      });

      // Existing repo -> persists canonicalSlug
      const okRes = await fetch(`${info.url}/api/inbox/watched-repos`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ref: 'acme/real-repo' }),
      });
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({
        added: 'Acme/Real-Repo',
        watchedRepos: ['Acme/Real-Repo'],
      });

      // Already-watched repo -> returns existing without calling verifyRepository again
      const dupRes = await fetch(`${info.url}/api/inbox/watched-repos`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ref: 'ACME/REAL-REPO' }),
      });
      expect(dupRes.status).toBe(200);
      expect(await dupRes.json()).toEqual({
        added: 'Acme/Real-Repo',
        watchedRepos: ['Acme/Real-Repo'],
      });
      expect(verifyCalls).toEqual(['acme/nonexistent', 'acme/real-repo']);
    } finally {
      await pagedServer.close();
    }
  });

  it('supports keepUnpublishedDrafts partial publish and returns persisted crossCheckResult and session diagnostics in PR bundles', async () => {
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Run CrossCheck via HTTP and confirm localState.crossCheckResult persists in GET /api/prs/...
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);

    const ccRes = await fetch(`${baseUrl}/api/prs/acme/app/7/crosscheck`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ harnessIds: ['agy', 'codex'] }),
    });
    expect(ccRes.status).toBe(202);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let ccBuf = '';
    while (!ccBuf.includes('"crosscheck_completed"')) {
      const { value, done } = await reader.read();
      if (done) break;
      ccBuf += decoder.decode(value, { stream: true });
    }
    sseController.abort();

    // Persist session diagnostic fields on the latest session and verify GET bundle returns both
    const latestSession = store.listSessionsByPr('github:acme/app#7')[0]!;
    store.updateSession(latestSession.id, {
      warnings: ['Skill fallback notice'],
      filteredLowConfidenceCount: 3,
      fallbackToFullDiff: true,
    });

    const bundleRes = await fetch(`${baseUrl}/api/prs/acme/app/7`, {
      headers: authHeaders,
    });
    expect(bundleRes.status).toBe(200);
    const bundle = (await bundleRes.json()) as {
      localState: {
        crossCheckResult?: {
          prId: string;
          harnessIds: string[];
          combinedVerdict: string | null;
        } | null;
      } | null;
      sessions: Array<{
        id: string;
        warnings?: string[];
        filteredLowConfidenceCount?: number;
        fallbackToFullDiff?: boolean;
      }>;
    };
    expect(bundle.localState?.crossCheckResult).toMatchObject({
      prId: 'github:acme/app#7',
      harnessIds: ['agy', 'codex'],
      combinedVerdict: 'Needs Work',
    });
    expect(bundle.sessions.find((s) => s.id === latestSession.id)).toMatchObject({
      warnings: ['Skill fallback notice'],
      filteredLowConfidenceCount: 3,
      fallbackToFullDiff: true,
    });

    // 2. Partial publish with keepUnpublishedDrafts: true keeps unchecked AI draft active & skips 'dropped' telemetry
    const pr17Id = 'github:acme/app#17';
    const keptDraft = store.createDraft({
      prId: pr17Id,
      file: 'a.ts',
      line: 1,
      body: 'Publish this finding',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: true,
    });
    const savedDraft = store.createDraft({
      prId: pr17Id,
      file: 'a.ts',
      line: 1,
      body: 'Hold this finding for later',
      source: 'ai',
      harnessIds: ['agy'],
      enabled: false,
    });

    const partialPubRes = await fetch(`${baseUrl}/api/prs/acme/app/17/publish-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'COMMENT',
        body: 'First review pass',
        keepUnpublishedDrafts: true,
      }),
    });
    expect(partialPubRes.status).toBe(200);
    const partialPubBody = (await partialPubRes.json()) as {
      drafts: Array<{ id: string; status: string; enabled: boolean }>;
    };
    expect(store.getDraft(keptDraft.id)?.status).toBe('published');
    expect(store.getDraft(savedDraft.id)).toMatchObject({
      status: 'disabled',
      enabled: false,
    });
    expect(partialPubBody.drafts).toEqual([
      expect.objectContaining({
        id: savedDraft.id,
        status: 'disabled',
        enabled: false,
      }),
    ]);

    const statsAfterPartial = (await (
      await fetch(`${baseUrl}/api/stats/precision`, { headers: authHeaders })
    ).json()) as {
      stats: Array<{ harnessId: string; keptVerbatim: number; dropped: number }>;
    };
    expect(statsAfterPartial.stats).toEqual([
      expect.objectContaining({
        harnessId: 'agy',
        keptVerbatim: 1,
        dropped: 0,
      }),
    ]);

    // 3. Subsequent publish without keepUnpublishedDrafts drops the remaining unchecked AI draft
    const fullPubRes = await fetch(`${baseUrl}/api/prs/acme/app/17/publish-review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'COMMENT',
        body: 'Second review pass',
      }),
    });
    expect(fullPubRes.status).toBe(200);
    expect(store.getDraft(savedDraft.id)?.status).toBe('dropped');

    const statsAfterFull = (await (
      await fetch(`${baseUrl}/api/stats/precision`, { headers: authHeaders })
    ).json()) as {
      stats: Array<{ harnessId: string; keptVerbatim: number; dropped: number }>;
    };
    expect(statsAfterFull.stats).toEqual([
      expect.objectContaining({
        harnessId: 'agy',
        keptVerbatim: 1,
        dropped: 1,
      }),
    ]);
  });

  it('validates checkId on GET /api/prs/:owner/:repo/:number/checks/:checkId/log and enforces auth', async () => {
    const authHeaders = { Authorization: `Bearer ${token}` };

    const unauth = await fetch(`${baseUrl}/api/prs/acme/app/7/checks/12345/log`);
    expect(unauth.status).toBe(401);

    const invalid = await fetch(`${baseUrl}/api/prs/acme/app/7/checks/not-a-number/log`, {
      headers: authHeaders,
    });
    expect(invalid.status).toBe(400);

    const malformed = await fetch(`${baseUrl}/api/prs/acme/app/7/checks/%E0%A4%A/log`, {
      headers: authHeaders,
    });
    expect(malformed.status).toBe(400);

    const ok = await fetch(`${baseUrl}/api/prs/acme/app/7/checks/12345/log`, {
      headers: authHeaders,
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { checkId: string; source: string; lines: string[] };
    expect(body).toEqual({
      checkId: '12345',
      lines: [],
      truncated: false,
      source: 'unavailable',
      reason: 'CI job logs are not available for this forge.',
    });
  });
});
