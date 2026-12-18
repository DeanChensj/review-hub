import type { ServerResponse } from 'node:http';
import { RouteContext, sendJson } from './context.js';

export async function handleHealthRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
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
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/stats/precision') {
    sendJson(res, 200, {
      stats: ctx.store.getHarnessPrecisionStats(),
    });
    return true;
  }

  return false;
}
