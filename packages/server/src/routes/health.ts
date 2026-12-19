import type { IncomingMessage, ServerResponse } from 'node:http';
import { AutoReviewConfigSchema } from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { assertValidSlug } from '../forge/github.js';
import { HttpError, readJsonBody, RouteContext, sendJson } from './context.js';

const UpdateAutoReviewBodySchema = z.object({
  enabled: z.boolean(),
  verifyOnNewCommits: z.boolean().optional(),
  maxConcurrent: z.number().int().min(1).max(3).optional(),
  maxPerPoll: z.number().int().min(1).max(10).optional(),
  pollIntervalSeconds: z.number().int().min(30).max(3600).optional(),
  harnessId: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

export async function handleHealthRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  urlObj: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/health') {
    const [auth, harnesses] = await Promise.all([
      ctx.forge.checkAuth(),
      ctx.harnesses.detectAll(),
    ]);
    sendJson(res, 200, {
      ok: true,
      version: ctx.version,
      demoMode: ctx.demoMode,
      auth,
      harnesses,
      config: ctx.config,
      autoReviewStatus: ctx.getAutoReviewStatus?.(),
    });
    return true;
  }

  if (
    (method === 'POST' || method === 'PATCH') &&
    pathname === '/api/config/auto-review'
  ) {
    const body = UpdateAutoReviewBodySchema.parse(await readJsonBody(req));
    const next = AutoReviewConfigSchema.parse({
      ...ctx.config.autoReview,
      ...body,
    });
    const nextConfig = { ...ctx.config, autoReview: next };
    if (!ctx.demoMode) {
      await saveConfig(nextConfig, ctx.configHomeDir);
    }
    ctx.config.autoReview = next;
    ctx.onAutoReviewConfigChanged?.({ runImmediately: next.enabled });
    sendJson(res, 200, {
      autoReview: next,
      config: ctx.config,
      autoReviewStatus: ctx.getAutoReviewStatus?.(),
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/stats/precision') {
    sendJson(res, 200, {
      stats: ctx.store.getHarnessPrecisionStats(),
    });
    return true;
  }

  const harnessModelsMatch = /^\/api\/harnesses\/([^/]+)\/models$/.exec(
    pathname,
  );
  if (method === 'GET' && harnessModelsMatch?.[1]) {
    let harnessId: string;
    try {
      harnessId = assertValidSlug(
        decodeURIComponent(harnessModelsMatch[1]),
        'harnessId',
      );
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : String(err),
      );
    }
    if (!ctx.harnesses.get(harnessId)) {
      throw new HttpError(404, `Harness '${harnessId}' not found`);
    }
    const refreshParam = urlObj.searchParams.get('refresh');
    const refresh = refreshParam === '1' || refreshParam === 'true';
    const models = await ctx.harnesses.listModels(harnessId, { refresh });
    sendJson(res, 200, { harnessId, models });
    return true;
  }

  return false;
}
