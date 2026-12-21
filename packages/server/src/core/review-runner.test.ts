import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ForgeProvider } from '../forge/provider.js';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from '../harness/driver.js';
import { ReviewHubStore } from '../store/db.js';
import { resolveEffectiveModel, ReviewRunner } from './review-runner.js';
import { WorktreeManager } from './worktree.js';

const execFile = promisify(nodeExecFile);

describe('ReviewRunner', () => {
  let tmpRoot: string;
  let store: ReviewHubStore;
  let localRepo: string;
  let headSha: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-runner-'));
    store = new ReviewHubStore(':memory:');
    localRepo = path.join(tmpRoot, 'local-repo');
    await fs.mkdir(localRepo, { recursive: true });
    await execFile('git', ['init', '-b', 'main', localRepo]);
    await execFile('git', ['-C', localRepo, 'config', 'user.email', 't@example.com']);
    await execFile('git', ['-C', localRepo, 'config', 'user.name', 'Tester']);
    await fs.writeFile(path.join(localRepo, 'AGENTS.md'), 'Always check error handling.');
    await fs.writeFile(path.join(localRepo, 'index.ts'), 'export const x = 1;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'init']);
    const { stdout } = await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD']);
    headSha = stdout.trim();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('orchestrates Turn 1 review and Turn 2 follow-up preserving Turn 1 walkthrough', async () => {
    const prompts: string[] = [];
    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        prompts.push(opts.prompt);
        yield { type: 'session_id', sessionId: 'ext-1' };
        yield {
          type: 'text_delta',
          delta: [
            'Turn 1 summary & walkthrough.',
            '',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Low',
              summary: 'Adds index export.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'nit',
                  message: 'nit: add explicit type',
                },
              ],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        prompts.push(opts.prompt);
        yield { type: 'session_id', sessionId: opts.sessionId };
        yield {
          type: 'text_delta',
          delta: [
            'Checked callers: line 1 is fine as-is.',
            '',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM',
              risk: 'Low',
              summary: 'Verified safe.',
              draft_comments: [],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);

    const mockForge: ForgeProvider = {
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
          title: 'Init export',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/init',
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
          body: 'PR body',
          nodeId: 'PR_1',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 1, host: 'github.com' };
      },
    };

    const worktrees = new WorktreeManager({
      homeDir: path.join(tmpRoot, 'rh-home'),
    });
    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees,
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const turn1 = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 1,
      focus: 'Prioritize auth checks and null handling.',
    });

    expect(turn1.rules.files.map((f) => f.relativePath)).toEqual(['AGENTS.md']);
    expect(prompts[0]).toContain('Always check error handling.');
    expect(prompts[0]).toContain('## Reviewer Focus Instructions');
    expect(prompts[0]).toContain('Prioritize auth checks and null handling.');
    expect(turn1.actionPlan?.verdict).toBe('LGTM with Nits');
    expect(turn1.drafts).toHaveLength(1);
    expect(turn1.session.walkthroughMarkdown).toBe('Turn 1 summary & walkthrough.');

    const turn2 = await runner.sendFollowUp({
      sessionId: turn1.session.id,
      question: 'Is explicit type really needed?',
    });

    expect(turn2.answerMarkdown).toBe('Checked callers: line 1 is fine as-is.');
    expect(turn2.actionPlan?.verdict).toBe('LGTM');
    expect(turn2.drafts).toHaveLength(0);
    // Turn 1 walkthrough is preserved and follow-up answer updates the review report
    expect(turn2.session.walkthroughMarkdown).toContain(
      'Turn 1 summary & walkthrough.',
    );
    expect(turn2.session.walkthroughMarkdown).toContain('## Follow-up Updates');
    expect(turn2.session.walkthroughMarkdown).toContain(
      '### Is explicit type really needed?',
    );
    expect(turn2.session.walkthroughMarkdown).toContain(
      'Checked callers: line 1 is fine as-is.',
    );
    expect(store.getPrState('github:acme/demo#1')?.latestVerdict).toBe('LGTM');
  });

  it('preserves actionPlan, drafts, and pr_state when follow-up returns plain prose', async () => {
    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-prose' };
        yield {
          type: 'text_delta',
          delta: [
            'Turn 1 walkthrough.',
            '',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Low',
              summary: 'Adds index export.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'nit',
                  message: 'nit: add explicit type',
                },
              ],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: opts.sessionId };
        yield {
          type: 'text_delta',
          delta: 'No callers pass null here; the existing review still holds.',
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);

    const mockForge: ForgeProvider = {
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
          title: 'Prose follow-up PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/prose',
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
          body: '',
          nodeId: 'PR_PROSE',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 4, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({
        homeDir: path.join(tmpRoot, 'rh-home-prose'),
      }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const turn1 = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 4,
    });
    expect(turn1.actionPlan?.verdict).toBe('LGTM with Nits');
    expect(turn1.drafts).toHaveLength(1);

    const turn2 = await runner.sendFollowUp({
      sessionId: turn1.session.id,
      question: 'Can callers pass null?',
    });

    expect(turn2.answerMarkdown).toBe(
      'No callers pass null here; the existing review still holds.',
    );
    expect(turn2.session.walkthroughMarkdown).toContain('Turn 1 walkthrough.');
    expect(turn2.session.walkthroughMarkdown).toContain('## Follow-up Updates');
    expect(turn2.session.walkthroughMarkdown).toContain(
      '### Can callers pass null?',
    );
    expect(turn2.session.walkthroughMarkdown).toContain(
      'No callers pass null here; the existing review still holds.',
    );
    expect(turn2.session.actionPlan).toEqual(turn1.actionPlan);
    expect(turn2.drafts).toHaveLength(1);
    expect(turn2.drafts[0]?.body).toBe('nit: add explicit type');
    expect(store.getPrState('github:acme/demo#4')?.latestVerdict).toBe(
      'LGTM with Nits',
    );
    const messages = store.listSessionMessages(turn1.session.id);
    expect(messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'No callers pass null here; the existing review still holds.',
    });
  });

  it('uses actionPlan summary instead of raw JSON when follow-up returns only an action plan block', async () => {
    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-json-only' };
        yield {
          type: 'text_delta',
          delta: [
            'Turn 1 walkthrough.',
            '',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Low',
              summary: 'Initial summary.',
              draft_comments: [],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: opts.sessionId };
        yield {
          type: 'text_delta',
          delta: [
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM',
              risk: 'Low',
              summary: 'Verified safe after checking callers.',
              draft_comments: [],
              resolve_thread_ids: [],
            }),
            '```',
          ].join('\n'),
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);

    const mockForge: ForgeProvider = {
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
          title: 'JSON-only follow-up PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/json-only',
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
          body: '',
          nodeId: 'PR_JSON',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '@@ -1 +1 @@\n+export const x = 1;',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 5, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({
        homeDir: path.join(tmpRoot, 'rh-home-json-only'),
      }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const turn1 = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 5,
    });
    const turn2 = await runner.sendFollowUp({
      sessionId: turn1.session.id,
      question: 'Confirm verdict?',
    });

    expect(turn2.answerMarkdown).toBe('Verified safe after checking callers.');
    expect(turn2.session.walkthroughMarkdown).toContain(
      'Verified safe after checking callers.',
    );
    expect(turn2.session.walkthroughMarkdown).not.toContain(
      'json:review_action_plan',
    );
  });

  it('marks Turn 1 session failed on stream exception and preserves Turn 1 status if follow-up fails', async () => {
    let failFollowUp = false;
    let failStart = true;

    const flakyDriver: HarnessDriver = {
      id: 'agy',
      label: 'Flaky Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-flaky' };
        if (failStart) {
          throw new Error('Unexpected stream crash');
        }
        yield {
          type: 'text_delta',
          delta:
            'Turn 1 OK\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"OK","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        if (failFollowUp) {
          throw new Error('Follow-up transport crash');
        }
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(flakyDriver);

    const mockForge: ForgeProvider = {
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
          title: 'Test PR',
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
          reviewState: 'NONE',
          createdAt: '2026-12-17T00:00:00Z',
          updatedAt: '2026-12-17T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_2',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 2, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-2') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    await expect(
      runner.reviewPullRequest({ owner: 'acme', repo: 'demo', number: 2 }),
    ).rejects.toThrow(/Unexpected stream crash/);
    expect(store.listSessionsByPr('github:acme/demo#2')[0]?.status).toBe('failed');

    failStart = false;
    failFollowUp = true;
    const good = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 2,
    });
    expect(good.session.status).toBe('completed');

    await expect(
      runner.sendFollowUp({ sessionId: good.session.id, question: 'Check?' }),
    ).rejects.toThrow(/Follow-up transport crash/);
    // Turn 1's completed status is preserved despite failed follow-up
    expect(store.getSession(good.session.id)?.status).toBe('completed');
  });

  it('runs multi-harness crossCheckPullRequest, merges consensus findings, and persists toolTrace', async () => {
    const agyDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-agy-cc' };
        yield {
          type: 'tool_call',
          toolName: 'read_file',
          inputSummary: 'index.ts:1-20',
        };
        yield {
          type: 'text_delta',
          delta: [
            'Agy walkthrough.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Low',
              summary: 'One nit found.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 10,
                  side: 'RIGHT',
                  severity: 'nit',
                  message: 'Add null guard on input.',
                },
                {
                  file: 'index.ts',
                  line: 25,
                  side: 'RIGHT',
                  severity: 'style',
                  message: 'nit: rename helper.',
                },
              ],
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

    const codexDriver: HarnessDriver = {
      id: 'codex',
      label: 'Mock Codex',
      kind: 'codex',
      async detect() {
        return { available: true, version: '0.1.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-codex-cc' };
        yield {
          type: 'text_delta',
          delta: [
            'Codex walkthrough.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'Needs Work',
              risk: 'Medium',
              summary: 'Missing null guard.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 11,
                  side: 'RIGHT',
                  severity: 'blocking',
                  message: 'Null input throws TypeError here.',
                },
              ],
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
    harnesses.register(agyDriver);
    harnesses.register(codexDriver);

    const mockForge: ForgeProvider = {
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
          title: 'CrossCheck PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/cc',
          baseSha: headSha,
          headSha,
          additions: 10,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'NONE',
          createdAt: '2026-12-17T00:00:00Z',
          updatedAt: '2026-12-17T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_3',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 3, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-home-3') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const cc = await runner.crossCheckPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 3,
      harnessIds: ['agy', 'codex'],
    });

    expect(cc.combinedVerdict).toBe('Needs Work');
    expect(cc.combinedRisk).toBe('Medium');
    expect(cc.consensusFindings).toHaveLength(1);
    expect(cc.consensusFindings[0]?.severity).toBe('blocking');
    expect(cc.consensusFindings[0]?.harnessIds).toEqual(['agy', 'codex']);
    expect(cc.singleHarnessFindings).toHaveLength(1);

    const drafts = store.listDraftsByPr('github:acme/demo#3');
    expect(drafts).toHaveLength(2);
    const consensusDraft = drafts.find((d) => d.source === 'consensus');
    expect(consensusDraft?.harnessIds).toEqual(['agy', 'codex']);

    const agySession = store.getSession(cc.sessionIds['agy']!);
    expect(agySession?.toolTrace).toEqual([
      { kind: 'tool', toolName: 'read_file', detail: 'index.ts:1-20' },
    ]);
  });

  it('starts direct PR chat without prior review, preserves lastReviewedSha, and resumes via follow-up', async () => {
    const resumedSessionIds: string[] = [];
    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-chat-1' };
        yield {
          type: 'text_delta',
          delta: 'Export `x` is a constant number with no external callers.',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(opts): AsyncIterable<HarnessEvent> {
        resumedSessionIds.push(opts.sessionId);
        yield { type: 'session_id', sessionId: opts.sessionId };
        yield {
          type: 'text_delta',
          delta: 'Confirmed: no tests reference `x` either.',
        };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);

    const mockForge: ForgeProvider = {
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
          title: 'Chat PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/chat',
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
          body: '',
          nodeId: 'PR_CHAT',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 9, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({
        homeDir: path.join(tmpRoot, 'rh-home-chat'),
      }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const chat1 = await runner.chatPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 9,
      question: 'Who calls export x?',
    });

    expect(chat1.session.mode).toBe('chat');
    expect(chat1.session.walkthroughMarkdown).toBe('');
    expect(chat1.actionPlan).toBeNull();
    expect(chat1.answerMarkdown).toBe(
      'Export `x` is a constant number with no external callers.',
    );
    expect(store.getPrState('github:acme/demo#9')?.lastReviewedSha ?? null).toBeNull();

    const msgsAfterTurn1 = store.listSessionMessages(chat1.session.id);
    expect(msgsAfterTurn1).toHaveLength(2);
    expect(msgsAfterTurn1[0]).toMatchObject({
      role: 'user',
      content: 'Who calls export x?',
    });
    expect(msgsAfterTurn1[1]).toMatchObject({
      role: 'assistant',
      content: 'Export `x` is a constant number with no external callers.',
    });

    const chat2 = await runner.sendFollowUp({
      sessionId: chat1.session.id,
      question: 'What about tests?',
    });

    expect(resumedSessionIds).toEqual(['ext-chat-1']);
    expect(chat2.answerMarkdown).toBe(
      'Confirmed: no tests reference `x` either.',
    );
    expect(store.getPrState('github:acme/demo#9')?.lastReviewedSha ?? null).toBeNull();
  });

  it('injects linked issues and user-local review skills into prompt and persists contextSources', async () => {
    const userHome = path.join(tmpRoot, 'mock-home');
    const rhHome = path.join(userHome, '.review-hub');
    await fs.mkdir(path.join(userHome, '.claude/skills/pr-review'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(userHome, '.claude/skills/pr-review/SKILL.md'),
      '---\nname: pr-review\ndescription: Review pull requests for safety\n---\nVerify all error paths.',
    );

    let capturedPrompt = '';
    const mockDriver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.5.17' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        capturedPrompt = opts.prompt;
        yield { type: 'session_id', sessionId: 'ext-ctx-1' };
        yield {
          type: 'text_delta',
          delta:
            'Reviewed with context.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Looks good.","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(mockDriver);

    const mockForge: ForgeProvider = {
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
          title: 'Handle edge case',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/ctx',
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
          body: 'Fixes #55',
          nodeId: 'PR_CTX',
          commitsCount: 1,
          linkedIssues: [
            {
              number: 55,
              owner,
              repo,
              title: 'Crash when payload is empty',
              body: 'Ensure handler returns 400 on empty payload.',
              url: `https://github.com/${owner}/${repo}/issues/55`,
              state: 'OPEN',
              labels: ['bug'],
              relation: 'closing',
              comments: [],
            },
          ],
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 12, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: rhHome }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
      },
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });

    const res = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 12,
    });

    expect(capturedPrompt).toContain('## Linked Issues');
    expect(capturedPrompt).toContain('Crash when payload is empty');
    expect(capturedPrompt).toContain('Always check error handling.');
    expect(capturedPrompt).toContain('Verify all error paths.');

    expect(res.session.contextSources).toEqual([
      { path: 'AGENTS.md', source: 'repo', kind: 'agent-md' },
      {
        path: '~/.claude/skills/pr-review/SKILL.md',
        source: 'user',
        kind: 'skill',
        label: 'pr-review',
        reason: 'user review skill',
      },
    ]);
    expect(store.getSession(res.session.id)?.contextSources).toEqual(
      res.session.contextSources,
    );
  });

  it('persists rotated externalSessionId, rejects concurrent follow-ups, and preserves latest session state', async () => {
    let releaseFollowUp!: () => void;
    const followUpGate = new Promise<void>((resolve) => {
      releaseFollowUp = resolve;
    });
    let followUpStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      followUpStarted = resolve;
    });

    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-initial' };
        yield {
          type: 'text_delta',
          delta:
            'Initial.\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Initial","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        followUpStarted();
        await followUpGate;
        yield { type: 'session_id', sessionId: 'ext-rotated-2' };
        yield { type: 'tool_call', toolName: 'read_file', inputSummary: 'index.ts' };
        yield { type: 'text_delta', delta: 'Follow-up answer.' };
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const mockForge: ForgeProvider = {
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
          title: 'PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/rot',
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
          body: '',
          nodeId: 'PR_ROT',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            { path: 'index.ts', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
          ],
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
        return { owner: 'acme', repo: 'demo', number: 30, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-rot') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const turn1 = await runner.reviewPullRequest({ owner: 'acme', repo: 'demo', number: 30 });
    const pFollowUp = runner.sendFollowUp({ sessionId: turn1.session.id, question: 'Check rotation?' });
    await startedPromise;

    await expect(
      runner.sendFollowUp({ sessionId: turn1.session.id, question: 'Concurrent?' }),
    ).rejects.toThrow(/already has a running turn/);

    // Mutate walkthrough/toolTrace while follow-up is in flight to verify latest row is re-read
    store.updateSession(turn1.session.id, {
      walkthroughMarkdown: 'Latest walkthrough.',
      toolTrace: [{ kind: 'tool', toolName: 'grep', detail: 'foo' }],
    });

    releaseFollowUp();
    const turn2 = await pFollowUp;
    expect(turn2.session.externalSessionId).toBe('ext-rotated-2');
    expect(turn2.session.walkthroughMarkdown).toContain('Latest walkthrough.');
    expect(turn2.session.toolTrace?.map((t) => t.toolName)).toEqual(['grep', 'read_file']);
  });

  it('aborts crossCheck when signal is pre-aborted and skips draft/state writes when no actionPlan exists', async () => {
    const makePlainDriver = (id: string): HarnessDriver => ({
      id,
      label: id,
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'text_delta', delta: 'Plain prose with no action plan JSON.' };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    });

    const harnesses = new HarnessRegistry();
    harnesses.register(makePlainDriver('h1'));
    harnesses.register(makePlainDriver('h2'));

    const mockForge: ForgeProvider = {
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
          title: 'Plain crossCheck',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/plain',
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
          body: '',
          nodeId: 'PR_CC_PLAIN',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            { path: 'index.ts', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
          ],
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
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-cc-plain') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const controller = new AbortController();
    controller.abort();
    await expect(
      runner.crossCheckPullRequest({
        owner: 'acme',
        repo: 'demo',
        number: 31,
        harnessIds: ['h1', 'h2'],
        signal: controller.signal,
      }),
    ).rejects.toThrow(/cancelled/i);

    store.createDraft({
      prId: 'github:acme/demo#31',
      file: 'index.ts',
      line: 1,
      source: 'ai',
      harnessIds: ['h1'],
      body: 'Existing draft should survive',
    });

    const noPlanEvents: Array<{ type: string; result?: { combinedVerdict: unknown; combinedRisk: unknown } }> = [];
    const noPlanRes = await runner.crossCheckPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 31,
      harnessIds: ['h1', 'h2'],
      onEvent: (ev) => {
        if (ev.type === 'crosscheck_completed') {
          noPlanEvents.push(ev);
        }
      },
    });
    expect(noPlanRes.combinedVerdict).toBeNull();
    expect(noPlanRes.combinedRisk).toBeNull();
    expect(noPlanEvents).toHaveLength(1);
    expect(noPlanEvents[0]?.result?.combinedVerdict).toBeNull();
    expect(noPlanEvents[0]?.result?.combinedRisk).toBeNull();
    expect(store.getPrState('github:acme/demo#31')).toBeNull();
    expect(store.listDraftsByPr('github:acme/demo#31')).toHaveLength(1);
  });

  it('re-checks running status synchronously before starting follow-up, aborts cross-checks before fetching, and picks primarySessionId with an actionPlan', async () => {
    let forgeFetchCount = 0;
    let driverDetected = false;
    const driverA: HarnessDriver = {
      id: 'h-noplan',
      label: 'NoPlan',
      kind: 'acp',
      async detect() {
        driverDetected = true;
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-noplan' };
        yield { type: 'text_delta', delta: 'Prose only, no action plan.' };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };
    const driverB: HarnessDriver = {
      id: 'h-plan',
      label: 'WithPlan',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        await new Promise((r) => setTimeout(r, 15));
        yield { type: 'session_id', sessionId: 'ext-plan' };
        yield {
          type: 'text_delta',
          delta:
            'Reviewed.\n```json:review_action_plan\n' +
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Low',
              summary: 'Has plan.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'nit',
                  confidence: 90,
                  message: 'nit: export type',
                },
              ],
            }) +
            '\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driverA);
    harnesses.register(driverB);

    const mockForge: ForgeProvider = {
      name: 'github',
      async checkAuth() {
        return { authenticated: true, username: 'dev', host: 'github.com' };
      },
      async listReviewRequests() {
        return [];
      },
      async getPullRequest(owner, repo, number) {
        forgeFetchCount += 1;
        return {
          id: `github:${owner}/${repo}#${number}`,
          forge: 'github',
          owner,
          repo,
          number,
          title: 'Race & Primary',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/race',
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
          body: '',
          nodeId: 'PR_RACE',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            { path: 'index.ts', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
          ],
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
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-race') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/demo': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    // 1. Pre-aborted crossCheckPullRequest & crossCheckLocalTarget exit before fetching/detecting
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      runner.crossCheckPullRequest({
        owner: 'acme',
        repo: 'demo',
        number: 42,
        harnessIds: ['h-noplan', 'h-plan'],
        signal: aborted.signal,
      }),
    ).rejects.toThrow(/cancelled before start/i);
    expect(forgeFetchCount).toBe(0);
    expect(driverDetected).toBe(false);

    await expect(
      runner.crossCheckLocalTarget({
        target: {
          id: 'local:abcdef012345:12345678',
          workspaceId: 'abcdef012345',
          repoName: 'demo',
          repoPath: localRepo,
          isWorktree: false,
          branch: 'feat/local',
          baseRef: 'main',
          baseSha: headSha,
          headSha,
          snapshotId: 'snap1234',
          diffMode: 'uncommitted',
          availableDiffModes: ['uncommitted'],
          aheadCount: 0,
          dirtyFileCount: 1,
          untrackedFileCount: 0,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          isDefaultBranch: false,
          updatedAt: '2026-12-17T00:00:00Z',
        },
        diff: {
          prId: 'local:abcdef012345:12345678',
          baseSha: headSha,
          headSha: 'snap1234',
          rawDiff: '+export const x = 1;',
          files: [
            { path: 'index.ts', status: 'modified', additions: 1, deletions: 0, patch: '', isBinary: false },
          ],
        },
        harnessIds: ['h-noplan', 'h-plan'],
        signal: aborted.signal,
      }),
    ).rejects.toThrow(/cancelled before start/i);
    expect(driverDetected).toBe(false);

    // 2. crossCheckContext selects primarySessionId from the success with an actionPlan
    const ccResult = await runner.crossCheckPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 42,
      harnessIds: ['h-noplan', 'h-plan'],
    });
    const drafts = store.listDraftsByPr('github:acme/demo#42');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.sessionId).toBe(ccResult.sessionIds['h-plan']);
    expect(ccResult.sessionIds['h-plan']).not.toBe(ccResult.sessionIds['h-noplan']);

    // 3. sendFollowUp re-checks status === 'running' right before updating status
    const sess = store.createSession({
      prId: 'github:acme/demo#42',
      headSha,
      harnessId: 'h-noplan',
      externalSessionId: 'ext-fu-race',
      mode: 'full',
      status: 'completed',
      workspacePath: localRepo,
    });
    const origDetect = driverA.detect.bind(driverA);
    driverA.detect = async () => {
      // Simulate another caller flipping the session to running while resolving the driver.
      store.updateSession(sess.id, { status: 'running' });
      return origDetect();
    };
    await expect(
      runner.sendFollowUp({ sessionId: sess.id, question: 'Duplicate?' }),
    ).rejects.toThrow(/already has a running turn/);
    expect(store.listSessionMessages(sess.id)).toHaveLength(0);
  });

  it('resolves effective model precedence and records model on session_started and ReviewSession', async () => {
    const baseConfig = {
      defaultModels: { agy: 'gemini-pro', codex: 'o4-mini' },
      linkedRepos: { 'acme/demo': localRepo },
      watchedRepos: [],
      localRepos: [],
      customAcpHarnesses: [],
      rubricGlobs: ['AGENTS.md'],
      discoverLocalContext: false,
    };

    expect(resolveEffectiveModel(undefined, 'agy', baseConfig)).toBe('gemini-pro');
    expect(resolveEffectiveModel('', 'agy', baseConfig)).toBeUndefined();
    expect(resolveEffectiveModel('   ', 'agy', baseConfig)).toBeUndefined();
    expect(resolveEffectiveModel('custom-m', 'agy', baseConfig)).toBe('custom-m');

    const observedModels: Array<string | undefined> = [];
    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Agy Mock',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        observedModels.push(opts.model);
        yield { type: 'session_id', sessionId: 'ext-model-1' };
        yield {
          type: 'text_delta',
          delta:
            'OK\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Looks good","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };
    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const mockForge: ForgeProvider = {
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
          title: 'Model PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/model',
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
          body: '',
          nodeId: 'PR_M',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 77, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-model') }),
      harnesses,
      config: baseConfig,
    });

    const startedEvents: Array<{ harnessId: string; model?: string }> = [];
    const res1 = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 77,
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_started') {
          startedEvents.push({ harnessId: ev.harnessId, model: ev.model });
        }
      },
    });
    expect(observedModels[0]).toBe('gemini-pro');
    expect(res1.session.model).toBe('gemini-pro');
    expect(startedEvents[0]).toEqual({ harnessId: 'agy', model: 'gemini-pro' });

    const res2 = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 77,
      harnessId: 'agy',
      model: '',
      onEvent: (ev) => {
        if (ev.type === 'session_started') {
          startedEvents.push({ harnessId: ev.harnessId, model: ev.model });
        }
      },
    });
    expect(observedModels[1]).toBeUndefined();
    expect(res2.session.model).toBeNull();
    expect(startedEvents[1]).toEqual({ harnessId: 'agy', model: undefined });
  });

  it('persists resolved runtime model from driver without mutating config.defaultModels', async () => {
    const config = {
      defaultModels: { codex: 'configured-codex' },
      linkedRepos: { 'acme/demo': localRepo },
      watchedRepos: [],
      localRepos: [],
      customAcpHarnesses: [],
      rubricGlobs: ['AGENTS.md'],
      discoverLocalContext: false,
    };
    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Agy Mock',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-res-1' };
        yield { type: 'model_resolved', model: 'gemini-4-neon-high' };
        yield {
          type: 'text_delta',
          delta:
            'OK\n```json:review_action_plan\n{"verdict":"LGTM","risk":"Low","summary":"Clean","draft_comments":[]}\n```',
        };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };
    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const mockForge: ForgeProvider = {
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
          title: 'Resolved Model PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/resolved',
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
          body: '',
          nodeId: 'PR_RES',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: '',
          files: [],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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
        return { owner: 'acme', repo: 'demo', number: 78, host: 'github.com' };
      },
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-res-model') }),
      harnesses,
      config,
    });

    const modelEvents: Array<{ sessionId: string; model: string }> = [];
    const res = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 78,
      harnessId: 'agy',
      model: '',
      onEvent: (ev) => {
        if (ev.type === 'session_model') {
          modelEvents.push({ sessionId: ev.sessionId, model: ev.model });
        }
      },
    });

    expect(modelEvents).toEqual([
      { sessionId: res.session.id, model: 'gemini-4-neon-high' },
    ]);
    expect(res.session.model).toBe('gemini-4-neon-high');
    expect(store.getSession(res.session.id)?.model).toBe('gemini-4-neon-high');
    expect(config.defaultModels).toEqual({ codex: 'configured-codex' });
  });

  it('uses defaultReviewSkill, minConfidence, and case-insensitive linkedRepos in chatPullRequest and chatLocalTarget', async () => {
    const skillDir = path.join(localRepo, '.claude', 'skills', 'chat-skill');
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: chat-skill\ndescription: Chat skill\n---\nCHAT_SKILL_SENTINEL',
    );
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add chat skill']);
    const skillSha = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();

    const prompts: string[] = [];
    const driver: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(opts): AsyncIterable<HarnessEvent> {
        prompts.push(opts.prompt);
        yield { type: 'text_delta', delta: 'Looks fine.' };
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    };
    const harnesses = new HarnessRegistry();
    harnesses.register(driver);

    const mockForge: ForgeProvider = {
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
          title: 'Chat skill test',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/chat',
          baseSha: headSha,
          headSha: skillSha,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'NONE',
          createdAt: '2026-12-17T00:00:00Z',
          updatedAt: '2026-12-17T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_CHAT',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha: skillSha,
          rawDiff: '+const a = 1;',
          files: [],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-chat-skill') }),
      harnesses,
      config: {
        linkedRepos: { 'ACME/DEMO': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        minConfidence: 93,
        defaultReviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: '.claude/skills/chat-skill/SKILL.md',
        },
      },
    });

    const validChatEvents: Array<{ type: string; message?: string }> = [];
    await runner.chatPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 5,
      question: 'Check security?',
      onEvent: (ev) => {
        if (ev.type === 'session_started' || ev.type === 'session_warning') {
          validChatEvents.push({
            type: ev.type,
            ...(ev.type === 'session_warning' ? { message: ev.message } : {}),
          });
        }
      },
    });
    expect(validChatEvents.map((e) => e.type)).toEqual(['session_started']);
    expect(prompts[0]).toContain('CHAT_SKILL_SENTINEL');
    expect(prompts[0]).toContain('>= 93');
    expect(prompts[0]).toContain('"confidence": 93');

    await runner.chatLocalTarget({
      target: {
        id: 'local:demo',
        workspaceId: 'ws-demo',
        repoPath: localRepo,
        repoName: 'demo',
        branch: 'main',
        baseRef: 'main',
        diffMode: 'uncommitted',
        headSha: skillSha,
        snapshotId: skillSha,
        additions: 1,
        deletions: 0,
        changedFiles: 1,
        aheadCount: 0,
        dirtyFileCount: 0,
        untrackedFileCount: 0,
        updatedAt: '2026-12-17T00:00:00Z',
      },
      diff: {
        prId: 'local:demo',
        baseSha: skillSha,
        headSha: skillSha,
        rawDiff: '+const a = 1;',
        files: [],
      },
      question: 'Any edge cases?',
    });
    expect(prompts[1]).toContain('CHAT_SKILL_SENTINEL');
    expect(prompts[1]).toContain('>= 93');

    const fallbackRunner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-chat-fallback') }),
      harnesses,
      config: {
        linkedRepos: { 'ACME/DEMO': localRepo },
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: [],
        discoverLocalContext: false,
        defaultReviewSkill: {
          mode: 'skill',
          source: 'repo',
          path: 'missing-review.md',
        },
      },
    });
    const fallbackEvents: Array<{
      type: string;
      sessionId?: string;
      prId?: string;
      message?: string;
    }> = [];
    const fallbackChat = await fallbackRunner.chatPullRequest({
      owner: 'acme',
      repo: 'demo',
      number: 5,
      question: 'Fallback check?',
      onEvent: (ev) => {
        if (ev.type === 'session_started' || ev.type === 'session_warning') {
          fallbackEvents.push({
            type: ev.type,
            sessionId: ev.sessionId,
            prId: ev.prId,
            ...(ev.type === 'session_warning' ? { message: ev.message } : {}),
          });
        }
      },
    });
    expect(fallbackChat.warnings.some((w) => w.includes('missing-review.md'))).toBe(true);
    expect(fallbackEvents.map((e) => e.type)).toEqual([
      'session_started',
      'session_warning',
    ]);
    expect(fallbackEvents[1]).toMatchObject({
      type: 'session_warning',
      sessionId: fallbackChat.session.id,
      prId: 'github:acme/demo#5',
    });
    expect(fallbackEvents[1]?.message).toContain('missing-review.md');
    await expect(
      fallbackRunner.chatPullRequest({
        owner: 'acme',
        repo: 'demo',
        number: 5,
        question: 'Explicit missing?',
        reviewSkill: { mode: 'skill', source: 'repo', path: 'missing-review.md' },
      }),
    ).rejects.toThrow();

    // Non-missing security/validation errors in defaultReviewSkill MUST NOT fall back
    const outsideSkill = path.join(tmpRoot, 'outside-secret.md');
    await fs.writeFile(outsideSkill, 'SECRET_OUTSIDE_SKILL');
    await fs.symlink(outsideSkill, path.join(localRepo, 'escape-skill.md'));
    await execFile('git', ['-C', localRepo, 'add', 'escape-skill.md']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'add escaping symlink']);
    const escapeSha = (await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])).stdout.trim();
    const escapeForge: ForgeProvider = {
      ...mockForge,
      async getPullRequest(owner, repo, number) {
        const pr = await mockForge.getPullRequest(owner, repo, number);
        return { ...pr, headSha: escapeSha };
      },
      async getPullRequestDiff(owner, repo, number) {
        const diff = await mockForge.getPullRequestDiff(owner, repo, number);
        return { ...diff, headSha: escapeSha };
      },
    };
    for (const badPath of ['../../etc/passwd', 'bad-script.sh', 'escape-skill.md']) {
      const badRunner = new ReviewRunner({
        forge: escapeForge,
        store,
        worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-chat-bad') }),
        harnesses,
        config: {
          linkedRepos: { 'ACME/DEMO': localRepo },
          watchedRepos: [],
          customAcpHarnesses: [],
          rubricGlobs: [],
          discoverLocalContext: false,
          defaultReviewSkill: { mode: 'skill', source: 'repo', path: badPath },
        },
      });
      await expect(
        badRunner.chatPullRequest({
          owner: 'acme',
          repo: 'demo',
          number: 5,
          question: `Bad default skill ${badPath}?`,
        }),
        badPath,
      ).rejects.toThrow();
    }
  });

  it('reuses localRepos by origin remote, persists session diagnostics, and persists/clears crossCheckResult', async () => {
    await execFile('git', [
      '-C',
      localRepo,
      'remote',
      'add',
      'origin',
      'git@github.com:acme/local-reuse.git',
    ]);

    const driverA: HarnessDriver = {
      id: 'agy',
      label: 'Mock Agy',
      kind: 'acp',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-a' };
        yield {
          type: 'text_delta',
          delta: [
            'Walkthrough from Agy.',
            '```json',
            JSON.stringify({
              verdict: 'Needs Work',
              risk: 'High',
              summary: 'Null deref on line 1.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'blocking',
                  confidence: 95,
                  message: 'Null deref when x is undefined.',
                },
                {
                  file: 'index.ts',
                  line: 2,
                  side: 'RIGHT',
                  severity: 'nit',
                  confidence: 40,
                  message: 'Speculative low-confidence nit.',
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
        yield { type: 'done', fullText: '' };
      },
    };
    const driverB: HarnessDriver = {
      id: 'codex',
      label: 'Mock Codex',
      kind: 'codex',
      async detect() {
        return { available: true, version: '1.0.0' };
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'session_id', sessionId: 'ext-b' };
        yield {
          type: 'text_delta',
          delta: [
            'Walkthrough from Codex.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM with Nits',
              risk: 'Medium',
              summary: 'Minor issue.',
              draft_comments: [
                {
                  file: 'index.ts',
                  line: 1,
                  side: 'RIGHT',
                  severity: 'blocking',
                  confidence: 90,
                  message: 'Null deref when x is undefined.',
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
        yield { type: 'done', fullText: '' };
      },
    };

    const harnesses = new HarnessRegistry();
    harnesses.register(driverA);
    harnesses.register(driverB);

    const mockForge: ForgeProvider = {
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
          title: 'Local reuse & diagnostics PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/p3',
          baseSha: headSha,
          headSha,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'NONE',
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_P3',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff(owner, repo, number) {
        return {
          prId: `github:${owner}/${repo}#${number}`,
          baseSha: headSha,
          headSha,
          rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
          files: [
            {
              path: 'index.ts',
              status: 'modified',
              additions: 1,
              deletions: 0,
              patch: '',
              isBinary: false,
            },
          ],
        };
      },
      async getCommitRangeDiff() {
        throw new Error('not needed');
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

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-p3') }),
      harnesses,
      config: {
        linkedRepos: {},
        localRepos: [localRepo],
        watchedRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const prId = 'github:acme/local-reuse#12';
    let persistedBeforeCrossCheckEvent = false;
    const ccResult = await runner.crossCheckPullRequest({
      owner: 'acme',
      repo: 'local-reuse',
      number: 12,
      harnessIds: ['agy', 'codex'],
      onEvent: (ev) => {
        if (ev.type === 'crosscheck_completed') {
          persistedBeforeCrossCheckEvent =
            store.getPrState(prId)?.crossCheckResult?.headSha === headSha;
        }
      },
    });
    expect(persistedBeforeCrossCheckEvent).toBe(true);
    expect(store.getPrState(prId)?.crossCheckResult).toEqual(ccResult);

    // Single-harness full review persists warnings & filteredLowConfidenceCount
    // and clears stale crossCheckResult BEFORE session_completed fires.
    let completedEventSession: ReturnType<typeof store.getSession> = null;
    let clearedBeforeSessionCompleted = false;
    const single = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'local-reuse',
      number: 12,
      harnessId: 'agy',
      onEvent: (ev) => {
        if (ev.type === 'session_completed') {
          completedEventSession = ev.session;
          clearedBeforeSessionCompleted =
            store.getPrState(prId)?.crossCheckResult === null;
        }
      },
    });

    expect(clearedBeforeSessionCompleted).toBe(true);
    expect(store.getPrState(prId)?.crossCheckResult).toBeNull();
    expect(single.session.filteredLowConfidenceCount).toBe(1);
    expect(
      single.session.warnings?.some((w) => w.includes('fallback ```json block')),
    ).toBe(true);
    expect(completedEventSession?.filteredLowConfidenceCount).toBe(1);
    expect(completedEventSession?.warnings).toEqual(single.session.warnings);
    expect(store.getSession(single.session.id)?.filteredLowConfidenceCount).toBe(1);

    // Local target cross-check persists crossCheckResult and single-harness local review clears it
    const localTarget = {
      id: 'local:abcdef012345:branch',
      workspaceId: 'abcdef012345',
      repoName: 'local-reuse',
      repoPath: localRepo,
      isWorktree: false,
      branch: 'feat/local',
      baseRef: 'main',
      baseSha: headSha,
      headSha,
      snapshotId: headSha,
      diffMode: 'branch' as const,
      availableDiffModes: ['branch' as const],
      aheadCount: 1,
      dirtyFileCount: 0,
      untrackedFileCount: 0,
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      isDefaultBranch: false,
      updatedAt: '2026-12-20T00:00:00Z',
    };
    const localDiff = {
      prId: localTarget.id,
      baseSha: headSha,
      headSha,
      rawDiff: 'diff --git a/index.ts b/index.ts\n+export const x = 1;',
      files: [
        {
          path: 'index.ts',
          status: 'modified' as const,
          additions: 1,
          deletions: 0,
          patch: '',
          isBinary: false,
        },
      ],
    };

    const localCc = await runner.crossCheckLocalTarget({
      target: localTarget,
      diff: localDiff,
      harnessIds: ['agy', 'codex'],
    });
    expect(store.getPrState(localTarget.id)?.crossCheckResult).toEqual(localCc);

    await runner.reviewLocalTarget({
      target: localTarget,
      diff: localDiff,
      harnessId: 'codex',
    });
    expect(store.getPrState(localTarget.id)?.crossCheckResult).toBeNull();
  });

  it('falls back to local worktree git diff on GitHub HTTP 406 too_large and propagates non-406 errors', async () => {
    // Create a second commit so baseSha..headSha has a real diff
    const baseSha = headSha;
    await fs.writeFile(path.join(localRepo, 'index.ts'), 'export const x = 2;\n');
    await execFile('git', ['-C', localRepo, 'add', '.']);
    await execFile('git', ['-C', localRepo, 'commit', '-m', 'update x']);
    const nextHeadSha = (
      await execFile('git', ['-C', localRepo, 'rev-parse', 'HEAD'])
    ).stdout.trim();

    let capturedPrompt = '';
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
          delta: [
            'Reviewed oversized PR via local worktree diff.',
            '```json:review_action_plan',
            JSON.stringify({
              verdict: 'LGTM',
              risk: 'Low',
              summary: 'Safe value bump.',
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

    let diffError: Error = new Error(
      'GitHub REST HTTP 406 for /repos/acme/big/pulls/8: {"message":"Sorry, the diff exceeded the maximum number of lines (20000).","errors":[{"code":"too_large"}]}',
    );

    const mockForge: ForgeProvider = {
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
          title: 'Oversized PR',
          url: `https://github.com/${owner}/${repo}/pull/${number}`,
          state: 'OPEN',
          isDraft: false,
          author: { login: 'alice' },
          baseRef: 'main',
          headRef: 'feat/big',
          baseSha,
          headSha: nextHeadSha,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'NONE',
          createdAt: '2026-12-21T00:00:00Z',
          updatedAt: '2026-12-21T00:00:00Z',
          labels: [],
          body: '',
          nodeId: 'PR_8',
          commitsCount: 1,
        };
      },
      async getPullRequestDiff() {
        throw diffError;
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
    };

    const runner = new ReviewRunner({
      forge: mockForge,
      store,
      worktrees: new WorktreeManager({ homeDir: path.join(tmpRoot, 'rh-406') }),
      harnesses,
      config: {
        linkedRepos: { 'acme/big': localRepo },
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        discoverLocalContext: false,
      },
    });

    const result = await runner.reviewPullRequest({
      owner: 'acme',
      repo: 'big',
      number: 8,
      harnessId: 'agy',
    });

    expect(capturedPrompt).toContain('+export const x = 2;');
    expect(result.warnings.some((w) => w.includes('HTTP 406'))).toBe(true);
    expect(result.session.warnings?.some((w) => w.includes('HTTP 406'))).toBe(true);

    // Non-406 errors must NOT trigger local diff fallback
    diffError = new Error(
      'GitHub REST HTTP 403 for /repos/acme/big/pulls/8: API rate limit exceeded',
    );
    await expect(
      runner.reviewPullRequest({
        owner: 'acme',
        repo: 'big',
        number: 8,
        harnessId: 'agy',
      }),
    ).rejects.toThrow(/HTTP 403/);
  });
});
