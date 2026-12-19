import type { IncomingMessage, ServerResponse } from 'node:http';
import { assertValidSlug } from '../forge/github.js';
import {
  HttpError,
  RouteContext,
  sendJson,
  serializeActiveJobs,
} from './context.js';

export async function handleHealthRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  urlObj: URL,
  _req: IncomingMessage,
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

  return false;
}
