import { describe, expect, it, vi } from 'vitest';
import { hasExternalReviewDelta } from '../core/delta.js';
import {
  extractFailedLogTail,
  extractReferencedIssuesFromText,
  GitHubForgeProvider,
  parseRepoRef,
} from './github.js';

interface RecordedGqlCall {
  query: string;
  variables: Record<string, unknown>;
}

function makeMockFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return Promise.resolve(handler(url, init));
  }) as typeof fetch;
}

describe('GitHubForgeProvider', () => {
  it('checks auth using gh CLI token and viewer query', async () => {
    const execCalls: Array<{ file: string; args: string[] }> = [];
    const provider = new GitHubForgeProvider({
      execFileFn: async (file, args) => {
        execCalls.push({ file, args });
        return { stdout: 'gho_test_token_123\n', stderr: '' };
      },
      fetchFn: makeMockFetch(async (_url, init) => {
        expect(init?.headers).toMatchObject({
          Authorization: 'Bearer gho_test_token_123',
        });
        return new Response(
          JSON.stringify({ data: { viewer: { login: 'octocat' } } }),
          { status: 200 },
        );
      }),
    });

    const status = await provider.checkAuth();
    expect(status).toEqual({
      authenticated: true,
      username: 'octocat',
      host: 'github.com',
    });
    expect(execCalls).toEqual([{ file: 'gh', args: ['auth', 'token'] }]);
  });

  it('lists review-requested PRs and maps CI + review state', async () => {
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () => {
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'reviewer1' },
              search: {
                nodes: [
                  {
                    id: 'PR_kwDO1',
                    number: 108,
                    title: 'Fix race in queue',
                    url: 'https://github.com/acme/core/pull/108',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'fix/race',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 14,
                    deletions: 3,
                    changedFiles: 2,
                    author: { login: 'alice', avatarUrl: 'https://a/1.png' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [{ name: 'bug' }] },
                    latestReviews: {
                      nodes: [
                        { state: 'COMMENTED', author: { login: 'other' } },
                      ],
                    },
                    pendingReviews: {
                      nodes: [
                        { state: 'PENDING', author: { login: 'reviewer1' } },
                      ],
                    },
                    commits: {
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: { state: 'SUCCESS' },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }),
    });

    const prs = await provider.listReviewRequests();
    expect(prs).toHaveLength(1);
    expect(prs[0]).toMatchObject({
      id: 'github:acme/core#108',
      owner: 'acme',
      repo: 'core',
      number: 108,
      ciStatus: 'SUCCESS',
      reviewState: 'PENDING',
      labels: ['bug'],
    });
  });

  it('does not leak another reviewer reviewState when viewer has not reviewed', async () => {
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () => {
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'reviewer1' },
              search: {
                nodes: [
                  {
                    id: 'PR_kwDO2',
                    number: 109,
                    title: 'Other reviewer approved',
                    url: 'https://github.com/acme/core/pull/109',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'feat/x',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 5,
                    deletions: 1,
                    changedFiles: 1,
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: {
                      nodes: [{ state: 'APPROVED', author: { login: 'teammate' } }],
                    },
                    pendingReviews: { nodes: [] },
                    commits: { nodes: [] },
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }),
    });

    const prs = await provider.listReviewRequests();
    expect(prs[0]?.reviewState).toBe('NONE');
  });

  it('maps authored PR reviewState from reviewDecision and other reviewers', async () => {
    const makeAuthoredNode = (
      number: number,
      reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null,
      reviews: Array<{ state: string; author: { login: string } }>,
    ) => ({
      id: `PR_${number}`,
      number,
      title: `Authored PR #${number}`,
      url: `https://github.com/acme/core/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      reviewDecision,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-17T00:00:00Z',
      baseRefName: 'main',
      headRefName: `feat/${number}`,
      baseRefOid: 'aaaa111',
      headRefOid: 'bbbb222',
      additions: 5,
      deletions: 1,
      changedFiles: 1,
      author: { login: 'me' },
      repository: { name: 'core', owner: { login: 'acme' } },
      labels: { nodes: [] },
      latestReviews: { nodes: reviews },
      pendingReviews: { nodes: [] },
      commits: { nodes: [] },
    });

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () => {
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'me' },
              search: {
                nodes: [
                  makeAuthoredNode(201, 'APPROVED', []),
                  makeAuthoredNode(202, 'CHANGES_REQUESTED', []),
                  makeAuthoredNode(203, 'REVIEW_REQUIRED', [
                    { state: 'COMMENTED', author: { login: 'teammate' } },
                  ]),
                  makeAuthoredNode(204, null, [
                    { state: 'APPROVED', author: { login: 'teammate' } },
                  ]),
                  makeAuthoredNode(205, null, [
                    { state: 'CHANGES_REQUESTED', author: { login: 'teammate' } },
                    { state: 'APPROVED', author: { login: 'teammate2' } },
                  ]),
                  makeAuthoredNode(206, null, [
                    { state: 'COMMENTED', author: { login: 'me' } },
                  ]),
                ],
              },
            },
          }),
          { status: 200 },
        );
      }),
    });

    const prs = await provider.listReviewRequests({ scope: 'authored' });
    expect(prs.map((p) => [p.number, p.reviewState])).toEqual([
      [201, 'APPROVED'],
      [202, 'CHANGES_REQUESTED'],
      [203, 'COMMENTED'],
      [204, 'APPROVED'],
      [205, 'CHANGES_REQUESTED'],
      [206, 'NONE'],
    ]);
  });

  it('fetches PR diff and commit range diff via REST', async () => {
    const requestedUrls: string[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (url) => {
        requestedUrls.push(url);
        return new Response(
          [
            'diff --git a/src/a.ts b/src/a.ts',
            '--- a/src/a.ts',
            '+++ b/src/a.ts',
            '@@ -1 +1 @@',
            '-old',
            '+new',
          ].join('\n'),
          { status: 200 },
        );
      }),
    });

    const diff = await provider.getPullRequestDiff('acme', 'core', 5, 'aaa', 'bbb');
    expect(diff.files).toHaveLength(1);
    expect(diff.files[0]?.additions).toBe(1);

    const range = await provider.getCommitRangeDiff(
      'acme',
      'core',
      'aaaa111',
      'bbbb222',
    );
    expect(range.files).toHaveLength(1);
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/acme/core/pulls/5',
      'https://api.github.com/repos/acme/core/compare/aaaa111...bbbb222',
    ]);
  });

  it('replaces existing PENDING review before saving a new PENDING review', async () => {
    const gqlCalls: RecordedGqlCall[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        gqlCalls.push(body);

        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_NODE_1',
                    reviews: {
                      nodes: [
                        { id: 'REV_OLD_MINE', author: { login: 'reviewer1' } },
                        { id: 'REV_OTHER', author: { login: 'someoneelse' } },
                      ],
                    },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (body.query.includes('DeletePendingReview')) {
          return new Response(
            JSON.stringify({
              data: {
                deletePullRequestReview: {
                  pullRequestReview: { id: 'REV_OLD_MINE' },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (body.query.includes('AddPullRequestReview')) {
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_NEW_PENDING',
                    state: 'PENDING',
                    url: 'https://github.com/acme/core/pull/7#pullrequestreview-2',
                    comments: { totalCount: 1 },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const result = await provider.savePendingReview({
      owner: 'acme',
      repo: 'core',
      number: 7,
      body: 'Summary',
      replaceExistingPending: true,
      threads: [
        {
          path: 'src/app.ts',
          line: 12,
          side: 'RIGHT',
          body: 'nit: simplify condition',
        },
      ],
    });

    expect(result).toEqual({
      reviewId: 'REV_NEW_PENDING',
      state: 'PENDING',
      url: 'https://github.com/acme/core/pull/7#pullrequestreview-2',
      publishedCommentCount: 1,
      resolvedThreadCount: 0,
    });
    expect(gqlCalls.map((c) => c.variables)).toContainEqual({
      reviewId: 'REV_OLD_MINE',
    });
    expect(gqlCalls.map((c) => c.variables)).not.toContainEqual({
      reviewId: 'REV_OTHER',
    });
  });

  it('throws PendingReviewExistsError without deleting existing PENDING review when replaceExistingPending is false', async () => {
    const gqlQueries: string[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        gqlQueries.push(body.query);

        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_NODE_1',
                    reviews: {
                      nodes: [
                        {
                          id: 'REV_OLD_MINE',
                          url: 'https://github.com/acme/core/pull/7#pullrequestreview-1',
                          body: 'Half-finished   review\nnotes',
                          comments: { totalCount: 3 },
                          author: { login: 'Reviewer1' },
                        },
                      ],
                    },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    await expect(
      provider.savePendingReview({
        owner: 'acme',
        repo: 'core',
        number: 7,
        body: 'New summary',
        threads: [],
      }),
    ).rejects.toMatchObject({
      name: 'PendingReviewExistsError',
      pendingReview: {
        id: 'REV_OLD_MINE',
        url: 'https://github.com/acme/core/pull/7#pullrequestreview-1',
        commentCount: 3,
        bodyPreview: 'Half-finished review notes',
      },
    });

    await expect(
      provider.publishReview({
        owner: 'acme',
        repo: 'core',
        number: 7,
        action: 'COMMENT',
        body: 'New summary',
        threads: [],
      }),
    ).rejects.toMatchObject({
      name: 'PendingReviewExistsError',
      pendingReview: {
        id: 'REV_OLD_MINE',
        commentCount: 3,
      },
    });

    expect(gqlQueries.some((q) => q.includes('DeletePendingReview'))).toBe(false);
    expect(gqlQueries.some((q) => q.includes('AddPullRequestReview'))).toBe(false);
  });

  it('populates viewerPendingReview on getPullRequest only for the viewer own PENDING review', async () => {
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () => {
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'me' },
              repository: {
                pullRequest: {
                  id: 'PR_NODE_42',
                  number: 42,
                  title: 'Test pending detection',
                  body: 'Details',
                  url: 'https://github.com/acme/core/pull/42',
                  state: 'OPEN',
                  isDraft: false,
                  createdAt: '2026-12-01T00:00:00Z',
                  updatedAt: '2026-12-02T00:00:00Z',
                  baseRefName: 'main',
                  headRefName: 'feat/x',
                  baseRefOid: 'aaaa111',
                  headRefOid: 'bbbb222',
                  additions: 5,
                  deletions: 2,
                  changedFiles: 1,
                  commits: { totalCount: 1, nodes: [] },
                  author: { login: 'alice' },
                  repository: { name: 'core', owner: { login: 'acme' } },
                  labels: { nodes: [] },
                  latestReviews: { nodes: [] },
                  pendingReviews: {
                    nodes: [
                      {
                        id: 'REV_OTHER',
                        state: 'PENDING',
                        url: 'https://github.com/acme/core/pull/42#pullrequestreview-9',
                        body: 'Other user draft',
                        comments: { totalCount: 5 },
                        author: { login: 'other' },
                      },
                      {
                        id: 'REV_MINE',
                        state: 'PENDING',
                        url: 'javascript:alert(1)',
                        body: 'My draft note',
                        comments: { totalCount: 2 },
                        author: { login: 'ME' },
                      },
                    ],
                  },
                  closingIssuesReferences: { nodes: [] },
                },
              },
            },
          }),
          { status: 200 },
        );
      }),
    });

    const pr = await provider.getPullRequest('acme', 'core', 42);
    expect(pr.viewerPendingReview).toEqual({
      id: 'REV_MINE',
      commentCount: 2,
      bodyPreview: 'My draft note',
    });
  });

  it('publishes review with threads and resolves specified thread IDs', async () => {
    const resolvedIds: string[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;

        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: { id: 'PR_NODE_9', reviews: { nodes: [] } },
                },
              },
            }),
          );
        }
        if (body.query.includes('AddPullRequestReview')) {
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_DRAFT_9',
                    state: 'PENDING',
                    url: null,
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('SubmitPullRequestReview')) {
          return new Response(
            JSON.stringify({
              data: {
                submitPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_DRAFT_9',
                    state: 'CHANGES_REQUESTED',
                    url: 'https://github.com/acme/core/pull/9#pullrequestreview-9',
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('ResolveReviewThread')) {
          resolvedIds.push(String(body.variables.threadId));
          return new Response(
            JSON.stringify({
              data: {
                resolveReviewThread: {
                  thread: {
                    id: body.variables.threadId,
                    isResolved: true,
                  },
                },
              },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const res = await provider.publishReview({
      owner: 'acme',
      repo: 'core',
      number: 9,
      action: 'REQUEST_CHANGES',
      body: 'Please address the null check.',
      threads: [
        {
          path: 'src/auth.ts',
          line: 42,
          side: 'RIGHT',
          body: 'Handle null session',
        },
      ],
      resolveThreadIds: ['TH_1', 'TH_2'],
    });

    expect(res).toEqual({
      reviewId: 'REV_DRAFT_9',
      state: 'CHANGES_REQUESTED',
      url: 'https://github.com/acme/core/pull/9#pullrequestreview-9',
      publishedCommentCount: 1,
      resolvedThreadCount: 2,
    });
    expect(resolvedIds).toEqual(['TH_1', 'TH_2']);
  });

  it('validates threads against diffFiles before deleting existing PENDING review', async () => {
    let fetchCalled = false;
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      }),
    });

    await expect(
      provider.savePendingReview({
        owner: 'acme',
        repo: 'core',
        number: 7,
        threads: [
          {
            path: 'src/app.ts',
            line: 999,
            side: 'RIGHT',
            body: 'Out of hunk',
          },
        ],
        diffFiles: [
          {
            path: 'src/app.ts',
            status: 'modified',
            additions: 1,
            deletions: 0,
            isBinary: false,
            patch: [
              'diff --git a/src/app.ts b/src/app.ts',
              '@@ -1,1 +1,2 @@',
              ' const a = 1;',
              '+const b = 2;',
            ].join('\n'),
          },
        ],
      }),
    ).rejects.toThrow(/line outside diff hunks/);
    expect(fetchCalled).toBe(false);
  });

  it('rejects empty COMMENT review and rolls back orphan pending review on submit failure', async () => {
    const mutationsCalled: string[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: { id: 'PR_NODE_11', reviews: { nodes: [] } },
                },
              },
            }),
          );
        }
        if (body.query.includes('AddPullRequestReview')) {
          mutationsCalled.push('AddPullRequestReview');
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: { id: 'REV_ORPHAN', state: 'PENDING' },
                },
              },
            }),
          );
        }
        if (body.query.includes('SubmitPullRequestReview')) {
          mutationsCalled.push('SubmitPullRequestReview');
          return new Response(
            JSON.stringify({
              errors: [{ message: 'Unprocessable entity' }],
            }),
          );
        }
        if (body.query.includes('DeletePendingReview')) {
          mutationsCalled.push(`DeletePendingReview:${String(body.variables.reviewId)}`);
          return new Response(
            JSON.stringify({
              data: {
                deletePullRequestReview: {
                  pullRequestReview: { id: 'REV_ORPHAN' },
                },
              },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    await expect(
      provider.publishReview({
        owner: 'acme',
        repo: 'core',
        number: 11,
        action: 'COMMENT',
        body: '   ',
        threads: [],
      }),
    ).rejects.toThrow(/empty COMMENT review/);

    await expect(
      provider.publishReview({
        owner: 'acme',
        repo: 'core',
        number: 11,
        action: 'COMMENT',
        body: 'Checking',
        threads: [
          { path: 'src/a.ts', line: 1, side: 'RIGHT', body: 'Check' },
        ],
      }),
    ).rejects.toThrow(/Unprocessable entity/);

    expect(mutationsCalled).toEqual([
      'AddPullRequestReview',
      'SubmitPullRequestReview',
      'DeletePendingReview:REV_ORPHAN',
    ]);
  });

  it('parses PR URLs and rejects invalid owner/repo slugs', async () => {
    const provider = new GitHubForgeProvider({ token: 'tok' });

    expect(
      provider.parsePrUrl('https://github.com/acme/core/pull/123/files'),
    ).toEqual({
      owner: 'acme',
      repo: 'core',
      number: 123,
      host: 'github.com',
    });
    expect(provider.parsePrUrl('acme/core#45')).toEqual({
      owner: 'acme',
      repo: 'core',
      number: 45,
      host: 'github.com',
    });
    expect(provider.parsePrUrl('github:acme/core#9')).toEqual({
      owner: 'acme',
      repo: 'core',
      number: 9,
      host: 'github.com',
    });
    expect(provider.parsePrUrl('not-a-pr')).toBeNull();

    await expect(
      provider.getPullRequest('../evil', 'core', 1),
    ).rejects.toThrow(/Invalid owner/);
  });

  it('merges requested, owned repos, and watchedRepos in scope=all and routes explicit scopes', async () => {
    const queries: string[] = [];
    const makeNode = (
      owner: string,
      repo: string,
      number: number,
      updatedAt: string,
    ) => ({
      id: `PR_${owner}_${repo}_${number}`,
      number,
      title: `PR ${owner}/${repo}#${number}`,
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt,
      baseRefName: 'main',
      headRefName: `feat/${number}`,
      baseRefOid: 'aaaa111',
      headRefOid: 'bbbb222',
      additions: 10,
      deletions: 2,
      changedFiles: 1,
      author: { login: 'alice' },
      repository: { name: repo, owner: { login: owner } },
      labels: { nodes: [] },
      latestReviews: { nodes: [] },
      pendingReviews: { nodes: [] },
      commits: { nodes: [] },
    });

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        const q = String(body.variables.query ?? '');
        queries.push(q);

        if (q.includes('review-requested:@me')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'deanchen' },
                search: {
                  nodes: [makeNode('org', 'shared', 10, '2026-12-17T10:00:00Z')],
                },
              },
            }),
          );
        }
        if (q.includes('user:@me')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'deanchen' },
                search: {
                  nodes: [
                    // Duplicate overlapping PR + unrequested personal repo PR
                    makeNode('org', 'shared', 10, '2026-12-17T10:00:00Z'),
                    makeNode('deanchen', 'side-project', 3, '2026-12-18T12:00:00Z'),
                  ],
                },
              },
            }),
          );
        }
        if (q.includes('author:@me')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'deanchen' },
                search: {
                  nodes: [
                    makeNode('unwatched-org', 'sdk', 77, '2026-12-18T11:00:00Z'),
                  ],
                },
              },
            }),
          );
        }
        if (q.includes('repo:oss/upstream')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'deanchen' },
                search: {
                  nodes: [makeNode('oss', 'upstream', 88, '2026-12-18T09:00:00Z')],
                },
              },
            }),
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'deanchen' },
              search: { nodes: [] },
            },
          }),
        );
      }),
    });

    const allPrs = await provider.listReviewRequests({
      scope: 'all',
      watchedRepos: ['oss/upstream', 'https://github.com/oss/upstream'],
      limit: 10,
    });
    expect(queries).toEqual([
      'is:pr is:open review-requested:@me archived:false sort:updated-desc',
      'is:pr is:open author:@me archived:false sort:updated-desc',
      'is:pr is:open user:@me archived:false sort:updated-desc',
      'is:pr is:open repo:oss/upstream archived:false sort:updated-desc',
    ]);
    // Deduplicated (4 unique PRs including unwatched org authored PR) and sorted newest updatedAt first
    expect(allPrs.map((p) => p.id)).toEqual([
      'github:deanchen/side-project#3',
      'github:unwatched-org/sdk#77',
      'github:oss/upstream#88',
      'github:org/shared#10',
    ]);

    queries.length = 0;
    const requestedPrs = await provider.listReviewRequests({
      scope: 'requested',
      watchedRepos: ['oss/upstream'],
    });
    expect(requestedPrs.map((p) => p.id)).toEqual([
      'github:deanchen/side-project#3',
      'github:org/shared#10',
    ]);
    await provider.listReviewRequests({
      scope: 'my_repos',
      watchedRepos: ['oss/upstream'],
    });
    await provider.listReviewRequests({ scope: 'authored' });
    expect(queries).toEqual([
      'is:pr is:open review-requested:@me archived:false sort:updated-desc',
      'is:pr is:open user:@me -author:@me archived:false sort:updated-desc',
      'is:pr is:open user:@me archived:false sort:updated-desc',
      'is:pr is:open repo:oss/upstream archived:false sort:updated-desc',
      'is:pr is:open author:@me archived:false sort:updated-desc',
    ]);
  });

  it('parses repo refs and URLs while rejecting PR refs and invalid slugs', () => {
    expect(parseRepoRef('acme/core')).toEqual({
      owner: 'acme',
      repo: 'core',
      slug: 'acme/core',
    });
    expect(parseRepoRef('acme/core.git')).toEqual({
      owner: 'acme',
      repo: 'core',
      slug: 'acme/core',
    });
    expect(parseRepoRef('https://github.com/acme/core/pulls')).toEqual({
      owner: 'acme',
      repo: 'core',
      slug: 'acme/core',
    });
    expect(parseRepoRef('https://github.com/acme/core')).toEqual({
      owner: 'acme',
      repo: 'core',
      slug: 'acme/core',
    });

    expect(parseRepoRef('acme/core#12')).toBeNull();
    expect(parseRepoRef('https://github.com/acme/core/pull/12')).toBeNull();
    expect(parseRepoRef('../evil/core')).toBeNull();
    expect(parseRepoRef('just-a-word')).toBeNull();
  });

  it('extracts referenced issues from PR text while ignoring code spans and PR URLs', () => {
    const text = [
      'Fixes #12 and relates to other-org/lib#34.',
      'See https://github.com/acme/core/issues/56 for background.',
      'Also mentions https://github.com/acme/core/pull/78 which is a PR.',
      'Inline code `fixes #99` should be ignored.',
      '<!-- Fixes #404 placeholder in template -->',
      '修复 #88 并关联：team/svc#91',
      '```md',
      'Closes #100',
      '```',
      'Duplicate Ref: #12 and track: acme/core#56.',
    ].join('\n');

    expect(extractReferencedIssuesFromText(text, 'acme', 'core')).toEqual([
      { owner: 'acme', repo: 'core', number: 56 },
      { owner: 'acme', repo: 'core', number: 12 },
      { owner: 'other-org', repo: 'lib', number: 34 },
      { owner: 'acme', repo: 'core', number: 88 },
      { owner: 'team', repo: 'svc', number: 91 },
    ]);
  });

  it('fetches closingIssuesReferences and resolves non-closing referenced issues best-effort', async () => {
    let failRefFetch = false;
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        if (body.query.includes('GetPullRequest')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_NODE_42',
                    number: 42,
                    title: 'Fix webhook retry (relates to #20)',
                    body: 'Fixes #10. Also see org/other#30 and #99 (which is a PR). Self ref #42.',
                    url: 'https://github.com/acme/core/pull/42',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'fix/retry',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 10,
                    deletions: 2,
                    changedFiles: 1,
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: { nodes: [] },
                    pendingReviews: { nodes: [] },
                    commits: { totalCount: 1, nodes: [] },
                    closingIssuesReferences: {
                      nodes: [
                        {
                          number: 10,
                          title: 'Webhook race',
                          body: 'Double credit bug',
                          url: 'https://github.com/acme/core/issues/10',
                          state: 'OPEN',
                          author: { login: 'bob' },
                          repository: { name: 'core', owner: { login: 'acme' } },
                          labels: { nodes: [{ name: 'bug' }] },
                          comments: {
                            nodes: [
                              {
                                body: 'Reproduced on prod',
                                createdAt: '2026-12-11T00:00:00Z',
                                author: { login: 'carol' },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (body.query.includes('GetReferencedIssues')) {
          if (failRefFetch) {
            return new Response('Internal Server Error', { status: 500 });
          }
          // Return partial errors + one issue + one PR ({})
          return new Response(
            JSON.stringify({
              errors: [{ message: 'Could not resolve org/other' }],
              data: {
                ref0: {
                  issueOrPullRequest: {
                    number: 20,
                    title: 'Parent tracking issue',
                    body: 'Track all retry fixes',
                    url: 'https://github.com/acme/core/issues/20',
                    state: 'CLOSED',
                    author: null,
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    comments: { nodes: [] },
                  },
                },
                ref1: null,
                ref2: {
                  issueOrPullRequest: {},
                },
              },
            }),
            { status: 200 },
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const pr = await provider.getPullRequest('acme', 'core', 42);
    expect(pr.linkedIssues).toEqual([
      {
        number: 10,
        owner: 'acme',
        repo: 'core',
        title: 'Webhook race',
        body: 'Double credit bug',
        url: 'https://github.com/acme/core/issues/10',
        state: 'OPEN',
        author: 'bob',
        labels: ['bug'],
        relation: 'closing',
        comments: [
          {
            author: 'carol',
            body: 'Reproduced on prod',
            createdAt: '2026-12-11T00:00:00Z',
          },
        ],
      },
      {
        number: 20,
        owner: 'acme',
        repo: 'core',
        title: 'Parent tracking issue',
        body: 'Track all retry fixes',
        url: 'https://github.com/acme/core/issues/20',
        state: 'CLOSED',
        author: 'ghost',
        labels: [],
        relation: 'referenced',
        comments: [],
      },
    ]);

    // Supplementary issue resolution failures must not fail getPullRequest
    failRefFetch = true;
    const prDegraded = await provider.getPullRequest('acme', 'core', 42);
    expect(prDegraded.linkedIssues).toHaveLength(1);
    expect(prDegraded.linkedIssues?.[0]?.number).toBe(10);
  });

  it('extracts failedChecks and viewer review SHA/timestamps on getPullRequest', async () => {
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async () =>
        new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'reviewer1' },
              repository: {
                pullRequest: {
                  id: 'PR_CI_1',
                  number: 55,
                  title: 'CI failure PR',
                  body: '',
                  url: 'https://github.com/acme/core/pull/55',
                  state: 'OPEN',
                  isDraft: false,
                  mergeable: 'CONFLICTING',
                  createdAt: '2026-12-10T00:00:00Z',
                  updatedAt: '2026-12-17T00:00:00Z',
                  baseRefName: 'main',
                  headRefName: 'feat/ci',
                  baseRefOid: 'aaa1111',
                  headRefOid: 'ccc3333',
                  additions: 10,
                  deletions: 2,
                  changedFiles: 1,
                  author: { login: 'alice' },
                  repository: { name: 'core', owner: { login: 'acme' } },
                  labels: { nodes: [] },
                  latestReviews: {
                    nodes: [
                      {
                        state: 'CHANGES_REQUESTED',
                        submittedAt: '2026-12-15T10:00:00Z',
                        commit: { oid: 'bbb2222' },
                        author: { login: 'reviewer1' },
                      },
                    ],
                  },
                  pendingReviews: { nodes: [] },
                  commits: {
                    totalCount: 3,
                    nodes: [
                      {
                        commit: {
                          committedDate: '2026-12-16T10:00:00Z',
                          pushedDate: '2026-12-16T10:05:00Z',
                          statusCheckRollup: {
                            state: 'FAILURE',
                            contexts: {
                              nodes: [
                                {
                                  __typename: 'CheckRun',
                                  name: 'unit-tests',
                                  status: 'COMPLETED',
                                  conclusion: 'FAILURE',
                                  detailsUrl: 'https://github.com/acme/core/actions/runs/1',
                                },
                                {
                                  __typename: 'CheckRun',
                                  name: 'lint',
                                  status: 'COMPLETED',
                                  conclusion: 'SUCCESS',
                                  detailsUrl: 'https://github.com/acme/core/actions/runs/2',
                                },
                                {
                                  __typename: 'StatusContext',
                                  context: 'deploy/preview',
                                  state: 'ERROR',
                                  targetUrl: 'javascript:alert(1)',
                                },
                              ],
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    });

    const pr = await provider.getPullRequest('acme', 'core', 55);
    expect(pr.mergeable).toBe('CONFLICTING');
    expect(pr.viewerReviewedSha).toBe('bbb2222');
    expect(pr.viewerReviewedAt).toBe('2026-12-15T10:00:00Z');
    expect(pr.headCommitCommittedAt).toBe('2026-12-16T10:00:00Z');
    expect(pr.headCommitPushedAt).toBe('2026-12-16T10:05:00Z');
    expect(pr.failedChecks).toEqual([
      {
        kind: 'check_run',
        name: 'unit-tests',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        detailsUrl: 'https://github.com/acme/core/actions/runs/1',
      },
      {
        kind: 'status_context',
        name: 'deploy/preview',
        status: 'COMPLETED',
        conclusion: 'ERROR',
      },
    ]);
  });

  it('isolates per-thread resolve failures after publish, guards empty REQUEST_CHANGES, and notes cleared pending reviews', async () => {
    let deleteCalled = false;
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_NODE_77',
                    reviews: {
                      nodes: [
                        { id: 'REV_OLD', author: { login: 'reviewer1' } },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('DeletePendingReview')) {
          deleteCalled = true;
          return new Response(
            JSON.stringify({
              data: { deletePullRequestReview: { pullRequestReview: { id: 'REV_OLD' } } },
            }),
          );
        }
        if (body.query.includes('AddPullRequestReview')) {
          if (body.variables.input && (body.variables.input as { body?: string }).body === 'FAIL_PUBLISH') {
            return new Response(JSON.stringify({ errors: [{ message: 'GraphQL boom' }] }));
          }
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_PUBLISHED',
                    state: 'APPROVED',
                    url: 'https://github.com/acme/core/pull/77#pullrequestreview-1',
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('ResolveReviewThread')) {
          if (body.variables.threadId === 'TH_BAD') {
            return new Response(JSON.stringify({ errors: [{ message: 'already resolved' }] }));
          }
          return new Response(
            JSON.stringify({
              data: { resolveReviewThread: { thread: { id: body.variables.threadId, isResolved: true } } },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    await expect(
      provider.publishReview({
        owner: 'acme',
        repo: 'core',
        number: 77,
        action: 'REQUEST_CHANGES',
        body: '   ',
        threads: [],
        replaceExistingPending: true,
      }),
    ).rejects.toThrow(/empty REQUEST_CHANGES review/);
    expect(deleteCalled).toBe(false);

    const published = await provider.publishReview({
      owner: 'acme',
      repo: 'core',
      number: 77,
      action: 'APPROVE',
      body: 'LGTM',
      threads: [],
      resolveThreadIds: ['TH_OK', 'TH_BAD'],
      replaceExistingPending: true,
    });
    expect(published).toMatchObject({
      reviewId: 'REV_PUBLISHED',
      state: 'APPROVED',
      resolvedThreadCount: 1,
    });

    await expect(
      provider.publishReview({
        owner: 'acme',
        repo: 'core',
        number: 77,
        action: 'COMMENT',
        body: 'FAIL_PUBLISH',
        threads: [],
        replaceExistingPending: true,
      }),
    ).rejects.toThrow(/previous GitHub PENDING review was cleared/);
  });

  it('remaps renamed oldPath threads to destination path in direct savePendingReview and publishReview calls', async () => {
    const sentPaths: string[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: { pullRequest: { id: 'PR_RN_1', reviews: { nodes: [] } } },
              },
            }),
          );
        }
        if (body.query.includes('AddPullRequestReview')) {
          const threads = (body.variables.input as { threads: Array<{ path: string }> }).threads;
          sentPaths.push(...threads.map((t) => t.path));
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: { id: 'REV_RN', state: 'PENDING', comments: { totalCount: threads.length } },
                },
              },
            }),
          );
        }
        if (body.query.includes('SubmitPullRequestReview')) {
          return new Response(
            JSON.stringify({
              data: {
                submitPullRequestReview: {
                  pullRequestReview: { id: 'REV_RN', state: 'COMMENTED' },
                },
              },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const renamedDiff = [
      {
        path: 'src/new-name.ts',
        oldPath: 'src/old-name.ts',
        status: 'renamed' as const,
        additions: 1,
        deletions: 1,
        isBinary: false,
        patch: ['@@ -1,1 +1,1 @@', '-old', '+new'].join('\n'),
      },
    ];

    await provider.savePendingReview({
      owner: 'acme',
      repo: 'core',
      number: 12,
      threads: [{ path: 'src/old-name.ts', line: 1, side: 'LEFT', body: 'Check rename' }],
      diffFiles: renamedDiff,
    });
    await provider.publishReview({
      owner: 'acme',
      repo: 'core',
      number: 12,
      action: 'COMMENT',
      body: 'Note',
      threads: [{ path: 'src/old-name.ts', line: 1, side: 'LEFT', body: 'Check rename' }],
      diffFiles: renamedDiff,
    });

    expect(sentPaths).toEqual(['src/new-name.ts', 'src/new-name.ts']);
  });

  it('caches viewer login from GraphQL responses and clears it on token refresh or auth failure', async () => {
    let call = 0;
    const provider = new GitHubForgeProvider({
      execFileFn: async () => ({ stdout: 'refreshed_token\n', stderr: '' }),
      token: 'initial_token',
      fetchFn: makeMockFetch(async () => {
        call += 1;
        if (call === 1) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'octocat' },
                repository: {
                  pullRequest: {
                    id: 'PR_1',
                    number: 1,
                    title: 'Cached viewer test',
                    body: '',
                    url: 'https://github.com/acme/core/pull/1',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-10T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'feat/v',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 1,
                    deletions: 0,
                    changedFiles: 1,
                    author: { login: 'octocat' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: { nodes: [] },
                    pendingReviews: { nodes: [] },
                    commits: { totalCount: 1, nodes: [] },
                    closingIssuesReferences: { nodes: [] },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        if (call === 2) {
          return new Response('Unauthorized', { status: 401 });
        }
        if (call === 3) {
          return new Response(
            JSON.stringify({ data: { viewer: { login: 'newviewer' } } }),
            { status: 200 },
          );
        }
        return new Response('Server error', { status: 500 });
      }),
    });

    expect(provider.getCachedViewerLogin()).toBeNull();
    await provider.getPullRequest('acme', 'core', 1);
    expect(provider.getCachedViewerLogin()).toBe('octocat');

    const authAfterRefresh = await provider.checkAuth();
    expect(authAfterRefresh).toEqual({
      authenticated: true,
      username: 'newviewer',
      host: 'github.com',
    });
    expect(provider.getCachedViewerLogin()).toBe('newviewer');

    const failedAuth = await provider.checkAuth();
    expect(failedAuth.authenticated).toBe(false);
    expect(provider.getCachedViewerLogin()).toBeNull();
  });

  it('paginates searchPullRequests across multiple cursor pages and reports accurate hasMore', async () => {
    const makeSearchNode = (index: number) => ({
      id: `PR_PAGE_${index}`,
      number: index + 1,
      title: `PR #${index + 1}`,
      url: `https://github.com/acme/core/pull/${index + 1}`,
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: new Date(Date.UTC(2026, 11, 20, 0, 0, 0) - index * 60_000).toISOString(),
      baseRefName: 'main',
      headRefName: `feat/${index + 1}`,
      baseRefOid: 'aaaa111',
      headRefOid: 'bbbb222',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      author: { login: 'alice' },
      repository: { name: 'core', owner: { login: 'acme' } },
      labels: { nodes: [] },
      latestReviews: { nodes: [] },
      pendingReviews: { nodes: [] },
      commits: { nodes: [] },
    });

    const createPaginatedProvider = (totalItems: number) => {
      const calls: Array<{ limit: number; after: string | null }> = [];
      const items = Array.from({ length: totalItems }, (_, i) => makeSearchNode(i));
      const provider = new GitHubForgeProvider({
        token: 'tok',
        fetchFn: makeMockFetch(async (_url, init) => {
          const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
          const limit = Number(body.variables.limit);
          const after = (body.variables.after as string | null) ?? null;
          calls.push({ limit, after });
          const start = after ? Number(after.replace('cursor_', '')) : 0;
          const slice = items.slice(start, start + limit);
          const nextOffset = start + slice.length;
          const hasNextPage = nextOffset < items.length;
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                search: {
                  pageInfo: {
                    hasNextPage,
                    endCursor: slice.length > 0 ? `cursor_${nextOffset}` : null,
                  },
                  nodes: slice,
                },
              },
            }),
            { status: 200 },
          );
        }),
      });
      return { provider, calls };
    };

    // Exact 30 items with limit=30 -> hasMore must be FALSE (no false truncation!)
    const exact30 = createPaginatedProvider(30);
    const pageExact = await exact30.provider.listReviewRequestsPage({
      scope: 'authored',
      limit: 30,
    });
    expect(pageExact.prs).toHaveLength(30);
    expect(pageExact.hasMore).toBe(false);
    expect(exact30.calls).toEqual([{ limit: 30, after: null }]);

    // 31 items with limit=30 -> stops at 1 page, hasMore === true
    const over30 = createPaginatedProvider(31);
    const pageOver = await over30.provider.listReviewRequestsPage({
      scope: 'authored',
      limit: 30,
    });
    expect(pageOver.prs).toHaveLength(30);
    expect(pageOver.hasMore).toBe(true);
    expect(over30.calls).toEqual([{ limit: 30, after: null }]);

    // 120 items with limit=120 -> fetches 2 pages (100 + 20), hasMore === false
    const twoPages = createPaginatedProvider(120);
    const page120 = await twoPages.provider.listReviewRequestsPage({
      scope: 'authored',
      limit: 120,
    });
    expect(page120.prs).toHaveLength(120);
    expect(page120.hasMore).toBe(false);
    expect(twoPages.calls).toEqual([
      { limit: 100, after: null },
      { limit: 20, after: 'cursor_100' },
    ]);

    // 350 items with limit=250 -> fetches 3 pages (100 + 100 + 50), hasMore === true
    const threePages = createPaginatedProvider(350);
    const page250 = await threePages.provider.listReviewRequestsPage({
      scope: 'authored',
      limit: 250,
    });
    expect(page250.prs).toHaveLength(250);
    expect(page250.hasMore).toBe(true);
    expect(threePages.calls).toEqual([
      { limit: 100, after: null },
      { limit: 100, after: 'cursor_100' },
      { limit: 50, after: 'cursor_200' },
    ]);
  });

  it('protects Tier 1 (requested + authored) and applies round-robin fairness across repos in scope=all and my_repos', async () => {
    const makePrNode = (
      owner: string,
      repo: string,
      number: number,
      updatedAt: string,
      author = 'teammate',
    ) => ({
      id: `PR_${owner}_${repo}_${number}`,
      number,
      title: `${owner}/${repo}#${number}`,
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt,
      baseRefName: 'main',
      headRefName: `feat/${number}`,
      baseRefOid: 'aaaa111',
      headRefOid: 'bbbb222',
      additions: 3,
      deletions: 1,
      changedFiles: 1,
      author: { login: author },
      repository: { name: repo, owner: { login: owner } },
      labels: { nodes: [] },
      latestReviews: { nodes: [] },
      pendingReviews: { nodes: [] },
      commits: { nodes: [] },
    });

    // 1 noisy repo with 40 very recent PRs (Dec 20, 12:00 down to 11:21)
    const noisyPrs = Array.from({ length: 40 }, (_, i) =>
      makePrNode(
        i % 2 === 0 ? 'noisy' : 'NOISY', // mixed case tests case-insensitive repo slug bucketing
        i % 2 === 0 ? 'monorepo' : 'MONOREPO',
        i + 1,
        new Date(Date.UTC(2026, 11, 20, 12, 0, 0) - i * 60_000).toISOString(),
      ),
    );
    // 14 quiet repos with 1 older PR each (Dec 15)
    const quietPrs = Array.from({ length: 14 }, (_, i) =>
      makePrNode(
        'quiet',
        `repo-${i + 1}`,
        1,
        new Date(Date.UTC(2026, 11, 15, 12, 0, 0) - i * 60_000).toISOString(),
      ),
    );
    // 2 very old Tier 1 PRs (Dec 10): 1 review-requested, 1 authored in unwatched org
    const requestedTier1 = makePrNode(
      'external',
      'needs-review',
      99,
      '2026-12-10T09:00:00Z',
    );
    const authoredTier1 = makePrNode(
      'unwatched-org',
      'my-feature',
      7,
      '2026-12-10T08:00:00Z',
      'deanchen',
    );

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        const q = String(body.variables.query ?? '');
        const limit = Number(body.variables.limit);

        let dataset: ReturnType<typeof makePrNode>[] = [];
        if (q.includes('review-requested:@me')) {
          dataset = [requestedTier1];
        } else if (q.includes('author:@me')) {
          dataset = [authoredTier1];
        } else if (q.includes('user:@me')) {
          // Both noisy and quiet repos returned together in user:@me sorted newest-first
          dataset = [...noisyPrs, ...quietPrs.slice(0, 7)];
        } else if (q.includes('repo:quiet/')) {
          dataset = quietPrs.slice(7);
        }

        const slice = dataset.slice(0, limit);
        return new Response(
          JSON.stringify({
            data: {
              viewer: { login: 'deanchen' },
              search: {
                pageInfo: {
                  hasNextPage: slice.length < dataset.length,
                  endCursor: slice.length > 0 ? `c_${slice.length}` : null,
                },
                nodes: slice,
              },
            },
          }),
          { status: 200 },
        );
      }),
    });

    const pageAll = await provider.listReviewRequestsPage({
      scope: 'all',
      watchedRepos: Array.from({ length: 7 }, (_, i) => `quiet/repo-${i + 8}`),
      limit: 20,
    });

    expect(pageAll.prs).toHaveLength(20);
    expect(pageAll.hasMore).toBe(true);

    const ids = new Set(pageAll.prs.map((p) => p.id));
    // Both old Tier 1 PRs MUST survive!
    expect(ids.has('github:external/needs-review#99')).toBe(true);
    expect(ids.has('github:unwatched-org/my-feature#7')).toBe(true);
    // ALL 14 quiet repos MUST survive without being starved by noisy/monorepo!
    for (let i = 1; i <= 14; i += 1) {
      expect(ids.has(`github:quiet/repo-${i}#1`)).toBe(true);
    }
    // Remaining 4 slots go to the 4 newest PRs from noisy/monorepo
    const noisySelected = pageAll.prs.filter(
      (p) => `${p.owner}/${p.repo}`.toLowerCase() === 'noisy/monorepo',
    );
    expect(noisySelected.map((p) => p.number)).toEqual([1, 2, 3, 4]);
    // Final output sorted strictly by updatedAt DESC
    for (let i = 1; i < pageAll.prs.length; i += 1) {
      expect(Date.parse(pageAll.prs[i - 1]!.updatedAt)).toBeGreaterThanOrEqual(
        Date.parse(pageAll.prs[i]!.updatedAt),
      );
    }

    // my_repos also includes watchedRepos and applies round-robin fairness across repos
    const pageMyRepos = await provider.listReviewRequestsPage({
      scope: 'my_repos',
      watchedRepos: Array.from({ length: 7 }, (_, i) => `quiet/repo-${i + 8}`),
      limit: 16,
    });
    expect(pageMyRepos.prs).toHaveLength(16);
    expect(pageMyRepos.hasMore).toBe(true);
    const myReposIds = new Set(pageMyRepos.prs.map((p) => p.id));
    for (let i = 1; i <= 14; i += 1) {
      expect(myReposIds.has(`github:quiet/repo-${i}#1`)).toBe(true);
    }
    const noisyInMyRepos = pageMyRepos.prs.filter(
      (p) => `${p.owner}/${p.repo}`.toLowerCase() === 'noisy/monorepo',
    );
    expect(noisyInMyRepos.map((p) => p.number)).toEqual([1, 2]);
  });

  it('uses two-tier merging for scope=requested with personal repos, excluding watchedRepos and viewer-authored PRs', async () => {
    const queries: string[] = [];
    const makePrNode = (
      owner: string,
      repo: string,
      number: number,
      updatedAt: string,
      author = 'contributor',
    ) => ({
      id: `PR_${owner}_${repo}_${number}`,
      number,
      title: `${owner}/${repo}#${number}`,
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt,
      baseRefName: 'main',
      headRefName: `feat/${number}`,
      baseRefOid: 'aaaa111',
      headRefOid: 'bbbb222',
      additions: 5,
      deletions: 2,
      changedFiles: 1,
      author: { login: author },
      repository: { name: repo, owner: { login: owner } },
      labels: { nodes: [] },
      latestReviews: { nodes: [] },
      pendingReviews: { nodes: [] },
      commits: { nodes: [] },
    });

    const requestedOld = makePrNode(
      'org',
      'needs-review',
      42,
      '2026-12-10T09:00:00Z',
    );
    const noisyPersonal = Array.from({ length: 10 }, (_, i) =>
      makePrNode(
        'deanchen',
        'noisy-app',
        i + 1,
        new Date(Date.UTC(2026, 11, 20, 12, 0, 0) - i * 60_000).toISOString(),
      ),
    );
    const quietPersonal1 = makePrNode(
      'deanchen',
      'quiet-lib',
      3,
      '2026-12-15T12:00:00Z',
    );
    const quietPersonal2 = makePrNode(
      'deanchen',
      'quiet-cli',
      4,
      '2026-12-14T12:00:00Z',
    );
    const selfAuthoredLeak = makePrNode(
      'deanchen',
      'quiet-self',
      9,
      '2026-12-21T00:00:00Z',
      'DeanChen', // mixed case tests case-insensitive exclusion
    );
    const watchedOrgPr = makePrNode(
      'oss',
      'upstream',
      88,
      '2026-12-21T01:00:00Z',
    );

    const createProvider = (tier2Overflow: boolean) =>
      new GitHubForgeProvider({
        token: 'tok',
        fetchFn: makeMockFetch(async (_url, init) => {
          const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
          const q = String(body.variables.query ?? '');
          queries.push(q);

          let dataset: ReturnType<typeof makePrNode>[] = [];
          if (q.includes('review-requested:@me')) {
            dataset = [requestedOld];
          } else if (q.includes('user:@me -author:@me')) {
            dataset = tier2Overflow
              ? [
                  requestedOld, // duplicate of Tier 1
                  selfAuthoredLeak,
                  ...noisyPersonal,
                  quietPersonal1,
                  quietPersonal2,
                ]
              : [
                  requestedOld, // duplicate of Tier 1
                  selfAuthoredLeak,
                  quietPersonal1,
                  quietPersonal2,
                ];
          } else if (q.includes('repo:oss/upstream')) {
            dataset = [watchedOrgPr];
          }

          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'deanchen' },
                search: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: dataset,
                },
              },
            }),
            { status: 200 },
          );
        }),
      });

    // Overflowing case: Tier 1 survives, round-robin balances personal repos,
    // duplicates & viewer-authored PRs & watchedRepos are excluded, hasMore === true
    const overflowProvider = createProvider(true);
    const overflowPage = await overflowProvider.listReviewRequestsPage({
      scope: 'requested',
      watchedRepos: ['oss/upstream'],
      limit: 5,
    });

    expect(queries).toEqual([
      'is:pr is:open review-requested:@me archived:false sort:updated-desc',
      'is:pr is:open user:@me -author:@me archived:false sort:updated-desc',
    ]);
    expect(overflowPage.prs).toHaveLength(5);
    expect(overflowPage.hasMore).toBe(true);
    const overflowIds = overflowPage.prs.map((p) => p.id);
    // Tier 1 old review request survives + deduplicated
    expect(overflowIds.filter((id) => id === 'github:org/needs-review#42')).toHaveLength(1);
    // Both quiet personal repos survive alongside 2 newest noisy PRs
    expect(overflowIds).toContain('github:deanchen/quiet-lib#3');
    expect(overflowIds).toContain('github:deanchen/quiet-cli#4');
    expect(
      overflowPage.prs
        .filter((p) => p.repo === 'noisy-app')
        .map((p) => p.number),
    ).toEqual([1, 2]);
    // Viewer-authored leak & watchedRepos excluded
    expect(overflowIds).not.toContain('github:deanchen/quiet-self#9');
    expect(overflowIds).not.toContain('github:oss/upstream#88');
    // Final output sorted newest updatedAt first
    for (let i = 1; i < overflowPage.prs.length; i += 1) {
      expect(Date.parse(overflowPage.prs[i - 1]!.updatedAt)).toBeGreaterThanOrEqual(
        Date.parse(overflowPage.prs[i]!.updatedAt),
      );
    }

    // Non-overflowing case: hasMore === false (even with duplicate + viewer-authored PR in Tier 2)
    const exactProvider = createProvider(false);
    const exactPage = await exactProvider.listReviewRequestsPage({
      scope: 'requested',
      watchedRepos: ['oss/upstream'],
      limit: 3,
    });
    expect(exactPage.hasMore).toBe(false);
    expect(exactPage.prs.map((p) => p.id)).toEqual([
      'github:deanchen/quiet-lib#3',
      'github:deanchen/quiet-cli#4',
      'github:org/needs-review#42',
    ]);
  });

  it('paginates PR detail checks, latestReviews, pendingReviews, and reviewThreads + comments', async () => {
    const gqlCalls: RecordedGqlCall[] = [];
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        gqlCalls.push(body);

        if (body.query.includes('query GetPullRequest(')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_PAGINATED',
                    number: 300,
                    title: 'Huge PR with paginated connections',
                    body: '',
                    url: 'https://github.com/acme/core/pull/300',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'feat/huge',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'cccc333',
                    additions: 100,
                    deletions: 20,
                    changedFiles: 10,
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: {
                      pageInfo: { hasNextPage: true, endCursor: 'rev_p1' },
                      nodes: [
                        {
                          state: 'COMMENTED',
                          submittedAt: '2026-12-12T00:00:00Z',
                          commit: { oid: 'aaaa111' },
                          author: { login: 'someoneelse' },
                        },
                      ],
                    },
                    pendingReviews: {
                      pageInfo: { hasNextPage: true, endCursor: 'pend_p1' },
                      nodes: [
                        {
                          id: 'REV_PEND_OTHER',
                          state: 'PENDING',
                          author: { login: 'other' },
                          comments: { totalCount: 1 },
                        },
                      ],
                    },
                    commits: {
                      totalCount: 5,
                      nodes: [
                        {
                          commit: {
                            committedDate: '2026-12-16T00:00:00Z',
                            pushedDate: '2026-12-16T00:05:00Z',
                            statusCheckRollup: {
                              state: 'FAILURE',
                              contexts: {
                                pageInfo: { hasNextPage: true, endCursor: 'ctx_p1' },
                                nodes: [
                                  {
                                    __typename: 'CheckRun',
                                    name: 'build-ok',
                                    status: 'COMPLETED',
                                    conclusion: 'SUCCESS',
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                    closingIssuesReferences: { nodes: [] },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrStatusContextsPage')) {
          expect(body.variables.after).toBe('ctx_p1');
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    commits: {
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              contexts: {
                                pageInfo: { hasNextPage: false, endCursor: 'ctx_p2' },
                                nodes: [
                                  {
                                    __typename: 'CheckRun',
                                    name: 'e2e-shard-9',
                                    status: 'COMPLETED',
                                    conclusion: 'FAILURE',
                                    detailsUrl: 'https://github.com/acme/core/actions/runs/9',
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrLatestReviewsPage')) {
          expect(body.variables.after).toBe('rev_p1');
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    latestReviews: {
                      pageInfo: { hasNextPage: false, endCursor: 'rev_p2' },
                      nodes: [
                        {
                          state: 'CHANGES_REQUESTED',
                          submittedAt: '2026-12-14T10:00:00Z',
                          commit: { oid: 'bbbb222' },
                          author: { login: 'reviewer1' },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrPendingReviewsPage')) {
          expect(body.variables.after).toBe('pend_p1');
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    pendingReviews: {
                      pageInfo: { hasNextPage: false, endCursor: 'pend_p2' },
                      nodes: [
                        {
                          id: 'REV_PEND_MINE',
                          state: 'PENDING',
                          url: 'https://github.com/acme/core/pull/300#pullrequestreview-99',
                          body: 'Paginated draft review',
                          comments: { totalCount: 4 },
                          author: { login: 'reviewer1' },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ListReviewThreads')) {
          if (!body.variables.after) {
            return new Response(
              JSON.stringify({
                data: {
                  repository: {
                    pullRequest: {
                      reviewThreads: {
                        pageInfo: { hasNextPage: true, endCursor: 'th_p1' },
                        nodes: [
                          {
                            id: 'TH_1',
                            path: 'src/a.ts',
                            line: 10,
                            originalLine: 10,
                            diffSide: 'RIGHT',
                            isResolved: false,
                            isOutdated: false,
                            comments: {
                              pageInfo: { hasNextPage: true, endCursor: 'cm_p1' },
                              nodes: [
                                {
                                  id: 'C_1',
                                  body: 'First comment',
                                  createdAt: '2026-12-14T00:00:00Z',
                                  author: { login: 'reviewer1' },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              }),
            );
          }
          expect(body.variables.after).toBe('th_p1');
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      pageInfo: { hasNextPage: false, endCursor: 'th_p2' },
                      nodes: [
                        {
                          id: 'TH_2',
                          path: 'src/b.ts',
                          line: 20,
                          originalLine: 20,
                          diffSide: 'RIGHT',
                          isResolved: true,
                          isOutdated: false,
                          comments: {
                            pageInfo: { hasNextPage: false, endCursor: null },
                            nodes: [
                              {
                                id: 'C_3',
                                body: 'Second thread comment',
                                createdAt: '2026-12-15T00:00:00Z',
                                author: { login: 'alice' },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ReviewThreadCommentsPage')) {
          expect(body.variables).toEqual({ threadId: 'TH_1', after: 'cm_p1' });
          return new Response(
            JSON.stringify({
              data: {
                node: {
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: 'cm_p2' },
                    nodes: [
                      {
                        id: 'C_2',
                        body: 'Follow-up comment on page 2',
                        createdAt: '2026-12-14T01:00:00Z',
                        author: { login: 'alice' },
                      },
                    ],
                  },
                },
              },
            }),
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const pr = await provider.getPullRequest('acme', 'core', 300);
    expect(pr.failedChecks).toEqual([
      {
        kind: 'check_run',
        name: 'e2e-shard-9',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        detailsUrl: 'https://github.com/acme/core/actions/runs/9',
      },
    ]);
    // Viewer review metadata discovered from page 2 of latestReviews
    expect(pr.viewerReviewedSha).toBe('bbbb222');
    expect(pr.viewerReviewedAt).toBe('2026-12-14T10:00:00Z');
    // Viewer pending review discovered from page 2 of pendingReviews
    expect(pr.reviewState).toBe('PENDING');
    expect(pr.viewerPendingReview).toEqual({
      id: 'REV_PEND_MINE',
      url: 'https://github.com/acme/core/pull/300#pullrequestreview-99',
      commentCount: 4,
      bodyPreview: 'Paginated draft review',
    });
    // Also verify hasExternalReviewDelta works with the paginated viewerReviewedSha
    expect(
      hasExternalReviewDelta({
        ...pr,
        reviewState: 'CHANGES_REQUESTED',
      }),
    ).toBe(true);

    const threads = await provider.listReviewThreads('acme', 'core', 300);
    expect(threads.map((t) => t.id)).toEqual(['TH_1', 'TH_2']);
    expect(threads[0]?.comments.map((c) => c.id)).toEqual(['C_1', 'C_2']);
    expect(threads[1]?.comments.map((c) => c.id)).toEqual(['C_3']);
  });

  it('caps detail follow-up pagination safely when hasNextPage stays true', async () => {
    let contextFollowUps = 0;
    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        if (body.query.includes('query GetPullRequest(')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_CAP',
                    number: 301,
                    title: 'Infinite page cap test',
                    body: '',
                    url: 'https://github.com/acme/core/pull/301',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'feat/cap',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 1,
                    deletions: 0,
                    changedFiles: 1,
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: { nodes: [] },
                    pendingReviews: { nodes: [] },
                    commits: {
                      totalCount: 1,
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              state: 'FAILURE',
                              contexts: {
                                pageInfo: { hasNextPage: true, endCursor: 'c0' },
                                nodes: [],
                              },
                            },
                          },
                        },
                      ],
                    },
                    closingIssuesReferences: { nodes: [] },
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('PrStatusContextsPage')) {
          contextFollowUps += 1;
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    commits: {
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              contexts: {
                                pageInfo: {
                                  hasNextPage: true,
                                  endCursor: `c${contextFollowUps}`,
                                },
                                nodes: [],
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    await provider.getPullRequest('acme', 'core', 301);
    expect(contextFollowUps).toBe(5);
  });

  it('verifies repository existence, distinguishes NOT_FOUND from auth/5xx/network errors', async () => {
    let mode:
      | 'found'
      | 'gql_not_found'
      | 'null_repo'
      | 'http_500'
      | 'http_403'
      | 'gql_forbidden'
      | 'network_error' = 'found';

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;
        expect(body.query).toContain('VerifyRepository');

        if (mode === 'network_error') {
          throw new Error('connect ECONNREFUSED');
        }
        if (mode === 'http_500') {
          return new Response('Internal Server Error', { status: 500 });
        }
        if (mode === 'http_403') {
          return new Response('Forbidden', { status: 403 });
        }
        if (mode === 'gql_forbidden') {
          return new Response(
            JSON.stringify({
              data: { repository: null },
              errors: [{ type: 'FORBIDDEN', message: 'SAML SSO required' }],
            }),
            { status: 200 },
          );
        }
        if (mode === 'gql_not_found') {
          return new Response(
            JSON.stringify({
              data: { repository: null },
              errors: [
                {
                  type: 'NOT_FOUND',
                  message:
                    "Could not resolve to a Repository with the name 'acme/missing'.",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (mode === 'null_repo') {
          return new Response(
            JSON.stringify({ data: { repository: null } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            data: { repository: { nameWithOwner: 'Acme/Core' } },
          }),
          { status: 200 },
        );
      }),
    });

    await expect(provider.verifyRepository('acme', 'core')).resolves.toEqual({
      exists: true,
      canonicalSlug: 'Acme/Core',
    });

    mode = 'gql_not_found';
    await expect(provider.verifyRepository('acme', 'missing')).resolves.toEqual({
      exists: false,
      reason: 'Repository "acme/missing" was not found or is not accessible.',
    });

    mode = 'null_repo';
    await expect(provider.verifyRepository('acme', 'gone')).resolves.toEqual({
      exists: false,
      reason: 'Repository "acme/gone" was not found or is not accessible.',
    });

    mode = 'http_500';
    await expect(provider.verifyRepository('acme', 'core')).rejects.toThrow(
      /HTTP 500/,
    );

    mode = 'http_403';
    await expect(provider.verifyRepository('acme', 'core')).rejects.toThrow(
      /HTTP 403/,
    );

    mode = 'gql_forbidden';
    await expect(provider.verifyRepository('acme', 'core')).rejects.toThrow(
      /SAML SSO required/,
    );

    mode = 'network_error';
    await expect(provider.verifyRepository('acme', 'core')).rejects.toThrow(
      /ECONNREFUSED/,
    );

    await expect(provider.verifyRepository('../bad', 'core')).rejects.toThrow(
      /Invalid owner/,
    );
  });

  it('deduplicates drifted cross-page checks, thread comments, and pending reviews, and clears hasMore on stuck search cursor', async () => {
    const deletedReviewIds: string[] = [];
    let searchPageCalls = 0;

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;

        if (body.query.includes('ReviewInbox')) {
          searchPageCalls += 1;
          // Page 1 returns cursor 'stuck_cursor', page 2 repeats 'stuck_cursor' with hasNextPage: true
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                search: {
                  pageInfo: {
                    hasNextPage: true,
                    endCursor: 'stuck_cursor',
                  },
                  nodes: [
                    {
                      id: `PR_STUCK_${searchPageCalls}`,
                      number: searchPageCalls,
                      title: `PR #${searchPageCalls}`,
                      url: `https://github.com/acme/core/pull/${searchPageCalls}`,
                      state: 'OPEN',
                      isDraft: false,
                      createdAt: '2026-12-01T00:00:00Z',
                      updatedAt: '2026-12-20T00:00:00Z',
                      baseRefName: 'main',
                      headRefName: `feat/${searchPageCalls}`,
                      baseRefOid: 'aaaa111',
                      headRefOid: 'bbbb222',
                      additions: 1,
                      deletions: 0,
                      changedFiles: 1,
                      author: { login: 'alice' },
                      repository: { name: 'core', owner: { login: 'acme' } },
                      labels: { nodes: [] },
                      latestReviews: { nodes: [] },
                      pendingReviews: { nodes: [] },
                      commits: { nodes: [] },
                    },
                  ],
                },
              },
            }),
          );
        }

        if (body.query.includes('query GetPullRequest(')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_DRIFT',
                    number: 400,
                    title: 'Page drift dedup test',
                    body: '',
                    url: 'https://github.com/acme/core/pull/400',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-12-10T00:00:00Z',
                    updatedAt: '2026-12-17T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'feat/drift',
                    baseRefOid: 'aaaa111',
                    headRefOid: 'bbbb222',
                    additions: 1,
                    deletions: 0,
                    changedFiles: 1,
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: {
                      pageInfo: { hasNextPage: true, endCursor: 'lr1' },
                      nodes: [
                        {
                          state: 'COMMENTED',
                          submittedAt: '2026-12-12T00:00:00Z',
                          commit: { oid: 'aaaa111' },
                          author: { login: 'reviewer1' },
                        },
                      ],
                    },
                    pendingReviews: {
                      pageInfo: { hasNextPage: true, endCursor: 'pr1' },
                      nodes: [
                        {
                          id: 'REV_DUP',
                          state: 'PENDING',
                          author: { login: 'other' },
                          comments: { totalCount: 1 },
                        },
                      ],
                    },
                    commits: {
                      totalCount: 1,
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              state: 'FAILURE',
                              contexts: {
                                pageInfo: { hasNextPage: true, endCursor: 'cx1' },
                                nodes: [
                                  {
                                    __typename: 'CheckRun',
                                    name: 'unit-tests',
                                    status: 'COMPLETED',
                                    conclusion: 'FAILURE',
                                    detailsUrl: 'https://github.com/acme/core/actions/runs/1',
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                    closingIssuesReferences: { nodes: [] },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrStatusContextsPage')) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    commits: {
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              contexts: {
                                pageInfo: { hasNextPage: false, endCursor: 'cx2' },
                                nodes: [
                                  // Duplicate from page 1 due to page drift + 1 unique failure
                                  {
                                    __typename: 'CheckRun',
                                    name: 'unit-tests',
                                    status: 'COMPLETED',
                                    conclusion: 'FAILURE',
                                    detailsUrl: 'https://github.com/acme/core/actions/runs/1',
                                  },
                                  {
                                    __typename: 'StatusContext',
                                    context: 'ci/lint',
                                    state: 'FAILURE',
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrLatestReviewsPage')) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    latestReviews: {
                      pageInfo: { hasNextPage: false, endCursor: 'lr2' },
                      nodes: [
                        // Duplicate of page 1 review node
                        {
                          state: 'COMMENTED',
                          submittedAt: '2026-12-12T00:00:00Z',
                          commit: { oid: 'aaaa111' },
                          author: { login: 'reviewer1' },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('PrPendingReviewsPage')) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    pendingReviews: {
                      pageInfo: { hasNextPage: false, endCursor: 'pr2' },
                      nodes: [
                        {
                          id: 'REV_DUP',
                          state: 'PENDING',
                          author: { login: 'other' },
                          comments: { totalCount: 1 },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ListReviewThreads')) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        {
                          id: 'TH_DRIFT',
                          path: 'src/a.ts',
                          line: 5,
                          originalLine: 5,
                          diffSide: 'RIGHT',
                          isResolved: false,
                          isOutdated: false,
                          comments: {
                            pageInfo: { hasNextPage: true, endCursor: 'c_p1' },
                            nodes: [
                              {
                                id: 'C_DUP',
                                body: 'Initial',
                                createdAt: '2026-12-14T00:00:00Z',
                                author: { login: 'reviewer1' },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ReviewThreadCommentsPage')) {
          return new Response(
            JSON.stringify({
              data: {
                node: {
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: 'c_p2' },
                    nodes: [
                      // Drifted duplicate C_DUP + unique C_NEW
                      {
                        id: 'C_DUP',
                        body: 'Initial',
                        createdAt: '2026-12-14T00:00:00Z',
                        author: { login: 'reviewer1' },
                      },
                      {
                        id: 'C_NEW',
                        body: 'Reply',
                        createdAt: '2026-12-14T01:00:00Z',
                        author: { login: 'alice' },
                      },
                    ],
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ViewerPendingReviews')) {
          if (!body.variables.after) {
            return new Response(
              JSON.stringify({
                data: {
                  viewer: { login: 'reviewer1' },
                  repository: {
                    pullRequest: {
                      id: 'PR_DRIFT',
                      reviews: {
                        pageInfo: { hasNextPage: true, endCursor: 'vp_1' },
                        nodes: [
                          { id: 'REV_MINE_DUP', author: { login: 'reviewer1' } },
                        ],
                      },
                    },
                  },
                },
              }),
            );
          }
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_DRIFT',
                    reviews: {
                      pageInfo: { hasNextPage: false, endCursor: 'vp_2' },
                      nodes: [
                        // Same pending review repeated due to page drift
                        { id: 'REV_MINE_DUP', author: { login: 'reviewer1' } },
                      ],
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('DeletePendingReview')) {
          deletedReviewIds.push(String(body.variables.reviewId));
          return new Response(
            JSON.stringify({
              data: {
                deletePullRequestReview: {
                  pullRequestReview: { id: body.variables.reviewId },
                },
              },
            }),
          );
        }

        if (body.query.includes('AddPullRequestReview')) {
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_CREATED',
                    state: 'PENDING',
                    comments: { totalCount: 0 },
                  },
                },
              },
            }),
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    // 1. Stuck cursor in searchPullRequests must stop and report hasMore: false
    const stuckPage = await provider.listReviewRequestsPage({
      scope: 'authored',
      limit: 30,
    });
    expect(searchPageCalls).toBe(2);
    expect(stuckPage.prs).toHaveLength(2);
    expect(stuckPage.hasMore).toBe(false);

    // 2. Drifted failedChecks across pages are deduplicated
    const pr = await provider.getPullRequest('acme', 'core', 400);
    expect(pr.failedChecks).toEqual([
      {
        kind: 'check_run',
        name: 'unit-tests',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        detailsUrl: 'https://github.com/acme/core/actions/runs/1',
      },
      {
        kind: 'status_context',
        name: 'ci/lint',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
      },
    ]);

    // 3. Drifted thread comments across pages are deduplicated by comment ID
    const threads = await provider.listReviewThreads('acme', 'core', 400);
    expect(threads[0]?.comments.map((c) => c.id)).toEqual(['C_DUP', 'C_NEW']);

    // 4. Drifted pending reviews across pages are deduplicated so DeletePendingReview runs only once
    await provider.savePendingReview({
      owner: 'acme',
      repo: 'core',
      number: 400,
      body: 'Fresh draft',
      threads: [],
      replaceExistingPending: true,
    });
    expect(deletedReviewIds).toEqual(['REV_MINE_DUP']);
  });

  it('bounds ReviewThreadCommentsPage concurrency to 5 across many paginated threads while preserving order', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    let commentPageCalls = 0;

    // 14 total threads: 2 non-paginated (indices 0, 7) + 12 paginated threads
    const threadSpecs = Array.from({ length: 14 }, (_, i) => ({
      id: `TH_${i}`,
      paginated: i !== 0 && i !== 7,
    }));

    const provider = new GitHubForgeProvider({
      token: 'tok',
      fetchFn: makeMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as RecordedGqlCall;

        if (body.query.includes('ListReviewThreads')) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: threadSpecs.map((spec, idx) => ({
                        id: spec.id,
                        path: `src/file-${idx}.ts`,
                        line: idx + 1,
                        originalLine: idx + 1,
                        diffSide: 'RIGHT',
                        isResolved: false,
                        isOutdated: false,
                        comments: {
                          pageInfo: spec.paginated
                            ? { hasNextPage: true, endCursor: `cur_${spec.id}` }
                            : { hasNextPage: false, endCursor: null },
                          nodes: [
                            {
                              id: `C_${spec.id}_1`,
                              body: `First comment on ${spec.id}`,
                              createdAt: '2026-12-14T00:00:00Z',
                              author: { login: 'reviewer1' },
                            },
                          ],
                        },
                      })),
                    },
                  },
                },
              },
            }),
          );
        }

        if (body.query.includes('ReviewThreadCommentsPage')) {
          const threadId = String(body.variables.threadId);
          commentPageCalls += 1;
          inFlight += 1;
          if (inFlight > peakInFlight) {
            peakInFlight = inFlight;
          }
          // Yield to the event loop so concurrent workers overlap predictably
          await new Promise((resolve) => setTimeout(resolve, 10));
          inFlight -= 1;

          return new Response(
            JSON.stringify({
              data: {
                node: {
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        id: `C_${threadId}_2`,
                        body: `Second comment on ${threadId}`,
                        createdAt: '2026-12-14T01:00:00Z',
                        author: { login: 'alice' },
                      },
                    ],
                  },
                },
              },
            }),
          );
        }

        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    const threads = await provider.listReviewThreads('acme', 'core', 500);
    expect(commentPageCalls).toBe(12);
    expect(peakInFlight).toBeLessThanOrEqual(5);
    expect(peakInFlight).toBe(5);
    expect(threads.map((t) => t.id)).toEqual(threadSpecs.map((s) => s.id));
    for (const [idx, spec] of threadSpecs.entries()) {
      const expectedComments = spec.paginated
        ? [`C_${spec.id}_1`, `C_${spec.id}_2`]
        : [`C_${spec.id}_1`];
      expect(threads[idx]?.comments.map((c) => c.id)).toEqual(expectedComments);
    }
  });

  it('extracts L1 failed check summaries/annotations and fetches L2 Actions log tail without leaking Bearer token', async () => {
    const authHeadersSeen: Array<{ url: string; auth: string | null; redirect?: RequestRedirect }> = [];
    const provider = new GitHubForgeProvider({
      token: 'ghs_secret_token',
      fetchFn: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        authHeadersSeen.push({
          url,
          auth: headers.get('Authorization'),
          redirect: init?.redirect,
        });

        if (url.endsWith('/graphql')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_CI',
                    number: 42,
                    title: 'Fix CI',
                    body: 'Body',
                    url: 'https://github.com/acme/core/pull/42',
                    state: 'OPEN',
                    isDraft: false,
                    mergeable: 'MERGEABLE',
                    createdAt: '2026-12-14T00:00:00Z',
                    updatedAt: '2026-12-14T00:00:00Z',
                    baseRefName: 'main',
                    headRefName: 'fix/ci',
                    baseRefOid: '1111111',
                    headRefOid: '2222222',
                    additions: 1,
                    deletions: 1,
                    changedFiles: 1,
                    commits: {
                      totalCount: 1,
                      nodes: [
                        {
                          commit: {
                            statusCheckRollup: {
                              state: 'FAILURE',
                              contexts: {
                                pageInfo: { hasNextPage: false, endCursor: null },
                                nodes: [
                                  {
                                    __typename: 'CheckRun',
                                    databaseId: 998877,
                                    name: 'unit-tests',
                                    status: 'COMPLETED',
                                    conclusion: 'FAILURE',
                                    title: '1 failed test',
                                    summary: '<b>Failed</b> in auth suite',
                                    annotations: {
                                      nodes: [
                                        {
                                          path: 'src/auth.ts',
                                          annotationLevel: 'failure',
                                          message: 'Expected 200, received 401',
                                          location: { start: { line: 17 } },
                                        },
                                      ],
                                    },
                                    detailsUrl: 'https://github.com/acme/core/actions/runs/555/job/998877',
                                  },
                                  {
                                    __typename: 'StatusContext',
                                    context: 'ci/external',
                                    state: 'FAILURE',
                                    description: 'Build failed on external runner',
                                    targetUrl: 'https://ci.example.com/builds/1',
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                    author: { login: 'alice' },
                    repository: { name: 'core', owner: { login: 'acme' } },
                    labels: { nodes: [] },
                    latestReviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
                    pendingReviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
                    closingIssuesReferences: { nodes: [] },
                  },
                },
              },
            }),
          );
        }

        if (url.includes('/actions/jobs/998877/logs')) {
          return new Response('', {
            status: 302,
            headers: { Location: 'https://logs.blob.example.com/job-998877.txt?sig=abc' },
          });
        }
        if (url.startsWith('https://logs.blob.example.com/')) {
          return new Response(
            [
              '2026-12-14T00:00:01.0000000Z ##[group]Run npm test',
              '2026-12-14T00:00:02.0000000Z \x1b[31mFAIL\x1b[0m src/auth.test.ts',
              '2026-12-14T00:00:03.0000000Z ##[error]Process completed with exit code 1.',
            ].join('\n'),
          );
        }
        if (url.includes('/actions/jobs/40404/logs')) {
          return new Response('Gone', { status: 410 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }),
    });

    const pr = await provider.getPullRequest('acme', 'core', 42);
    expect(pr.failedChecks).toEqual([
      {
        id: '998877',
        kind: 'check_run',
        name: 'unit-tests',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        title: '1 failed test',
        summary: 'Failed in auth suite',
        annotations: [
          {
            path: 'src/auth.ts',
            startLine: 17,
            annotationLevel: 'failure',
            message: 'Expected 200, received 401',
          },
        ],
        hasJobLog: true,
        detailsUrl: 'https://github.com/acme/core/actions/runs/555/job/998877',
      },
      {
        kind: 'status_context',
        name: 'ci/external',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        summary: 'Build failed on external runner',
        detailsUrl: 'https://ci.example.com/builds/1',
      },
    ]);

    const log = await provider.getCiCheckLog('acme', 'core', '998877');
    expect(log).toEqual({
      checkId: '998877',
      lines: ['FAIL src/auth.test.ts', 'ERROR: Process completed with exit code 1.'],
      truncated: false,
      source: 'actions_job_log',
    });

    const redirectCall = authHeadersSeen.find((c) => c.url.includes('/actions/jobs/998877/logs'));
    expect(redirectCall?.redirect).toBe('manual');
    const blobCall = authHeadersSeen.find((c) => c.url.startsWith('https://logs.blob.example.com/'));
    expect(blobCall?.auth).toBeNull();

    const expired = await provider.getCiCheckLog('acme', 'core', '40404');
    expect(expired.source).toBe('unavailable');
    expect(expired.lines).toEqual([]);

    const tailed = extractFailedLogTail(
      Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n'),
      10,
    );
    expect(tailed.truncated).toBe(true);
    expect(tailed.lines).toHaveLength(10);
    expect(tailed.lines[9]).toBe('line 79');

    // Oversized (>2 MB) log discards the partial first line after byte-tail slicing
    const bigProvider = new GitHubForgeProvider({
      token: 'ghs_secret_token',
      fetchFn: vi.fn(async () => {
        const pad = 'a'.repeat(2 * 1024 * 1024 + 50);
        return new Response(`${pad}\nCOMPLETE_TAIL_LINE_1\nCOMPLETE_TAIL_LINE_2\n`);
      }),
    });
    const bigLog = await bigProvider.getCiCheckLog('acme', 'core', '55555');
    expect(bigLog.truncated).toBe(true);
    expect(bigLog.lines).toEqual(['COMPLETE_TAIL_LINE_1', 'COMPLETE_TAIL_LINE_2']);
  });

  it('serializes startLine and startSide when publishing multi-line review threads', async () => {
    const mutationInputs: Array<Record<string, unknown>> = [];
    const provider = new GitHubForgeProvider({
      token: 'ghs_tok',
      fetchFn: vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query: string;
          variables: Record<string, unknown>;
        };
        if (body.query.includes('ViewerPendingReviews')) {
          return new Response(
            JSON.stringify({
              data: {
                viewer: { login: 'reviewer1' },
                repository: {
                  pullRequest: {
                    id: 'PR_ML',
                    reviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
                  },
                },
              },
            }),
          );
        }
        if (body.query.includes('AddPullRequestReview')) {
          mutationInputs.push(body.variables.input as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              data: {
                addPullRequestReview: {
                  pullRequestReview: {
                    id: 'REV_ML',
                    state: 'PENDING',
                    comments: { totalCount: 1 },
                  },
                },
              },
            }),
          );
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }),
    });

    await provider.savePendingReview({
      owner: 'acme',
      repo: 'core',
      number: 1,
      threads: [
        {
          path: 'src/a.ts',
          startLine: 10,
          startSide: 'RIGHT',
          line: 12,
          side: 'RIGHT',
          body: '```suggestion\nconst x = 1;\n```',
        },
      ],
    });
    expect(mutationInputs[0]?.threads).toEqual([
      {
        path: 'src/a.ts',
        line: 12,
        side: 'RIGHT',
        startLine: 10,
        startSide: 'RIGHT',
        body: '```suggestion\nconst x = 1;\n```',
      },
    ]);
  });
});
