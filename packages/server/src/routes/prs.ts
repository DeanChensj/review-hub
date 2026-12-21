import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildHtmlReportFilename,
  makePrId,
  PendingReviewRequestSchema,
  type PullRequestDetail,
  type PullRequestDiff,
  PublishReviewRequestSchema,
  renderHtmlReviewReport,
  type ReviewCapabilities,
  ReviewSkillSelectionSchema,
} from '@review-hub/shared';
import { z } from 'zod';
import {
  computeDeltaStatus,
  hasExternalReviewDelta,
  shasMatch,
} from '../core/delta.js';
import { resolveEffectiveModel } from '../core/review-runner.js';
import {
  isGitHubDiffTooLargeError,
  resolveLocalRepoPathForPr,
} from '../core/worktree.js';
import {
  appendDegradedThreadsToBody,
  partitionThreadsAgainstDiff,
} from '../forge/diff-parser.js';
import {
  type DraftThreadInput,
  PendingReviewExistsError,
} from '../forge/provider.js';
import {
  assertNoActiveReviewJob,
  assertValidReviewSkillInput,
  decodeRouteParam,
  HttpError,
  parsePrRouteParams,
  readJsonBody,
  RouteContext,
  runTrackedJob,
  selectEnabledDrafts,
  sendJson,
} from './context.js';

const StarPrSchema = z.object({
  starred: z.boolean(),
});

const TriggerReviewSchema = z.object({
  harnessId: z.string().optional(),
  model: z.string().optional(),
  focus: z.string().trim().max(2000).optional(),
  reviewSkill: ReviewSkillSelectionSchema.optional(),
});

const VerifyFixesSchema = z.object({
  baseSha: z
    .string()
    .regex(/^[0-9a-fA-F]{7,64}$/, 'baseSha must be a 7-64 char hex commit SHA')
    .optional(),
  harnessId: z.string().optional(),
  model: z.string().optional(),
});

const CrossCheckSchema = z.object({
  harnessIds: z.array(z.string().min(1)).min(2).max(4),
  model: z.string().optional(),
  models: z.record(z.string(), z.string()).optional(),
  focus: z.string().trim().max(2000).optional(),
  reviewSkill: ReviewSkillSelectionSchema.optional(),
});

const ChatPrSchema = z.object({
  question: z.string().trim().min(1).max(20_000),
  harnessId: z.string().trim().min(1).optional(),
  model: z.string().optional(),
});

function assertExpectedHeadSha(
  currentHeadSha: string,
  expectedHeadSha?: string,
): void {
  if (
    expectedHeadSha &&
    currentHeadSha.toLowerCase() !== expectedHeadSha.toLowerCase()
  ) {
    throw new HttpError(
      409,
      `Pull request head commit changed from ${expectedHeadSha.slice(0, 7)} to ${currentHeadSha.slice(0, 7)}. Refresh and verify fixes before submitting.`,
      {
        code: 'HEAD_SHA_MISMATCH',
        expectedHeadSha,
        currentHeadSha,
      },
    );
  }
}

function assertNoUnhandledPendingReview(
  pr: PullRequestDetail,
  replaceExistingPending?: boolean,
): void {
  if (!replaceExistingPending && pr.viewerPendingReview) {
    throw new HttpError(
      409,
      `You already have a GitHub PENDING review draft (${pr.viewerPendingReview.commentCount} comment(s)) on this pull request.`,
      {
        code: 'PENDING_REVIEW_EXISTS',
        pendingReview: pr.viewerPendingReview,
      },
    );
  }
}

async function resolveViewerLogin(
  forge: RouteContext['forge'],
): Promise<string | null> {
  const cached = forge.getCachedViewerLogin?.();
  if (cached) {
    return cached;
  }
  const auth = await forge.checkAuth().catch(() => null);
  return auth?.username ?? null;
}

async function fetchPrDiffWithWorktreeFallback(
  ctx: RouteContext,
  owner: string,
  repo: string,
  number: number,
  pr: PullRequestDetail,
): Promise<PullRequestDiff> {
  try {
    return await ctx.forge.getPullRequestDiff(
      owner,
      repo,
      number,
      pr.baseSha,
      pr.headSha,
    );
  } catch (err) {
    if (
      !isGitHubDiffTooLargeError(err) ||
      !pr.baseSha ||
      !pr.headSha ||
      typeof ctx.worktrees?.getPrDiffFromWorktree !== 'function'
    ) {
      throw err;
    }
    const localRepoPath = await resolveLocalRepoPathForPr(
      ctx.config.linkedRepos,
      ctx.config.localRepos,
      owner,
      repo,
      ctx.userHomeDir,
    );
    return ctx.worktrees.getPrDiffFromWorktree({
      owner,
      repo,
      prNumber: number,
      baseSha: pr.baseSha,
      headSha: pr.headSha,
      localRepoPath,
    });
  }
}

export async function handlePrRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const prBaseMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)$/.exec(pathname);
  if (method === 'GET' && prBaseMatch?.[1] && prBaseMatch[2] && prBaseMatch[3]) {
    const { owner, repo, number } = parsePrRouteParams(
      prBaseMatch[1],
      prBaseMatch[2],
      prBaseMatch[3],
    );

    const pr = await ctx.forge.getPullRequest(owner, repo, number);
    const [diff, threads, viewerLogin] = await Promise.all([
      fetchPrDiffWithWorktreeFallback(ctx, owner, repo, number, pr),
      ctx.forge.listReviewThreads(owner, repo, number),
      resolveViewerLogin(ctx.forge),
    ]);
    const isAuthoredByMe = Boolean(
      viewerLogin &&
        pr.author.login &&
        viewerLogin.toLowerCase() === pr.author.login.toLowerCase(),
    );
    const capabilities: ReviewCapabilities = {
      canPublishToForge: true,
      canResolveThreads: true,
      canRefreshDiff: false,
      canApprove: !isAuthoredByMe,
      defaultPerspective: isAuthoredByMe ? 'self' : 'peer',
    };

    const localState = ctx.store.getPrState(pr.id);
    const sessions = ctx.store.listSessionsByPr(pr.id);
    const messagesBySession = ctx.store.listBundleMessagesByPr(pr.id, sessions);
    const drafts = ctx.store.listDraftsByPr(pr.id);
    const deltaInfo =
      !localState?.lastReviewedSha &&
      pr.viewerReviewedSha &&
      hasExternalReviewDelta(pr)
        ? {
            available: true,
            lastReviewedSha: pr.viewerReviewedSha,
            headSha: pr.headSha,
          }
        : computeDeltaStatus(localState, pr.headSha);
    const currentHeadSha = pr.headSha.toLowerCase();
    const resolveSourceSession = sessions.find(
      (s) =>
        s.headSha.toLowerCase() === currentHeadSha &&
        (s.actionPlan?.resolve_thread_ids?.length ?? 0) > 0,
    );
    const suggestedResolveThreadIds =
      resolveSourceSession?.actionPlan?.resolve_thread_ids ?? [];
    const worktreePath = ctx.worktrees.getWorktreePath(owner, repo, number);

    sendJson(res, 200, {
      pr,
      diff,
      threads,
      localState,
      sessions,
      messagesBySession,
      drafts,
      deltaInfo,
      suggestedResolveThreadIds,
      capabilities,
      worktreePath,
    });
    return true;
  }

  const prReportMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/report\.html$/.exec(
    pathname,
  );
  if (
    method === 'GET' &&
    prReportMatch?.[1] &&
    prReportMatch[2] &&
    prReportMatch[3]
  ) {
    const { owner, repo, number } = parsePrRouteParams(
      prReportMatch[1],
      prReportMatch[2],
      prReportMatch[3],
    );
    const pr = await ctx.forge.getPullRequest(owner, repo, number);
    const diff = await fetchPrDiffWithWorktreeFallback(
      ctx,
      owner,
      repo,
      number,
      pr,
    );
    const localState = ctx.store.getPrState(pr.id);
    const sessions = ctx.store.listSessionsByPr(pr.id);
    const reportSession =
      sessions.find((s) => s.mode !== 'chat' && s.status === 'completed') ??
      sessions.find((s) => s.mode !== 'chat') ??
      sessions[0] ??
      null;
    const drafts = ctx.store.listDraftsByPr(pr.id);
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const download = reqUrl.searchParams.get('download') === '1';
    const theme = reqUrl.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: `${pr.owner}/${pr.repo}#${pr.number} — ${pr.title}`,
      url: pr.url,
      author: pr.author.login,
      baseRef: pr.baseRef,
      headRef: pr.headRef,
      headSha: pr.headSha,
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changedFiles,
      verdict: reportSession?.verdict ?? localState?.latestVerdict ?? null,
      risk: reportSession?.risk ?? localState?.latestRisk ?? null,
      summary: reportSession?.summary ?? localState?.latestSummary ?? null,
      walkthroughMarkdown: reportSession?.walkthroughMarkdown ?? '',
      drafts,
      diffFiles: diff.files,
      linkedIssues: pr.linkedIssues,
      contextSources: reportSession?.contextSources,
      harnessId: reportSession?.harnessId,
      model: reportSession?.model,
      theme,
    });
    const filename = buildHtmlReportFilename({
      targetKind: 'pr',
      owner: pr.owner,
      repo: pr.repo,
      number: pr.number,
      headSha: pr.headSha,
    });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'",
      ...(download
        ? { 'Content-Disposition': `attachment; filename="${filename}"` }
        : {}),
    });
    res.end(html);
    return true;
  }

  const checkLogMatch =
    /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/checks\/([^/]+)\/log$/.exec(pathname);
  if (
    method === 'GET' &&
    checkLogMatch?.[1] &&
    checkLogMatch[2] &&
    checkLogMatch[3] &&
    checkLogMatch[4]
  ) {
    const { owner, repo } = parsePrRouteParams(
      checkLogMatch[1],
      checkLogMatch[2],
      checkLogMatch[3],
    );
    const checkId = decodeRouteParam(checkLogMatch[4]).trim();
    if (!/^\d{1,20}$/.test(checkId)) {
      throw new HttpError(400, `Invalid checkId '${checkId}'`);
    }
    if (!ctx.forge.getCiCheckLog) {
      sendJson(res, 200, {
        checkId,
        lines: [],
        truncated: false,
        source: 'unavailable',
        reason: 'CI job logs are not available for this forge.',
      });
      return true;
    }
    const log = await ctx.forge.getCiCheckLog(owner, repo, checkId);
    sendJson(res, 200, log);
    return true;
  }

  const prActionMatch =
    /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/(star|review|chat|crosscheck|verify-fixes|pending-review|publish-review)$/.exec(
      pathname,
    );
  if (
    method !== 'POST' ||
    !prActionMatch?.[1] ||
    !prActionMatch[2] ||
    !prActionMatch[3] ||
    !prActionMatch[4]
  ) {
    return false;
  }

  const { owner, repo, number } = parsePrRouteParams(
    prActionMatch[1],
    prActionMatch[2],
    prActionMatch[3],
  );
  const action = prActionMatch[4];
  const prId = makePrId(owner, repo, number);

  if (action === 'star') {
    const body = StarPrSchema.parse(await readJsonBody(req));
    const localState = ctx.store.setStarred(prId, body.starred);
    sendJson(res, 200, { localState });
    return true;
  }

  if (action === 'review') {
    assertNoActiveReviewJob(ctx, prId);
    const body = TriggerReviewSchema.parse(await readJsonBody(req));
    assertValidReviewSkillInput(body.reviewSkill);
    const pr = await ctx.forge.getPullRequest(owner, repo, number).catch(() => null);
    const viewerLogin = pr ? await resolveViewerLogin(ctx.forge) : null;
    assertNoActiveReviewJob(ctx, prId);
    const isAuthoredByMe = Boolean(
      pr &&
        viewerLogin &&
        pr.author.login &&
        viewerLogin.toLowerCase() === pr.author.login.toLowerCase(),
    );
    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
    const seedModel = seedHarnessId
      ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
      : body.model?.trim() || undefined;
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId,
      kind: 'review',
      ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
      ...(seedModel ? { model: seedModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, prId, async (onEvent) => {
      await ctx.runner.reviewPullRequest({
        owner,
        repo,
        number,
        harnessId: body.harnessId,
        model: body.model,
        focus: body.focus || undefined,
        reviewSkill: body.reviewSkill,
        perspective: isAuthoredByMe ? 'self' : 'peer',
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, { started: true, jobId, prId });
    return true;
  }

  if (action === 'chat') {
    const body = ChatPrSchema.parse(await readJsonBody(req));
    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
    const seedModel = seedHarnessId
      ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
      : body.model?.trim() || undefined;
    ctx.activeJobs.set(jobId, {
      controller,
      prId,
      kind: 'chat',
      ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
      ...(seedModel ? { model: seedModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, prId, async (onEvent) => {
      await ctx.runner.chatPullRequest({
        owner,
        repo,
        number,
        question: body.question,
        harnessId: body.harnessId,
        model: body.model,
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, { started: true, jobId, prId });
    return true;
  }

  if (action === 'crosscheck') {
    assertNoActiveReviewJob(ctx, prId);
    const body = CrossCheckSchema.parse(await readJsonBody(req));
    assertValidReviewSkillInput(body.reviewSkill);
    assertNoActiveReviewJob(ctx, prId);
    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId,
      kind: 'crosscheck',
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, prId, async (onEvent) => {
      await ctx.runner.crossCheckPullRequest({
        owner,
        repo,
        number,
        harnessIds: body.harnessIds,
        model: body.model,
        models: body.models,
        focus: body.focus || undefined,
        reviewSkill: body.reviewSkill,
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, {
      started: true,
      jobId,
      prId,
      harnessIds: body.harnessIds,
    });
    return true;
  }

  if (action === 'verify-fixes') {
    assertNoActiveReviewJob(ctx, prId);
    const body = VerifyFixesSchema.parse(await readJsonBody(req));
    const localState = ctx.store.getPrState(prId);
    const pr = await ctx.forge.getPullRequest(owner, repo, number);
    const fromSha =
      body.baseSha ??
      localState?.lastReviewedSha ??
      (hasExternalReviewDelta(pr) ? (pr.viewerReviewedSha ?? null) : null);
    if (!fromSha) {
      throw new HttpError(
        400,
        `No last_reviewed_sha recorded for ${prId}. Run an initial review first or provide baseSha.`,
      );
    }
    if (shasMatch(fromSha, pr.headSha)) {
      throw new HttpError(
        400,
        `PR ${prId} has no new commits since ${fromSha.slice(0, 7)}.`,
      );
    }
    assertNoActiveReviewJob(ctx, prId);

    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
    const seedModel = seedHarnessId
      ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
      : body.model?.trim() || undefined;
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId,
      kind: 'verify',
      ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
      ...(seedModel ? { model: seedModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, prId, async (onEvent) => {
      await ctx.deltaVerifier.verifyFixes({
        owner,
        repo,
        number,
        baseSha: fromSha,
        harnessId: body.harnessId,
        model: body.model,
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, {
      started: true,
      jobId,
      prId,
      fromSha,
      headSha: pr.headSha,
    });
    return true;
  }

  if (action === 'pending-review') {
    const body = PendingReviewRequestSchema.parse(await readJsonBody(req));
    const pr = await ctx.forge.getPullRequest(owner, repo, number);
    assertExpectedHeadSha(pr.headSha, body.expectedHeadSha);
    assertNoUnhandledPendingReview(pr, body.replaceExistingPending);
    const diff = await fetchPrDiffWithWorktreeFallback(
      ctx,
      owner,
      repo,
      number,
      pr,
    );
    const selected = selectEnabledDrafts(ctx.store, prId, body.draftIds);
    const threads: DraftThreadInput[] = selected.map((d) => ({
      path: d.file,
      line: d.line,
      ...(typeof d.startLine === 'number' && d.startLine < d.line
        ? { startLine: d.startLine, startSide: d.side }
        : {}),
      side: d.side,
      body: d.body,
    }));
    const { valid, invalid } = partitionThreadsAgainstDiff(threads, diff.files);
    const effectiveBody = appendDegradedThreadsToBody(body.body, invalid);

    let result;
    try {
      result = await ctx.forge.savePendingReview({
        owner,
        repo,
        number,
        commitOid: pr.headSha,
        body: effectiveBody,
        threads: valid,
        diffFiles: diff.files,
        replaceExistingPending: Boolean(body.replaceExistingPending),
      });
    } catch (err) {
      if (err instanceof PendingReviewExistsError) {
        throw new HttpError(409, err.message, {
          code: 'PENDING_REVIEW_EXISTS',
          pendingReview: err.pendingReview,
        });
      }
      throw err;
    }

    sendJson(res, 200, {
      result:
        invalid.length > 0
          ? { ...result, degradedCommentCount: invalid.length }
          : result,
    });
    return true;
  }

  // publish-review
  const body = PublishReviewRequestSchema.parse(await readJsonBody(req));
  if (body.action === 'PENDING') {
    throw new HttpError(400, 'Use /pending-review endpoint for PENDING action');
  }
  const pr = await ctx.forge.getPullRequest(owner, repo, number);
  assertExpectedHeadSha(pr.headSha, body.expectedHeadSha);
  assertNoUnhandledPendingReview(pr, body.replaceExistingPending);
  const diff = await fetchPrDiffWithWorktreeFallback(
    ctx,
    owner,
    repo,
    number,
    pr,
  );
  const selected = selectEnabledDrafts(ctx.store, prId, body.draftIds);
  const threads: DraftThreadInput[] = selected.map((d) => ({
    path: d.file,
    line: d.line,
    ...(typeof d.startLine === 'number' && d.startLine < d.line
      ? { startLine: d.startLine, startSide: d.side }
      : {}),
    side: d.side,
    body: d.body,
  }));
  const { valid, invalid } = partitionThreadsAgainstDiff(threads, diff.files);
  const effectiveBody = appendDegradedThreadsToBody(body.body, invalid);

  let result;
  try {
    result = await ctx.forge.publishReview({
      owner,
      repo,
      number,
      action: body.action,
      commitOid: pr.headSha,
      body: effectiveBody,
      threads: valid,
      resolveThreadIds: body.resolveThreadIds,
      diffFiles: diff.files,
      replaceExistingPending: Boolean(body.replaceExistingPending),
    });
  } catch (err) {
    if (err instanceof PendingReviewExistsError) {
      throw new HttpError(409, err.message, {
        code: 'PENDING_REVIEW_EXISTS',
        pendingReview: err.pendingReview,
      });
    }
    throw err;
  }

  ctx.store.markDraftsPublishedAndRecordPrecision(
    prId,
    selected.map((d) => d.id),
    { keepUnpublishedDrafts: body.keepUnpublishedDrafts },
  );
  ctx.store.upsertPrState(prId, {
    lastReviewedSha: pr.headSha,
    lastReviewedAt: new Date().toISOString(),
  });

  sendJson(res, 200, {
    result:
      invalid.length > 0
        ? { ...result, degradedCommentCount: invalid.length }
        : result,
    drafts: ctx.store.listDraftsByPr(prId),
  });
  return true;
}
