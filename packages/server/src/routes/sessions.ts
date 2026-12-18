import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { HttpError, readJsonBody, RouteContext, sendJson } from './context.js';

const FollowUpSchema = z.object({
  question: z.string().min(1),
  model: z.string().optional(),
});

export async function handleSessionRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const followUpMatch = /^\/api\/sessions\/([^/]+)\/followup$/.exec(pathname);
  if (method === 'POST' && followUpMatch?.[1]) {
    const sessionId = decodeURIComponent(followUpMatch[1]);
    const session = ctx.store.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, `Session '${sessionId}' not found`);
    }
    const body = FollowUpSchema.parse(await readJsonBody(req));
    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    ctx.activeJobs.set(jobId, {
      controller,
      sessionId,
      prId: session.prId,
    });

    void (async () => {
      try {
        await ctx.runner.sendFollowUp({
          sessionId,
          question: body.question,
          model: body.model,
          signal: controller.signal,
          onEvent: (ev) => ctx.broadcast(ev),
        });
      } catch (err) {
        ctx.broadcast({
          type: 'session_error',
          sessionId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        ctx.activeJobs.delete(jobId);
      }
    })();

    sendJson(res, 202, { started: true, jobId, sessionId });
    return true;
  }

  const cancelSessionMatch = /^\/api\/sessions\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelSessionMatch?.[1]) {
    const sessionId = decodeURIComponent(cancelSessionMatch[1]);
    let cancelled = false;
    for (const job of ctx.activeJobs.values()) {
      if (job.sessionId === sessionId) {
        job.controller.abort();
        cancelled = true;
      }
    }
    sendJson(res, 200, { cancelled });
    return true;
  }

  const cancelJobMatch = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelJobMatch?.[1]) {
    const jobId = decodeURIComponent(cancelJobMatch[1]);
    const job = ctx.activeJobs.get(jobId);
    if (job) {
      job.controller.abort();
      sendJson(res, 200, { cancelled: true });
    } else {
      sendJson(res, 200, { cancelled: false });
    }
    return true;
  }

  return false;
}
