import { describe, expect, it } from 'vitest';
import type { InboxPullRequest } from './api.js';
import {
  type AdHocPrEntry,
  buildLoadedRepoCountMap,
  buildTargetDeepLinkUrl,
  buildVisibleNavTargets,
  classifyPrTurnStatus,
  collectExpandedOrderedPrs,
  computePrStackMap,
  countActiveSecondaryFilters,
  filterInboxPrs,
  findNextNeedsReviewPr,
  formatInboxGroupLabel,
  formatInboxSortLabel,
  formatPrDeepLinkParam,
  groupInboxPrs,
  INBOX_DEFAULT_LIMIT,
  INBOX_MAX_LIMIT,
  isBotPr,
  isPrAuthoredByViewer,
  listRepoOptions,
  mergeAdHocInboxPrs,
  nextInboxLimit,
  parseInboxSearchQuery,
  parsePrDeepLinkParam,
  resolveScopeAfterWatchRepo,
  shouldShowWatchedRepoZeroCount,
  sortInboxPrs,
  toggleInboxStatusFilter,
  toggleSizeSort,
} from './inbox-view.js';

function makePr(overrides: Partial<InboxPullRequest> & {
  owner: string;
  repo: string;
  number: number;
}): InboxPullRequest {
  const { owner, repo, number, ...rest } = overrides;
  return {
    id: `github:${owner}/${repo}#${number}`,
    forge: 'github',
    owner,
    repo,
    number,
    title: `PR #${number}`,
    url: `https://github.com/${owner}/${repo}/pull/${number}`,
    state: 'OPEN',
    isDraft: false,
    author: { login: 'alice' },
    baseRef: 'main',
    headRef: `feat/${number}`,
    baseSha: 'aaaa111',
    headSha: 'bbbb222',
    additions: 10,
    deletions: 5,
    changedFiles: 1,
    ciStatus: 'SUCCESS',
    reviewState: 'NONE',
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-17T00:00:00Z',
    labels: [],
    localState: null,
    activeDraftCount: 0,
    ...rest,
  };
}

describe('inbox-view helpers', () => {
  it('lists repository options sorted by count and disambiguates duplicate repo names', () => {
    const prs = [
      makePr({ owner: 'orgA', repo: 'core', number: 1 }),
      makePr({ owner: 'orgB', repo: 'core', number: 2 }),
      makePr({ owner: 'orgA', repo: 'web', number: 3 }),
      makePr({ owner: 'orgA', repo: 'web', number: 4 }),
    ];

    expect(listRepoOptions(prs)).toEqual([
      { slug: 'orgA/web', label: 'web', count: 2 },
      { slug: 'orgA/core', label: 'orgA/core', count: 1 },
      { slug: 'orgB/core', label: 'orgB/core', count: 1 },
    ]);
  });

  it('filters by hideDrafts, repoFilter, statusFilter, and search', () => {
    const prs = [
      makePr({
        owner: 'acme',
        repo: 'api',
        number: 10,
        title: 'Draft feature',
        isDraft: true,
      }),
      makePr({
        owner: 'acme',
        repo: 'api',
        number: 11,
        title: 'Fix auth token',
        localState: {
          prId: 'github:acme/api#11',
          starred: true,
          lastReviewedSha: null,
          lastReviewedAt: null,
          latestVerdict: 'Needs Work',
          latestRisk: 'Medium',
          latestSummary: null,
          updatedAt: '2026-12-17T00:00:00Z',
        },
      }),
      makePr({
        owner: 'acme',
        repo: 'ui',
        number: 12,
        title: 'Update styles',
        author: { login: 'bob' },
      }),
    ];

    expect(
      filterInboxPrs(prs, {
        search: '',
        statusFilter: 'All',
        repoFilter: null,
        hideDrafts: true,
      }).map((p) => p.number),
    ).toEqual([11, 12]);

    expect(
      filterInboxPrs(prs, {
        search: 'bob',
        statusFilter: 'Needs Review',
        aiVerdictFilter: 'Unreviewed',
        repoFilter: 'ACME/ui',
        hideDrafts: true,
      }).map((p) => p.number),
    ).toEqual([12]);

    expect(
      filterInboxPrs(prs, {
        search: '',
        statusFilter: 'All',
        aiVerdictFilter: 'Needs Work',
        repoFilter: null,
        hideDrafts: true,
      }).map((p) => p.number),
    ).toEqual([11]);

    expect(
      filterInboxPrs(prs, {
        search: 'acme/api#11',
        statusFilter: 'Starred',
        repoFilter: null,
        hideDrafts: false,
      }).map((p) => p.number),
    ).toEqual([11]);
  });

  it('sorts PRs by updated, smallest, largest, and priority', () => {
    const lgtmOld = makePr({
      owner: 'acme',
      repo: 'a',
      number: 1,
      additions: 5,
      deletions: 0,
      updatedAt: '2026-12-16T00:00:00Z',
      localState: {
        prId: 'github:acme/a#1',
        starred: false,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'LGTM',
        latestRisk: 'Low',
        latestSummary: null,
        updatedAt: '2026-12-16T00:00:00Z',
      },
    });
    const draftBig = makePr({
      owner: 'acme',
      repo: 'a',
      number: 2,
      isDraft: true,
      additions: 500,
      deletions: 200,
      updatedAt: '2026-12-18T12:00:00Z',
    });
    const unreviewedDelta = makePr({
      owner: 'acme',
      repo: 'a',
      number: 3,
      additions: 40,
      deletions: 10,
      hasNewCommits: true,
      updatedAt: '2026-12-17T10:00:00Z',
    });
    const starredPr = makePr({
      owner: 'acme',
      repo: 'a',
      number: 4,
      additions: 100,
      deletions: 20,
      updatedAt: '2026-12-15T00:00:00Z',
      localState: {
        prId: 'github:acme/a#4',
        starred: true,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'LGTM with Nits',
        latestRisk: 'Low',
        latestSummary: null,
        updatedAt: '2026-12-15T00:00:00Z',
      },
    });
    const needsWorkPr = makePr({
      owner: 'acme',
      repo: 'a',
      number: 5,
      additions: 20,
      deletions: 10,
      updatedAt: '2026-12-17T08:00:00Z',
      localState: {
        prId: 'github:acme/a#5',
        starred: false,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'Needs Work',
        latestRisk: 'High',
        latestSummary: null,
        updatedAt: '2026-12-17T08:00:00Z',
      },
    });

    const input = [lgtmOld, draftBig, unreviewedDelta, starredPr, needsWorkPr];

    expect(sortInboxPrs(input, 'updated').map((p) => p.number)).toEqual([
      2, 3, 5, 1, 4,
    ]);
    expect(sortInboxPrs(input, 'smallest').map((p) => p.number)).toEqual([
      1, 5, 3, 4, 2,
    ]);
    expect(sortInboxPrs(input, 'largest').map((p) => p.number)).toEqual([
      2, 4, 3, 5, 1,
    ]);
    expect(sortInboxPrs(input, 'priority').map((p) => p.number)).toEqual([
      4, // starred
      5, // Needs Work
      3, // Unreviewed + delta
      1, // LGTM
      2, // Draft last
    ]);
    expect(sortInboxPrs(input, 'ai_verdict').map((p) => p.number)).toEqual([
      5, // Needs Work (0)
      4, // LGTM with Nits (1)
      2, // Unreviewed newer (2)
      3, // Unreviewed older (2)
      1, // LGTM (3)
    ]);
  });

  it('classifies human review turn status accurately including Delta re-review', () => {
    expect(classifyPrTurnStatus({ reviewState: 'NONE', hasNewCommits: false })).toBe('Needs Review');
    expect(classifyPrTurnStatus({ reviewState: 'PENDING', hasNewCommits: false })).toBe('Needs Review');
    expect(classifyPrTurnStatus({ reviewState: 'DISMISSED', hasNewCommits: false })).toBe('Needs Review');
    expect(classifyPrTurnStatus({ reviewState: 'CHANGES_REQUESTED', hasNewCommits: false })).toBe('Waiting');
    expect(classifyPrTurnStatus({ reviewState: 'COMMENTED', hasNewCommits: false })).toBe('Waiting');
    expect(classifyPrTurnStatus({ reviewState: 'APPROVED', hasNewCommits: false })).toBe('Approved');
    // New commits flip Waiting/Approved back to Needs Review
    expect(classifyPrTurnStatus({ reviewState: 'CHANGES_REQUESTED', hasNewCommits: true })).toBe('Needs Review');
    expect(classifyPrTurnStatus({ reviewState: 'APPROVED', hasNewCommits: true })).toBe('Needs Review');
    // Fallback to external review SHA / timestamp when hasNewCommits is omitted
    expect(
      classifyPrTurnStatus({
        reviewState: 'CHANGES_REQUESTED',
        headSha: 'ccc3333',
        viewerReviewedSha: 'bbb2222',
      }),
    ).toBe('Needs Review');
    expect(
      classifyPrTurnStatus({
        reviewState: 'CHANGES_REQUESTED',
        headSha: 'ccc3333',
        viewerReviewedSha: 'ccc3333',
      }),
    ).toBe('Waiting');
    expect(
      classifyPrTurnStatus({
        reviewState: 'COMMENTED',
        headSha: 'ccc3333',
        viewerReviewedAt: '2026-12-15T10:00:00Z',
        headCommitPushedAt: '2026-12-16T10:00:00Z',
      }),
    ).toBe('Needs Review');
  });

  it('groups PRs by repo (auto-flattening single repo), human turn status, or none', () => {
    const p1 = makePr({
      owner: 'acme',
      repo: 'alpha',
      number: 1,
      reviewState: 'APPROVED',
      updatedAt: '2026-12-18T10:00:00Z',
      localState: {
        prId: 'github:acme/alpha#1',
        starred: false,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'LGTM',
        latestRisk: 'Low',
        latestSummary: null,
        updatedAt: '2026-12-18T10:00:00Z',
      },
    });
    const p2 = makePr({
      owner: 'other',
      repo: 'alpha',
      number: 2,
      reviewState: 'COMMENTED',
      updatedAt: '2026-12-18T08:00:00Z',
      localState: {
        prId: 'github:other/alpha#2',
        starred: false,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'Needs Work',
        latestRisk: 'Medium',
        latestSummary: null,
        updatedAt: '2026-12-18T08:00:00Z',
      },
    });
    const p3 = makePr({
      owner: 'acme',
      repo: 'alpha',
      number: 3,
      reviewState: 'NONE',
      updatedAt: '2026-12-17T08:00:00Z',
    });

    // Multi-repo preserves first-seen order and disambiguates duplicate repo names
    const repoGroups = groupInboxPrs([p1, p2, p3], 'repo');
    expect(repoGroups.map((g) => ({ key: g.key, label: g.label, nums: g.prs.map((p) => p.number) }))).toEqual([
      { key: 'acme/alpha', label: 'acme/alpha', nums: [1, 3] },
      { key: 'other/alpha', label: 'other/alpha', nums: [2] },
    ]);

    // Single repo auto-degrades to __flat__
    const singleRepo = groupInboxPrs([p1, p3], 'repo');
    expect(singleRepo).toHaveLength(1);
    expect(singleRepo[0]?.key).toBe('__flat__');

    // Status grouping follows human review turn-taking order
    const statusGroups = groupInboxPrs([p1, p2, p3], 'status');
    expect(statusGroups.map((g) => ({ key: g.key, nums: g.prs.map((p) => p.number) }))).toEqual([
      { key: 'Needs Review', nums: [3] },
      { key: 'Waiting', nums: [2] },
      { key: 'Approved', nums: [1] },
    ]);

    // None grouping is flat
    const flatGroups = groupInboxPrs([p1, p2], 'none');
    expect(flatGroups).toHaveLength(1);
    expect(flatGroups[0]?.key).toBe('__flat__');
  });

  it('parses structured search tokens and filters size tiers and turn status', () => {
    const parsed = parseInboxSearchQuery(
      'author:@alice size:L,XL ai:nits is:starred -is:draft retry',
    );
    expect(parsed.authors).toEqual(['alice']);
    expect(parsed.sizes).toEqual(['L', 'XL']);
    expect(parsed.aiVerdicts).toEqual(['LGTM with Nits']);
    expect(parsed.isFlags.has('starred')).toBe(true);
    expect(parsed.notIsFlags.has('draft')).toBe(true);
    expect(parsed.freeTerms).toEqual(['retry']);

    const p1 = makePr({
      owner: 'acme',
      repo: 'pay',
      number: 1,
      title: 'Fix retry loop',
      author: { login: 'alice' },
      reviewState: 'NONE',
      additions: 220,
      deletions: 40,
      localState: {
        prId: 'github:acme/pay#1',
        starred: true,
        lastReviewedSha: null,
        lastReviewedAt: null,
        latestVerdict: 'LGTM with Nits',
        latestRisk: 'Low',
        latestSummary: null,
        updatedAt: '2026-12-18T10:00:00Z',
      },
    });
    const p2 = makePr({
      owner: 'acme',
      repo: 'pay',
      number: 2,
      title: 'Follow up cleanup',
      author: { login: 'bob' },
      reviewState: 'CHANGES_REQUESTED',
      additions: 5,
      deletions: 2,
    });
    const p3 = makePr({
      owner: 'acme',
      repo: 'pay',
      number: 3,
      title: 'Ready to ship',
      author: { login: 'carol' },
      reviewState: 'APPROVED',
      additions: 6,
      deletions: 2,
    });

    const baseOpts = {
      statusFilter: 'All' as const,
      repoFilter: null,
      hideDrafts: false,
    };

    // Structured query + sizeFilter
    expect(
      filterInboxPrs([p1, p2, p3], {
        ...baseOpts,
        search: 'author:alice size:L ai:nits is:starred retry',
      }).map((p) => p.number),
    ).toEqual([1]);
    expect(
      filterInboxPrs([p1, p2, p3], {
        ...baseOpts,
        search: '',
        sizeFilter: 'XS',
      }).map((p) => p.number),
    ).toEqual([2, 3]);
    expect(
      filterInboxPrs([p1, p2, p3], { ...baseOpts, search: 'is:needs-review' }).map(
        (p) => p.number,
      ),
    ).toEqual([1]);
    expect(
      filterInboxPrs([p1, p2, p3], { ...baseOpts, search: 'is:waiting' }).map(
        (p) => p.number,
      ),
    ).toEqual([2]);
    expect(
      filterInboxPrs([p1, p2, p3], { ...baseOpts, search: 'is:approved' }).map(
        (p) => p.number,
      ),
    ).toEqual([3]);
    // Unknown is:/-is: flags are ignored rather than rejecting all PRs
    expect(
      filterInboxPrs([p1, p2, p3], { ...baseOpts, search: '-is:d' }).map(
        (p) => p.number,
      ),
    ).toEqual([1, 2, 3]);
    expect(
      filterInboxPrs([p1, p2, p3], { ...baseOpts, search: 'is:unknown-flag' }).map(
        (p) => p.number,
      ),
    ).toEqual([1, 2, 3]);
  });

  it('computes stacked PR chain positions safely including cyclic branches', () => {
    const a = makePr({ owner: 'acme', repo: 'core', number: 1, baseRef: 'main', headRef: 'feat/1' });
    const b = makePr({ owner: 'acme', repo: 'core', number: 2, baseRef: 'feat/1', headRef: 'feat/2' });
    const c = makePr({ owner: 'acme', repo: 'core', number: 3, baseRef: 'feat/2', headRef: 'feat/3' });
    const stacks = computePrStackMap([a, b, c]);
    expect(stacks.get(a.id)).toEqual({ index: 1, total: 3 });
    expect(stacks.get(b.id)).toEqual({ index: 2, total: 3, parentPrNumber: 1 });
    expect(stacks.get(c.id)).toEqual({ index: 3, total: 3, parentPrNumber: 2 });

    // Cycle guard
    const cyc1 = makePr({ owner: 'acme', repo: 'cyc', number: 10, baseRef: 'b', headRef: 'a' });
    const cyc2 = makePr({ owner: 'acme', repo: 'cyc', number: 11, baseRef: 'a', headRef: 'b' });
    const cycStacks = computePrStackMap([cyc1, cyc2]);
    expect(cycStacks.size).toBe(2);

    // Non-stacked default base branches and self-branch PRs (headRef === baseRef) do not link
    const backport = makePr({ owner: 'acme', repo: 'def', number: 20, baseRef: 'develop', headRef: 'main' });
    const feature = makePr({ owner: 'acme', repo: 'def', number: 21, baseRef: 'main', headRef: 'feat/x' });
    const sameRef = makePr({ owner: 'acme', repo: 'def', number: 22, baseRef: 'release/1', headRef: 'release/1' });
    const childOfSameRef = makePr({ owner: 'acme', repo: 'def', number: 23, baseRef: 'release/1', headRef: 'fix/1' });
    expect(computePrStackMap([backport, feature, sameRef, childOfSameRef]).size).toBe(0);
  });

  it('builds visible keyboard navigation targets honoring collapsed groups and __flat__', () => {
    const localTarget = {
      id: 'local:ws-1',
      workspaceId: 'ws-1',
      repoName: 'my-repo',
      repoPath: '/tmp/my-repo',
      branch: 'feat/local',
      baseRef: 'origin/main',
      isDefaultBranch: false,
      isWorktree: false,
      diffMode: 'branch' as const,
      baseSha: 'base123',
      headSha: 'head123',
      availableDiffModes: ['branch' as const, 'uncommitted' as const],
      snapshotId: 'snap1',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      aheadCount: 1,
      dirtyFileCount: 0,
      untrackedFileCount: 0,
      updatedAt: '2026-12-18T00:00:00Z',
      localState: null,
      activeDraftCount: 0,
      hasNewChanges: false,
      pinned: false,
    };
    const p1 = makePr({ owner: 'acme', repo: 'a', number: 1 });
    const p2 = makePr({ owner: 'acme', repo: 'b', number: 2 });
    const groups = [
      { key: 'acme/a', label: 'a', prs: [p1] },
      { key: 'acme/b', label: 'b', prs: [p2] },
    ];

    expect(
      buildVisibleNavTargets({
        filteredLocalTargets: [localTarget],
        groups,
        collapsedGroups: new Set(['__local__', 'acme/a']),
      }).map((t) => t.prId),
    ).toEqual([p2.id]);

    expect(
      buildVisibleNavTargets({
        filteredLocalTargets: [localTarget],
        groups: [{ key: '__flat__', label: '', prs: [p1, p2] }],
        collapsedGroups: new Set(['__flat__']),
      }).map((t) => t.prId),
    ).toEqual(['local:ws-1', p1.id, p2.id]);
  });

  it('finds next Needs Review PR forward, with wrap-around, and returns null when none left', () => {
    const p1 = makePr({ owner: 'acme', repo: 'a', number: 1, reviewState: 'NONE' });
    const p2 = makePr({ owner: 'acme', repo: 'a', number: 2, reviewState: 'APPROVED' });
    const p3 = makePr({ owner: 'acme', repo: 'a', number: 3, reviewState: 'CHANGES_REQUESTED', hasNewCommits: true });
    const ordered = [p1, p2, p3];

    expect(findNextNeedsReviewPr(ordered, p1.id)?.id).toBe(p3.id);
    expect(findNextNeedsReviewPr(ordered, p3.id)?.id).toBe(p1.id);
    expect(findNextNeedsReviewPr([p1, p2], p1.id)).toBeNull();
  });

  it('classifies authored PRs with CHANGES_REQUESTED/COMMENTED as Needs Review while keeping APPROVED', () => {
    expect(
      classifyPrTurnStatus({
        reviewState: 'CHANGES_REQUESTED',
        hasNewCommits: false,
        isAuthoredByViewer: true,
      }),
    ).toBe('Needs Review');
    expect(
      classifyPrTurnStatus({
        reviewState: 'COMMENTED',
        hasNewCommits: false,
        isAuthoredByViewer: true,
      }),
    ).toBe('Needs Review');
    expect(
      classifyPrTurnStatus({
        reviewState: 'APPROVED',
        hasNewCommits: false,
        isAuthoredByViewer: true,
      }),
    ).toBe('Approved');
    expect(
      classifyPrTurnStatus({
        reviewState: 'PENDING',
        hasNewCommits: false,
        isAuthoredByViewer: true,
      }),
    ).toBe('Needs Review');
    // Fallback to viewerLogin comparison (case-insensitive)
    expect(
      classifyPrTurnStatus(
        {
          reviewState: 'CHANGES_REQUESTED',
          hasNewCommits: false,
          author: { login: 'Dean' },
        },
        'dean',
      ),
    ).toBe('Needs Review');
    expect(
      classifyPrTurnStatus(
        {
          reviewState: 'COMMENTED',
          hasNewCommits: false,
          author: { login: 'other' },
        },
        'dean',
      ),
    ).toBe('Waiting');
    expect(isPrAuthoredByViewer({ author: { login: 'Alice' } }, 'alice')).toBe(
      true,
    );
    expect(
      isPrAuthoredByViewer(
        { author: { login: 'alice' }, isAuthoredByViewer: false },
        'alice',
      ),
    ).toBe(false);
  });

  it('supports negated search filters (-author:, -repo:, -label:), is:bot/-is:bot, is:delta, and hideBots', () => {
    const parsed = parseInboxSearchQuery(
      '-author:@bob -repo:legacy -label:wip -is:bot is:delta',
    );
    expect(parsed.notAuthors).toEqual(['bob']);
    expect(parsed.notRepos).toEqual(['legacy']);
    expect(parsed.notLabels).toEqual(['wip']);
    expect(parsed.notIsFlags.has('bot')).toBe(true);
    expect(parsed.isFlags.has('delta')).toBe(true);

    const botPr = makePr({
      owner: 'acme',
      repo: 'app',
      number: 1,
      author: { login: 'dependabot[bot]' },
      labels: ['dependencies'],
    });
    const renovatePr = makePr({
      owner: 'acme',
      repo: 'app',
      number: 2,
      author: { login: 'renovate' },
      labels: ['wip'],
    });
    const bobPr = makePr({
      owner: 'acme',
      repo: 'legacy',
      number: 3,
      author: { login: 'bob' },
      hasNewCommits: true,
    });
    const alicePr = makePr({
      owner: 'acme',
      repo: 'app',
      number: 4,
      author: { login: 'alice' },
      labels: ['bug'],
      hasNewCommits: true,
    });

    expect(isBotPr(botPr)).toBe(true);
    expect(isBotPr(renovatePr)).toBe(true);
    expect(isBotPr(alicePr)).toBe(false);
    expect(isBotPr(makePr({ owner: 'acme', repo: 'app', number: 5, author: { login: 'botanist' } }))).toBe(false);

    const baseOpts = {
      statusFilter: 'All' as const,
      repoFilter: null,
      hideDrafts: false,
    };

    expect(
      filterInboxPrs([botPr, renovatePr, bobPr, alicePr], {
        ...baseOpts,
        search: 'is:bot',
      }).map((p) => p.number),
    ).toEqual([1, 2]);
    expect(
      filterInboxPrs([botPr, renovatePr, bobPr, alicePr], {
        ...baseOpts,
        search: '-is:bot -author:bob',
      }).map((p) => p.number),
    ).toEqual([4]);
    expect(
      filterInboxPrs([botPr, renovatePr, bobPr, alicePr], {
        ...baseOpts,
        search: '-repo:legacy -label:wip -label:dependencies',
      }).map((p) => p.number),
    ).toEqual([4]);
    expect(
      filterInboxPrs([botPr, renovatePr, bobPr, alicePr], {
        ...baseOpts,
        search: '',
        hideBots: true,
      }).map((p) => p.number),
    ).toEqual([3, 4]);
    expect(
      filterInboxPrs([botPr, renovatePr, bobPr, alicePr], {
        ...baseOpts,
        search: 'is:delta',
      }).map((p) => p.number),
    ).toEqual([3, 4]);
  });

  it('collectExpandedOrderedPrs skips collapsed groups while keeping __flat__', () => {
    const p1 = makePr({ owner: 'acme', repo: 'a', number: 1 });
    const p2 = makePr({ owner: 'acme', repo: 'b', number: 2 });
    const p3 = makePr({ owner: 'acme', repo: 'c', number: 3 });

    const groups = [
      { key: 'acme/a', label: 'a', prs: [p1] },
      { key: 'acme/b', label: 'b', prs: [p2] },
      { key: 'acme/c', label: 'c', prs: [p3] },
    ];
    expect(
      collectExpandedOrderedPrs(groups, new Set(['acme/b'])).map((p) => p.id),
    ).toEqual([p1.id, p3.id]);
    expect(
      collectExpandedOrderedPrs(
        [{ key: '__flat__', label: '', prs: [p1, p2] }],
        new Set(['__flat__']),
      ).map((p) => p.id),
    ).toEqual([p1.id, p2.id]);
  });

  it('mergeAdHocInboxPrs prevents dismissed resurrection and cross-scope bleed', () => {
    const adHocPr = makePr({ owner: 'ext', repo: 'tool', number: 999 });
    const watchedPr = makePr({ owner: 'acme', repo: 'app', number: 10 });

    // (a) Dismissed via manual refresh does not resurrect on later silent refresh
    const dismissedMap = new Map<string, AdHocPrEntry>([
      [adHocPr.id, { pr: adHocPr, scope: 'all' }],
    ]);
    const afterManual = mergeAdHocInboxPrs({
      adHocMap: dismissedMap,
      serverPrs: [watchedPr],
      fetchedScope: 'all',
      activePrId: watchedPr.id,
      silent: false,
    });
    expect(afterManual.map((p) => p.id)).toEqual([watchedPr.id]);
    expect(dismissedMap.size).toBe(0);
    const afterSilent = mergeAdHocInboxPrs({
      adHocMap: dismissedMap,
      serverPrs: [watchedPr],
      fetchedScope: 'all',
      activePrId: watchedPr.id,
      silent: true,
    });
    expect(afterSilent.map((p) => p.id)).toEqual([watchedPr.id]);

    // (b) Scope switch + silent refresh does not bleed ad-hoc PR into another scope
    const scopedMap = new Map<string, AdHocPrEntry>([
      [adHocPr.id, { pr: adHocPr, scope: 'requested' }],
    ]);
    const inOtherScopeSilent = mergeAdHocInboxPrs({
      adHocMap: scopedMap,
      serverPrs: [watchedPr],
      fetchedScope: 'authored',
      activePrId: watchedPr.id,
      silent: true,
    });
    expect(inOtherScopeSilent.map((p) => p.id)).toEqual([watchedPr.id]);
    // Non-silent refresh in another scope prunes it
    const inOtherScopeManual = mergeAdHocInboxPrs({
      adHocMap: scopedMap,
      serverPrs: [watchedPr],
      fetchedScope: 'authored',
      activePrId: watchedPr.id,
      silent: false,
    });
    expect(inOtherScopeManual.map((p) => p.id)).toEqual([watchedPr.id]);
    expect(scopedMap.size).toBe(0);

    // (c) Active ad-hoc PR stays visible across silent refresh in its scope
    const activeMap = new Map<string, AdHocPrEntry>([
      [adHocPr.id, { pr: adHocPr, scope: 'all' }],
    ]);
    const keptSilent = mergeAdHocInboxPrs({
      adHocMap: activeMap,
      serverPrs: [watchedPr],
      fetchedScope: 'all',
      activePrId: adHocPr.id,
      silent: true,
    });
    expect(keptSilent.map((p) => p.id)).toEqual([adHocPr.id, watchedPr.id]);

    // (d) Removed from map once server starts returning it naturally
    const promoted = mergeAdHocInboxPrs({
      adHocMap: activeMap,
      serverPrs: [watchedPr, adHocPr],
      fetchedScope: 'all',
      activePrId: adHocPr.id,
      silent: false,
    });
    expect(promoted.map((p) => p.id)).toEqual([watchedPr.id, adHocPr.id]);
    expect(activeMap.size).toBe(0);
  });

  it('steps inbox load-more limit cleanly up to 250', () => {
    expect(INBOX_DEFAULT_LIMIT).toBe(30);
    expect(INBOX_MAX_LIMIT).toBe(250);

    const sequence: number[] = [];
    let cur = INBOX_DEFAULT_LIMIT;
    while (cur < INBOX_MAX_LIMIT) {
      cur = nextInboxLimit(cur);
      sequence.push(cur);
    }
    expect(sequence).toEqual([60, 100, 150, 200, 250]);
    expect(nextInboxLimit(250)).toBe(250);
    expect(nextInboxLimit(400)).toBe(250);
    expect(nextInboxLimit(Number.NaN)).toBe(60);
  });

  it('preserves my_repos and all scopes when watching a repo, switching requested/authored to all', () => {
    expect(resolveScopeAfterWatchRepo('all')).toBe('all');
    expect(resolveScopeAfterWatchRepo('my_repos')).toBe('my_repos');
    expect(resolveScopeAfterWatchRepo('requested')).toBe('all');
    expect(resolveScopeAfterWatchRepo('authored')).toBe('all');
  });

  it('maps loaded PR counts case-insensitively so empty watched repos resolve to 0', () => {
    const prs = [
      makePr({ owner: 'Acme', repo: 'Core', number: 1 }),
      makePr({ owner: 'Acme', repo: 'Core', number: 2 }),
      makePr({ owner: 'org', repo: 'web', number: 3 }),
    ];
    const counts = buildLoadedRepoCountMap(listRepoOptions(prs));
    expect(counts.get('acme/core')).toBe(2);
    expect(counts.get('org/web')).toBe(1);
    expect(counts.get('acme/quiet-repo') ?? 0).toBe(0);
  });

  it('shows watched-repo zero count only in all/my_repos scopes when not loading', () => {
    expect(shouldShowWatchedRepoZeroCount('all', false)).toBe(true);
    expect(shouldShowWatchedRepoZeroCount('my_repos', false)).toBe(true);
    expect(shouldShowWatchedRepoZeroCount('requested', false)).toBe(false);
    expect(shouldShowWatchedRepoZeroCount('authored', false)).toBe(false);

    expect(shouldShowWatchedRepoZeroCount('all', true)).toBe(false);
    expect(shouldShowWatchedRepoZeroCount('my_repos', true)).toBe(false);
    expect(shouldShowWatchedRepoZeroCount('requested', true)).toBe(false);
    expect(shouldShowWatchedRepoZeroCount('authored', true)).toBe(false);
  });

  it('parses and formats ?pr=owner/repo#num deep-link params strictly', () => {
    expect(formatPrDeepLinkParam('acme', 'review-hub', 42)).toBe(
      'acme/review-hub#42',
    );

    expect(parsePrDeepLinkParam('acme/review-hub#42')).toEqual({
      owner: 'acme',
      repo: 'review-hub',
      number: 42,
      prId: 'github:acme/review-hub#42',
    });
    expect(parsePrDeepLinkParam('  Org_1.x/My.Repo-2#123  ')).toEqual({
      owner: 'Org_1.x',
      repo: 'My.Repo-2',
      number: 123,
      prId: 'github:Org_1.x/My.Repo-2#123',
    });

    // Rejects invalid inputs, path traversal segments, zero/negative/leading-zero/unsafe numbers
    const invalidInputs: Array<string | null> = [
      null,
      '',
      '   ',
      'acme/repo',
      'acme/repo#',
      'acme/repo#0',
      'acme/repo#01',
      'acme/repo#-5',
      'acme/repo#1.5',
      'acme/repo#abc',
      'acme/repo#9999999999999999999999',
      './repo#1',
      '../repo#1',
      'acme/.#1',
      'acme/..#1',
      'acme/repo/extra#1',
      'acme/repo#1#2',
      'acme /repo#1',
      'acme/repo?x=1#1',
      'https://github.com/acme/repo/pull/1',
    ];
    for (const bad of invalidInputs) {
      expect(parsePrDeepLinkParam(bad)).toBeNull();
    }
  });

  it('builds target deep-link URLs preserving unrelated params and hash while clearing opposite param', () => {
    expect(
      buildTargetDeepLinkUrl(
        { pathname: '/', search: '?tab=files&local=abc123def456', hash: '#L10' },
        { kind: 'pr', owner: 'acme', repo: 'app', number: 42 },
      ),
    ).toBe('/?tab=files&pr=acme%2Fapp%2342#L10');

    expect(
      buildTargetDeepLinkUrl(
        { pathname: '/review-hub/', search: '?pr=acme%2Fapp%2342&demo=1', hash: '#top' },
        { kind: 'local', workspaceId: 'ws1234567890' },
      ),
    ).toBe('/review-hub/?demo=1&local=ws1234567890#top');

    // Round-trip URLSearchParams decoding
    const nextUrl = buildTargetDeepLinkUrl(
      { pathname: '/', search: '', hash: '' },
      { kind: 'pr', owner: 'acme', repo: 'app', number: 7 },
    );
    const parsedQuery = new URLSearchParams(nextUrl.split('?')[1]).get('pr');
    expect(parsePrDeepLinkParam(parsedQuery)).toEqual({
      owner: 'acme',
      repo: 'app',
      number: 7,
      prId: 'github:acme/app#7',
    });
  });

  it('counts only active secondary filters for the pure Filter popover badge', () => {
    expect(
      countActiveSecondaryFilters({
        aiVerdictFilter: null,
        sizeFilter: null,
        repoFilter: null,
        hideDrafts: false,
        hideBots: false,
      }),
    ).toBe(0);

    expect(
      countActiveSecondaryFilters({
        aiVerdictFilter: 'Needs Work',
        sizeFilter: 'S',
        repoFilter: 'acme/app',
        hideDrafts: true,
        hideBots: true,
      }),
    ).toBe(5);
  });

  it('toggles status pills back to All and flips size sort direction cleanly', () => {
    expect(toggleInboxStatusFilter('All', 'Needs Review')).toBe('Needs Review');
    expect(toggleInboxStatusFilter('Needs Review', 'Needs Review')).toBe('All');
    expect(toggleInboxStatusFilter('Waiting', 'Starred')).toBe('Starred');
    expect(toggleInboxStatusFilter('Starred', 'Starred')).toBe('All');

    expect(toggleSizeSort('updated')).toBe('smallest');
    expect(toggleSizeSort('priority')).toBe('smallest');
    expect(toggleSizeSort('smallest')).toBe('largest');
    expect(toggleSizeSort('largest')).toBe('smallest');
  });

  it('formats compact labels for Group By and Sort By triggers', () => {
    expect(formatInboxGroupLabel('repo')).toBe('Repo');
    expect(formatInboxGroupLabel('status')).toBe('Status');
    expect(formatInboxGroupLabel('none')).toBe('Flat');

    expect(formatInboxSortLabel('updated')).toBe('Updated');
    expect(formatInboxSortLabel('priority')).toBe('Priority');
    expect(formatInboxSortLabel('ai_verdict')).toBe('AI Verdict');
    expect(formatInboxSortLabel('smallest')).toBe('Size ↑');
    expect(formatInboxSortLabel('largest')).toBe('Size ↓');
  });
});
