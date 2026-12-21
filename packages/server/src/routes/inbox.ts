import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  InboxScopeSchema,
  makePrId,
  type ReviewSkillSelection,
  ReviewSkillSelectionSchema,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { computeDeltaStatus, hasExternalReviewDelta } from '../core/delta.js';
import { assertSafeRepoRelativeSkillPath } from '../core/rules.js';
import {
  assertValidPrNumber,
  assertValidSlug,
  parseRepoRef,
} from '../forge/github.js';
import {
  assertNoActiveReviewJob,
  decodeRouteParam,
  HttpError,
  readJsonBody,
  RouteContext,
  runTrackedJob,
  sendJson,
  withConfigMutationLock,
} from './context.js';

const ResolvePrSchema = z.object({
  ref: z.string().min(1),
});

const WatchedRepoBodySchema = z.object({
  ref: z.string().min(1),
});

const BatchReviewSchema = z.object({
  prs: z
    .array(
      z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        number: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(20),
  harnessId: z.string().optional(),
  model: z.string().optional(),
  reviewSkill: ReviewSkillSelectionSchema.optional(),
});

async function runBatchReviews(
  ctx: RouteContext,
  batchId: string,
  prs: Array<{ owner: string; repo: string; number: number }>,
  harnessId?: string,
  model?: string,
  reviewSkill?: ReviewSkillSelection,
): Promise<void> {
  const concurrency = 2;
  let index = 0;

  const isAborted = (): boolean => Boolean(ctx.shutdownSignal?.aborted);

  const worker = async (): Promise<void> => {
    while (index < prs.length) {
      if (isAborted()) {
        break;
      }
      const itemIndex = index++;
      const item = prs[itemIndex];
      if (!item) break;
      const prId = makePrId(item.owner, item.repo, item.number);
      try {
        assertNoActiveReviewJob(ctx, prId);
      } catch {
        ctx.broadcast({
          type: 'batch_progress',
          batchId,
          prId,
          status: 'failed',
        });
        continue;
      }

      const jobId = `${batchId}:${item.owner}/${item.repo}#${item.number}:${itemIndex}:${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      const onExternalAbort = (): void => controller.abort();
      ctx.shutdownSignal?.addEventListener('abort', onExternalAbort, { once: true });
      if (isAborted()) {
        ctx.shutdownSignal?.removeEventListener('abort', onExternalAbort);
        break;
      }

      ctx.activeJobs.set(jobId, {
        controller,
        sessionIds: new Set<string>(),
        prId,
        kind: 'batch',
        startedAt: new Date().toISOString(),
      });

      ctx.broadcast({
        type: 'batch_progress',
        batchId,
        prId,
        status: 'started',
      });

      let ok = false;
      try {
        ok = await runTrackedJob(ctx, jobId, prId, async (onEvent) => {
          await ctx.runner.reviewPullRequest({
            owner: item.owner,
            repo: item.repo,
            number: item.number,
            harnessId,
            model,
            reviewSkill,
            signal: controller.signal,
            onEvent,
          });
        });
      } finally {
        ctx.shutdownSignal?.removeEventListener('abort', onExternalAbort);
      }

      ctx.broadcast({
        type: 'batch_progress',
        batchId,
        prId,
        status: ok ? 'completed' : 'failed',
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, prs.length) }, () => worker()),
  );
}

export async function handleInboxRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  urlObj: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/inbox') {
    const limitParam = Math.floor(
      Number(urlObj.searchParams.get('limit') ?? '30'),
    );
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(limitParam, 100)
        : 30;
    const scopeResult = InboxScopeSchema.safeParse(
      urlObj.searchParams.get('scope') ?? 'all',
    );
    if (!scopeResult.success) {
      throw new HttpError(400, 'Invalid inbox scope');
    }
    const scope = scopeResult.data;
    const prs = await ctx.forge.listReviewRequests({
      limit,
      scope,
      watchedRepos: ctx.config.watchedRepos,
    });
    const states = ctx.store.listPrStates(prs.map((p) => p.id));
    const stateMap = new Map(states.map((s) => [s.prId, s]));

    const enriched = prs.map((pr) => {
      const local = stateMap.get(pr.id) ?? null;
      const drafts = ctx.store.listDraftsByPr(pr.id);
      return {
        ...pr,
        localState: local,
        activeDraftCount: drafts.filter((d) => d.enabled).length,
        hasNewCommits: local?.lastReviewedSha
          ? computeDeltaStatus(local, pr.headSha).available
          : hasExternalReviewDelta(pr),
      };
    });

    sendJson(res, 200, {
      prs: enriched,
      scope,
      watchedRepos: ctx.config.watchedRepos,
      limit,
      truncated: enriched.length >= limit,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/inbox/watched-repos') {
    const body = WatchedRepoBodySchema.parse(await readJsonBody(req));
    const parsed = parseRepoRef(body.ref);
    if (!parsed) {
      throw new HttpError(400, `Invalid repository reference: ${body.ref}`);
    }
    const added = await withConfigMutationLock(ctx, async () => {
      const existing = ctx.config.watchedRepos.find(
        (r) => r.toLowerCase() === parsed.slug.toLowerCase(),
      );
      if (existing) {
        return existing;
      }
      if (ctx.config.watchedRepos.length >= 50) {
        throw new HttpError(400, 'Maximum of 50 watched repositories reached');
      }
      const nextWatched = [...ctx.config.watchedRepos, parsed.slug];
      await saveConfig(
        { ...ctx.config, watchedRepos: nextWatched },
        ctx.configHomeDir,
      );
      ctx.config.watchedRepos = nextWatched;
      return parsed.slug;
    });
    sendJson(res, 200, {
      added,
      watchedRepos: ctx.config.watchedRepos,
    });
    return true;
  }

  const watchedRepoMatch = /^\/api\/inbox\/watched-repos\/([^/]+)\/([^/]+)$/.exec(
    pathname,
  );
  if (method === 'DELETE' && watchedRepoMatch?.[1] && watchedRepoMatch[2]) {
    let owner: string;
    let repo: string;
    const rawOwner = decodeRouteParam(watchedRepoMatch[1]);
    const rawRepo = decodeRouteParam(watchedRepoMatch[2]);
    try {
      owner = assertValidSlug(rawOwner, 'owner');
      repo = assertValidSlug(rawRepo, 'repo');
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : String(err),
      );
    }
    const targetLower = `${owner}/${repo}`.toLowerCase();
    await withConfigMutationLock(ctx, async () => {
      const nextWatched = ctx.config.watchedRepos.filter(
        (r) => r.toLowerCase() !== targetLower,
      );
      await saveConfig(
        { ...ctx.config, watchedRepos: nextWatched },
        ctx.configHomeDir,
      );
      ctx.config.watchedRepos = nextWatched;
    });
    sendJson(res, 200, {
      removed: `${owner}/${repo}`,
      watchedRepos: ctx.config.watchedRepos,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/inbox/resolve-pr') {
    const body = ResolvePrSchema.parse(await readJsonBody(req));
    const parsed = ctx.forge.parsePrUrl(body.ref);
    if (!parsed) {
      throw new HttpError(400, `Could not parse PR reference: ${body.ref}`);
    }
    const pr = await ctx.forge.getPullRequest(
      parsed.owner,
      parsed.repo,
      parsed.number,
    );
    sendJson(res, 200, {
      owner: parsed.owner,
      repo: parsed.repo,
      number: parsed.number,
      pr,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/inbox/batch-review') {
    const body = BatchReviewSchema.parse(await readJsonBody(req));
    if (body.reviewSkill?.mode === 'skill') {
      if (body.reviewSkill.source === 'repo') {
        try {
          assertSafeRepoRelativeSkillPath(body.reviewSkill.path);
        } catch (err) {
          throw new HttpError(400, err instanceof Error ? err.message : String(err));
        }
      } else if (body.reviewSkill.path.includes('\0') || !body.reviewSkill.path.trim()) {
        throw new HttpError(400, 'Invalid local review skill path');
      }
    }
    const seen = new Set<string>();
    const validatedPrs: Array<{ owner: string; repo: string; number: number }> =
      [];
    for (const item of body.prs) {
      let validated: { owner: string; repo: string; number: number };
      try {
        validated = {
          owner: assertValidSlug(item.owner, 'owner'),
          repo: assertValidSlug(item.repo, 'repo'),
          number: assertValidPrNumber(item.number),
        };
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : String(err),
        );
      }
      const key = `${validated.owner.toLowerCase()}/${validated.repo.toLowerCase()}#${validated.number}`;
      if (!seen.has(key)) {
        seen.add(key);
        validatedPrs.push(validated);
      }
    }
    const batchId = crypto.randomUUID();
    sendJson(res, 202, {
      started: true,
      batchId,
      count: validatedPrs.length,
    });
    setImmediate(() => {
      void runBatchReviews(
        ctx,
        batchId,
        validatedPrs,
        body.harnessId,
        body.model,
        body.reviewSkill,
      );
    });
    return true;
  }

  return false;
}
