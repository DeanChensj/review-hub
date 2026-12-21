import { execFile as nodeExecFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CiStatus,
  CommentSide,
  FailedCiCheck,
  InboxScope,
  LinkedIssue,
  makePrId,
  parsePrId,
  PrReviewState,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  PublishReviewResult,
  ReviewThread,
  ViewerPendingReviewInfo,
} from '@review-hub/shared';
import { parseUnifiedDiff, validateThreadsAgainstDiff } from './diff-parser.js';
import { isRepoSkillCandidatePath } from '../core/rules.js';
import {
  ForgeAuthStatus,
  ForgeProvider,
  ListReviewRequestsOptions,
  ParsedPrReference,
  PendingReviewExistsError,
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

export interface ReferencedIssueRef {
  owner: string;
  repo: string;
  number: number;
}

function escapeRegexLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractReferencedIssuesFromText(
  text: string,
  defaultOwner: string,
  defaultRepo: string,
  host = 'github.com',
): ReferencedIssueRef[] {
  if (!text) {
    return [];
  }

  // Strip fenced code blocks, inline code spans, and HTML comments before scanning for issue references.
  const stripped = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');

  const seen = new Set<string>();
  const results: ReferencedIssueRef[] = [];

  const pushRef = (owner: string, repo: string, numStr: string): void => {
    const number = Number(numStr);
    if (!Number.isSafeInteger(number) || number <= 0) {
      return;
    }
    try {
      assertValidSlug(owner, 'owner');
      assertValidSlug(repo, 'repo');
    } catch {
      return;
    }
    const key = `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    results.push({ owner, repo, number });
  };

  const escapedHost = escapeRegexLiteral(host);
  const urlRegex = new RegExp(
    `https?:\\/\\/${escapedHost}\\/([A-Za-z0-9._-]+)\\/([A-Za-z0-9._-]+)\\/issues\\/(\\d+)\\b`,
    'gi',
  );
  for (const match of stripped.matchAll(urlRegex)) {
    if (match[1] && match[2] && match[3]) {
      pushRef(match[1], match[2], match[3]);
    }
  }

  const keywordRegex =
    /(?:\b(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?|refs?|references?|relates?\s+to|related\s+to|part\s+of|tracks?|addresses?|issue|see)\b(?:\s*[:=]\s*|\s+)|(?:修复|解决|关闭|关联|对应)(?:\s*[:：=]\s*|\s*))(?:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+))?#(\d+)\b/gi;
  for (const match of stripped.matchAll(keywordRegex)) {
    const owner = match[1] ?? defaultOwner;
    const repo = match[2] ?? defaultRepo;
    const numStr = match[3];
    if (owner && repo && numStr) {
      pushRef(owner, repo, numStr);
    }
  }

  return results;
}

interface GraphQLIssueNode {
  number?: number | null;
  title?: string | null;
  body?: string | null;
  url?: string | null;
  state?: 'OPEN' | 'CLOSED' | null;
  author?: { login: string } | null;
  repository?: {
    name: string;
    owner: { login: string };
  } | null;
  labels?: { nodes?: Array<{ name?: string | null } | null> | null } | null;
  comments?: {
    nodes?: Array<{
      body?: string | null;
      createdAt?: string | null;
      author?: { login: string } | null;
    } | null> | null;
  } | null;
}

function mapGraphQLIssueNode(
  node: GraphQLIssueNode | null | undefined,
  relation: 'closing' | 'referenced',
): LinkedIssue | null {
  if (
    !node ||
    typeof node.number !== 'number' ||
    !Number.isSafeInteger(node.number) ||
    node.number <= 0 ||
    !node.title ||
    !node.url ||
    !node.repository?.owner?.login ||
    !node.repository?.name
  ) {
    return null;
  }

  const labels = (node.labels?.nodes ?? [])
    .map((l) => l?.name?.trim())
    .filter((name): name is string => Boolean(name));

  const comments = (node.comments?.nodes ?? [])
    .filter((c): c is NonNullable<typeof c> => Boolean(c && c.body?.trim()))
    .map((c) => ({
      author: c.author?.login ?? 'ghost',
      body: (c.body ?? '').trim(),
      createdAt: c.createdAt ?? '',
    }));

  return {
    number: node.number,
    owner: node.repository.owner.login,
    repo: node.repository.name,
    title: node.title,
    body: (node.body ?? '').trim(),
    url: node.url,
    state: node.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
    author: node.author?.login ?? 'ghost',
    labels,
    relation,
    comments,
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
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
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
    nodes: Array<{
      state: PrReviewState;
      submittedAt?: string | null;
      commit?: { oid?: string | null } | null;
      author?: { login: string } | null;
    }>;
  } | null;
  pendingReviews?: {
    nodes: Array<GraphQLPendingReviewNode>;
  } | null;
  statusCheckRollup?: {
    state: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;
  } | null;
  viewerReviewedSha?: string;
  viewerReviewedAt?: string;
  headCommitCommittedAt?: string;
  headCommitPushedAt?: string;
}

interface GraphQLPendingReviewNode {
  id?: string;
  state?: PrReviewState;
  url?: string | null;
  body?: string | null;
  comments?: { totalCount: number } | null;
  author?: { login: string } | null;
}

interface GraphQLStatusContextNode {
  __typename?: string | null;
  name?: string | null;
  status?: string | null;
  conclusion?: string | null;
  detailsUrl?: string | null;
  context?: string | null;
  state?: string | null;
  targetUrl?: string | null;
}

const FAILED_CHECK_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
  'CANCELLED',
]);

function safeHttpUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function toViewerPendingReviewInfo(node: {
  id: string;
  url?: string | null;
  body?: string | null;
  comments?: { totalCount: number } | null;
}): ViewerPendingReviewInfo {
  const url = safeHttpUrl(node.url);
  const collapsed = (node.body ?? '').replace(/\s+/g, ' ').trim();
  const bodyPreview = collapsed
    ? collapsed.length > 140
      ? `${collapsed.slice(0, 139)}…`
      : collapsed
    : undefined;
  return {
    id: node.id,
    ...(url ? { url } : {}),
    commentCount: node.comments?.totalCount ?? 0,
    ...(bodyPreview ? { bodyPreview } : {}),
  };
}

function extractFailedChecks(
  nodes: Array<GraphQLStatusContextNode | null | undefined> | null | undefined,
): FailedCiCheck[] {
  if (!nodes || nodes.length === 0) return [];
  const results: FailedCiCheck[] = [];
  for (const node of nodes) {
    if (!node) continue;
    if (node.__typename === 'StatusContext' || (!node.name && node.context)) {
      const state = (node.state ?? '').toUpperCase();
      if (state === 'FAILURE' || state === 'ERROR') {
        const name = (node.context ?? '').trim();
        if (!name) continue;
        const detailsUrl = safeHttpUrl(node.targetUrl);
        results.push({
          name,
          status: 'COMPLETED',
          conclusion: state,
          ...(detailsUrl ? { detailsUrl } : {}),
        });
      }
      continue;
    }

    const conclusion = (node.conclusion ?? '').toUpperCase();
    if (FAILED_CHECK_CONCLUSIONS.has(conclusion)) {
      const name = (node.name ?? '').trim();
      if (!name) continue;
      const detailsUrl = safeHttpUrl(node.detailsUrl);
      results.push({
        name,
        status: node.status ?? 'COMPLETED',
        conclusion,
        ...(detailsUrl ? { detailsUrl } : {}),
      });
    }
  }
  return results;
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
  const isAuthoredByViewer = Boolean(
    node.author?.login && node.author.login.toLowerCase() === viewerLower,
  );

  if (isAuthoredByViewer) {
    if (node.reviewDecision === 'APPROVED') {
      return 'APPROVED';
    }
    if (node.reviewDecision === 'CHANGES_REQUESTED') {
      return 'CHANGES_REQUESTED';
    }
    const otherReviews = (node.latestReviews?.nodes ?? []).filter(
      (r) => r.author?.login.toLowerCase() !== viewerLower,
    );
    if (otherReviews.some((r) => r.state === 'CHANGES_REQUESTED')) {
      return 'CHANGES_REQUESTED';
    }
    if (otherReviews.some((r) => r.state === 'APPROVED')) {
      return 'APPROVED';
    }
    if (otherReviews.some((r) => r.state === 'COMMENTED')) {
      return 'COMMENTED';
    }
    return 'NONE';
  }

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
  const viewerLower = viewerLogin?.toLowerCase();
  const isAuthoredByViewer = Boolean(
    viewerLower &&
      node.author?.login &&
      node.author.login.toLowerCase() === viewerLower,
  );
  const viewerReview =
    viewerLower && !isAuthoredByViewer
      ? (node.latestReviews?.nodes ?? []).find(
          (r) => r.author?.login.toLowerCase() === viewerLower,
        )
      : undefined;
  const viewerReviewedSha =
    node.viewerReviewedSha ?? viewerReview?.commit?.oid ?? undefined;
  const viewerReviewedAt =
    node.viewerReviewedAt ?? viewerReview?.submittedAt ?? undefined;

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
    ...(viewerReviewedSha ? { viewerReviewedSha } : {}),
    ...(viewerReviewedAt ? { viewerReviewedAt } : {}),
    ...(node.headCommitCommittedAt
      ? { headCommitCommittedAt: node.headCommitCommittedAt }
      : {}),
    ...(node.headCommitPushedAt
      ? { headCommitPushedAt: node.headCommitPushedAt }
      : {}),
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
          reviewDecision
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
              submittedAt
              commit {
                oid
              }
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
                committedDate
                pushedDate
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
        reviewDecision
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
              committedDate
              pushedDate
              statusCheckRollup {
                state
                contexts(first: 100) {
                  nodes {
                    __typename
                    ... on CheckRun {
                      name
                      status
                      conclusion
                      detailsUrl
                    }
                    ... on StatusContext {
                      context
                      state
                      targetUrl
                    }
                  }
                }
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
            submittedAt
            commit {
              oid
            }
            author {
              login
            }
          }
        }
        pendingReviews: reviews(first: 10, states: [PENDING]) {
          nodes {
            id
            state
            url
            body
            comments(first: 1) {
              totalCount
            }
            author {
              login
            }
          }
        }
        closingIssuesReferences(first: 8) {
          nodes {
            number
            title
            body
            url
            state
            author {
              login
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
            comments(last: 5) {
              nodes {
                body
                createdAt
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
            url
            body
            comments(first: 1) {
              totalCount
            }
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
  private cachedViewerLogin: string | null = null;

  constructor(opts: GitHubForgeProviderOptions = {}) {
    this.host = opts.host ?? 'github.com';
    this.fetchFn = opts.fetchFn ?? fetch;
    this.execFileFn =
      opts.execFileFn ??
      (async (file, args, options) => {
        const res = await execFileAsync(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 20 * 1024 * 1024,
          timeout: options?.timeout,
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
    if (forceRefresh) {
      this.cachedViewerLogin = null;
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

  getCachedViewerLogin(): string | null {
    return this.cachedViewerLogin;
  }

  async checkAuth(): Promise<ForgeAuthStatus> {
    try {
      await this.getToken(false);
      const data = await this.graphql<{ viewer: { login: string } }>(
        'query ViewerLogin { viewer { login } }',
      );
      this.cachedViewerLogin = data.viewer.login || null;
      return {
        authenticated: true,
        username: data.viewer.login,
        host: this.host,
      };
    } catch (err) {
      this.cachedViewerLogin = null;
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
                  committedDate?: string | null;
                  pushedDate?: string | null;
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
    this.cachedViewerLogin = viewerLogin || null;
    const results: PullRequestSummary[] = [];

    for (const node of data.search.nodes) {
      if (!node || !node.repository) {
        continue;
      }
      const latestCommit = node.commits?.nodes?.[0]?.commit;
      const rollupState = latestCommit?.statusCheckRollup?.state ?? null;
      const normalizedNode: GraphQLPullRequestNode = {
        ...node,
        statusCheckRollup: rollupState ? { state: rollupState } : null,
        headCommitCommittedAt: latestCommit?.committedDate ?? undefined,
        headCommitPushedAt: latestCommit?.pushedDate ?? undefined,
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

  private async fetchReferencedIssuesBestEffort(
    refs: ReferencedIssueRef[],
  ): Promise<LinkedIssue[]> {
    const slice = refs.slice(0, 5);
    if (slice.length === 0) {
      return [];
    }

    const varDecls = slice
      .map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`)
      .join(', ');
    const fields = slice
      .map(
        (_, i) => `
      ref${i}: repository(owner: $o${i}, name: $r${i}) {
        issueOrPullRequest(number: $n${i}) {
          ... on Issue {
            number
            title
            body
            url
            state
            author { login }
            repository { name owner { login } }
            labels(first: 10) { nodes { name } }
            comments(last: 5) { nodes { body createdAt author { login } } }
          }
        }
      }`,
      )
      .join('\n');

    const query = `query GetReferencedIssues(${varDecls}) {\n${fields}\n}`;
    const variables: Record<string, unknown> = {};
    slice.forEach((ref, i) => {
      variables[`o${i}`] = ref.owner;
      variables[`r${i}`] = ref.repo;
      variables[`n${i}`] = ref.number;
    });

    try {
      const response = await this.requestWithAuth(this.graphqlEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables }),
      });
      if (!response.ok) {
        return [];
      }
      const payload = (await response.json()) as GraphQLResponse<
        Record<string, { issueOrPullRequest?: GraphQLIssueNode | null } | null>
      >;
      if (!payload.data) {
        return [];
      }
      const issues: LinkedIssue[] = [];
      for (let i = 0; i < slice.length; i++) {
        const node = payload.data[`ref${i}`]?.issueOrPullRequest;
        const mapped = mapGraphQLIssueNode(node, 'referenced');
        if (mapped) {
          issues.push(mapped);
        }
      }
      return issues;
    } catch {
      return [];
    }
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
                    committedDate?: string | null;
                    pushedDate?: string | null;
                    statusCheckRollup?: {
                      state?:
                        | 'SUCCESS'
                        | 'FAILURE'
                        | 'ERROR'
                        | 'PENDING'
                        | 'EXPECTED'
                        | null;
                      contexts?: {
                        nodes?: Array<GraphQLStatusContextNode | null> | null;
                      } | null;
                    } | null;
                  } | null;
                }> | null;
              } | null;
              closingIssuesReferences?: {
                nodes?: Array<GraphQLIssueNode | null> | null;
              } | null;
            })
          | null;
      } | null;
    }>(GET_PR_DETAIL_QUERY, { owner, repo, number });

    const pr = data.repository?.pullRequest;
    this.cachedViewerLogin = data.viewer.login || null;
    if (!pr) {
      throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
    }

    const latestCommit = pr.commits?.nodes?.[0]?.commit;
    const rollupState = latestCommit?.statusCheckRollup?.state ?? null;
    const failedChecks = extractFailedChecks(
      latestCommit?.statusCheckRollup?.contexts?.nodes,
    );
    const summary = mapSummary(
      {
        ...pr,
        statusCheckRollup: rollupState ? { state: rollupState } : null,
        headCommitCommittedAt: latestCommit?.committedDate ?? undefined,
        headCommitPushedAt: latestCommit?.pushedDate ?? undefined,
      },
      data.viewer.login,
    );

    const closingIssues: LinkedIssue[] = [];
    const seenIssueKeys = new Set<string>();
    const issueKey = (o: string, r: string, n: number) =>
      `${o.toLowerCase()}/${r.toLowerCase()}#${n}`;

    for (const node of pr.closingIssuesReferences?.nodes ?? []) {
      const mapped = mapGraphQLIssueNode(node, 'closing');
      if (!mapped) continue;
      const key = issueKey(mapped.owner, mapped.repo, mapped.number);
      if (seenIssueKeys.has(key)) continue;
      seenIssueKeys.add(key);
      closingIssues.push(mapped);
    }

    const selfKey = issueKey(owner, repo, number);
    const bodyText = pr.body ?? '';
    const candidateRefs = extractReferencedIssuesFromText(
      `${pr.title}\n${bodyText}`,
      owner,
      repo,
      this.host,
    ).filter((ref) => {
      const key = issueKey(ref.owner, ref.repo, ref.number);
      return key !== selfKey && !seenIssueKeys.has(key);
    });

    const referencedIssues =
      closingIssues.length < 8 && candidateRefs.length > 0
        ? await this.fetchReferencedIssuesBestEffort(candidateRefs)
        : [];

    const linkedIssues: LinkedIssue[] = [...closingIssues];
    for (const issue of referencedIssues) {
      if (linkedIssues.length >= 8) break;
      const key = issueKey(issue.owner, issue.repo, issue.number);
      if (seenIssueKeys.has(key)) continue;
      seenIssueKeys.add(key);
      linkedIssues.push(issue);
    }

    const viewerLower = data.viewer.login.toLowerCase();
    const viewerPendingNode = (pr.pendingReviews?.nodes ?? []).find(
      (node): node is GraphQLPendingReviewNode & { id: string } =>
        Boolean(node.id) &&
        node.author?.login.toLowerCase() === viewerLower,
    );
    const viewerPendingReview = viewerPendingNode
      ? toViewerPendingReviewInfo(viewerPendingNode)
      : undefined;

    return {
      ...summary,
      body: bodyText,
      nodeId: pr.id,
      mergeable: pr.mergeable ?? undefined,
      commitsCount: pr.commits?.totalCount ?? 0,
      linkedIssues,
      ...(failedChecks.length > 0 ? { failedChecks } : {}),
      ...(viewerPendingReview ? { viewerPendingReview } : {}),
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
    replaceExistingPending = false,
  ): Promise<{ pullRequestId: string; deletedCount: number }> {
    const data = await this.graphql<{
      viewer: { login: string };
      repository: {
        pullRequest: {
          id: string;
          reviews: {
            nodes: Array<{
              id: string;
              url?: string | null;
              body?: string | null;
              comments?: { totalCount: number } | null;
              author?: { login: string } | null;
            }>;
          };
        } | null;
      } | null;
    }>(GET_VIEWER_PENDING_REVIEWS_QUERY, { owner, repo, number });

    const pr = data.repository?.pullRequest;
    this.cachedViewerLogin = data.viewer.login || null;
    if (!pr) {
      throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
    }

    const viewerLogin = data.viewer.login.toLowerCase();
    const mine = pr.reviews.nodes.filter(
      (review) => review.author?.login.toLowerCase() === viewerLogin,
    );
    if (mine.length > 0 && !replaceExistingPending) {
      throw new PendingReviewExistsError(toViewerPendingReviewInfo(mine[0]!));
    }

    let deletedCount = 0;
    for (const review of mine) {
      await this.graphql(DELETE_REVIEW_MUTATION, { reviewId: review.id });
      deletedCount += 1;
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
    const validatedThreads =
      input.diffFiles && input.threads.length > 0
        ? validateThreadsAgainstDiff(input.threads, input.diffFiles)
        : input.threads;

    const { pullRequestId, deletedCount } =
      await this.cleanupViewerPendingReviews(
        input.owner,
        input.repo,
        input.number,
        Boolean(input.replaceExistingPending),
      );

    const gqlInput: Record<string, unknown> = {
      pullRequestId,
      body: input.body ?? '',
      threads: validatedThreads.map((t) => ({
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
      (input.action === 'COMMENT' || input.action === 'REQUEST_CHANGES') &&
      !input.body.trim() &&
      input.threads.length === 0
    ) {
      throw new Error(
        `Cannot publish an empty ${input.action} review without a body or inline comments.`,
      );
    }
    const validatedThreads =
      input.diffFiles && input.threads.length > 0
        ? validateThreadsAgainstDiff(input.threads, input.diffFiles)
        : input.threads;

    const { pullRequestId, deletedCount } =
      await this.cleanupViewerPendingReviews(
        input.owner,
        input.repo,
        input.number,
        Boolean(input.replaceExistingPending),
      );

    let reviewId: string;
    let state: string;
    let url: string | undefined;

    try {
      if (validatedThreads.length > 0) {
        const addInput: Record<string, unknown> = {
          pullRequestId,
          threads: validatedThreads.map((t) => ({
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
    } catch (err) {
      if (deletedCount > 0) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `${msg} (Note: your previous GitHub PENDING review was cleared before publishing; local drafts remain intact.)`,
        );
      }
      throw err;
    }

    const threadIds = input.resolveThreadIds ?? [];
    let resolvedThreadCount = 0;
    for (const threadId of threadIds) {
      try {
        await this.resolveReviewThread(threadId);
        resolvedThreadCount += 1;
      } catch {
        // Review is already published; isolate thread-resolution failures so callers never retry and duplicate the review.
      }
    }

    return {
      reviewId,
      state,
      url,
      publishedCommentCount: input.threads.length,
      resolvedThreadCount,
    };
  }

  async resolveReviewThread(threadId: string): Promise<void> {
    if (!threadId.trim()) {
      throw new Error('threadId must not be empty');
    }
    await this.graphql(RESOLVE_THREAD_MUTATION, { threadId });
  }

  async listRepoSkillPaths(
    owner: string,
    repo: string,
    ref: string,
  ): Promise<string[]> {
    const validOwner = assertValidSlug(owner, 'owner');
    const validRepo = assertValidSlug(repo, 'repo');
    const validRef = assertValidSha(ref, 'ref');
    try {
      const text = await this.restText(
        `/repos/${encodeURIComponent(validOwner)}/${encodeURIComponent(validRepo)}/git/trees/${encodeURIComponent(validRef)}?recursive=1`,
        'application/vnd.github+json',
      );
      const parsed = JSON.parse(text) as {
        tree?: Array<{ path?: string; type?: string }>;
      };
      if (!Array.isArray(parsed.tree)) {
        return [];
      }
      return parsed.tree
        .filter(
          (entry) =>
            entry?.type === 'blob' &&
            typeof entry.path === 'string' &&
            isRepoSkillCandidatePath(entry.path),
        )
        .map((entry) => entry.path as string);
    } catch {
      return [];
    }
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
