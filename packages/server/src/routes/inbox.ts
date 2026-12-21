import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  type BatchProgressEvent,
  InboxScopeSchema,
  makePrId,
  type PrLocalState,
  type PullRequestSummary,
  type ResolvePrResponse,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { computeDeltaStatus, hasExternalReviewDelta } from '../core/delta.js';
import { resolveEffectiveModel } from '../core/review-runner.js';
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

const MAX_INBOX_LIMIT = 250;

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
});

function enrichPullRequests<T extends PullRequestSummary>(
  ctx: RouteContext,
  prs: T[],
): Array<
  T & {
    localState: PrLocalState | null;
    activeDraftCount: number;
    hasNewCommits: boolean;
  }
> {
  if (prs.length === 0) {
    return [];
  }
  const prIds = prs.map((p) => p.id);
  const states = ctx.store.listPrStates(prIds);
  const stateMap = new Map(states.map((s) => [s.prId, s]));
  const draftCounts = ctx.store.getActiveDraftCountsByPrIds(prIds);

  return prs.map((pr) => {
    const localState = stateMap.get(pr.id) ?? null;
    return {
      ...pr,
      localState,
      activeDraftCount: draftCounts.get(pr.id) ?? 0,
      hasNewCommits: localState?.lastReviewedSha
        ? computeDeltaStatus(localState, pr.headSha).available
        : hasExternalReviewDelta(pr),
    };
  });
}

async function runBatchReviews(
  ctx: RouteContext,
  batchId: string,
  prs: Array<{ owner: string; repo: string; number: number }>,
  harnessId?: string,
  model?: string,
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
          status: 'skipped',
        } satisfies BatchProgressEvent);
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

      const seedHarnessId = harnessId || ctx.config.defaultHarness;
      const seedModel = seedHarnessId
        ? resolveEffectiveModel(model, seedHarnessId, ctx.config)
        : model?.trim() || undefined;
      ctx.activeJobs.set(jobId, {
        controller,
        sessionIds: new Set<string>(),
        prId,
        kind: 'batch',
        ...(seedHarnessId ? { harnessId: seedHarnessId } : {}),
        ...(seedModel ? { model: seedModel } : {}),
        startedAt: new Date().toISOString(),
      });

      ctx.broadcast({
        type: 'batch_progress',
        batchId,
        prId,
        status: 'started',
      } satisfies BatchProgressEvent);

      let ok = false;
      try {
        ok = await runTrackedJob(ctx, jobId, prId, async (onEvent) => {
          await ctx.runner.reviewPullRequest({
            owner: item.owner,
            repo: item.repo,
            number: item.number,
            harnessId,
            model,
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
      } satisfies BatchProgressEvent);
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
        ? Math.min(limitParam, MAX_INBOX_LIMIT)
        : 30;
    const scopeResult = InboxScopeSchema.safeParse(
      urlObj.searchParams.get('scope') ?? 'all',
    );
    if (!scopeResult.success) {
      throw new HttpError(400, 'Invalid inbox scope');
    }
    const scope = scopeResult.data;
    const listOpts = {
      limit,
      scope,
      watchedRepos: ctx.config.watchedRepos,
    };
    const page = ctx.forge.listReviewRequestsPage
      ? await ctx.forge.listReviewRequestsPage(listOpts)
      : null;
    const prs = page
      ? page.prs
      : await ctx.forge.listReviewRequests(listOpts);
    const enriched = enrichPullRequests(ctx, prs);
    const truncated = page ? page.hasMore : enriched.length >= limit;

    sendJson(res, 200, {
      prs: enriched,
      scope,
      watchedRepos: ctx.config.watchedRepos,
      limit,
      truncated,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/inbox/watched-repos') {
    const body = WatchedRepoBodySchema.parse(await readJsonBody(req));
    const parsed = parseRepoRef(body.ref);
    if (!parsed) {
      throw new HttpError(400, `Invalid repository reference: ${body.ref}`);
    }
    const parsedLower = parsed.slug.toLowerCase();
    const alreadyWatched = ctx.config.watchedRepos.find(
      (r) => r.toLowerCase() === parsedLower,
    );
    if (alreadyWatched) {
      sendJson(res, 200, {
        added: alreadyWatched,
        watchedRepos: ctx.config.watchedRepos,
      });
      return true;
    }
    if (ctx.config.watchedRepos.length >= 50) {
      throw new HttpError(400, 'Maximum of 50 watched repositories reached');
    }

    let slugToPersist = parsed.slug;
    if (ctx.forge.verifyRepository) {
      const verification = await ctx.forge.verifyRepository(
        parsed.owner,
        parsed.repo,
      );
      if (!verification.exists) {
        throw new HttpError(
          404,
          verification.reason ??
            `Repository "${parsed.slug}" was not found or is not accessible.`,
        );
      }
      if (verification.canonicalSlug?.trim()) {
        slugToPersist = verification.canonicalSlug.trim();
      }
    }

    const canonicalLower = slugToPersist.toLowerCase();
    const added = await withConfigMutationLock(ctx, async () => {
      const existing = ctx.config.watchedRepos.find((r) => {
        const lower = r.toLowerCase();
        return lower === parsedLower || lower === canonicalLower;
      });
      if (existing) {
        return existing;
      }
      if (ctx.config.watchedRepos.length >= 50) {
        throw new HttpError(400, 'Maximum of 50 watched repositories reached');
      }
      const nextWatched = [...ctx.config.watchedRepos, slugToPersist];
      await saveConfig(
        { ...ctx.config, watchedRepos: nextWatched },
        ctx.configHomeDir,
      );
      ctx.config.watchedRepos = nextWatched;
      return slugToPersist;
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
    const enriched = enrichPullRequests(ctx, [pr])[0]!;
    const response: ResolvePrResponse = {
      owner: parsed.owner,
      repo: parsed.repo,
      number: parsed.number,
      pr,
      localState: enriched.localState,
      activeDraftCount: enriched.activeDraftCount,
      hasNewCommits: enriched.hasNewCommits,
    };
    sendJson(res, 200, response);
    return true;
  }

  if (method === 'POST' && pathname === '/api/inbox/batch-review') {
    const body = BatchReviewSchema.parse(await readJsonBody(req));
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
      );
    });
    return true;
  }

  return false;
}
