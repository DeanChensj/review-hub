import { z } from 'zod';

export const ReviewVerdictSchema = z.enum(['LGTM', 'LGTM with Nits', 'Needs Work']);
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const InboxVerdictFilterSchema = z.enum([
  'LGTM',
  'LGTM with Nits',
  'Needs Work',
  'Unreviewed',
]);
export type InboxVerdictFilter = z.infer<typeof InboxVerdictFilterSchema>;

export const InboxScopeSchema = z.enum([
  'all',
  'requested',
  'my_repos',
  'authored',
]);
export type InboxScope = z.infer<typeof InboxScopeSchema>;

export const RiskLevelSchema = z.enum(['Low', 'Medium', 'High']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const CiStatusSchema = z.enum(['SUCCESS', 'FAILURE', 'PENDING', 'NEUTRAL', 'UNKNOWN']);
export type CiStatus = z.infer<typeof CiStatusSchema>;

export const PrReviewStateSchema = z.enum([
  'PENDING',
  'APPROVED',
  'CHANGES_REQUESTED',
  'COMMENTED',
  'DISMISSED',
  'NONE',
]);
export type PrReviewState = z.infer<typeof PrReviewStateSchema>;

export const PullRequestAuthorSchema = z.object({
  login: z.string(),
  avatarUrl: z.string().optional(),
});
export type PullRequestAuthor = z.infer<typeof PullRequestAuthorSchema>;

export const PullRequestSummarySchema = z.object({
  id: z.string(),
  forge: z.literal('github'),
  owner: z.string(),
  repo: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean(),
  author: PullRequestAuthorSchema,
  baseRef: z.string(),
  headRef: z.string(),
  baseSha: z.string(),
  headSha: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
  ciStatus: CiStatusSchema,
  reviewState: PrReviewStateSchema,
  viewerReviewedSha: z.string().optional(),
  viewerReviewedAt: z.string().optional(),
  headCommitCommittedAt: z.string().optional(),
  headCommitPushedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  requestedAt: z.string().optional(),
  labels: z.array(z.string()),
});
export type PullRequestSummary = z.infer<typeof PullRequestSummarySchema>;

export const LinkedIssueCommentSchema = z.object({
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
});
export type LinkedIssueComment = z.infer<typeof LinkedIssueCommentSchema>;

export const LinkedIssueSchema = z.object({
  number: z.number().int().positive(),
  owner: z.string(),
  repo: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED']),
  author: z.string().optional(),
  labels: z.array(z.string()).default([]),
  relation: z.enum(['closing', 'referenced']).default('closing'),
  comments: z.array(LinkedIssueCommentSchema).default([]),
});
export type LinkedIssue = z.infer<typeof LinkedIssueSchema>;

const HEX_SHA_REGEX = /^[0-9a-fA-F]{7,64}$/;

export const ViewerPendingReviewInfoSchema = z.object({
  id: z.string(),
  url: z.string().optional(),
  commentCount: z.number().int().nonnegative(),
  bodyPreview: z.string().optional(),
});
export type ViewerPendingReviewInfo = z.infer<
  typeof ViewerPendingReviewInfoSchema
>;

export const FailedCiAnnotationSchema = z.object({
  path: z.string().optional(),
  startLine: z.number().int().positive().optional(),
  annotationLevel: z.string().optional(),
  message: z.string(),
});
export type FailedCiAnnotation = z.infer<typeof FailedCiAnnotationSchema>;

export const FailedCiCheckSchema = z.object({
  id: z.string().optional(),
  kind: z.enum(['check_run', 'status_context']).optional(),
  name: z.string(),
  status: z.string(),
  conclusion: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  annotations: z.array(FailedCiAnnotationSchema).optional(),
  hasJobLog: z.boolean().optional(),
  detailsUrl: z.string().optional(),
});
export type FailedCiCheck = z.infer<typeof FailedCiCheckSchema>;

export const CiCheckLogResponseSchema = z.object({
  checkId: z.string(),
  checkName: z.string().optional(),
  lines: z.array(z.string()),
  truncated: z.boolean(),
  source: z.enum(['actions_job_log', 'check_output', 'unavailable']),
  reason: z.string().optional(),
});
export type CiCheckLogResponse = z.infer<typeof CiCheckLogResponseSchema>;

export const PullRequestDetailSchema = PullRequestSummarySchema.extend({
  body: z.string(),
  nodeId: z.string(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']).optional(),
  commitsCount: z.number().int().nonnegative(),
  linkedIssues: z.array(LinkedIssueSchema).optional(),
  failedChecks: z.array(FailedCiCheckSchema).optional(),
  viewerPendingReview: ViewerPendingReviewInfoSchema.optional(),
});
export type PullRequestDetail = z.infer<typeof PullRequestDetailSchema>;

export const DiffFileStatusSchema = z.enum(['added', 'modified', 'removed', 'renamed']);
export type DiffFileStatus = z.infer<typeof DiffFileStatusSchema>;

export const DiffFileSchema = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  status: DiffFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
  isBinary: z.boolean(),
});
export type DiffFile = z.infer<typeof DiffFileSchema>;

export const PullRequestDiffSchema = z.object({
  prId: z.string(),
  baseSha: z.string(),
  headSha: z.string(),
  rawDiff: z.string(),
  files: z.array(DiffFileSchema),
});
export type PullRequestDiff = z.infer<typeof PullRequestDiffSchema>;

export const CommentSideSchema = z.enum(['LEFT', 'RIGHT']);
export type CommentSide = z.infer<typeof CommentSideSchema>;

export const CommentSeveritySchema = z.enum(['blocking', 'nit', 'style']);
export type CommentSeverity = z.infer<typeof CommentSeveritySchema>;

export const ReviewThreadCommentSchema = z.object({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string().optional(),
});
export type ReviewThreadComment = z.infer<typeof ReviewThreadCommentSchema>;

export const ReviewThreadSchema = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().int().positive().nullable(),
  originalLine: z.number().int().positive().nullable(),
  side: CommentSideSchema.nullable(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  comments: z.array(ReviewThreadCommentSchema),
});
export type ReviewThread = z.infer<typeof ReviewThreadSchema>;

export const DEFAULT_MIN_CONFIDENCE = 80;

export const ActionPlanDraftCommentSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: CommentSideSchema.default('RIGHT'),
  severity: CommentSeveritySchema.default('nit'),
  confidence: z.number().int().min(0).max(100).optional(),
  message: z.string().min(1),
});
export type ActionPlanDraftComment = z.infer<typeof ActionPlanDraftCommentSchema>;

export const ReviewActionPlanSchema = z.object({
  verdict: ReviewVerdictSchema,
  risk: RiskLevelSchema,
  summary: z.string(),
  draft_comments: z.array(ActionPlanDraftCommentSchema),
  resolve_thread_ids: z.array(z.string()).default([]),
});
export type ReviewActionPlan = z.infer<typeof ReviewActionPlanSchema>;

export const DraftSourceSchema = z.enum(['ai', 'human', 'consensus']);
export type DraftSource = z.infer<typeof DraftSourceSchema>;

export const DraftStatusSchema = z.enum(['active', 'disabled', 'published', 'dropped']);
export type DraftStatus = z.infer<typeof DraftStatusSchema>;

export const DraftCommentSchema = z.object({
  id: z.string(),
  prId: z.string(),
  sessionId: z.string().nullable(),
  file: z.string(),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: CommentSideSchema,
  severity: CommentSeveritySchema,
  confidence: z.number().int().min(0).max(100).optional(),
  body: z.string(),
  originalBody: z.string(),
  isNit: z.boolean(),
  enabled: z.boolean(),
  source: DraftSourceSchema,
  harnessIds: z.array(z.string()),
  harnessMessages: z.record(z.string()).optional(),
  status: DraftStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DraftComment = z.infer<typeof DraftCommentSchema>;

export const HarnessModelOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
});
export type HarnessModelOption = z.infer<typeof HarnessModelOptionSchema>;

export const HarnessInfoSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(['acp', 'claude', 'codex']),
  available: z.boolean(),
  authenticated: z.boolean().optional(),
  version: z.string().optional(),
  reason: z.string().optional(),
});
export type HarnessInfo = z.infer<typeof HarnessInfoSchema>;

export const ReviewSessionModeSchema = z.enum(['full', 'delta', 'crosscheck', 'chat']);
export type ReviewSessionMode = z.infer<typeof ReviewSessionModeSchema>;

export const ReviewSessionStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type ReviewSessionStatus = z.infer<typeof ReviewSessionStatusSchema>;

export const ReviewErrorKindSchema = z.enum([
  'QUOTA',
  'TRANSIENT',
  'PERMANENT',
]);
export type ReviewErrorKind = z.infer<typeof ReviewErrorKindSchema>;

export const ActiveJobKindSchema = z.enum([
  'review',
  'chat',
  'crosscheck',
  'verify',
  'batch',
]);
export type ActiveJobKind = z.infer<typeof ActiveJobKindSchema>;

export const ActiveJobInfoSchema = z.object({
  jobId: z.string(),
  prId: z.string(),
  kind: ActiveJobKindSchema,
  sessionId: z.string().optional(),
  harnessId: z.string().optional(),
  model: z.string().optional(),
  startedAt: z.string(),
});
export type ActiveJobInfo = z.infer<typeof ActiveJobInfoSchema>;

export const ToolTraceEntrySchema = z.object({
  kind: z.enum(['tool', 'perm']),
  toolName: z.string(),
  detail: z.string().optional(),
  granted: z.boolean().optional(),
});
export type ToolTraceEntry = z.infer<typeof ToolTraceEntrySchema>;

export const ReviewContextSourceSchema = z.object({
  path: z.string(),
  source: z.enum(['repo', 'user']),
  kind: z.enum(['agent-md', 'rule', 'skill']),
  label: z.string().optional(),
  reason: z.string().optional(),
  truncated: z.boolean().optional(),
});
export type ReviewContextSource = z.infer<typeof ReviewContextSourceSchema>;

export const ReviewSessionSchema = z.object({
  id: z.string(),
  prId: z.string(),
  headSha: z.string(),
  harnessId: z.string(),
  model: z.string().nullable().optional(),
  externalSessionId: z.string().nullable(),
  mode: ReviewSessionModeSchema,
  status: ReviewSessionStatusSchema,
  verdict: ReviewVerdictSchema.nullable(),
  risk: RiskLevelSchema.nullable(),
  summary: z.string().nullable(),
  walkthroughMarkdown: z.string(),
  actionPlan: ReviewActionPlanSchema.nullable(),
  toolTrace: z.array(ToolTraceEntrySchema).optional(),
  contextSources: z.array(ReviewContextSourceSchema).optional(),
  errorMessage: z.string().nullable().optional(),
  errorKind: ReviewErrorKindSchema.nullable().optional(),
  warnings: z.array(z.string()).optional(),
  filteredLowConfidenceCount: z.number().int().nonnegative().optional(),
  fallbackToFullDiff: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ReviewSession = z.infer<typeof ReviewSessionSchema>;

export const SessionMessageRoleSchema = z.enum(['user', 'assistant', 'system']);
export type SessionMessageRole = z.infer<typeof SessionMessageRoleSchema>;

export const SessionMessageSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: SessionMessageRoleSchema,
  content: z.string(),
  createdAt: z.string(),
});
export type SessionMessage = z.infer<typeof SessionMessageSchema>;

export const CrossCheckFindingSchema = z.object({
  id: z.string(),
  file: z.string(),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: CommentSideSchema,
  severity: CommentSeveritySchema,
  confidence: z.number().int().min(0).max(100).optional(),
  message: z.string(),
  consensus: z.boolean(),
  harnessIds: z.array(z.string()).min(1),
  perHarnessMessages: z.record(z.string(), z.string()),
});
export type CrossCheckFinding = z.infer<typeof CrossCheckFindingSchema>;

export const CrossCheckResultSchema = z.object({
  prId: z.string(),
  headSha: z.string(),
  harnessIds: z.array(z.string()).min(2),
  sessionIds: z.record(z.string(), z.string()),
  consensusFindings: z.array(CrossCheckFindingSchema),
  singleHarnessFindings: z.array(CrossCheckFindingSchema),
  combinedVerdict: ReviewVerdictSchema.nullable(),
  combinedRisk: RiskLevelSchema.nullable(),
  createdAt: z.string(),
});
export type CrossCheckResult = z.infer<typeof CrossCheckResultSchema>;

export const PrLocalStateSchema = z.object({
  prId: z.string(),
  starred: z.boolean(),
  lastReviewedSha: z.string().nullable(),
  lastReviewedAt: z.string().nullable(),
  latestVerdict: ReviewVerdictSchema.nullable(),
  latestRisk: RiskLevelSchema.nullable(),
  latestSummary: z.string().nullable(),
  crossCheckResult: CrossCheckResultSchema.nullable().optional(),
  updatedAt: z.string(),
});
export type PrLocalState = z.infer<typeof PrLocalStateSchema>;

export const PrecisionEventOutcomeSchema = z.enum([
  'kept_verbatim',
  'edited',
  'dropped',
]);
export type PrecisionEventOutcome = z.infer<typeof PrecisionEventOutcomeSchema>;

export const HarnessPrecisionStatsSchema = z.object({
  harnessId: z.string(),
  totalDrafts: z.number().int().nonnegative(),
  keptVerbatim: z.number().int().nonnegative(),
  edited: z.number().int().nonnegative(),
  dropped: z.number().int().nonnegative(),
  acceptanceRate: z.number().min(0).max(1),
});
export type HarnessPrecisionStats = z.infer<typeof HarnessPrecisionStatsSchema>;

export const PublishReviewActionSchema = z.enum([
  'PENDING',
  'COMMENT',
  'APPROVE',
  'REQUEST_CHANGES',
]);
export type PublishReviewAction = z.infer<typeof PublishReviewActionSchema>;

export const PendingReviewRequestSchema = z.object({
  body: z.string().default(''),
  draftIds: z.array(z.string()).optional(),
  expectedHeadSha: z
    .string()
    .regex(HEX_SHA_REGEX, 'expectedHeadSha must be a 7-64 char hex commit SHA')
    .optional(),
  replaceExistingPending: z.boolean().optional(),
});
export type PendingReviewRequest = z.infer<typeof PendingReviewRequestSchema>;

export const PublishReviewRequestSchema = z.object({
  action: PublishReviewActionSchema,
  body: z.string().default(''),
  draftIds: z.array(z.string()).optional(),
  resolveThreadIds: z.array(z.string()).default([]),
  expectedHeadSha: z
    .string()
    .regex(HEX_SHA_REGEX, 'expectedHeadSha must be a 7-64 char hex commit SHA')
    .optional(),
  replaceExistingPending: z.boolean().optional(),
  keepUnpublishedDrafts: z.boolean().optional(),
});
export type PublishReviewRequest = z.infer<typeof PublishReviewRequestSchema>;

export const PublishReviewResultSchema = z.object({
  reviewId: z.string(),
  state: z.string(),
  url: z.string().optional(),
  publishedCommentCount: z.number().int().nonnegative(),
  resolvedThreadCount: z.number().int().nonnegative(),
  degradedCommentCount: z.number().int().nonnegative().optional(),
});
export type PublishReviewResult = z.infer<typeof PublishReviewResultSchema>;

export const StreamEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('session_started'),
    sessionId: z.string(),
    prId: z.string(),
    harnessId: z.string(),
    model: z.string().optional(),
  }),
  z.object({
    type: z.literal('session_model'),
    sessionId: z.string(),
    model: z.string(),
  }),
  z.object({
    type: z.literal('text_delta'),
    sessionId: z.string(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('tool_call'),
    sessionId: z.string(),
    toolName: z.string(),
    inputSummary: z.string().optional(),
  }),
  z.object({
    type: z.literal('permission_request'),
    sessionId: z.string(),
    toolName: z.string(),
    granted: z.boolean(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('action_plan_updated'),
    sessionId: z.string(),
    actionPlan: ReviewActionPlanSchema,
  }),
  z.object({
    type: z.literal('session_completed'),
    sessionId: z.string(),
    session: ReviewSessionSchema,
  }),
  z.object({
    type: z.literal('session_warning'),
    sessionId: z.string(),
    prId: z.string().optional(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('session_error'),
    sessionId: z.string(),
    error: z.string(),
  }),
  z.object({
    type: z.literal('crosscheck_progress'),
    prId: z.string(),
    harnessId: z.string(),
    status: z.enum(['started', 'completed', 'failed']),
    message: z.string().optional(),
  }),
  z.object({
    type: z.literal('crosscheck_completed'),
    prId: z.string(),
    result: CrossCheckResultSchema,
  }),
]);
export type StreamEvent = z.infer<typeof StreamEventSchema>;

export const BatchProgressStatusSchema = z.enum([
  'started',
  'completed',
  'failed',
  'skipped',
]);
export type BatchProgressStatus = z.infer<typeof BatchProgressStatusSchema>;

export const BatchProgressEventSchema = z.object({
  type: z.literal('batch_progress'),
  batchId: z.string(),
  prId: z.string(),
  status: BatchProgressStatusSchema,
});
export type BatchProgressEvent = z.infer<typeof BatchProgressEventSchema>;

export const ResolvePrResponseSchema = z.object({
  owner: z.string(),
  repo: z.string(),
  number: z.number().int().positive(),
  pr: PullRequestDetailSchema,
  localState: PrLocalStateSchema.nullable().optional(),
  activeDraftCount: z.number().int().nonnegative().optional(),
  hasNewCommits: z.boolean().optional(),
});
export type ResolvePrResponse = z.infer<typeof ResolvePrResponseSchema>;

export const CustomAcpHarnessConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
});
export type CustomAcpHarnessConfig = z.infer<typeof CustomAcpHarnessConfigSchema>;

export const ReviewSkillSelectionSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({ mode: z.literal('builtin') }),
  z.object({
    mode: z.literal('skill'),
    source: z.enum(['local', 'repo']),
    path: z.string().trim().min(1).max(1024),
    includeBuiltinRubric: z.boolean().optional(),
  }),
]);
export type ReviewSkillSelection = z.infer<typeof ReviewSkillSelectionSchema>;

export const ReviewSkillCatalogItemSchema = z.object({
  source: z.enum(['local', 'repo']),
  path: z.string().min(1),
  label: z.string().min(1),
  reviewRelevant: z.boolean(),
});
export type ReviewSkillCatalogItem = z.infer<typeof ReviewSkillCatalogItemSchema>;

export const ReviewHubConfigSchema = z.object({
  defaultHarness: z.string().optional(),
  defaultModels: z.record(z.string(), z.string().trim().min(1)).optional(),
  harnessCommands: z.record(z.string(), z.string().trim().min(1)).optional(),
  linkedRepos: z.record(z.string(), z.string()).default({}),
  watchedRepos: z.array(z.string()).default([]),
  localRepos: z.array(z.string().trim().min(1)).default([]),
  customAcpHarnesses: z.array(CustomAcpHarnessConfigSchema).default([]),
  rubricGlobs: z
    .array(z.string())
    .default(['AGENTS.md', 'CLAUDE.md', '.github/review*.md']),
  discoverLocalContext: z.boolean().optional(),
  extraSkillDirs: z.array(z.string().trim().min(1)).optional(),
  defaultReviewSkill: ReviewSkillSelectionSchema.optional(),
  repoReviewSkills: z
    .record(z.string().trim().min(1), ReviewSkillSelectionSchema)
    .optional(),
  minConfidence: z.number().int().min(0).max(100).optional(),
});
export type ReviewHubConfig = z.infer<typeof ReviewHubConfigSchema>;

export const LocalDiffModeSchema = z.enum(['branch', 'uncommitted', 'staged']);
export type LocalDiffMode = z.infer<typeof LocalDiffModeSchema>;

export const ReviewPerspectiveSchema = z.enum(['peer', 'self']);
export type ReviewPerspective = z.infer<typeof ReviewPerspectiveSchema>;

export const ReviewCapabilitiesSchema = z.object({
  canPublishToForge: z.boolean(),
  canResolveThreads: z.boolean(),
  canRefreshDiff: z.boolean(),
  canApprove: z.boolean(),
  defaultPerspective: ReviewPerspectiveSchema,
});
export type ReviewCapabilities = z.infer<typeof ReviewCapabilitiesSchema>;

export const LocalWorkspaceTargetSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  repoName: z.string(),
  repoPath: z.string(),
  isWorktree: z.boolean(),
  branch: z.string(),
  baseRef: z.string(),
  baseSha: z.string(),
  headSha: z.string(),
  snapshotId: z.string(),
  diffMode: LocalDiffModeSchema,
  availableDiffModes: z.array(LocalDiffModeSchema),
  aheadCount: z.number().int().nonnegative(),
  dirtyFileCount: z.number().int().nonnegative(),
  untrackedFileCount: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
  isDefaultBranch: z.boolean(),
  updatedAt: z.string(),
});
export type LocalWorkspaceTarget = z.infer<typeof LocalWorkspaceTargetSchema>;

export const REPO_SKILL_KEY_REGEX =
  /^(?:[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+|local:[0-9a-f]{12})$/i;

export function normalizeRepoSkillKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!REPO_SKILL_KEY_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

export function makePrRepoSkillKey(owner: string, repo: string): string {
  return `${owner}/${repo}`.toLowerCase();
}

export function makeLocalRepoSkillKey(workspaceId: string): string {
  return `local:${workspaceId.toLowerCase()}`;
}

export function resolveConfiguredReviewSkill(
  config: Pick<ReviewHubConfig, 'defaultReviewSkill' | 'repoReviewSkills'>,
  repoKey?: string | null,
): ReviewSkillSelection | undefined {
  if (repoKey && config.repoReviewSkills) {
    const normalizedKey = normalizeRepoSkillKey(repoKey);
    if (normalizedKey) {
      const direct = config.repoReviewSkills[normalizedKey];
      if (direct) return direct;
      const lowerMatch = Object.entries(config.repoReviewSkills).find(
        ([k]) => k.toLowerCase() === normalizedKey,
      );
      if (lowerMatch) return lowerMatch[1];
    }
  }
  return config.defaultReviewSkill;
}

export function isLocalTargetId(id: string): boolean {
  return id.startsWith('local:');
}

export function makePrId(owner: string, repo: string, number: number): string {
  return `github:${owner}/${repo}#${number}`;
}

export interface ParsedPrId {
  forge: 'github';
  owner: string;
  repo: string;
  number: number;
}

const PR_ID_REGEX = /^github:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/;

export function parsePrId(prId: string): ParsedPrId | null {
  const match = PR_ID_REGEX.exec(prId);
  if (!match) {
    return null;
  }
  const owner = match[1];
  const repo = match[2];
  const numStr = match[3];
  if (!owner || !repo || !numStr) {
    return null;
  }
  const number = Number(numStr);
  if (!Number.isSafeInteger(number) || number <= 0) {
    return null;
  }
  return { forge: 'github', owner, repo, number };
}
