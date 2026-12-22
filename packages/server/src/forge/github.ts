import { execFile as nodeExecFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CiCheckLogResponse,
  CiStatus,
  CommentSide,
  FailedCiAnnotation,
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
  ReviewRequestPage,
  SavePendingReviewInput,
  VerifyRepositoryResult,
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

interface GraphQLPageInfo {
  hasNextPage?: boolean | null;
  endCursor?: string | null;
}

interface GraphQLLatestReviewNode {
  state: PrReviewState;
  submittedAt?: string | null;
  commit?: { oid?: string | null } | null;
  author?: { login: string } | null;
}

interface GraphQLReviewThreadCommentNode {
  id: string;
  body: string;
  createdAt: string;
  url?: string | null;
  author?: { login: string } | null;
}

interface GraphQLReviewThreadNode {
  id: string;
  path: string;
  line: number | null;
  originalLine: number | null;
  diffSide: CommentSide | null;
  isResolved: boolean;
  isOutdated: boolean;
  comments: {
    pageInfo?: GraphQLPageInfo | null;
    nodes: Array<GraphQLReviewThreadCommentNode | null>;
  };
}

const MAX_INBOX_LIMIT = 250;
const MAX_SEARCH_PAGE_SIZE = 100;
const MAX_SEARCH_PAGES = 3;
const MAX_DETAIL_EXTRA_PAGES = 5;
const MAX_THREAD_COMMENT_PAGINATION_CONCURRENCY = 5;

function parseTimestamp(iso: string): number {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function compareByUpdatedAtDesc(
  a: PullRequestSummary,
  b: PullRequestSummary,
): number {
  return parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
}

function buildWatchedRepoQueries(watchedRepos?: string[]): string[] {
  const seenRepos = new Set<string>();
  const validWatched: string[] = [];
  for (const entry of watchedRepos ?? []) {
    const parsed = parseRepoRef(entry);
    if (!parsed) continue;
    const key = parsed.slug.toLowerCase();
    if (seenRepos.has(key)) continue;
    seenRepos.add(key);
    validWatched.push(parsed.slug);
  }

  const queries: string[] = [];
  for (let i = 0; i < validWatched.length; i += 10) {
    const chunk = validWatched.slice(i, i + 10);
    const repoQualifiers = chunk.map((slug) => `repo:${slug}`).join(' ');
    queries.push(
      `is:pr is:open ${repoQualifiers} archived:false sort:updated-desc`,
    );
  }
  return queries;
}

function selectRoundRobinByRepo(
  prs: PullRequestSummary[],
  maxCount: number,
): PullRequestSummary[] {
  if (maxCount <= 0 || prs.length === 0) {
    return [];
  }
  if (prs.length <= maxCount) {
    return [...prs];
  }

  const bucketsMap = new Map<string, PullRequestSummary[]>();
  for (const pr of prs) {
    const key = `${pr.owner}/${pr.repo}`.toLowerCase();
    const list = bucketsMap.get(key);
    if (list) {
      list.push(pr);
    } else {
      bucketsMap.set(key, [pr]);
    }
  }

  const buckets = Array.from(bucketsMap.entries())
    .map(([repoKey, items]) => ({
      repoKey,
      items: items.sort(compareByUpdatedAtDesc),
    }))
    .sort((a, b) => {
      const tsDiff =
        parseTimestamp(b.items[0]!.updatedAt) -
        parseTimestamp(a.items[0]!.updatedAt);
      if (tsDiff !== 0) {
        return tsDiff;
      }
      return a.repoKey.localeCompare(b.repoKey);
    });

  const selected: PullRequestSummary[] = [];
  for (let round = 0; selected.length < maxCount; round += 1) {
    let addedInRound = false;
    for (const bucket of buckets) {
      if (round < bucket.items.length) {
        selected.push(bucket.items[round]!);
        addedInRound = true;
        if (selected.length >= maxCount) {
          break;
        }
      }
    }
    if (!addedInRound) {
      break;
    }
  }

  return selected;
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
    pageInfo?: GraphQLPageInfo | null;
    nodes: Array<GraphQLLatestReviewNode>;
  } | null;
  pendingReviews?: {
    pageInfo?: GraphQLPageInfo | null;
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

interface GraphQLCheckAnnotationNode {
  path?: string | null;
  annotationLevel?: string | null;
  message?: string | null;
  location?: {
    start?: {
      line?: number | null;
    } | null;
  } | null;
}

interface GraphQLStatusContextNode {
  __typename?: string | null;
  databaseId?: number | null;
  name?: string | null;
  status?: string | null;
  conclusion?: string | null;
  title?: string | null;
  summary?: string | null;
  annotations?: {
    nodes?: Array<GraphQLCheckAnnotationNode | null> | null;
  } | null;
  detailsUrl?: string | null;
  context?: string | null;
  state?: string | null;
  description?: string | null;
  targetUrl?: string | null;
}

const FAILED_CHECK_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
  'CANCELLED',
]);

const ACTIONS_JOB_URL_RE = /\/actions\/runs\/\d+\/job\/\d+/i;
const CHECK_ID_RE = /^\d{1,20}$/;
const MAX_CI_LOG_BYTES = 2 * 1024 * 1024;
const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /\x1B(?:\][^\x07\x1B]*(?:\x07|\x1B\\)|\[[0-?]*[ -/]*[@-~])/g;
const ACTIONS_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s?/;
const FAILURE_MARKER_RE =
  /(?:^ERROR:|\bFAIL\b|\bAssertionError\b|\berror TS\d+\b|Process completed with exit code|\bTraceback \(most recent call last\))/i;

function compactCheckText(
  raw: string | null | undefined,
  maxLen: number,
): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function extractCheckAnnotations(
  nodes: Array<GraphQLCheckAnnotationNode | null> | null | undefined,
): FailedCiAnnotation[] {
  if (!nodes || nodes.length === 0) return [];
  const results: FailedCiAnnotation[] = [];
  for (const node of nodes) {
    if (!node) continue;
    const message = compactCheckText(node.message, 240);
    if (!message) continue;
    const path = node.path?.trim() || undefined;
    const startLine =
      typeof node.location?.start?.line === 'number' &&
      Number.isInteger(node.location.start.line) &&
      node.location.start.line > 0
        ? node.location.start.line
        : undefined;
    const annotationLevel = node.annotationLevel?.trim() || undefined;
    results.push({
      ...(path ? { path } : {}),
      ...(startLine !== undefined ? { startLine } : {}),
      ...(annotationLevel ? { annotationLevel } : {}),
      message,
    });
    if (results.length >= 5) break;
  }
  return results;
}

/**
 * Normalizes a raw GitHub Actions job log into a bounded, ANSI-free tail
 * focused around the final failure marker when one is present.
 */
export function extractFailedLogTail(
  rawLog: string,
  maxLines = 50,
): { lines: string[]; truncated: boolean } {
  const safeMax = Math.max(1, Math.min(200, Math.floor(maxLines)));
  if (!rawLog) {
    return { lines: [], truncated: false };
  }

  const normalized: string[] = [];
  for (const rawLine of rawLog.split(/\r?\n/)) {
    let line = rawLine.replace(ANSI_ESCAPE_RE, '').replace(ACTIONS_TIMESTAMP_RE, '');
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      trimmed.startsWith('##[group]') ||
      trimmed.startsWith('##[endgroup]') ||
      trimmed.startsWith('##[command]') ||
      trimmed.startsWith('##[section]')
    ) {
      continue;
    }
    if (trimmed.startsWith('##[error]')) {
      line = `ERROR: ${trimmed.slice('##[error]'.length).trim()}`;
    } else {
      line = line.trimEnd();
    }
    if (line.length > 300) {
      line = `${line.slice(0, 299)}…`;
    }
    normalized.push(line);
  }

  if (normalized.length <= safeMax) {
    return { lines: normalized, truncated: false };
  }

  let lastMarkerIdx = -1;
  for (let i = normalized.length - 1; i >= 0; i -= 1) {
    if (FAILURE_MARKER_RE.test(normalized[i]!)) {
      lastMarkerIdx = i;
      break;
    }
  }

  if (lastMarkerIdx === -1) {
    return {
      lines: normalized.slice(-safeMax),
      truncated: true,
    };
  }

  // Keep a context window before the final failure marker plus trailing lines.
  const tailBudget = Math.min(12, Math.floor(safeMax / 4));
  const end = Math.min(normalized.length, Math.max(safeMax, lastMarkerIdx + 1 + tailBudget));
  const start = Math.max(0, end - safeMax);
  return {
    lines: normalized.slice(start, end),
    truncated: start > 0 || end < normalized.length,
  };
}

function finalizeTailText(text: string, truncatedBytes: boolean): string {
  if (!truncatedBytes) return text;
  const firstNewline = text.indexOf('\n');
  return firstNewline >= 0 ? text.slice(firstNewline + 1) : '';
}

async function readBoundedResponseTailText(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncatedBytes: boolean }> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength <= maxBytes) {
      return { text: buf.toString('utf8'), truncatedBytes: false };
    }
    return {
      text: finalizeTailText(
        buf.subarray(buf.byteLength - maxBytes).toString('utf8'),
        true,
      ),
      truncatedBytes: true,
    };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncatedBytes = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      chunks.push(value);
      totalBytes += value.byteLength;
      while (totalBytes > maxBytes && chunks.length > 0) {
        const excess = totalBytes - maxBytes;
        const first = chunks[0]!;
        if (first.byteLength <= excess) {
          chunks.shift();
          totalBytes -= first.byteLength;
          truncatedBytes = true;
        } else {
          chunks[0] = first.subarray(excess);
          totalBytes -= excess;
          truncatedBytes = true;
          break;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    text: finalizeTailText(
      Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'),
      truncatedBytes,
    ),
    truncatedBytes,
  };
}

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
  const seenKeys = new Set<string>();
  for (const node of nodes) {
    if (!node) continue;
    if (node.__typename === 'StatusContext' || (!node.name && node.context)) {
      const state = (node.state ?? '').toUpperCase();
      if (state === 'FAILURE' || state === 'ERROR') {
        const name = (node.context ?? '').trim();
        if (!name) continue;
        const detailsUrl = safeHttpUrl(node.targetUrl);
        const key = `StatusContext\0${name}\0${state}\0${detailsUrl ?? ''}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const summary = compactCheckText(node.description, 280);
        results.push({
          kind: 'status_context',
          name,
          status: 'COMPLETED',
          conclusion: state,
          ...(summary ? { summary } : {}),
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
      const key = `CheckRun\0${name}\0${conclusion}\0${detailsUrl ?? ''}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const id =
        typeof node.databaseId === 'number' &&
        Number.isInteger(node.databaseId) &&
        node.databaseId > 0
          ? String(node.databaseId)
          : undefined;
      const title = compactCheckText(node.title, 160);
      const rawSummary = compactCheckText(node.summary, 280);
      const summary = rawSummary && rawSummary !== title ? rawSummary : undefined;
      const annotations = extractCheckAnnotations(node.annotations?.nodes);
      const hasJobLog = Boolean(id && detailsUrl && ACTIONS_JOB_URL_RE.test(detailsUrl));
      results.push({
        ...(id ? { id } : {}),
        kind: 'check_run',
        name,
        status: node.status ?? 'COMPLETED',
        conclusion,
        ...(title ? { title } : {}),
        ...(summary ? { summary } : {}),
        ...(annotations.length > 0 ? { annotations } : {}),
        ...(hasJobLog ? { hasJobLog: true } : {}),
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
  query ReviewInbox($query: String!, $limit: Int!, $after: String) {
    viewer {
      login
    }
    search(query: $query, type: ISSUE, first: $limit, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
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

const VERIFY_REPOSITORY_QUERY = `
  query VerifyRepository($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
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
                  pageInfo {
                    hasNextPage
                    endCursor
                  }
                  nodes {
                    __typename
                    ... on CheckRun {
                      databaseId
                      name
                      status
                      conclusion
                      title
                      summary
                      annotations(first: 5) {
                        nodes {
                          path
                          annotationLevel
                          message
                          location {
                            start {
                              line
                            }
                          }
                        }
                      }
                      detailsUrl
                    }
                    ... on StatusContext {
                      context
                      state
                      description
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
        latestReviews(first: 50) {
          pageInfo {
            hasNextPage
            endCursor
          }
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
        pendingReviews: reviews(first: 20, states: [PENDING]) {
          pageInfo {
            hasNextPage
            endCursor
          }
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

const PR_STATUS_CONTEXTS_PAGE_QUERY = `
  query PrStatusContextsPage($owner: String!, $repo: String!, $number: Int!, $after: String!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                contexts(first: 100, after: $after) {
                  pageInfo {
                    hasNextPage
                    endCursor
                  }
                  nodes {
                    __typename
                    ... on CheckRun {
                      databaseId
                      name
                      status
                      conclusion
                      title
                      summary
                      annotations(first: 5) {
                        nodes {
                          path
                          annotationLevel
                          message
                          location {
                            start {
                              line
                            }
                          }
                        }
                      }
                      detailsUrl
                    }
                    ... on StatusContext {
                      context
                      state
                      description
                      targetUrl
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const PR_LATEST_REVIEWS_PAGE_QUERY = `
  query PrLatestReviewsPage($owner: String!, $repo: String!, $number: Int!, $after: String!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        latestReviews(first: 50, after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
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
      }
    }
  }
`;

const PR_PENDING_REVIEWS_PAGE_QUERY = `
  query PrPendingReviewsPage($owner: String!, $repo: String!, $number: Int!, $after: String!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        pendingReviews: reviews(first: 20, states: [PENDING], after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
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
      }
    }
  }
`;

const LIST_REVIEW_THREADS_QUERY = `
  query ListReviewThreads($owner: String!, $repo: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            path
            line
            originalLine
            diffSide
            isResolved
            isOutdated
            comments(first: 50) {
              pageInfo {
                hasNextPage
                endCursor
              }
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

const REVIEW_THREAD_COMMENTS_PAGE_QUERY = `
  query ReviewThreadCommentsPage($threadId: ID!, $after: String!) {
    node(id: $threadId) {
      ... on PullRequestReviewThread {
        comments(first: 50, after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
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
`;

const GET_VIEWER_PENDING_REVIEWS_QUERY = `
  query ViewerPendingReviews($owner: String!, $repo: String!, $number: Int!, $after: String) {
    viewer {
      login
    }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        id
        reviews(first: 20, states: [PENDING], after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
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
    targetCount: number,
  ): Promise<ReviewRequestPage> {
    const safeTarget = Math.min(
      Math.max(Math.trunc(targetCount), 1),
      MAX_INBOX_LIMIT,
    );
    const results: PullRequestSummary[] = [];
    const seenIds = new Set<string>();
    const seenCursors = new Set<string>();
    let after: string | null = null;
    let hasMore = false;

    for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
      const remaining = safeTarget - results.length;
      if (remaining <= 0) {
        break;
      }
      const pageSize = Math.min(MAX_SEARCH_PAGE_SIZE, remaining);
      type SearchPageData = {
        viewer: { login: string };
        search: {
          pageInfo?: GraphQLPageInfo | null;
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
      };
      const data: SearchPageData = await this.graphql<SearchPageData>(
        SEARCH_REVIEW_REQUESTS_QUERY,
        {
          query,
          limit: pageSize,
          after,
        },
      );

      const viewerLogin = data.viewer.login;
      this.cachedViewerLogin = viewerLogin || null;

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
        const summary = mapSummary(normalizedNode, viewerLogin);
        if (!seenIds.has(summary.id)) {
          seenIds.add(summary.id);
          results.push(summary);
        }
      }

      const pageHasNext = Boolean(data.search.pageInfo?.hasNextPage);
      const endCursor = data.search.pageInfo?.endCursor ?? null;

      if (!pageHasNext || !endCursor || seenCursors.has(endCursor)) {
        hasMore = false;
        break;
      }

      hasMore = true;
      if (results.length >= safeTarget) {
        break;
      }
      seenCursors.add(endCursor);
      after = endCursor;
    }

    return { prs: results, hasMore };
  }

  private async fetchTieredReviewRequests(opts: {
    tier1Queries: string[];
    tier2Queries: string[];
    limit: number;
    excludeViewerAuthoredTier2?: boolean;
  }): Promise<ReviewRequestPage> {
    const {
      tier1Queries,
      tier2Queries,
      limit,
      excludeViewerAuthoredTier2 = false,
    } = opts;
    const fairFetchTarget = Math.max(limit, MAX_SEARCH_PAGE_SIZE);

    const [tier1Batches, tier2Batches] = await Promise.all([
      Promise.all(tier1Queries.map((q) => this.searchPullRequests(q, limit))),
      Promise.all(
        tier2Queries.map((q) => this.searchPullRequests(q, fairFetchTarget)),
      ),
    ]);

    let anyHasMore = false;
    const tier1ById = new Map<string, PullRequestSummary>();
    for (const batch of tier1Batches) {
      if (batch.hasMore) {
        anyHasMore = true;
      }
      for (const pr of batch.prs) {
        if (!tier1ById.has(pr.id)) {
          tier1ById.set(pr.id, pr);
        }
      }
    }

    const viewerLower = excludeViewerAuthoredTier2
      ? this.cachedViewerLogin?.trim().toLowerCase() || ''
      : '';
    const tier2OnlyById = new Map<string, PullRequestSummary>();
    for (const batch of tier2Batches) {
      if (batch.hasMore) {
        anyHasMore = true;
      }
      for (const pr of batch.prs) {
        if (viewerLower && pr.author.login.toLowerCase() === viewerLower) {
          continue;
        }
        if (!tier1ById.has(pr.id) && !tier2OnlyById.has(pr.id)) {
          tier2OnlyById.set(pr.id, pr);
        }
      }
    }

    const tier1Selected = Array.from(tier1ById.values())
      .sort(compareByUpdatedAtDesc)
      .slice(0, limit);
    const remainingSlots = Math.max(0, limit - tier1Selected.length);
    const tier2Selected = selectRoundRobinByRepo(
      Array.from(tier2OnlyById.values()),
      remainingSlots,
    );
    const selected = [...tier1Selected, ...tier2Selected].sort(
      compareByUpdatedAtDesc,
    );
    const totalUniqueCount = tier1ById.size + tier2OnlyById.size;

    return {
      prs: selected,
      hasMore: anyHasMore || totalUniqueCount > limit,
    };
  }

  async listReviewRequestsPage(
    opts: ListReviewRequestsOptions = {},
  ): Promise<ReviewRequestPage> {
    const rawLimit = opts.limit ?? 30;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_INBOX_LIMIT)
      : 30;
    const scope: InboxScope = opts.scope ?? 'all';
    const fairFetchTarget = Math.max(limit, MAX_SEARCH_PAGE_SIZE);

    if (scope === 'authored') {
      const batch = await this.searchPullRequests(
        'is:pr is:open author:@me archived:false sort:updated-desc',
        limit,
      );
      const byId = new Map<string, PullRequestSummary>();
      for (const pr of batch.prs) {
        if (!byId.has(pr.id)) {
          byId.set(pr.id, pr);
        }
      }
      const unique = Array.from(byId.values()).sort(compareByUpdatedAtDesc);
      return {
        prs: unique.slice(0, limit),
        hasMore: batch.hasMore || unique.length > limit,
      };
    }

    if (scope === 'requested') {
      // Tier 1 (never starved): review-requested:@me
      // Tier 2 (fair round-robin across personal repos): external PRs in user:@me (excluding watchedRepos)
      return this.fetchTieredReviewRequests({
        tier1Queries: [
          'is:pr is:open review-requested:@me archived:false sort:updated-desc',
        ],
        tier2Queries: [
          'is:pr is:open user:@me -author:@me archived:false sort:updated-desc',
        ],
        limit,
        excludeViewerAuthoredTier2: true,
      });
    }

    if (scope === 'my_repos') {
      const queries = [
        'is:pr is:open user:@me archived:false sort:updated-desc',
        ...buildWatchedRepoQueries(opts.watchedRepos),
      ];
      const batches = await Promise.all(
        queries.map((q) => this.searchPullRequests(q, fairFetchTarget)),
      );
      const byId = new Map<string, PullRequestSummary>();
      let anyHasMore = false;
      for (const batch of batches) {
        if (batch.hasMore) {
          anyHasMore = true;
        }
        for (const pr of batch.prs) {
          if (!byId.has(pr.id)) {
            byId.set(pr.id, pr);
          }
        }
      }
      const unique = Array.from(byId.values());
      const selected = selectRoundRobinByRepo(unique, limit).sort(
        compareByUpdatedAtDesc,
      );
      return {
        prs: selected,
        hasMore: anyHasMore || unique.length > limit,
      };
    }

    // scope === 'all':
    // Priority Tier 1 (never starved): review-requested:@me + author:@me
    // Priority Tier 2 (fair round-robin across repos): user:@me + chunked watchedRepos
    return this.fetchTieredReviewRequests({
      tier1Queries: [
        'is:pr is:open review-requested:@me archived:false sort:updated-desc',
        'is:pr is:open author:@me archived:false sort:updated-desc',
      ],
      tier2Queries: [
        'is:pr is:open user:@me archived:false sort:updated-desc',
        ...buildWatchedRepoQueries(opts.watchedRepos),
      ],
      limit,
      excludeViewerAuthoredTier2: false,
    });
  }

  async listReviewRequests(
    opts: ListReviewRequestsOptions = {},
  ): Promise<PullRequestSummary[]> {
    const page = await this.listReviewRequestsPage(opts);
    return page.prs;
  }

  async verifyRepository(
    owner: string,
    repo: string,
  ): Promise<VerifyRepositoryResult> {
    const validOwner = assertValidSlug(owner, 'owner');
    const validRepo = assertValidSlug(repo, 'repo');

    const response = await this.requestWithAuth(this.graphqlEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: VERIFY_REPOSITORY_QUERY,
        variables: { owner: validOwner, repo: validRepo },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `GitHub GraphQL HTTP ${response.status}: ${text.slice(0, 400)}`,
      );
    }

    const payload = (await response.json()) as GraphQLResponse<{
      repository?: { nameWithOwner?: string | null } | null;
    }>;

    if (payload.errors && payload.errors.length > 0) {
      const allNotFound = payload.errors.every(
        (e) =>
          e.type === 'NOT_FOUND' ||
          /could not resolve to a repository/i.test(e.message),
      );
      if (allNotFound && !payload.data?.repository) {
        return {
          exists: false,
          reason: `Repository "${validOwner}/${validRepo}" was not found or is not accessible.`,
        };
      }
      throw new Error(
        `GitHub GraphQL error: ${payload.errors.map((e) => e.message).join('; ')}`,
      );
    }

    if (!payload.data) {
      throw new Error('GitHub GraphQL response missing data');
    }

    const nameWithOwner = payload.data.repository?.nameWithOwner?.trim();
    if (!nameWithOwner) {
      return {
        exists: false,
        reason: `Repository "${validOwner}/${validRepo}" was not found or is not accessible.`,
      };
    }

    return {
      exists: true,
      canonicalSlug: nameWithOwner,
    };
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

  private async paginateStatusContexts(
    owner: string,
    repo: string,
    number: number,
    initialNodes: Array<GraphQLStatusContextNode | null | undefined>,
    initialPageInfo: GraphQLPageInfo | null | undefined,
  ): Promise<Array<GraphQLStatusContextNode | null | undefined>> {
    const allNodes = [...initialNodes];
    let hasNext = Boolean(initialPageInfo?.hasNextPage);
    let cursor = initialPageInfo?.endCursor ?? null;
    const seenCursors = new Set<string>();

    for (
      let page = 0;
      page < MAX_DETAIL_EXTRA_PAGES && hasNext && cursor && !seenCursors.has(cursor);
      page += 1
    ) {
      seenCursors.add(cursor);
      const data = await this.graphql<{
        repository: {
          pullRequest: {
            commits?: {
              nodes?: Array<{
                commit?: {
                  statusCheckRollup?: {
                    contexts?: {
                      pageInfo?: GraphQLPageInfo | null;
                      nodes?: Array<GraphQLStatusContextNode | null> | null;
                    } | null;
                  } | null;
                } | null;
              }> | null;
            } | null;
          } | null;
        } | null;
      }>(PR_STATUS_CONTEXTS_PAGE_QUERY, { owner, repo, number, after: cursor });

      const contexts =
        data.repository?.pullRequest?.commits?.nodes?.[0]?.commit
          ?.statusCheckRollup?.contexts;
      if (contexts?.nodes) {
        allNodes.push(...contexts.nodes);
      }
      hasNext = Boolean(contexts?.pageInfo?.hasNextPage);
      cursor = contexts?.pageInfo?.endCursor ?? null;
    }

    return allNodes;
  }

  private async paginateLatestReviews(
    owner: string,
    repo: string,
    number: number,
    initialNodes: GraphQLLatestReviewNode[],
    initialPageInfo: GraphQLPageInfo | null | undefined,
  ): Promise<GraphQLLatestReviewNode[]> {
    const allNodes: GraphQLLatestReviewNode[] = [];
    const seenReviewKeys = new Set<string>();
    const addReview = (node: GraphQLLatestReviewNode | null | undefined): void => {
      if (!node) return;
      const key = `${(node.author?.login ?? '').toLowerCase()}\0${node.state}\0${node.submittedAt ?? ''}\0${node.commit?.oid ?? ''}`;
      if (seenReviewKeys.has(key)) return;
      seenReviewKeys.add(key);
      allNodes.push(node);
    };
    for (const node of initialNodes) {
      addReview(node);
    }

    let hasNext = Boolean(initialPageInfo?.hasNextPage);
    let cursor = initialPageInfo?.endCursor ?? null;
    const seenCursors = new Set<string>();

    for (
      let page = 0;
      page < MAX_DETAIL_EXTRA_PAGES && hasNext && cursor && !seenCursors.has(cursor);
      page += 1
    ) {
      seenCursors.add(cursor);
      const data = await this.graphql<{
        repository: {
          pullRequest: {
            latestReviews?: {
              pageInfo?: GraphQLPageInfo | null;
              nodes?: Array<GraphQLLatestReviewNode | null> | null;
            } | null;
          } | null;
        } | null;
      }>(PR_LATEST_REVIEWS_PAGE_QUERY, { owner, repo, number, after: cursor });

      const connection = data.repository?.pullRequest?.latestReviews;
      for (const node of connection?.nodes ?? []) {
        addReview(node);
      }
      hasNext = Boolean(connection?.pageInfo?.hasNextPage);
      cursor = connection?.pageInfo?.endCursor ?? null;
    }

    return allNodes;
  }

  private async paginatePendingReviews(
    owner: string,
    repo: string,
    number: number,
    initialNodes: GraphQLPendingReviewNode[],
    initialPageInfo: GraphQLPageInfo | null | undefined,
  ): Promise<GraphQLPendingReviewNode[]> {
    const allNodes: GraphQLPendingReviewNode[] = [];
    const seenPendingIds = new Set<string>();
    const addPending = (node: GraphQLPendingReviewNode | null | undefined): void => {
      if (!node) return;
      if (node.id) {
        if (seenPendingIds.has(node.id)) return;
        seenPendingIds.add(node.id);
      }
      allNodes.push(node);
    };
    for (const node of initialNodes) {
      addPending(node);
    }

    let hasNext = Boolean(initialPageInfo?.hasNextPage);
    let cursor = initialPageInfo?.endCursor ?? null;
    const seenCursors = new Set<string>();

    for (
      let page = 0;
      page < MAX_DETAIL_EXTRA_PAGES && hasNext && cursor && !seenCursors.has(cursor);
      page += 1
    ) {
      seenCursors.add(cursor);
      const data = await this.graphql<{
        repository: {
          pullRequest: {
            pendingReviews?: {
              pageInfo?: GraphQLPageInfo | null;
              nodes?: Array<GraphQLPendingReviewNode | null> | null;
            } | null;
          } | null;
        } | null;
      }>(PR_PENDING_REVIEWS_PAGE_QUERY, { owner, repo, number, after: cursor });

      const connection = data.repository?.pullRequest?.pendingReviews;
      for (const node of connection?.nodes ?? []) {
        addPending(node);
      }
      hasNext = Boolean(connection?.pageInfo?.hasNextPage);
      cursor = connection?.pageInfo?.endCursor ?? null;
    }

    return allNodes;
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
                        pageInfo?: GraphQLPageInfo | null;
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
    const [allStatusContexts, allLatestReviews, allPendingReviews] =
      await Promise.all([
        this.paginateStatusContexts(
          owner,
          repo,
          number,
          latestCommit?.statusCheckRollup?.contexts?.nodes ?? [],
          latestCommit?.statusCheckRollup?.contexts?.pageInfo,
        ),
        this.paginateLatestReviews(
          owner,
          repo,
          number,
          pr.latestReviews?.nodes ?? [],
          pr.latestReviews?.pageInfo,
        ),
        this.paginatePendingReviews(
          owner,
          repo,
          number,
          pr.pendingReviews?.nodes ?? [],
          pr.pendingReviews?.pageInfo,
        ),
      ]);

    const failedChecks = extractFailedChecks(allStatusContexts);
    const summary = mapSummary(
      {
        ...pr,
        latestReviews: { nodes: allLatestReviews },
        pendingReviews: { nodes: allPendingReviews },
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
    const viewerPendingNode = allPendingReviews.find(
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

  private async paginateReviewThreadComments(
    threadId: string,
    initialNodes: Array<GraphQLReviewThreadCommentNode | null>,
    initialPageInfo: GraphQLPageInfo | null | undefined,
  ): Promise<GraphQLReviewThreadCommentNode[]> {
    const allNodes: GraphQLReviewThreadCommentNode[] = [];
    const seenCommentIds = new Set<string>();
    const addComment = (
      c: GraphQLReviewThreadCommentNode | null | undefined,
    ): void => {
      if (!c || seenCommentIds.has(c.id)) return;
      seenCommentIds.add(c.id);
      allNodes.push(c);
    };
    for (const c of initialNodes) {
      addComment(c);
    }

    let hasNext = Boolean(initialPageInfo?.hasNextPage);
    let cursor = initialPageInfo?.endCursor ?? null;
    const seenCursors = new Set<string>();

    for (
      let page = 0;
      page < MAX_DETAIL_EXTRA_PAGES && hasNext && cursor && !seenCursors.has(cursor);
      page += 1
    ) {
      seenCursors.add(cursor);
      const data = await this.graphql<{
        node?: {
          comments?: {
            pageInfo?: GraphQLPageInfo | null;
            nodes?: Array<GraphQLReviewThreadCommentNode | null> | null;
          } | null;
        } | null;
      }>(REVIEW_THREAD_COMMENTS_PAGE_QUERY, { threadId, after: cursor });

      const comments = data.node?.comments;
      for (const c of comments?.nodes ?? []) {
        addComment(c);
      }
      hasNext = Boolean(comments?.pageInfo?.hasNextPage);
      cursor = comments?.pageInfo?.endCursor ?? null;
    }

    return allNodes;
  }

  async listReviewThreads(
    owner: string,
    repo: string,
    number: number,
  ): Promise<ReviewThread[]> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    assertValidPrNumber(number);

    const rawThreads: GraphQLReviewThreadNode[] = [];
    const seenThreadIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;

    for (let page = 0; page <= MAX_DETAIL_EXTRA_PAGES; page += 1) {
      type ReviewThreadsPageData = {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo?: GraphQLPageInfo | null;
              nodes: Array<GraphQLReviewThreadNode | null>;
            };
          } | null;
        } | null;
      };
      const data: ReviewThreadsPageData =
        await this.graphql<ReviewThreadsPageData>(
          LIST_REVIEW_THREADS_QUERY,
          cursor
            ? { owner, repo, number, after: cursor }
            : { owner, repo, number },
        );

      const connection = data.repository?.pullRequest?.reviewThreads;
      for (const t of connection?.nodes ?? []) {
        if (t && !seenThreadIds.has(t.id)) {
          seenThreadIds.add(t.id);
          rawThreads.push(t);
        }
      }

      const hasNext = Boolean(connection?.pageInfo?.hasNextPage);
      const nextCursor = connection?.pageInfo?.endCursor ?? null;
      if (!hasNext || !nextCursor || seenCursors.has(nextCursor)) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    const toReviewThread = (
      t: GraphQLReviewThreadNode,
      comments: GraphQLReviewThreadCommentNode[],
    ): ReviewThread => ({
      id: t.id,
      path: t.path,
      line: t.line,
      originalLine: t.originalLine,
      side: t.diffSide,
      isResolved: t.isResolved,
      isOutdated: t.isOutdated,
      comments: comments.map((c) => ({
        id: c.id,
        author: c.author?.login ?? 'ghost',
        body: c.body,
        createdAt: c.createdAt,
        url: c.url ?? undefined,
      })),
    });

    const mappedThreads = new Array<ReviewThread>(rawThreads.length);
    const paginatedIndices: number[] = [];

    for (let i = 0; i < rawThreads.length; i += 1) {
      const t = rawThreads[i]!;
      if (t.comments?.pageInfo?.hasNextPage && t.comments?.pageInfo?.endCursor) {
        paginatedIndices.push(i);
      } else {
        const initialNodes = (t.comments?.nodes ?? []).filter(
          (c): c is GraphQLReviewThreadCommentNode => Boolean(c),
        );
        mappedThreads[i] = toReviewThread(t, initialNodes);
      }
    }

    if (paginatedIndices.length > 0) {
      let nextIdx = 0;
      const workerCount = Math.min(
        MAX_THREAD_COMMENT_PAGINATION_CONCURRENCY,
        paginatedIndices.length,
      );
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (nextIdx < paginatedIndices.length) {
            const current = nextIdx;
            nextIdx += 1;
            const threadIndex = paginatedIndices[current]!;
            const t = rawThreads[threadIndex]!;
            const allComments = await this.paginateReviewThreadComments(
              t.id,
              t.comments?.nodes ?? [],
              t.comments?.pageInfo,
            );
            mappedThreads[threadIndex] = toReviewThread(t, allComments);
          }
        }),
      );
    }

    return mappedThreads;
  }

  private async cleanupViewerPendingReviews(
    owner: string,
    repo: string,
    number: number,
    replaceExistingPending = false,
  ): Promise<{ pullRequestId: string; deletedCount: number }> {
    type PendingReviewItem = {
      id: string;
      url?: string | null;
      body?: string | null;
      comments?: { totalCount: number } | null;
      author?: { login: string } | null;
    };

    const allPending: PendingReviewItem[] = [];
    const seenPendingIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let pullRequestId: string | null = null;
    let viewerLogin = '';

    for (let page = 0; page <= MAX_DETAIL_EXTRA_PAGES; page += 1) {
      type ViewerPendingReviewsPageData = {
        viewer: { login: string };
        repository: {
          pullRequest: {
            id: string;
            reviews: {
              pageInfo?: GraphQLPageInfo | null;
              nodes: Array<PendingReviewItem | null>;
            };
          } | null;
        } | null;
      };
      const data: ViewerPendingReviewsPageData =
        await this.graphql<ViewerPendingReviewsPageData>(
          GET_VIEWER_PENDING_REVIEWS_QUERY,
          cursor
            ? { owner, repo, number, after: cursor }
            : { owner, repo, number },
        );

      const pr = data.repository?.pullRequest;
      this.cachedViewerLogin = data.viewer.login || null;
      if (!pr) {
        throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
      }

      pullRequestId = pr.id;
      viewerLogin = data.viewer.login.toLowerCase();
      for (const node of pr.reviews.nodes) {
        if (node && !seenPendingIds.has(node.id)) {
          seenPendingIds.add(node.id);
          allPending.push(node);
        }
      }

      const hasNext = Boolean(pr.reviews.pageInfo?.hasNextPage);
      const nextCursor = pr.reviews.pageInfo?.endCursor ?? null;
      if (!hasNext || !nextCursor || seenCursors.has(nextCursor)) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    if (!pullRequestId) {
      throw new Error(`Pull request ${owner}/${repo}#${number} not found`);
    }

    const mine = allPending.filter(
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

    return { pullRequestId, deletedCount };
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
        ...(t.startLine && t.startLine < t.line
          ? { startLine: t.startLine, startSide: t.startSide ?? t.side }
          : {}),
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
            ...(t.startLine && t.startLine < t.line
              ? { startLine: t.startLine, startSide: t.startSide ?? t.side }
              : {}),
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

  async getCiCheckLog(
    owner: string,
    repo: string,
    checkId: string,
  ): Promise<CiCheckLogResponse> {
    assertValidSlug(owner, 'owner');
    assertValidSlug(repo, 'repo');
    if (!CHECK_ID_RE.test(checkId)) {
      throw new Error(`Invalid checkId '${checkId}'`);
    }

    const endpoint = `${this.restBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/jobs/${checkId}/logs`;
    const response = await this.requestWithAuth(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      redirect: 'manual',
    });

    if (response.status === 403 || response.status === 404 || response.status === 410) {
      return {
        checkId,
        lines: [],
        truncated: false,
        source: 'unavailable',
        reason:
          'Actions log unavailable (expired or missing actions:read permission).',
      };
    }

    let logResponse: Response = response;
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location')?.trim() ?? '';
      let parsedLocation: URL | null = null;
      try {
        parsedLocation = new URL(location);
      } catch {
        parsedLocation = null;
      }
      if (!parsedLocation || parsedLocation.protocol !== 'https:') {
        return {
          checkId,
          lines: [],
          truncated: false,
          source: 'unavailable',
          reason: 'Actions log redirect URL was missing or non-HTTPS.',
        };
      }
      // Fetch pre-signed log URL WITHOUT Authorization header so GitHub token never leaks.
      logResponse = await this.fetchFn(parsedLocation.toString(), {
        method: 'GET',
        headers: { 'User-Agent': 'review-hub' },
      });
      if (
        logResponse.status === 403 ||
        logResponse.status === 404 ||
        logResponse.status === 410
      ) {
        return {
          checkId,
          lines: [],
          truncated: false,
          source: 'unavailable',
          reason:
            'Actions log unavailable (expired or missing actions:read permission).',
        };
      }
    }

    if (!logResponse.ok) {
      throw new Error(
        `GitHub Actions log HTTP ${logResponse.status} for ${owner}/${repo} job ${checkId}`,
      );
    }

    const { text, truncatedBytes } = await readBoundedResponseTailText(
      logResponse,
      MAX_CI_LOG_BYTES,
    );
    const tail = extractFailedLogTail(text, 50);
    return {
      checkId,
      lines: tail.lines,
      truncated: tail.truncated || truncatedBytes,
      source: 'actions_job_log',
    };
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
