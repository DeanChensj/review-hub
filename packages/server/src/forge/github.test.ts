import { describe, expect, it } from 'vitest';
import {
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
      'is:pr is:open user:@me archived:false sort:updated-desc',
      'is:pr is:open repo:oss/upstream archived:false sort:updated-desc',
    ]);
    // Deduplicated (3 unique PRs) and sorted newest updatedAt first
    expect(allPrs.map((p) => p.id)).toEqual([
      'github:deanchen/side-project#3',
      'github:oss/upstream#88',
      'github:org/shared#10',
    ]);

    queries.length = 0;
    await provider.listReviewRequests({ scope: 'requested' });
    await provider.listReviewRequests({ scope: 'my_repos' });
    await provider.listReviewRequests({ scope: 'authored' });
    expect(queries).toEqual([
      'is:pr is:open review-requested:@me archived:false sort:updated-desc',
      'is:pr is:open user:@me archived:false sort:updated-desc',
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
        name: 'unit-tests',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        detailsUrl: 'https://github.com/acme/core/actions/runs/1',
      },
      {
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
});
