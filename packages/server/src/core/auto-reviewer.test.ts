import type { PullRequestSummary, ReviewHubConfig } from '@review-hub/shared';
import { describe, expect, it, vi } from 'vitest';
import type { ForgeProvider } from '../forge/provider.js';
import { ReviewHubStore } from '../store/db.js';
import { AutoReviewer } from './auto-reviewer.js';
import type { DeltaVerifier } from './delta.js';
import type { ReviewRunner } from './review-runner.js';

function makePr(overrides: Partial<PullRequestSummary> & { number: number }): PullRequestSummary {
  return {
    id: `github:acme/app#${overrides.number}`,
    forge: 'github',
    owner: 'acme',
    repo: 'app',
    number: overrides.number,
    title: `PR #${overrides.number}`,
    url: `https://github.com/acme/app/pull/${overrides.number}`,
    state: 'OPEN',
    isDraft: false,
    author: { login: 'alice' },
    baseRef: 'main',
    headRef: `feat/${overrides.number}`,
    baseSha: '1111111',
    headSha: `head${overrides.number}abc`,
    additions: 10,
    deletions: 2,
    changedFiles: 1,
    ciStatus: 'SUCCESS',
    reviewState: 'NONE',
    createdAt: '2026-12-18T00:00:00Z',
    updatedAt: '2026-12-18T00:00:00Z',
    labels: [],
    ...overrides,
  };
}

describe('AutoReviewer', () => {
  it('skips drafts, dismissed, and active PRs; runs full review & delta verify within maxPerPoll', async () => {
    const store = new ReviewHubStore(':memory:');
    try {
      const prDraft = makePr({ number: 1, isDraft: true });
      const prDismissed = makePr({ number: 2 });
      store.setDismissed(prDismissed.id, true);
      const prActive = makePr({ number: 3 });
      const prUnreviewed = makePr({ number: 4 });
      const prDelta = makePr({ number: 5, headSha: 'newsha555' });
      store.upsertPrState(prDelta.id, { lastReviewedSha: 'oldsha555' });
      const prOverCap = makePr({ number: 6 });

      const forge = {
        listReviewRequests: vi.fn(async () => [
          prDraft,
          prDismissed,
          prActive,
          prUnreviewed,
          prDelta,
          prOverCap,
        ]),
      } as unknown as ForgeProvider;

      const runner = {
        reviewPullRequest: vi.fn(async () => ({})),
      } as unknown as ReviewRunner;

      const deltaVerifier = {
        verifyFixes: vi.fn(async () => ({})),
      } as unknown as DeltaVerifier;

      const config: ReviewHubConfig = {
        linkedRepos: {},
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        autoReview: {
          enabled: true,
          verifyOnNewCommits: true,
          maxConcurrent: 1,
          maxPerPoll: 2,
          pollIntervalSeconds: 180,
          harnessId: 'codex',
        },
      };

      const activeJobs = new Map([
        ['existing', { controller: new AbortController(), prId: prActive.id }],
      ]);
      const events: unknown[] = [];

      const autoReviewer = new AutoReviewer({
        forge,
        store,
        runner,
        deltaVerifier,
        config,
        activeJobs,
        broadcast: (ev) => events.push(ev),
      });

      await autoReviewer.runPassNow();

      expect(runner.reviewPullRequest).toHaveBeenCalledTimes(1);
      expect(runner.reviewPullRequest).toHaveBeenCalledWith(
        expect.objectContaining({ number: 4, harnessId: 'codex' }),
      );
      expect(deltaVerifier.verifyFixes).toHaveBeenCalledTimes(1);
      expect(deltaVerifier.verifyFixes).toHaveBeenCalledWith(
        expect.objectContaining({
          number: 5,
          baseSha: 'oldsha555',
          harnessId: 'codex',
        }),
      );
      expect(events.length).toBeGreaterThanOrEqual(2);
      autoReviewer.stop();
    } finally {
      store.close();
    }
  });

  it('does not retry a PR HEAD SHA after a non-aborted failure', async () => {
    const store = new ReviewHubStore(':memory:');
    try {
      const pr = makePr({ number: 10, headSha: 'failsha10' });
      const forge = {
        listReviewRequests: vi.fn(async () => [pr]),
      } as unknown as ForgeProvider;
      const runner = {
        reviewPullRequest: vi.fn(async () => {
          throw new Error('boom');
        }),
      } as unknown as ReviewRunner;
      const deltaVerifier = {
        verifyFixes: vi.fn(async () => ({})),
      } as unknown as DeltaVerifier;
      const config: ReviewHubConfig = {
        linkedRepos: {},
        watchedRepos: [],
        localRepos: [],
        customAcpHarnesses: [],
        rubricGlobs: ['AGENTS.md'],
        autoReview: {
          enabled: true,
          verifyOnNewCommits: true,
          maxConcurrent: 1,
          maxPerPoll: 3,
          pollIntervalSeconds: 180,
        },
      };

      const autoReviewer = new AutoReviewer({
        forge,
        store,
        runner,
        deltaVerifier,
        config,
        activeJobs: new Map(),
        broadcast: () => undefined,
      });

      await autoReviewer.runPassNow();
      await autoReviewer.runPassNow();
      expect(runner.reviewPullRequest).toHaveBeenCalledTimes(1);
      autoReviewer.stop();
    } finally {
      store.close();
    }
  });
});
