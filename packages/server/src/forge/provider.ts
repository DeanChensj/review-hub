import {
  CiCheckLogResponse,
  CommentSide,
  DiffFile,
  InboxScope,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  PublishReviewAction,
  PublishReviewResult,
  ReviewThread,
  ViewerPendingReviewInfo,
} from '@review-hub/shared';

export class PendingReviewExistsError extends Error {
  readonly pendingReview: ViewerPendingReviewInfo;

  constructor(pendingReview: ViewerPendingReviewInfo, message?: string) {
    super(
      message ??
        `You already have a GitHub PENDING review draft (${pendingReview.commentCount} comment(s)) on this pull request.`,
    );
    this.name = 'PendingReviewExistsError';
    this.pendingReview = pendingReview;
  }
}

export interface ForgeAuthStatus {
  authenticated: boolean;
  username?: string;
  host: string;
  reason?: string;
}

export interface ListReviewRequestsOptions {
  limit?: number;
  scope?: InboxScope;
  watchedRepos?: string[];
}

export interface ReviewRequestPage {
  prs: PullRequestSummary[];
  hasMore: boolean;
}

export interface VerifyRepositoryResult {
  exists: boolean;
  canonicalSlug?: string;
  reason?: string;
}

export interface DraftThreadInput {
  path: string;
  line: number;
  startLine?: number;
  startSide?: CommentSide;
  side: CommentSide;
  body: string;
}

export interface SavePendingReviewInput {
  owner: string;
  repo: string;
  number: number;
  commitOid?: string;
  body?: string;
  threads: DraftThreadInput[];
  diffFiles?: DiffFile[];
  replaceExistingPending?: boolean;
}

export interface PublishReviewInput {
  owner: string;
  repo: string;
  number: number;
  action: Exclude<PublishReviewAction, 'PENDING'>;
  commitOid?: string;
  body: string;
  threads: DraftThreadInput[];
  resolveThreadIds?: string[];
  diffFiles?: DiffFile[];
  replaceExistingPending?: boolean;
}

export interface ParsedPrReference {
  owner: string;
  repo: string;
  number: number;
  host?: string;
}

export interface ForgeProvider {
  readonly name: string;

  checkAuth(): Promise<ForgeAuthStatus>;

  getCachedViewerLogin?(): string | null;

  listReviewRequests(
    opts?: ListReviewRequestsOptions,
  ): Promise<PullRequestSummary[]>;

  listReviewRequestsPage?(
    opts?: ListReviewRequestsOptions,
  ): Promise<ReviewRequestPage>;

  verifyRepository?(
    owner: string,
    repo: string,
  ): Promise<VerifyRepositoryResult>;

  getPullRequest(
    owner: string,
    repo: string,
    number: number,
  ): Promise<PullRequestDetail>;

  getPullRequestDiff(
    owner: string,
    repo: string,
    number: number,
    baseSha?: string,
    headSha?: string,
  ): Promise<PullRequestDiff>;

  getCommitRangeDiff(
    owner: string,
    repo: string,
    baseSha: string,
    headSha: string,
  ): Promise<PullRequestDiff>;

  listReviewThreads(
    owner: string,
    repo: string,
    number: number,
  ): Promise<ReviewThread[]>;

  savePendingReview(input: SavePendingReviewInput): Promise<PublishReviewResult>;

  publishReview(input: PublishReviewInput): Promise<PublishReviewResult>;

  resolveReviewThread(threadId: string): Promise<void>;

  listRepoSkillPaths?(
    owner: string,
    repo: string,
    ref: string,
  ): Promise<string[]>;

  getCiCheckLog?(
    owner: string,
    repo: string,
    checkId: string,
  ): Promise<CiCheckLogResponse>;

  parsePrUrl(urlOrRef: string): ParsedPrReference | null;
}
