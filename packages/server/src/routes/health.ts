import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ReviewHubConfig } from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { assertValidSlug } from '../forge/github.js';
import {
  HttpError,
  readJsonBody,
  RouteContext,
  sendJson,
  serializeActiveJobs,
  withConfigMutationLock,
} from './context.js';

const UpdateConfigDefaultsSchema = z.object({
  defaultHarness: z.string().trim().min(1).max(64).optional(),
  defaultModels: z
    .record(
      z.string().trim().min(1).max(64),
      z.string().trim().max(200).nullable(),
    )
    .optional(),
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
      activeJobs: serializeActiveJobs(ctx.activeJobs),
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/jobs') {
    sendJson(res, 200, {
      jobs: serializeActiveJobs(ctx.activeJobs),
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

  if (method === 'PATCH' && pathname === '/api/config/defaults') {
    const body = UpdateConfigDefaultsSchema.parse(await readJsonBody(req));
    let nextDefaultHarness: string | undefined;
    if (body.defaultHarness !== undefined) {
      try {
        nextDefaultHarness = assertValidSlug(
          body.defaultHarness,
          'defaultHarness',
        );
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : String(err),
        );
      }
      if (!ctx.harnesses.get(nextDefaultHarness)) {
        throw new HttpError(
          400,
          `Unknown harness '${nextDefaultHarness}'`,
        );
      }
    }

    const validatedEntries: Array<[string, string | null]> = [];
    if (body.defaultModels !== undefined) {
      const entries = Object.entries(body.defaultModels);
      if (entries.length > 30) {
        throw new HttpError(400, 'Too many defaultModels entries (max 30)');
      }
      for (const [rawKey, rawVal] of entries) {
        let harnessKey: string;
        try {
          harnessKey = assertValidSlug(rawKey, 'harnessId');
        } catch (err) {
          throw new HttpError(
            400,
            err instanceof Error ? err.message : String(err),
          );
        }
        if (!ctx.harnesses.get(harnessKey)) {
          throw new HttpError(400, `Unknown harness '${harnessKey}'`);
        }
        validatedEntries.push([harnessKey, rawVal]);
      }
    }

    await withConfigMutationLock(ctx, async () => {
      const nextDefaultModels =
        body.defaultModels !== undefined
          ? { ...(ctx.config.defaultModels ?? {}) }
          : undefined;
      if (nextDefaultModels) {
        for (const [k, v] of validatedEntries) {
          if (v === null || v === '') {
            delete nextDefaultModels[k];
          } else {
            nextDefaultModels[k] = v;
          }
        }
      }
      const nextConfig: ReviewHubConfig = {
        ...ctx.config,
        ...(nextDefaultHarness !== undefined
          ? { defaultHarness: nextDefaultHarness }
          : {}),
        ...(nextDefaultModels !== undefined
          ? { defaultModels: nextDefaultModels }
          : {}),
      };
      if (!ctx.demoMode) {
        await saveConfig(nextConfig, ctx.configHomeDir);
      }
      if (nextDefaultHarness !== undefined) {
        ctx.config.defaultHarness = nextDefaultHarness;
      }
      if (nextDefaultModels !== undefined) {
        ctx.config.defaultModels = nextDefaultModels;
      }
    });

    sendJson(res, 200, { config: ctx.config });
    return true;
  }

  return false;
}
