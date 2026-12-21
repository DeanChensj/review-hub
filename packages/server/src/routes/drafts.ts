import type { IncomingMessage, ServerResponse } from 'node:http';
import { makePrId } from '@review-hub/shared';
import { z } from 'zod';
import {
  decodeRouteParam,
  HttpError,
  parsePrRouteParams,
  readJsonBody,
  RouteContext,
  sendJson,
} from './context.js';

const CreateDraftBodySchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  severity: z.enum(['blocking', 'nit', 'style']).default('nit'),
  body: z.string().min(1),
});

const UpdateDraftBodySchema = z.object({
  body: z.string().min(1).optional(),
  isNit: z.boolean().optional(),
  enabled: z.boolean().optional(),
  severity: z.enum(['blocking', 'nit', 'style']).optional(),
  line: z.number().int().positive().optional(),
  startLine: z.number().int().positive().nullable().optional(),
  side: z.enum(['LEFT', 'RIGHT']).optional(),
});

export async function handleDraftRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const createMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/drafts$/.exec(pathname);
  if (method === 'POST' && createMatch?.[1] && createMatch[2] && createMatch[3]) {
    const { owner, repo, number } = parsePrRouteParams(
      createMatch[1],
      createMatch[2],
      createMatch[3],
    );
    const prId = makePrId(owner, repo, number);

    const body = CreateDraftBodySchema.parse(await readJsonBody(req));
    const startLine =
      typeof body.startLine === 'number' && body.startLine < body.line
        ? body.startLine
        : undefined;
    const draft = ctx.store.createDraft({
      prId,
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

  const draftMatch = /^\/api\/drafts\/([^/]+)$/.exec(pathname);
  if (draftMatch?.[1]) {
    const draftId = decodeRouteParam(draftMatch[1]);
    if (method === 'PATCH') {
      const patch = UpdateDraftBodySchema.parse(await readJsonBody(req));
      const updated = ctx.store.updateDraft(draftId, patch);
      if (!updated) {
        throw new HttpError(404, `Draft '${draftId}' not found`);
      }
      sendJson(res, 200, { draft: updated });
      return true;
    }
    if (method === 'DELETE') {
      const deleted = ctx.store.deleteDraft(draftId);
      if (!deleted) {
        throw new HttpError(404, `Draft '${draftId}' not found`);
      }
      sendJson(res, 200, { deleted: true });
      return true;
    }
  }

  return false;
}
