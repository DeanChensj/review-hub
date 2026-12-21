import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { resolveEffectiveModel } from '../core/review-runner.js';
import {
  decodeRouteParam,
  HttpError,
  readJsonBody,
  RouteContext,
  sendJson,
} from './context.js';

const FollowUpSchema = z.object({
  question: z.string().min(1),
  model: z.string().optional(),
  harnessId: z.string().min(1).optional(),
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
    const sessionId = decodeRouteParam(followUpMatch[1]);
    const session = ctx.store.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, `Session '${sessionId}' not found`);
    }
    const body = FollowUpSchema.parse(await readJsonBody(req));
    if (body.harnessId && body.harnessId !== session.harnessId) {
      throw new HttpError(
        409,
        `Session '${session.id}' is locked to harness '${session.harnessId}' and cannot switch to '${body.harnessId}'`,
      );
    }
    const hasRunningJob = Array.from(ctx.activeJobs.values()).some(
      (job) =>
        job.sessionId === sessionId || Boolean(job.sessionIds?.has(sessionId)),
    );
    if (session.status === 'running' || hasRunningJob) {
      throw new HttpError(
        409,
        `Session '${session.id}' already has a running turn`,
      );
    }
    const jobId = crypto.randomUUID();
    const controller = new AbortController();
    const effectiveModel = resolveEffectiveModel(
      body.model,
      session.harnessId,
      ctx.config,
    );
    ctx.activeJobs.set(jobId, {
      controller,
      sessionId,
      sessionIds: new Set([sessionId]),
      prId: session.prId,
      kind: 'chat',
      harnessId: session.harnessId,
      ...(effectiveModel ? { model: effectiveModel } : {}),
      startedAt: new Date().toISOString(),
    });

    void (async () => {
      let emittedSessionError = false;
      try {
        await ctx.runner.sendFollowUp({
          sessionId,
          question: body.question,
          model: body.model,
          signal: controller.signal,
          onEvent: (ev) => {
            if (ev.type === 'session_model') {
              const job = ctx.activeJobs.get(jobId);
              if (job) {
                job.model = ev.model;
              }
            }
            if (ev.type === 'session_error' && ev.sessionId === sessionId) {
              emittedSessionError = true;
            }
            ctx.broadcast(ev);
          },
        });
      } catch (err) {
        if (!emittedSessionError && !controller.signal.aborted) {
          ctx.broadcast({
            type: 'session_error',
            sessionId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        ctx.activeJobs.delete(jobId);
      }
    })();

    sendJson(res, 202, { started: true, jobId, sessionId });
    return true;
  }

  const cancelSessionMatch = /^\/api\/sessions\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelSessionMatch?.[1]) {
    const sessionId = decodeRouteParam(cancelSessionMatch[1]);
    let cancelled = false;
    for (const job of ctx.activeJobs.values()) {
      if (
        job.sessionId === sessionId ||
        Boolean(job.sessionIds?.has(sessionId))
      ) {
        job.controller.abort();
        cancelled = true;
      }
    }
    sendJson(res, 200, { cancelled });
    return true;
  }

  const cancelJobMatch = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelJobMatch?.[1]) {
    const jobId = decodeRouteParam(cancelJobMatch[1]);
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
