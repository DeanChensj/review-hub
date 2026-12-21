import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildHtmlReportFilename,
  LocalDiffMode,
  LocalDiffModeSchema,
  LocalWorkspaceTarget,
  type PrLocalState,
  renderHtmlReviewReport,
  ReviewCapabilities,
  ReviewSkillSelectionSchema,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { computeDeltaStatus, shasMatch } from '../core/delta.js';
import { resolveEffectiveModel } from '../core/review-runner.js';
import { assertValidGitRef, computeWorkspaceId } from '../local/git.js';
import {
  assertNoActiveReviewJob,
  assertValidReviewSkillInput,
  decodeRouteParam,
  HttpError,
  readJsonBody,
  RouteContext,
  runTrackedJob,
  sendJson,
  withConfigMutationLock,
} from './context.js';

const WORKSPACE_ID_REGEX = /^[0-9a-f]{12}$/;
const MAX_LOCAL_REPOS = 30;

const LOCAL_CAPABILITIES: ReviewCapabilities = {
  canPublishToForge: false,
  canResolveThreads: false,
  canRefreshDiff: true,
  canApprove: false,
  defaultPerspective: 'self',
};

const AddLocalRepoSchema = z.object({
  path: z.string().trim().min(1),
});

const StarTargetSchema = z.object({
  starred: z.boolean(),
});

const CreateLocalDraftSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  severity: z.enum(['blocking', 'nit', 'style']).default('nit'),
  body: z.string().min(1),
});

const LocalReviewBodySchema = z.object({
  mode: LocalDiffModeSchema.optional(),
  base: z.string().trim().min(1).optional(),
  harnessId: z.string().optional(),
  model: z.string().optional(),
  focus: z.string().trim().max(2000).optional(),
  reviewSkill: ReviewSkillSelectionSchema.optional(),
});

const LocalVerifyBodySchema = z.object({
  mode: LocalDiffModeSchema.optional(),
  base: z.string().trim().min(1).optional(),
  harnessId: z.string().optional(),
  model: z.string().optional(),
});

const LocalCrossCheckBodySchema = z.object({
  mode: LocalDiffModeSchema.optional(),
  base: z.string().trim().min(1).optional(),
  harnessIds: z.array(z.string().min(1)).min(2).max(4),
  model: z.string().optional(),
  models: z.record(z.string(), z.string()).optional(),
  focus: z.string().trim().max(2000).optional(),
  reviewSkill: ReviewSkillSelectionSchema.optional(),
});

const LocalChatBodySchema = z.object({
  mode: LocalDiffModeSchema.optional(),
  base: z.string().trim().min(1).optional(),
  question: z.string().trim().min(1).max(20_000),
  harnessId: z.string().trim().min(1).optional(),
  model: z.string().optional(),
});

function parseModeParam(raw: string | null | undefined): LocalDiffMode | undefined {
  if (!raw) return undefined;
  const parsed = LocalDiffModeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(
      400,
      `Invalid diff mode '${raw}'. Expected: branch, uncommitted, or staged.`,
    );
  }
  return parsed.data;
}

function parseBaseParam(raw: string | null | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    return assertValidGitRef(raw);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
}

async function inspectWorktreeOr400(
  ctx: RouteContext,
  repoPath: string,
  opts?: { mode?: LocalDiffMode; baseRef?: string },
) {
  try {
    return await ctx.localGit.inspectWorktree(repoPath, opts);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
}

async function resolvePinnedWorkspaceIds(ctx: RouteContext): Promise<Set<string>> {
  const pinned = new Set<string>();
  for (const repoPath of ctx.config.localRepos) {
    try {
      const canonical = await ctx.localGit.resolveGitRepoRoot(repoPath);
      pinned.add(computeWorkspaceId(canonical));
    } catch {
      // Ignore stale configured paths
    }
  }
  return pinned;
}

async function refreshLocalWorkspaceIndex(
  ctx: RouteContext,
): Promise<LocalWorkspaceTarget[]> {
  const seedPaths = [...ctx.initialLocalPaths, ...ctx.config.localRepos];
  const allTargets = await ctx.localGit.discoverTargets({
    seedPaths,
    pinnedPaths: ctx.config.localRepos,
    includeClean: true,
  });
  ctx.localWorkspacePaths.clear();
  for (const target of allTargets) {
    ctx.localWorkspacePaths.set(target.workspaceId, target.repoPath);
  }
  return allTargets.filter((target) => target.changedFiles > 0);
}

function hasLocalTargetChanges(
  localState: PrLocalState | null,
  target: LocalWorkspaceTarget,
): boolean {
  if (!localState?.lastReviewedSha) {
    return false;
  }
  if (target.snapshotId) {
    return computeDeltaStatus(localState, target.snapshotId).available;
  }
  if (localState.lastReviewedAt && target.updatedAt) {
    const updatedMs = Date.parse(target.updatedAt);
    const reviewedMs = Date.parse(localState.lastReviewedAt);
    if (Number.isFinite(updatedMs) && Number.isFinite(reviewedMs)) {
      return updatedMs > reviewedMs;
    }
  }
  return false;
}

function enrichLocalTargets(
  ctx: RouteContext,
  targets: LocalWorkspaceTarget[],
  pinnedWorkspaceIds: Set<string>,
) {
  if (targets.length === 0) {
    return [];
  }
  const targetIds = targets.map((t) => t.id);
  const states = ctx.store.listPrStates(targetIds);
  const stateMap = new Map(states.map((s) => [s.prId, s]));
  const draftCounts = ctx.store.getActiveDraftCountsByPrIds(targetIds);
  return targets.map((target) => {
    const localState = stateMap.get(target.id) ?? null;
    return {
      ...target,
      localState,
      activeDraftCount: draftCounts.get(target.id) ?? 0,
      hasNewChanges: hasLocalTargetChanges(localState, target),
      pinned: pinnedWorkspaceIds.has(target.workspaceId),
    };
  });
}

export async function resolveWorkspacePath(
  ctx: RouteContext,
  rawWorkspaceId: string,
): Promise<string> {
  const workspaceId = decodeRouteParam(rawWorkspaceId);
  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    throw new HttpError(400, `Invalid workspaceId '${workspaceId}'`);
  }
  let repoPath = ctx.localWorkspacePaths.get(workspaceId);
  if (!repoPath) {
    await refreshLocalWorkspaceIndex(ctx);
    repoPath = ctx.localWorkspacePaths.get(workspaceId);
  }
  if (!repoPath) {
    throw new HttpError(404, `Local workspace '${workspaceId}' not found`);
  }
  return repoPath;
}

export async function handleLocalRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  urlObj: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/local/targets') {
    const [targets, pinnedIds] = await Promise.all([
      refreshLocalWorkspaceIndex(ctx),
      resolvePinnedWorkspaceIds(ctx),
    ]);
    sendJson(res, 200, {
      targets: enrichLocalTargets(ctx, targets, pinnedIds),
      localRepos: ctx.config.localRepos,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/local/repos') {
    const body = AddLocalRepoSchema.parse(await readJsonBody(req));
    let canonicalPath: string;
    try {
      canonicalPath = await ctx.localGit.resolveGitRepoRoot(body.path);
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : String(err));
    }

    await withConfigMutationLock(ctx, async () => {
      const exists = ctx.config.localRepos.some((p) => p === canonicalPath);
      if (exists) {
        return;
      }
      if (ctx.config.localRepos.length >= MAX_LOCAL_REPOS) {
        throw new HttpError(
          400,
          `Maximum of ${MAX_LOCAL_REPOS} local repositories reached`,
        );
      }
      const nextLocalRepos = [...ctx.config.localRepos, canonicalPath];
      await saveConfig(
        { ...ctx.config, localRepos: nextLocalRepos },
        ctx.configHomeDir,
      );
      ctx.config.localRepos = nextLocalRepos;
    });

    const [targets, pinnedIds] = await Promise.all([
      refreshLocalWorkspaceIndex(ctx),
      resolvePinnedWorkspaceIds(ctx),
    ]);
    const workspaceId = computeWorkspaceId(canonicalPath);
    sendJson(res, 200, {
      added: canonicalPath,
      workspaceId,
      targets: enrichLocalTargets(ctx, targets, pinnedIds),
      localRepos: ctx.config.localRepos,
    });
    return true;
  }

  const removeRepoMatch = /^\/api\/local\/repos\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && removeRepoMatch?.[1]) {
    const workspaceId = decodeRouteParam(removeRepoMatch[1]);
    if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
      throw new HttpError(400, `Invalid workspaceId '${workspaceId}'`);
    }

    const removed = await withConfigMutationLock(ctx, async () => {
      let found: string | null = null;
      const nextLocalRepos: string[] = [];
      for (const configuredPath of ctx.config.localRepos) {
        let id: string | null = null;
        try {
          id = computeWorkspaceId(
            await ctx.localGit.resolveGitRepoRoot(configuredPath),
          );
        } catch {
          id = computeWorkspaceId(configuredPath);
        }
        if (id === workspaceId) {
          found = configuredPath;
        } else {
          nextLocalRepos.push(configuredPath);
        }
      }

      if (!found) {
        throw new HttpError(404, `Pinned local repo '${workspaceId}' not found`);
      }

      await saveConfig(
        { ...ctx.config, localRepos: nextLocalRepos },
        ctx.configHomeDir,
      );
      ctx.config.localRepos = nextLocalRepos;
      return found;
    });
    await refreshLocalWorkspaceIndex(ctx);

    sendJson(res, 200, {
      removed,
      localRepos: ctx.config.localRepos,
    });
    return true;
  }

  const refsMatch = /^\/api\/local\/targets\/([^/]+)\/refs$/.exec(pathname);
  if (method === 'GET' && refsMatch?.[1]) {
    const repoPath = await resolveWorkspacePath(ctx, refsMatch[1]);
    const result = await ctx.localGit.listBaseRefCandidates(repoPath);
    sendJson(res, 200, result);
    return true;
  }

  const reportMatch = /^\/api\/local\/targets\/([^/]+)\/report\.html$/.exec(
    pathname,
  );
  if (method === 'GET' && reportMatch?.[1]) {
    const repoPath = await resolveWorkspacePath(ctx, reportMatch[1]);
    const mode = parseModeParam(urlObj.searchParams.get('mode'));
    const baseRef = parseBaseParam(urlObj.searchParams.get('base'));
    const { target, diff } = await inspectWorktreeOr400(ctx, repoPath, {
      mode,
      baseRef,
    });
    const localState = ctx.store.getPrState(target.id);
    const sessions = ctx.store.listSessionsByPr(target.id);
    const reportSession =
      sessions.find((s) => s.mode !== 'chat' && s.status === 'completed') ??
      sessions.find((s) => s.mode !== 'chat') ??
      sessions[0] ??
      null;
    const drafts = ctx.store.listDraftsByPr(target.id);
    const download = urlObj.searchParams.get('download') === '1';
    const theme = urlObj.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
    const html = renderHtmlReviewReport({
      targetKind: 'local',
      title: `${target.repoName} (${target.branch})`,
      subtitle: target.diffMode,
      baseRef: target.baseRef,
      headRef: target.branch,
      headSha: target.snapshotId,
      additions: target.additions,
      deletions: target.deletions,
      changedFiles: target.changedFiles,
      verdict: reportSession?.verdict ?? localState?.latestVerdict ?? null,
      risk: reportSession?.risk ?? localState?.latestRisk ?? null,
      summary: reportSession?.summary ?? localState?.latestSummary ?? null,
      walkthroughMarkdown: reportSession?.walkthroughMarkdown ?? '',
      drafts,
      diffFiles: diff.files,
      contextSources: reportSession?.contextSources,
      harnessId: reportSession?.harnessId,
      model: reportSession?.model,
      theme,
    });
    const filename = buildHtmlReportFilename({
      targetKind: 'local',
      repoName: target.repoName,
      branch: target.branch,
      headSha: target.snapshotId,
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

  const targetMatch = /^\/api\/local\/targets\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && targetMatch?.[1]) {
    const repoPath = await resolveWorkspacePath(ctx, targetMatch[1]);
    const mode = parseModeParam(urlObj.searchParams.get('mode'));
    const baseRef = parseBaseParam(urlObj.searchParams.get('base'));

    const inspected = await inspectWorktreeOr400(ctx, repoPath, {
      mode,
      baseRef,
    });
    const { target, diff } = inspected;
    const localState = ctx.store.getPrState(target.id);
    const sessions = ctx.store.listSessionsByPr(target.id);
    const messagesBySession = ctx.store.listBundleMessagesByPr(
      target.id,
      sessions,
    );
    const drafts = ctx.store.listDraftsByPr(target.id);
    const deltaInfo = computeDeltaStatus(localState, target.snapshotId);

    sendJson(res, 200, {
      kind: 'local',
      target,
      diff,
      threads: [],
      localState,
      sessions,
      messagesBySession,
      drafts,
      deltaInfo,
      capabilities: LOCAL_CAPABILITIES,
    });
    return true;
  }

  const targetActionMatch =
    /^\/api\/local\/targets\/([^/]+)\/(star|drafts|review|verify-fixes|crosscheck|chat)$/.exec(
      pathname,
    );
  if (method !== 'POST' || !targetActionMatch?.[1] || !targetActionMatch[2]) {
    return false;
  }

  const repoPath = await resolveWorkspacePath(ctx, targetActionMatch[1]);
  const action = targetActionMatch[2];

  if (action === 'star') {
    const body = StarTargetSchema.parse(await readJsonBody(req));
    const target = await ctx.localGit.inspectWorktreeSummary(repoPath);
    const localState = ctx.store.setStarred(target.id, body.starred);
    sendJson(res, 200, { localState });
    return true;
  }

  if (action === 'drafts') {
    const body = CreateLocalDraftSchema.parse(await readJsonBody(req));
    const target = await ctx.localGit.inspectWorktreeSummary(repoPath);
    const startLine =
      typeof body.startLine === 'number' && body.startLine < body.line
        ? body.startLine
        : undefined;
    const draft = ctx.store.createDraft({
      prId: target.id,
      file: body.file,
      line: body.line,
      ...(startLine !== undefined ? { startLine } : {}),
      side: body.side,
      severity: body.severity,
      body: body.body,
      source: 'human',
    });
    sendJson(res, 201, { draft });
    return true;
  }

  if (action === 'review') {
    const body = LocalReviewBodySchema.parse(await readJsonBody(req));
    assertValidReviewSkillInput(body.reviewSkill);
    const baseRef = parseBaseParam(body.base);
    const { target, diff } = await inspectWorktreeOr400(ctx, repoPath, {
      mode: body.mode,
      baseRef,
    });
    if (diff.files.length === 0) {
      throw new HttpError(400, 'No local changes to review');
    }
    assertNoActiveReviewJob(ctx, target.id);

    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
    const seedModel = seedHarnessId
      ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
      : body.model?.trim() || undefined;
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId: target.id,
      kind: 'review',
      ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
      ...(seedModel ? { model: seedModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, target.id, async (onEvent) => {
      await ctx.runner.reviewLocalTarget({
        target,
        diff,
        harnessId: body.harnessId,
        model: body.model,
        focus: body.focus || undefined,
        reviewSkill: body.reviewSkill,
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, { started: true, jobId, prId: target.id });
    return true;
  }

  if (action === 'verify-fixes') {
    const body = LocalVerifyBodySchema.parse(await readJsonBody(req));
    const baseRef = parseBaseParam(body.base);
    const { target, diff } = await inspectWorktreeOr400(ctx, repoPath, {
      mode: body.mode,
      baseRef,
    });
    const localState = ctx.store.getPrState(target.id);
    const fromSha = localState?.lastReviewedSha ?? null;
    if (!fromSha) {
      throw new HttpError(
        400,
        `No prior review recorded for ${target.id}. Run an initial review first.`,
      );
    }
    if (shasMatch(fromSha, target.snapshotId)) {
      throw new HttpError(
        400,
        `Local workspace ${target.repoName} (${target.branch}) has no changes since last review.`,
      );
    }
    assertNoActiveReviewJob(ctx, target.id);

    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
    const seedModel = seedHarnessId
      ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
      : body.model?.trim() || undefined;
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId: target.id,
      kind: 'verify',
      ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
      ...(seedModel ? { model: seedModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, target.id, async (onEvent) => {
      await ctx.deltaVerifier.verifyLocalFixes({
        target,
        diff,
        harnessId: body.harnessId,
        model: body.model,
        signal: controller.signal,
        onEvent,
      });
    });

    sendJson(res, 202, {
      started: true,
      jobId,
      prId: target.id,
      fromSha,
      headSha: target.snapshotId,
    });
    return true;
  }

  if (action === 'crosscheck') {
    const body = LocalCrossCheckBodySchema.parse(await readJsonBody(req));
    assertValidReviewSkillInput(body.reviewSkill);
    const baseRef = parseBaseParam(body.base);
    const { target, diff } = await inspectWorktreeOr400(ctx, repoPath, {
      mode: body.mode,
      baseRef,
    });
    if (diff.files.length === 0) {
      throw new HttpError(400, 'No local changes to review');
    }
    assertNoActiveReviewJob(ctx, target.id);

    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    ctx.activeJobs.set(jobId, {
      controller,
      sessionIds: new Set<string>(),
      prId: target.id,
      kind: 'crosscheck',
      startedAt: new Date().toISOString(),
    });

    void runTrackedJob(ctx, jobId, target.id, async (onEvent) => {
      await ctx.runner.crossCheckLocalTarget({
        target,
        diff,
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
      prId: target.id,
      harnessIds: body.harnessIds,
    });
    return true;
  }

  // chat
  const body = LocalChatBodySchema.parse(await readJsonBody(req));
  const baseRef = parseBaseParam(body.base);
  const { target, diff } = await inspectWorktreeOr400(ctx, repoPath, {
    mode: body.mode,
    baseRef,
  });

  const jobId = crypto.randomUUID();
  const controller = new AbortController();
  const seedHarnessId = body.harnessId || ctx.config.defaultHarness;
  const seedModel = seedHarnessId
    ? resolveEffectiveModel(body.model, seedHarnessId, ctx.config)
    : body.model?.trim() || undefined;
  ctx.activeJobs.set(jobId, {
    controller,
    prId: target.id,
    kind: 'chat',
    ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
    ...(seedModel ? { model: seedModel } : {}),
    startedAt: new Date().toISOString(),
  });

  void runTrackedJob(ctx, jobId, target.id, async (onEvent) => {
    await ctx.runner.chatLocalTarget({
      target,
      diff,
      question: body.question,
      harnessId: body.harnessId,
      model: body.model,
      signal: controller.signal,
      onEvent,
    });
  });

  sendJson(res, 202, { started: true, jobId, prId: target.id });
  return true;
}
