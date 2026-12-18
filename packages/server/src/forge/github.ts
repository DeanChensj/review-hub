import { execFile as nodeExecFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CiStatus,
  CommentSide,
  InboxScope,
  makePrId,
  parsePrId,
  PrReviewState,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  PublishReviewResult,
  ReviewThread,
} from '@review-hub/shared';
import { parseUnifiedDiff, validateThreadsAgainstDiff } from './diff-parser.js';
import {
  ForgeAuthStatus,
  ForgeProvider,
  ListReviewRequestsOptions,
  ParsedPrReference,
  PublishReviewInput,
  SavePendingReviewInput,
} from './provider.js';

const execFileAsync = promisify(nodeExecFile);

export type ExecFileFn = (
  file: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; maxBuffer?: number; timeout?: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface GitHubForgeProviderOptions {
  host?: string;
  token?: string;
  fetchFn?: typeof fetch;
  execFileFn?: ExecFileFn;
}

const SLUG_REGEX = /^[A-Za-z0-9._-]+$/;
const SHA_REGEX = /^[0-9a-fA-F]{7,64}$/;

export function assertValidSlug(value: string, label: string): string {
  if (!SLUG_REGEX.test(value) || value === '.' || value === '..') {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}

export function assertValidPrNumber(number: number): number {
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`Invalid PR number: ${number}`);
  }
  return number;
}

export function assertValidSha(sha: string, label = 'commit SHA'): string {
  if (!SHA_REGEX.test(sha)) {
    throw new Error(`Invalid ${label}: ${sha}`);
  }
  return sha;
}

export interface ParsedRepoReference {
  owner: string;
  repo: string;
  slug: string;
}

export function parseRepoRef(urlOrRef: string): ParsedRepoReference | null {
  const trimmed = urlOrRef.trim();
  if (!trimmed || trimmed.includes('#')) {
    return null;
  }

  let owner: string | undefined;
  let repo: string | undefined;

  const shortMatch = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(
    trimmed,
  );
  if (shortMatch?.[1] && shortMatch[2]) {
    owner = shortMatch[1];
    repo = shortMatch[2];
  } else {
    try {
      const url = new URL(trimmed);
      if (/\/pull\/\d+(?:\/|$)/.test(url.pathname)) {
        return null;
      }
      const urlMatch = /^\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\/pulls)?\/?$/.exec(
        url.pathname,
      );
      if (urlMatch?.[1] && urlMatch[2]) {
        owner = urlMatch[1];
        repo = urlMatch[2];
      }
    } catch {
      return null;
    }
  }

  if (!owner || !repo) {
    return null;
  }

  try {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
  } catch {
    return null;
  }

  return {
    owner,
    repo,
    slug: `${owner}/${repo}`,
  };
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string; type?: string }>;
}

interface GraphQLPullRequestNode {
  id: string;
  number: number;
  title: string;
  body?: string | null;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' | null;
  createdAt: string;
  updatedAt: string;
  baseRefName: string;
  headRefName: string;
  baseRefOid?: string | null;
  headRefOid?: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  commits?: { totalCount: number } | null;
  author?: { login: string; avatarUrl?: string | null } | null;
  repository: {
    name: string;
    owner: { login: string };
  };
  labels?: { nodes: Array<{ name: string }> } | null;
  latestReviews?: {
    nodes: Array<{ state: PrReviewState; author?: { login: string } | null }>;
  } | null;
  pendingReviews?: {
    nodes: Array<{ state: PrReviewState; author?: { login: string } | null }>;
  } | null;
  statusCheckRollup?: {
    state: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;
  } | null;
}

function mapCiStatus(
  state: string | null | undefined,
): CiStatus {
  switch (state) {
    case 'SUCCESS':
      return 'SUCCESS';
    case 'FAILURE':
    case 'ERROR':
      return 'FAILURE';
    case 'PENDING':
    case 'EXPECTED':
      return 'PENDING';
    default:
      return 'UNKNOWN';
  }
}

function mapReviewState(
  node: GraphQLPullRequestNode,
  viewerLogin?: string,
): PrReviewState {
  if (!viewerLogin) {
    return 'NONE';
  }
  const viewerLower = viewerLogin.toLowerCase();

  const pending = node.pendingReviews?.nodes ?? [];
  if (pending.some((r) => r.author?.login.toLowerCase() === viewerLower)) {
    return 'PENDING';
  }

  const reviews = node.latestReviews?.nodes ?? [];
  const mine = reviews.find(
    (r) => r.author?.login.toLowerCase() === viewerLower,
  );
  return mine ? mine.state : 'NONE';
}

function mapSummary(
  node: GraphQLPullRequestNode,
  viewerLogin?: string,
): PullRequestSummary {
  const owner = node.repository.owner.login;
  const repo = node.repository.name;

  return {
    id: makePrId(owner, repo, node.number),
    forge: 'github',
    owner,
    repo,
    number: node.number,
    title: node.title,
    url: node.url,
    state: node.state,
    isDraft: node.isDraft,
    author: {
      login: node.author?.login ?? 'ghost',
      avatarUrl: node.author?.avatarUrl ?? undefined,
    },
    baseRef: node.baseRefName,
    headRef: node.headRefName,
    baseSha: node.baseRefOid ?? '',
    headSha: node.headRefOid ?? '',
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
    ciStatus: mapCiStatus(node.statusCheckRollup?.state),
    reviewState: mapReviewState(node, viewerLogin),
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    labels: node.labels?.nodes.map((l) => l.name) ?? [],
  };
}

const SEARCH_REVIEW_REQUESTS_QUERY = `
  query ReviewInbox($query: String!, $limit: Int!) {
    viewer {
      login
    }
    search(query: $query, type: ISSUE, first: $limit) {
      nodes {
        ... on PullRequest {
          id
          number
          title
          url
          state
          isDraft
          createdAt
          updatedAt
          baseRefName
          headRefName
          baseRefOid
          headRefOid
          additions
          deletions
          changedFiles
          author {
            login
            avatarUrl
          }
          repository {
            name
            owner {
              login
            }
          }
          labels(first: 10) {
            nodes {
              name
            }
          }
          latestReviews(first: 10) {
            nodes {
              state
              author {
                login
              }
            }
          }
          pendingReviews: reviews(first: 10, states: [PENDING]) {
            nodes {
              state
              author {
                login
              }
            }
          }
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  state
                }
              }
            }
          }
        }
      }
    }
  }
`;

const GET_PR_DETAIL_QUERY = `
  query GetPullRequest($owner: String!, $repo: String!, $number: Int!) {
    viewer {
      login
    }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        id
        number
        title
        body
        url
        state
        isDraft
        mergeable
        createdAt
        updatedAt
        baseRefName
        headRefName
        baseRefOid
        headRefOid
        additions
        deletions
        changedFiles
        commits(last: 1) {
          totalCount
          nodes {
            commit {
              statusCheckRollup {
                state
              }
            }
          }
        }
        author {
          login
          avatarUrl
        }
        repository {
          name
          owner {
            login
          }
        }
        labels(first: 15) {
          nodes {
            name
          }
        }
        latestReviews(first: 15) {
          nodes {
            state
            author {
              login
            }
          }
        }
        pendingReviews: reviews(first: 10, states: [PENDING]) {
          nodes {
            state
            author {
              login
            }
          }
        }
      }
    }
  }
`;

const LIST_REVIEW_THREADS_QUERY = `
  query ListReviewThreads($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100) {
          nodes {
            id
            path
            line
            originalLine
            diffSide
            isResolved
            isOutdated
            comments(first: 50) {
              nodes {
                id
                body
                createdAt
                url
                author {
                  login
                }
              }
            }
          }
        }
      }
    }
  }
`;

const GET_VIEWER_PENDING_REVIEWS_QUERY = `
  query ViewerPendingReviews($owner: String!, $repo: String!, $number: Int!) {
    viewer {
      login
    }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        id
        reviews(first: 20, states: [PENDING]) {
          nodes {
            id
            author {
              login
            }
          }
        }
      }
    }
  }
`;

const DELETE_REVIEW_MUTATION = `
  mutation DeletePendingReview($reviewId: ID!) {
    deletePullRequestReview(input: { pullRequestReviewId: $reviewId }) {
      pullRequestReview {
        id
      }
    }
  }
`;

const ADD_REVIEW_MUTATION = `
  mutation AddPullRequestReview($input: AddPullRequestReviewInput!) {
    addPullRequestReview(input: $input) {
      pullRequestReview {
        id
        state
        url
        comments(first: 1) {
          totalCount
        }
      }
    }
  }
`;

const SUBMIT_REVIEW_MUTATION = `
  mutation SubmitPullRequestReview($input: SubmitPullRequestReviewInput!) {
    submitPullRequestReview(input: $input) {
      pullRequestReview {
        id
        state
        url
      }
    }
  }
`;

const RESOLVE_THREAD_MUTATION = `
  mutation ResolveReviewThread($threadId: ID!) {
    resolveReviewThread(input: { threadId: $threadId }) {
      thread {
        id
        isResolved
      }
    }
  }
`;

export class GitHubForgeProvider implements ForgeProvider {
  readonly name = 'github' as const;
  private readonly host: string;
  private readonly fetchFn: typeof fetch;
  private readonly execFileFn: ExecFileFn;
  private cachedToken: string | null;

  constructor(opts: GitHubForgeProviderOptions = {}) {
    this.host = opts.host ?? 'github.com';
    this.fetchFn = opts.fetchFn ?? fetch;
    this.execFileFn =
      opts.execFileFn ??
      (async (file, args, options) => {
        const res = await execFileAsync(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 20 * 1024 * 1024,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
    this.cachedToken = opts.token ?? null;
  }

  private get graphqlEndpoint(): string {
    return this.host === 'github.com'
      ? 'https://api.github.com/graphql'
      : `https://${this.host}/api/graphql`;
  }

  private get restBaseUrl(): string {
    return this.host === 'github.com'
      ? 'https://api.github.com'
      : `https://${this.host}/api/v3`;
  }

  async getToken(forceRefresh = false): Promise<string> {
    if (this.cachedToken && !forceRefresh) {
      return this.cachedToken;
    }

    const args = ['auth', 'token'];
    if (this.host !== 'github.com') {
      args.push('--hostname', this.host);
    }

    const { stdout } = await this.execFileFn('gh', args);
    const token = stdout.trim();
    if (!token) {
      throw new Error(
        `gh auth token returned empty output for host ${this.host}. Run 'gh auth login' first.`,
      );
    }
    this.cachedToken = token;
    return token;
  }

  private async requestWithAuth(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    let token = await this.getToken(false);
    let response = await this.fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent': 'review-hub',
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 401) {
      token = await this.getToken(true);
      response = await this.fetchFn(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': 'review-hub',
          ...(init.headers ?? {}),
        },
      });
    }

    return response;
  }

  async graphql<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const response = await this.requestWithAuth(this.graphqlEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `GitHub GraphQL HTTP ${response.status}: ${text.slice(0, 400)}`,
      );
    }

    const payload = (await response.json()) as GraphQLResponse<T>;
    if (payload.errors && payload.errors.length > 0) {
      throw new Error(
        `GitHub GraphQL error: ${payload.errors.map((e) => e.message).join('; ')}`,
      );
    }
    if (!payload.data) {
      throw new Error('GitHub GraphQL response missing data');
    }
    return payload.data;
  }

  async restText(pathAndQuery: string, accept: string): Promise<string> {
    const response = await this.requestWithAuth(
      `${this.restBaseUrl}${pathAndQuery}`,
      {
        method: 'GET',
        headers: { Accept: accept },
      },
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `GitHub REST HTTP ${response.status} for ${pathAndQuery}: ${text.slice(0, 400)}`,
      );
    }

    return response.text();
  }

  async checkAuth(): Promise<ForgeAuthStatus> {
    try {
      await this.getToken(false);
      const data = await this.graphql<{ viewer: { login: string } }>(
        'query ViewerLogin { viewer { login } }',
      );
      return {
        authenticated: true,
        username: data.viewer.login,
        host: this.host,
      };
    } catch (err) {
      return {
        authenticated: false,
        host: this.host,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async searchPullRequests(
    query: string,
    limit: number,
  ): Promise<PullRequestSummary[]> {
    const data = await this.graphql<{
      viewer: { login: string };
      search: {
        nodes: Array<
          | (GraphQLPullRequestNode & {
              commits?: {
                nodes?: Array<{
                  commit?: {
                    statusCheckRollup?: {
                      state?:
                        | 'SUCCESS'
                        | 'FAILURE'
                        | 'ERROR'
                        | 'PENDING'
                        | 'EXPECTED'
                        | null;
                    } | null;
                  } | null;
                }> | null;
              } | null;
            })
          | null
        >;
      };
    }>(SEARCH_REVIEW_REQUESTS_QUERY, {
      query,
      limit,
    });

    const viewerLogin = data.viewer.login;
    const results: PullRequestSummary[] = [];

    for (const node of data.search.nodes) {
      if (!node || !node.repository) {
        continue;
      }
      const rollupState =
        node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;
      const normalizedNode: GraphQLPullRequestNode = {
        ...node,
        statusCheckRollup: rollupState ? { state: rollupState } : null,
      };
      results.push(mapSummary(normalizedNode, viewerLogin));
    }

    return results;
  }

  async listReviewRequests(
    opts: ListReviewRequestsOptions = {},
  ): Promise<PullRequestSummary[]> {
    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
    const scope: InboxScope = opts.scope ?? 'all';

    const queries: string[] = [];
    if (scope === 'requested') {
      queries.push(
        'is:pr is:open review-requested:@me archived:false sort:updated-desc',
      );
    } else if (scope === 'my_repos') {
      queries.push('is:pr is:open user:@me archived:false sort:updated-desc');
    } else if (scope === 'authored') {
      queries.push('is:pr is:open author:@me archived:false sort:updated-desc');
    } else {
      queries.push(
        'is:pr is:open review-requested:@me archived:false sort:updated-desc',
        'is:pr is:open user:@me archived:false sort:updated-desc',
      );

      const seenRepos = new Set<string>();
      const validWatched: string[] = [];
      for (const entry of opts.watchedRepos ?? []) {
        const parsed = parseRepoRef(entry);
        if (!parsed) continue;
        const key = parsed.slug.toLowerCase();
        if (seenRepos.has(key)) continue;
        seenRepos.add(key);
        validWatched.push(parsed.slug);
      }

      for (let i = 0; i < validWatched.length; i += 10) {
        const chunk = validWatched.slice(i, i + 10);
        const repoQualifiers = chunk.map((slug) => `repo:${slug}`).join(' ');
        queries.push(
          `is:pr is:open ${repoQualifiers} archived:false sort:updated-desc`,
        );
      }
    }

    const batches = await Promise.all(
      queries.map((q) => this.searchPullRequests(q, limit)),
    );
    const byId = new Map<string, PullRequestSummary>();
    for (const batch of batches) {
      for (const pr of batch) {
        if (!byId.has(pr.id)) {
          byId.set(pr.id, pr);
        }
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, limit);
  }

  async getPullRequest(
    owner: string,
    repo: string,
    number: number,
  ): Promise<PullRequestDetail> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidPrNumber(number);

    const data = await this.graphql<{
      viewer: { login: string };
      repository: {
        pullRequest:
          | (GraphQLPullRequestNode & {
              commits?: {
                totalCount?: number;
                nodes?: Array<{
                  commit?: {
                    statusCheckRollup?: {
                      state?:
                        | 'SUCCESS'
                        | 'FAILURE'
                        | 'ERROR'
                        | 'PENDING'
                        | 'EXPECTED'
                        | null;
                    } | null;
                  } | null;
                }> | null;
              } | null;
            })
          | null;
      } | null;
    }>(GET_PR_DETAIL_QUERY, { owner, repo, number });

    const pr = data.repository?.pullRequest;
    if (!pr) {
      throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
    }

    const rollupState =
      pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;
    const summary = mapSummary(
      {
        ...pr,
        statusCheckRollup: rollupState ? { state: rollupState } : null,
      },
      data.viewer.login,
    );

    return {
      ...summary,
      body: pr.body ?? '',
      nodeId: pr.id,
      mergeable: pr.mergeable ?? undefined,
      commitsCount: pr.commits?.totalCount ?? 0,
    };
  }

  async getPullRequestDiff(
    owner: string,
    repo: string,
    number: number,
    baseSha = '',
    headSha = '',
  ): Promise<PullRequestDiff> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidPrNumber(number);

    const rawDiff = await this.restText(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}`,
      'application/vnd.github.v3.diff',
    );

    return {
      prId: makePrId(owner, repo, number),
      baseSha,
      headSha,
      rawDiff,
      files: parseUnifiedDiff(rawDiff),
    };
  }

  async getCommitRangeDiff(
    owner: string,
    repo: string,
    baseSha: string,
    headSha: string,
  ): Promise<PullRequestDiff> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidSha(baseSha, 'baseSha');
    assertValidSha(headSha, 'headSha');

    const rawDiff = await this.restText(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/compare/${baseSha}...${headSha}`,
      'application/vnd.github.v3.diff',
    );

    return {
      prId: `${owner}/${repo}:${baseSha}..${headSha}`,
      baseSha,
      headSha,
      rawDiff,
      files: parseUnifiedDiff(rawDiff),
    };
  }

  async listReviewThreads(
    owner: string,
    repo: string,
    number: number,
  ): Promise<ReviewThread[]> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidPrNumber(number);

    const data = await this.graphql<{
      repository: {
        pullRequest: {
          reviewThreads: {
            nodes: Array<{
              id: string;
              path: string;
              line: number | null;
              originalLine: number | null;
              diffSide: CommentSide | null;
              isResolved: boolean;
              isOutdated: boolean;
              comments: {
                nodes: Array<{
                  id: string;
                  body: string;
                  createdAt: string;
                  url?: string | null;
                  author?: { login: string } | null;
                }>;
              };
            }>;
          };
        } | null;
      } | null;
    }>(LIST_REVIEW_THREADS_QUERY, { owner, repo, number });

    const threads = data.repository?.pullRequest?.reviewThreads.nodes ?? [];
    return threads.map((t) => ({
      id: t.id,
      path: t.path,
      line: t.line,
      originalLine: t.originalLine,
      side: t.diffSide,
      isResolved: t.isResolved,
      isOutdated: t.isOutdated,
      comments: t.comments.nodes.map((c) => ({
        id: c.id,
        author: c.author?.login ?? 'ghost',
        body: c.body,
        createdAt: c.createdAt,
        url: c.url ?? undefined,
      })),
    }));
  }

  private async cleanupViewerPendingReviews(
    owner: string,
    repo: string,
    number: number,
  ): Promise<{ pullRequestId: string; deletedCount: number }> {
    const data = await this.graphql<{
      viewer: { login: string };
      repository: {
        pullRequest: {
          id: string;
          reviews: {
            nodes: Array<{
              id: string;
              author?: { login: string } | null;
            }>;
          };
        } | null;
      } | null;
    }>(GET_VIEWER_PENDING_REVIEWS_QUERY, { owner, repo, number });

    const pr = data.repository?.pullRequest;
    if (!pr) {
      throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
    }

    const viewerLogin = data.viewer.login.toLowerCase();
    let deletedCount = 0;
    for (const review of pr.reviews.nodes) {
      if (review.author?.login.toLowerCase() === viewerLogin) {
        await this.graphql(DELETE_REVIEW_MUTATION, { reviewId: review.id });
        deletedCount += 1;
      }
    }

    return { pullRequestId: pr.id, deletedCount };
  }

  async savePendingReview(
    input: SavePendingReviewInput,
  ): Promise<PublishReviewResult> {
    assertValidSlug(input.owner, 'owner');
    assertValidSlug(input.repo, 'repo');
    assertValidPrNumber(input.number);
    if (input.commitOid) {
      assertValidSha(input.commitOid, 'commitOid');
    }
    if (input.diffFiles && input.threads.length > 0) {
      validateThreadsAgainstDiff(input.threads, input.diffFiles);
    }

    const { pullRequestId, deletedCount } =
      await this.cleanupViewerPendingReviews(
        input.owner,
        input.repo,
        input.number,
      );

    const gqlInput: Record<string, unknown> = {
      pullRequestId,
      body: input.body ?? '',
      threads: input.threads.map((t) => ({
        path: t.path,
        line: t.line,
        side: t.side,
        body: t.body,
      })),
    };
    if (input.commitOid) {
      gqlInput.commitOID = input.commitOid;
    }

    let created: {
      addPullRequestReview: {
        pullRequestReview: {
          id: string;
          state: string;
          url?: string | null;
          comments?: { totalCount: number } | null;
        };
      };
    };
    try {
      created = await this.graphql(ADD_REVIEW_MUTATION, { input: gqlInput });
    } catch (err) {
      if (deletedCount > 0) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `${msg} (Note: your previous GitHub PENDING review was cleared before recreating it; local drafts remain intact.)`,
        );
      }
      throw err;
    }

    const review = created.addPullRequestReview.pullRequestReview;
    return {
      reviewId: review.id,
      state: review.state,
      url: review.url ?? undefined,
      publishedCommentCount:
        review.comments?.totalCount ?? input.threads.length,
      resolvedThreadCount: 0,
    };
  }

  async publishReview(
    input: PublishReviewInput,
  ): Promise<PublishReviewResult> {
    assertValidSlug(input.owner, 'owner');
    assertValidSlug(input.repo, 'repo');
    assertValidPrNumber(input.number);
    if (input.commitOid) {
      assertValidSha(input.commitOid, 'commitOid');
    }
    if (
      input.action === 'COMMENT' &&
      !input.body.trim() &&
      input.threads.length === 0
    ) {
      throw new Error(
        'Cannot publish an empty COMMENT review without a body or inline comments.',
      );
    }
    if (input.diffFiles && input.threads.length > 0) {
      validateThreadsAgainstDiff(input.threads, input.diffFiles);
    }

    const { pullRequestId } = await this.cleanupViewerPendingReviews(
      input.owner,
      input.repo,
      input.number,
    );

    let reviewId: string;
    let state: string;
    let url: string | undefined;

    if (input.threads.length > 0) {
      const addInput: Record<string, unknown> = {
        pullRequestId,
        threads: input.threads.map((t) => ({
          path: t.path,
          line: t.line,
          side: t.side,
          body: t.body,
        })),
      };
      if (input.commitOid) {
        addInput.commitOID = input.commitOid;
      }

      const added = await this.graphql<{
        addPullRequestReview: {
          pullRequestReview: { id: string; state: string; url?: string | null };
        };
      }>(ADD_REVIEW_MUTATION, { input: addInput });

      const pendingId = added.addPullRequestReview.pullRequestReview.id;
      let submitted: {
        submitPullRequestReview: {
          pullRequestReview: { id: string; state: string; url?: string | null };
        };
      };
      try {
        submitted = await this.graphql(SUBMIT_REVIEW_MUTATION, {
          input: {
            pullRequestReviewId: pendingId,
            event: input.action,
            body: input.body,
          },
        });
      } catch (err) {
        // Best-effort rollback so an unsubmitted pending review isn't left orphaned on GitHub.
        await this.graphql(DELETE_REVIEW_MUTATION, {
          reviewId: pendingId,
        }).catch(() => undefined);
        throw err;
      }

      const finalReview = submitted.submitPullRequestReview.pullRequestReview;
      reviewId = finalReview.id;
      state = finalReview.state;
      url = finalReview.url ?? undefined;
    } else {
      const directInput: Record<string, unknown> = {
        pullRequestId,
        event: input.action,
        body: input.body,
      };
      if (input.commitOid) {
        directInput.commitOID = input.commitOid;
      }

      const added = await this.graphql<{
        addPullRequestReview: {
          pullRequestReview: { id: string; state: string; url?: string | null };
        };
      }>(ADD_REVIEW_MUTATION, { input: directInput });

      const finalReview = added.addPullRequestReview.pullRequestReview;
      reviewId = finalReview.id;
      state = finalReview.state;
      url = finalReview.url ?? undefined;
    }

    const threadIds = input.resolveThreadIds ?? [];
    for (const threadId of threadIds) {
      await this.resolveReviewThread(threadId);
    }

    return {
      reviewId,
      state,
      url,
      publishedCommentCount: input.threads.length,
      resolvedThreadCount: threadIds.length,
    };
  }

  async resolveReviewThread(threadId: string): Promise<void> {
    if (!threadId.trim()) {
      throw new Error('threadId must not be empty');
    }
    await this.graphql(RESOLVE_THREAD_MUTATION, { threadId });
  }

  parsePrUrl(urlOrRef: string): ParsedPrReference | null {
    const trimmed = urlOrRef.trim();

    const parsedId = parsePrId(trimmed);
    if (parsedId) {
      return {
        owner: parsedId.owner,
        repo: parsedId.repo,
        number: parsedId.number,
        host: this.host,
      };
    }

    // Short ref: owner/repo#123
    const shortMatch = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/.exec(
      trimmed,
    );
    if (shortMatch?.[1] && shortMatch[2] && shortMatch[3]) {
      return {
        owner: shortMatch[1],
        repo: shortMatch[2],
        number: Number(shortMatch[3]),
        host: this.host,
      };
    }

    // Full URL: https://github.com/owner/repo/pull/123 (with optional trailing /files, /commits, query, hash)
    try {
      const url = new URL(trimmed);
      const urlMatch = /^\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)(?:\/.*)?$/.exec(
        url.pathname,
      );
      if (urlMatch?.[1] && urlMatch[2] && urlMatch[3]) {
        return {
          owner: urlMatch[1],
          repo: urlMatch[2],
          number: Number(urlMatch[3]),
          host: url.hostname,
        };
      }
    } catch {
      // Not a URL
    }

    return null;
  }
}
