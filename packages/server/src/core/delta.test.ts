import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PullRequestDiff, ReviewThread } from '@review-hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ForgeProvider } from '../forge/provider.js';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from '../harness/driver.js';
import { ReviewHubStore } from '../store/db.js';
import {
  buildDeltaVerifyPrompt,
  computeDeltaStatus,
  DeltaVerifier,
  hasExternalReviewDelta,
  shasMatch,
} from './delta.js';
import { WorktreeManager } from './worktree.js';

const execFile = promisify(nodeExecFile);

describe('Delta Verify Fixes', () => {
  let tmpRoot: string;
  let localRepo: string;
  let sha1: string;
  let sha2: string;
  let store: ReviewHubStore;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-delta-'));
    localRepo = path.join(tmpRoot, 'repo');
    await fs.mkdir(localRepo, { recursive: true });
    await execFile('git', ['init', '-b', 'main', localRepo]);
    await execFile('git', ['-C', localRepo, 'config', 'user.email', 't@example.com']);
    await execFile('git', ['-C', localRepo, 'config', 'user.name', 'Tester']);

    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 1;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'c1']);
    sha1 = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();

    await fs.writeFile(path.join(localRepo, 'a.ts'), 'export const a = 2;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'c2']);
    sha2 = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();

    store = new ReviewHubStore(':memory:');
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('matches SHAs case-insensitively with prefix support and safe empty handling', () => {
    const full = 'abcdef0123456789abcdef0123456789abcdef01';
    expect(shasMatch(full, full.toUpperCase())).toBe(true);
    expect(shasMatch(full.slice(0, 7), full)).toBe(true);
    expect(shasMatch(full, full.slice(0, 7).toUpperCase())).toBe(true);
    expect(shasMatch(` ${full.slice(0, 8)} `, full)).toBe(true);
    expect(shasMatch('abcdef0', 'abcdef1')).toBe(false);
    expect(shasMatch('abcdef0', '1234567890')).toBe(false);
    expect(shasMatch('', full)).toBe(false);
    expect(shasMatch(full, '   ')).toBe(false);
    expect(shasMatch('', '')).toBe(false);
  });

  it('computes delta status based on lastReviewedSha and headSha', () => {
    expect(computeDeltaStatus(null, sha2)).toEqual({
      available: false,
      lastReviewedSha: null,
      headSha: sha2,
    });

    expect(
      computeDeltaStatus(
        {
          prId: 'github:acme/app#1',
          starred: false,
          lastReviewedSha: sha2.toUpperCase(),
          lastReviewedAt: '2026-12-18T00:00:00Z',
          latestVerdict: 'LGTM',
          latestRisk: 'Low',
          latestSummary: 'ok',
          updatedAt: '2026-12-18T00:00:00Z',
        },
        sha2,
      ).available,
    ).toBe(false);

    expect(
      computeDeltaStatus(
        {
          prId: 'github:acme/app#1',
          starred: false,
          lastReviewedSha: sha1,
          lastReviewedAt: '2026-12-18T00:00:00Z',
          latestVerdict: 'Needs Work',
          latestRisk: 'Medium',
          latestSummary: 'fix needed',
          updatedAt: '2026-12-18T00:00:00Z',
        },
        sha2,
      ),
    ).toEqual({
      available: true,
      lastReviewedSha: sha1,
      headSha: sha2,
    });
  });

  it('detects external review deltas via reviewed SHA or timestamps', () => {
    expect(
      hasExternalReviewDelta({
        reviewState: 'NONE',
        headSha: sha2,
        viewerReviewedSha: sha1,
      }),
    ).toBe(false);
    expect(
      hasExternalReviewDelta({
        reviewState: 'CHANGES_REQUESTED',
        headSha: sha2,
        viewerReviewedSha: sha1,
      }),
    ).toBe(true);
    expect(
      hasExternalReviewDelta({
        reviewState: 'APPROVED',
        headSha: sha2,
        viewerReviewedSha: sha2.toUpperCase(),
      }),
    ).toBe(false);
    expect(
      hasExternalReviewDelta({
        reviewState: 'COMMENTED',
        headSha: sha2,
        viewerReviewedAt: '2026-12-18T10:00:00Z',
        headCommitPushedAt: '2026-12-18T11:00:00Z',
      }),
    ).toBe(true);
    expect(
      hasExternalReviewDelta({
        reviewState: 'COMMENTED',
        headSha: sha2,
        viewerReviewedAt: '2026-12-18T12:00:00Z',
        headCommitCommittedAt: '2026-12-18T11:00:00Z',
      }),
    ).toBe(false);
  });

  it('builds incremental and fallback prompts including only unresolved threads', () => {
    const deltaDiff: PullRequestDiff = {
      prId: 'github:acme/app#7',
      baseSha: sha1,
      headSha: sha2,
      rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
      files: [
        {
          path: 'a.ts',
          status: 'modified',
          additions: 1,
          deletions: 1,
          isBinary: false,
          patch: '',
        },
      ],
    };

    const threads: ReviewThread[] = [
      {
        id: 'TH_UNRESOLVED',
        path: 'a.ts',
        line: 1,
        originalLine: 1,
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: 'C1',
            author: 'alice',
            body: 'Please return 2 here.',
            createdAt: '2026-12-18T00:00:00Z',
          },
        ],
      },
      {
        id: 'TH_RESOLVED',
        path: 'a.ts',
        line: 1,
        originalLine: 1,
        isResolved: true,
        isOutdated: true,
        comments: [
          {
            id: 'C2',
            author: 'bob',
            body: 'Already done.',
            createdAt: '2026-12-18T00:00:00Z',
          },
        ],
      },
    ];

    const normalPrompt = buildDeltaVerifyPrompt({
      pr: {
        id: 'github:acme/app#7',
        forge: 'github',
        owner: 'acme',
        repo: 'app',
        number: 7,
        title: 'Update export value',
        url: 'https://github.com/acme/app/pull/7',
        state: 'OPEN',
        isDraft: false,
        author: { login: 'alice' },
        baseRef: 'main',
        headRef: 'feat/a',
        baseSha: sha1,
        headSha: sha2,
        additions: 1,
        deletions: 1,
        changedFiles: 1,
        ciStatus: 'SUCCESS',
        reviewState: 'CHANGES_REQUESTED',
        createdAt: '2026-12-18T00:00:00Z',
        updatedAt: '2026-12-18T00:00:00Z',
        labels: [],
        body: '',
        nodeId: 'PR_7',
        commitsCount: 2,
        linkedIssues: [
          {
            number: 99,
            owner: 'acme',
            repo: 'app',
            title: 'Return 2 instead of 1',
            body: 'Expected constant export to be 2.',
            url: 'https://github.com/acme/app/issues/99',
            state: 'OPEN',
            labels: ['bug'],
            relation: 'closing',
            comments: [],
          },
        ],
      },
      lastReviewedSha: sha1,
      deltaDiff,
      fallbackToFullDiff: false,
      threads,
      rules: {
        files: [],
        combinedPromptSection: '',
      },
    });

    expect(normalPrompt).toContain(`${sha1}..${sha2}`);
    expect(normalPrompt).toContain('## Linked Issues');
    expect(normalPrompt).toContain('acme/app#99: Return 2 instead of 1');
    expect(normalPrompt).toContain('TH_UNRESOLVED');
    expect(normalPrompt).not.toContain('TH_RESOLVED');
    expect(normalPrompt).toContain('"resolve_thread_ids"');

    const fallbackPrompt = buildDeltaVerifyPrompt({
      pr: {
        id: 'github:acme/app#7',
        forge: 'github',
        owner: 'acme',
        repo: 'app',
        number: 7,
        title: 'Update export value',
        url: 'https://github.com/acme/app/pull/7',
        state: 'OPEN',
        isDraft: false,
        author: { login: 'alice' },
        baseRef: 'main',
        headRef: 'feat/a',
        baseSha: sha1,
        headSha: sha2,
        additions: 1,
        deletions: 1,
        changedFiles: 1,
        ciStatus: 'SUCCESS',
        reviewState: 'CHANGES_REQUESTED',
        createdAt: '2026-12-18T00:00:00Z',
        updatedAt: '2026-12-18T00:00:00Z',
        labels: [],
        body: '',
        nodeId: 'PR_7',
        commitsCount: 2,
      },
      lastReviewedSha: sha1,
      deltaDiff,
      fallbackToFullDiff: true,
      threads,
      rules: {
        files: [],
        combinedPromptSection: '',
      },
      maxDiffChars: 20,
    });

    expect(fallbackPrompt).toContain('force-push/rebase');
    expect(fallbackPrompt).toContain('Delta diff truncated at 20 chars');
  });

  it('resumes prior session via sendFollowUp, records resolveThreadIds, and falls back on force-push', async () => {
    let rangeShouldFail = false;
    let followUpCalledWith: string | null = null;
    let startCalled = 0;

    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'Delta PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/delta',
          baseSha: sha1,
          headSha: sha2,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_7',
          commitsCount: 2,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha2,
          rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;',
          files: [
            {
              path: 'a.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              isBinary: false,
              patch: '',
            },
          ],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        if (rangeShouldFail) {
          throw new Error('404 Not Found');
        }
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
              patch: '',
            },
          ],
        };
      },
      async listReviewThreads() {
        return [
          {
            id: 'TH_UNRESOLVED',
            path: 'a.ts',
            line: 1,
            originalLine: 1,
            isResolved: false,
            isOutdated: false,
            comments: [
              {
                id: 'C1',
                author: 'alice',
                body: 'Fix export',
                createdAt: '2026-12-18T00:00:00Z',
              },
            ],
          },
        ];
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
    };

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        startCalled += 1;
        yield { type: 'session_id', sessionId: 'ext-fresh-2' };
        yield {
          type: 'text_delta',
          delta:
            'Verified full fallback.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Verified after rebase.","draft_comments":[],"resolve_thread_ids":["TH_UNRESOLVED"]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        followUpCalledWith = opts.sessionId;
        yield { type: 'tool_call', toolName: 'read_file', inputSummary: 'a.ts' };
        yield {
          type: 'text_delta',
          delta:
            'Verified delta commits.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Previous comment fixed.","draft_comments":[],"resolve_thread_ids":["TH_UNRESOLVED"]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    // Without lastReviewedSha or baseSha -> rejects
    await expect(
      verifier.verifyFixes({ owner: 'acme', repo: 'app', number: 7 }),
    ).rejects.toThrow(/No last_reviewed_sha recorded/);

    // Same SHA -> rejects
    await expect(
      verifier.verifyFixes({
        owner: 'acme',
        repo: 'app',
        number: 7,
        baseSha: sha2,
      }),
    ).rejects.toThrow(/no new commits to verify/);

    // Seed prior session + lastReviewedSha = sha1
    store.upsertPrState('github:acme/app#7', {
      lastReviewedSha: sha1,
      lastReviewedAt: '2026-12-18T00:00:00Z',
      latestVerdict: 'Needs Work',
      latestRisk: 'Medium',
      latestSummary: 'Initial review',
    });
    store.createSession({
      prId: 'github:acme/app#7',
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-prior-1',
      mode: 'initial',
      status: 'completed',
    });

    const res1 = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 7,
      harnessId: 'agy',
    });

    expect(followUpCalledWith).toBe('ext-prior-1');
    expect(startCalled).toBe(0);
    expect(res1.fallbackToFullDiff).toBe(false);
    expect(res1.session.mode).toBe('delta');
    expect(res1.session.verdict).toBe('LGTM');
    expect(res1.session.toolTrace?.length).toBe(1);
    expect(res1.resolveThreadIds).toEqual(['TH_UNRESOLVED']);
    expect(store.getPrState('github:acme/app#7')?.lastReviewedSha).toBe(sha2);

    // Force-push fallback test without externalSessionId match
    rangeShouldFail = true;
    const res2 = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 7,
      baseSha: sha1,
      harnessId: 'agy',
    });
    expect(res2.fallbackToFullDiff).toBe(true);
    expect(res2.resolveThreadIds).toEqual(['TH_UNRESOLVED']);
  });

  it('falls back to startSession when sendFollowUp fails and does not advance lastReviewedSha without actionPlan', async () => {
    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'Fallback PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/delta',
          baseSha: sha1,
          headSha: sha2,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_8',
          commitsCount: 2,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha2,
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        return {
          prId: `github:${owner}/${repo}#8`,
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
              patch: '',
            },
          ],
        };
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
    };

    let followUpMode: 'throw' | 'error_event' = 'throw';
    let freshStarts = 0;

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        freshStarts += 1;
        yield { type: 'session_id', sessionId: `ext-fresh-${freshStarts}` };
        yield {
          type: 'text_delta',
          delta: 'Plain verification notes without structured action plan block.',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        if (followUpMode === 'throw') {
          throw new Error('session expired');
        }
        yield { type: 'error', error: 'resume handle not found' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-2') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    store.upsertPrState('github:acme/app#8', {
      lastReviewedSha: sha1,
      lastReviewedAt: '2026-12-18T00:00:00Z',
    });
    store.createSession({
      prId: 'github:acme/app#8',
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-stale-1',
      mode: 'initial',
      status: 'completed',
    });

    const thrownFallback = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 8,
      harnessId: 'agy',
    });
    expect(freshStarts).toBe(1);
    expect(thrownFallback.session.mode).toBe('delta');
    expect(thrownFallback.actionPlan).toBeNull();
    expect(thrownFallback.warnings.some((w) => w.includes('Prior session resume failed'))).toBe(
      true,
    );
    expect(store.getPrState('github:acme/app#8')?.lastReviewedSha).toBe(sha1);

    // Also cover sendFollowUp yielding an explicit error event
    followUpMode = 'error_event';
    store.upsertPrState('github:acme/app#8', { lastReviewedSha: sha1 });
    const errEventFallback = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 8,
      harnessId: 'agy',
    });
    expect(freshStarts).toBe(2);
    expect(errEventFallback.warnings.some((w) => w.includes('resume handle not found'))).toBe(
      true,
    );
    expect(store.getPrState('github:acme/app#8')?.lastReviewedSha).toBe(sha1);
  });

  it('validates baseSha upfront, matches short SHA prefixes, filters resumable sessions, and uses viewerReviewedSha fallback', async () => {
    let seenFollowUpSession: string | null = null;
    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'External delta PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/ext-delta',
          baseSha: sha1,
          headSha: sha2,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          viewerReviewedSha: sha1,
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_9',
          commitsCount: 2,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha2,
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        return {
          prId: `github:${owner}/${repo}#9`,
          baseSha: base,
          headSha: head,
          rawDiff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;',
          files: [
            { path: 'a.ts', status: 'modified', additions: 1, deletions: 1, isBinary: false, patch: '' },
          ],
        };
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
    };

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-fresh' };
        yield {
          type: 'text_delta',
          delta: 'OK\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"OK","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        seenFollowUpSession = opts.sessionId;
        yield {
          type: 'text_delta',
          delta: 'OK\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"OK","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);
    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-3') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    await expect(
      verifier.verifyFixes({ owner: 'acme', repo: 'app', number: 9, baseSha: 'not-a-sha!' }),
    ).rejects.toThrow(/Invalid baseSha/);

    await expect(
      verifier.verifyFixes({ owner: 'acme', repo: 'app', number: 9, baseSha: sha2.slice(0, 7) }),
    ).rejects.toThrow(/no new commits to verify/);

    // Failed and chat sessions must be skipped; only completed non-chat sessions resume.
    store.createSession({
      prId: 'github:acme/app#9',
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-good',
      mode: 'full',
      status: 'completed',
    });
    store.createSession({
      prId: 'github:acme/app#9',
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-failed',
      mode: 'full',
      status: 'failed',
    });
    store.createSession({
      prId: 'github:acme/app#9',
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-chat',
      mode: 'chat',
      status: 'completed',
    });

    const res = await verifier.verifyFixes({ owner: 'acme', repo: 'app', number: 9, harnessId: 'agy' });
    expect(res.fromSha).toBe(sha1);
    expect(seenFollowUpSession).toBe('ext-good');
  });

  it('interpolates minConfidence, applies reviewSkill, and matches linkedRepos case-insensitively', async () => {
    const skillDir = path.join(localRepo, '.claude', 'skills', 'strict-delta');
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: strict-delta\ndescription: Delta skill\n---\nSTRICT_DELTA_SENTINEL',
    );
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add strict-delta skill']);
    const sha3 = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();

    let capturedPrompt = '';
    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'Delta config test',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/delta',
          baseSha: sha1,
          headSha: sha3,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_10',
          commitsCount: 3,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha3,
          rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
          files: [],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        return {
          prId: `github:${owner}/${repo}#10`,
          baseSha: base,
          headSha: head,
          rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
          files: [],
        };
      },
      async listReviewThreads() {
        return [];
      },
      async savePendingReview() {
        throw new Error('not needed');
      },
      async publishReview() {
        throw new Error('not needed');
      },
      async resolveReviewThread() {
        throw new Error('not needed');
      },
      parsePrUrl() {
        return null;
      },
    };

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        capturedPrompt = opts.prompt;
        yield {
          type: 'text_delta',
          delta:
            'Ok.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"ok","draft_comments":[],"resolve_thread_ids":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);
    store.upsertPrState('github:acme/app#10', { lastReviewedSha: sha1 });

    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-4') }),
      harnesses,
      config: {
        linkedRepos: { 'ACME/APP': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        minConfidence: 92,
        defaultReviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: '.claude/skills/strict-delta/SKILL.md',
        },
      },
    });

    const validDeltaEvents: Array<{ type: string }> = [];
    await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 10,
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_started' || ev.type === 'session_warning') {
          validDeltaEvents.push({ type: ev.type });
        }
      },
    });
    expect(validDeltaEvents.map((e) => e.type)).toEqual(['session_started']);
    expect(capturedPrompt).toContain('confidence >= 92');
    expect(capturedPrompt).toContain('"confidence": 92');
    expect(capturedPrompt).not.toContain('confidence >= 80');
    expect(capturedPrompt).toContain('STRICT_DELTA_SENTINEL');

    const fallbackVerifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-5') }),
      harnesses,
      config: {
        linkedRepos: { 'ACME/APP': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        defaultReviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: 'missing-delta.md',
        },
      },
    });
    store.upsertPrState('github:acme/app#10', { lastReviewedSha: sha1 });
    const fallbackDeltaEvents: Array<{
      type: string;
      sessionId?: string;
      prId?: string;
      message?: string;
    }> = [];
    const fallbackRes = await fallbackVerifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 10,
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_started' || ev.type === 'session_warning') {
          fallbackDeltaEvents.push({
            type: ev.type,
            sessionId: ev.sessionId,
            prId: ev.prId,
            ...(ev.type === 'session_warning' ? { message: ev.message } : {}),
          });
        }
      },
    });
    expect(fallbackRes.warnings.some((w) => w.includes('missing-delta.md'))).toBe(true);
    expect(fallbackDeltaEvents.map((e) => e.type)).toEqual([
      'session_started',
      'session_warning',
    ]);
    expect(fallbackDeltaEvents[1]).toMatchObject({
      type: 'session_warning',
      sessionId: fallbackRes.session.id,
      prId: 'github:acme/app#10',
    });
    expect(fallbackDeltaEvents[1]?.message).toContain('missing-delta.md');
    store.upsertPrState('github:acme/app#10', { lastReviewedSha: sha1 });
    await expect(
      fallbackVerifier.verifyFixes({
        owner: 'acme',
        repo: 'app',
        number: 10,
        harnessId: 'agy',
        reviewSkill: { mode: 'skill', source: 'repo', path: 'missing-delta.md' },
      }),
    ).rejects.toThrow();

    // Non-missing security/validation errors in defaultReviewSkill MUST NOT fall back
    const outsideDeltaSkill = path.join(tmpRoot, 'outside-delta.md');
    await fs.writeFile(outsideDeltaSkill, 'OUTSIDE_DELTA_SECRET');
    await fs.symlink(outsideDeltaSkill, path.join(localRepo, 'escape-delta.md'));
    await execFile('git', ['-C', localRepo, 'add', 'escape-delta.md']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add escaping delta symlink']);
    const escapeSha = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();
    const escapeForge: ForgeProvider = {
      ...forge,
      async getPullRequest(owner, repo, number) {
        const pr = await forge.getPullRequest(owner, repo, number);
        return { ...pr, headSha: escapeSha };
      },
    };
    for (const badPath of ['../../etc/passwd', 'bad-script.sh', 'escape-delta.md']) {
      store.upsertPrState('github:acme/app#10', { lastReviewedSha: sha1 });
      const badVerifier = new DeltaVerifier({
        forge: escapeForge,
        store,
        worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-delta-bad') }),
        harnesses,
        config: {
          linkedRepos: { 'ACME/APP': localRepo },
          watchedRepos: [],
          customAcpHarnesses: [],
          rubricGlobs: [],
          discoverLocalContext: false,
          defaultReviewSkill: { mode: 'skill', source: 'repo', path: badPath },
        },
      });
      await expect(
        badVerifier.verifyFixes({
          owner: 'acme',
          repo: 'app',
          number: 10,
          harnessId: 'agy',
        }),
        badPath,
      ).rejects.toThrow();
    }
  });

  it('resolves per-repo repoReviewSkills overrides in both verifyFixes and verifyLocalFixes', async () => {
    const defaultSkillDir = path.join(localRepo, '.claude', 'skills', 'global-default');
    const repoSkillDir = path.join(localRepo, '.claude', 'skills', 'repo-override');
    await fs.mkdir(defaultSkillDir, { recursive: true });
    await fs.mkdir(repoSkillDir, { recursive: true });
    await fs.writeFile(
      path.join(defaultSkillDir, 'SKILL.md'),
      '---\nname: global-default\ndescription: Global default skill\n---\nGLOBAL_DEFAULT_SKILL_SENTINEL',
    );
    await fs.writeFile(
      path.join(repoSkillDir, 'SKILL.md'),
      '---\nname: repo-override\ndescription: Per-repo override skill\n---\nREPO_OVERRIDE_SKILL_SENTINEL',
    );
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add per-repo delta skills']);
    const sha3 = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();

    let capturedPrompt = '';
    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'Per-repo skill delta PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/repo-skill',
          baseSha: sha1,
          headSha: sha3,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_11',
          commitsCount: 3,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha3,
          rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
          files: [],
        };
      },
      async getCommitRangeDiff(owner, repo, base, head) {
        return {
          prId: `github:${owner}/${repo}#11`,
          baseSha: base,
          headSha: head,
          rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
          files: [],
        };
      },
      async listReviewThreads() {
        return [];
      },
      async savePendingReview() {
        throw new Error('not needed');
      },
      async publishReview() {
        throw new Error('not needed');
      },
      async resolveReviewThread() {
        throw new Error('not needed');
      },
      parsePrUrl() {
        return null;
      },
    };

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        capturedPrompt = opts.prompt;
        yield {
          type: 'text_delta',
          delta:
            'Ok.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"ok","draft_comments":[],"resolve_thread_ids":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const workspaceId = 'abcdef012345';
    const localTargetId = `local:${workspaceId}:branch`;

    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-repo-skill') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        defaultReviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: '.claude/skills/global-default/SKILL.md',
        },
        repoReviewSkills: {
          'ACME/APP': {
            mode: 'skill',
            source: 'repo',
            path: '.claude/skills/repo-override/SKILL.md',
          },
          [`local:${workspaceId.toUpperCase()}`]: {
            mode: 'skill',
            source: 'repo',
            path: '.claude/skills/repo-override/SKILL.md',
          },
        },
      },
    });

    // 1. PR verifyFixes uses per-repo repoReviewSkills over defaultReviewSkill
    store.upsertPrState('github:acme/app#11', { lastReviewedSha: sha1 });
    await verifier.verifyFixes({
      owner: 'acme',
      repo: 'app',
      number: 11,
      harnessId: 'agy',
    });
    expect(capturedPrompt).toContain('REPO_OVERRIDE_SKILL_SENTINEL');
    expect(capturedPrompt).not.toContain('GLOBAL_DEFAULT_SKILL_SENTINEL');

    // 2. Local verifyLocalFixes uses local:<workspaceId> repoReviewSkills over defaultReviewSkill
    capturedPrompt = '';
    store.upsertPrState(localTargetId, { lastReviewedSha: sha1 });
    await verifier.verifyLocalFixes({
      target: {
        id: localTargetId,
        workspaceId,
        repoName: 'repo',
        repoPath: localRepo,
        isWorktree: false,
        branch: 'feat/local',
        baseRef: 'main',
        baseSha: sha1,
        headSha: sha3,
        snapshotId: sha3,
        diffMode: 'branch',
        availableDiffModes: ['branch'],
        aheadCount: 2,
        dirtyFileCount: 0,
        untrackedFileCount: 0,
        additions: 1,
        deletions: 0,
        changedFiles: 1,
        isDefaultBranch: false,
        updatedAt: '2026-12-18T00:00:00Z',
      },
      diff: {
        prId: localTargetId,
        baseSha: sha1,
        headSha: sha3,
        rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
        files: [],
      },
      harnessId: 'agy',
    });
    expect(capturedPrompt).toContain('REPO_OVERRIDE_SKILL_SENTINEL');
    expect(capturedPrompt).not.toContain('GLOBAL_DEFAULT_SKILL_SENTINEL');

    // 3. Missing per-repo configured skill falls back gracefully with session_warning
    const missingRepoSkillVerifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-repo-skill-fb') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/app': localRepo },
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        repoReviewSkills: {
          [`local:${workspaceId}`]: {
            mode: 'skill',
            source: 'repo',
            path: 'missing-local-repo-skill.md',
          },
        },
      },
    });
    store.upsertPrState(localTargetId, { lastReviewedSha: sha1 });
    const warningsEmitted: string[] = [];
    const fallbackLocalRes = await missingRepoSkillVerifier.verifyLocalFixes({
      target: {
        id: localTargetId,
        workspaceId,
        repoName: 'repo',
        repoPath: localRepo,
        isWorktree: false,
        branch: 'feat/local',
        baseRef: 'main',
        baseSha: sha1,
        headSha: sha3,
        snapshotId: sha3,
        diffMode: 'branch',
        availableDiffModes: ['branch'],
        aheadCount: 2,
        dirtyFileCount: 0,
        untrackedFileCount: 0,
        additions: 1,
        deletions: 0,
        changedFiles: 1,
        isDefaultBranch: false,
        updatedAt: '2026-12-18T00:00:00Z',
      },
      diff: {
        prId: localTargetId,
        baseSha: sha1,
        headSha: sha3,
        rawDiff: 'diff --git a/a.ts b/a.ts\n+2',
        files: [],
      },
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_warning') {
          warningsEmitted.push(ev.message);
        }
      },
    });
    expect(
      fallbackLocalRes.warnings.some((w) =>
        w.includes('missing-local-repo-skill.md'),
      ),
    ).toBe(true);
    expect(
      warningsEmitted.some((m) => m.includes('missing-local-repo-skill.md')),
    ).toBe(true);
    expect(
      fallbackLocalRes.session.warnings?.some((w) =>
        w.includes('missing-local-repo-skill.md'),
      ),
    ).toBe(true);
    expect(fallbackLocalRes.session.fallbackToFullDiff).toBeUndefined();
  });

  it('persists fallbackToFullDiff, warnings, and filteredLowConfidenceCount on delta sessions and reuses localRepos via origin remote', async () => {
    await execFile('git', [
      '-C',
      localRepo,
      'remote',
      'add',
      'origin',
      'https://github.com/acme/delta-local-reuse.git',
    ]);

    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'tester', host: 'github.com' };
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
          title: 'Delta diagnostics PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/delta-diag',
          baseSha: sha1,
          headSha: sha2,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_DIAG',
          commitsCount: 2,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: sha1,
          headSha: sha2,
          rawDiff: 'diff --git a/a.ts b/a.ts\n+export const a = 2;',
          files: [
            {
              path: 'a.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              isBinary: false,
              patch: '',
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('404 commit range unavailable after force-push');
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
    };

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-diag-fresh' };
        yield {
          type: 'text_delta',
          delta: [
            'Verified after force-push.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM',
              risk: 'Low',
              summary: 'Fixes verified.',
              draft_comments: [
                {
                  file: 'a.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'nit',
                  confidence: 35,
                  message: 'Low confidence remark to filter.',
                },
              ],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        throw new Error('resume session expired');
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const prId = 'github:acme/delta-local-reuse#15';
    store.upsertPrState(prId, { lastReviewedSha: sha1 });
    store.createSession({
      prId,
      headSha: sha1,
      harnessId: 'agy',
      externalSessionId: 'ext-stale',
      mode: 'full',
      status: 'completed',
    });

    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-diag') }),
      harnesses,
      config: {
        linkedRepos: {},
        localRepos: [localRepo],
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
      },
    });

    let completedSession: ReturnType<typeof store.getSession> = null;
    const res = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'delta-local-reuse',
      number: 15,
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_completed') {
          completedSession = ev.session;
        }
      },
    });

    expect(res.fallbackToFullDiff).toBe(true);
    expect(res.session.fallbackToFullDiff).toBe(true);
    expect(res.session.filteredLowConfidenceCount).toBe(1);
    expect(
      res.session.warnings?.some((w) => w.includes('Prior session resume failed')),
    ).toBe(true);
    expect(completedSession?.fallbackToFullDiff).toBe(true);
    expect(completedSession?.filteredLowConfidenceCount).toBe(1);
    expect(completedSession?.warnings).toEqual(res.session.warnings);

    const stored = store.getSession(res.session.id);
    expect(stored?.fallbackToFullDiff).toBe(true);
    expect(stored?.filteredLowConfidenceCount).toBe(1);
    expect(stored?.warnings).toEqual(res.session.warnings);
  });

  it('prioritizes source code ahead of lockfiles in delta prompts and falls back to worktree diff on HTTP 406', async () => {
    const lockFirstRawDiff = [
      'diff --git a/package-lock.json b/package-lock.json',
      '--- a/package-lock.json',
      '+++ b/package-lock.json',
      '@@ -1,1 +1,2 @@',
      `+${'P'.repeat(300)}`,
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,1 +1,1 @@',
      '-export const a = 1;',
      '+export const a = 2;',
    ].join('\n');

    const deltaPrompt = buildDeltaVerifyPrompt({
      pr: {
        id: 'github:acme/app#44',
        forge: 'github',
        owner: 'acme',
        repo: 'app',
        number: 44,
        title: 'Delta lockfile priority',
        url: 'https://github.com/acme/app/pull/44',
        state: 'OPEN',
        isDraft: false,
        author: { login: 'alice' },
        baseRef: 'main',
        headRef: 'feat/delta',
        baseSha: sha1,
        headSha: sha2,
        additions: 2,
        deletions: 1,
        changedFiles: 2,
        ciStatus: 'SUCCESS',
        reviewState: 'CHANGES_REQUESTED',
        createdAt: '2026-12-21T00:00:00Z',
        updatedAt: '2026-12-21T00:00:00Z',
        labels: [],
        body: '',
        nodeId: 'PR_44',
        commitsCount: 2,
      },
      lastReviewedSha: sha1,
      deltaDiff: {
        prId: 'github:acme/app#44',
        baseSha: sha1,
        headSha: sha2,
        rawDiff: lockFirstRawDiff,
        files: [
          { path: 'package-lock.json', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
          { path: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: '', isBinary: false },
        ],
      },
      fallbackToFullDiff: true,
      threads: [],
      rules: { files: [], combinedPromptSection: '' },
      maxDiffChars: 180,
    });
    expect(deltaPrompt).toContain('+export const a = 2;');
    expect(deltaPrompt).toContain('1 generated/lockfile diff(s) deprioritized');

    // End-to-end verifyFixes 406 fallback when both compare and full PR diff fail (406)
    let seenPrompt = '';
    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        seenPrompt = opts.prompt;
        yield {
          type: 'text_delta',
          delta: [
            'Verified fixes locally.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM',
              risk: 'Low',
              summary: 'Verified via local worktree diff.',
              draft_comments: [],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };
    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    let fullDiffError: Error = new Error(
      'GitHub REST HTTP 406 for /repos/acme/delta-406/pulls/19: {"message":"Sorry, the diff exceeded the maximum number of lines (20000).","errors":[{"code":"too_large"}]}',
    );
    const forge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'dev', host: 'github.com' };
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
          title: 'Oversized delta PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/big',
          baseSha: sha1,
          headSha: sha2,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: '2026-12-21T00:00:00Z',
          updatedAt: '2026-12-21T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_19',
          commitsCount: 2,
        };
      },
      async getPullRequestDiff() {
        throw fullDiffError;
      },
      async getCommitRangeDiff() {
        throw new Error('GitHub REST HTTP 404: force-pushed commit range unavailable');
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
    };

    const prId = 'github:acme/delta-406#19';
    store.upsertPrState(prId, { lastReviewedSha: sha1 });
    const verifier = new DeltaVerifier({
      forge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-406') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/delta-406': localRepo },
        localRepos: [],
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
      },
    });

    const res = await verifier.verifyFixes({
      owner: 'acme',
      repo: 'delta-406',
      number: 19,
      harnessId: 'agy',
    });

    expect(res.fallbackToFullDiff).toBe(true);
    expect(seenPrompt).toContain('+export const a = 2;');
    expect(res.warnings.some((w) => w.includes('HTTP 406'))).toBe(true);
    expect(res.session.warnings?.some((w) => w.includes('HTTP 406'))).toBe(true);

    // Non-406 full diff error still propagates
    store.upsertPrState(prId, { lastReviewedSha: sha1 });
    fullDiffError = new Error('GitHub REST HTTP 403 for /repos/acme/delta-406/pulls/19: Forbidden');
    await expect(
      verifier.verifyFixes({
        owner: 'acme',
        repo: 'delta-406',
        number: 19,
        harnessId: 'agy',
      }),
    ).rejects.toThrow(/HTTP 403/);
  });
});
