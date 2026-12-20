import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ActiveJobInfo,
  ActiveJobKind,
  ReviewHubConfig,
  StreamEvent,
} from '@review-hub/shared';
import type { DeltaVerifier } from '../core/delta.js';
import type { ReviewRunner } from '../core/review-runner.js';
import type { WorktreeManager } from '../core/worktree.js';
import { assertValidPrNumber, assertValidSlug } from '../forge/github.js';
import type { ForgeProvider } from '../forge/provider.js';
import type { HarnessRegistry } from '../harness/driver.js';
import type { LocalGitSource } from '../local/git.js';
import type { ReviewHubStore } from '../store/db.js';

export interface ActiveJob {
  controller: AbortController;
  sessionId?: string;
  prId: string;
  kind: ActiveJobKind;
  startedAt: string;
}

export function serializeActiveJobs(
  activeJobs: ReadonlyMap<string, ActiveJob>,
): ActiveJobInfo[] {
  return Array.from(activeJobs.entries()).map(([jobId, job]) => ({
    jobId,
    prId: job.prId,
    kind: job.kind,
    ...(job.sessionId ? { sessionId: job.sessionId } : {}),
    startedAt: job.startedAt,
  }));
}

export interface RouteContext {
  version: string;
  demoMode: boolean;
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  configHomeDir?: string;
  runner: ReviewRunner;
  deltaVerifier: DeltaVerifier;
  activeJobs: Map<string, ActiveJob>;
  localGit: LocalGitSource;
  initialLocalPaths: string[];
  localWorkspacePaths: Map<string, string>;
  broadcast: (event: StreamEvent | Record<string, unknown>) => void;
}

export class HttpError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function parsePrRouteParams(
  rawOwner: string,
  rawRepo: string,
  rawNumber: string,
): { owner: string; repo: string; number: number } {
  try {
    return {
      owner: assertValidSlug(decodeURIComponent(rawOwner), 'owner'),
      repo: assertValidSlug(decodeURIComponent(rawRepo), 'repo'),
      number: assertValidPrNumber(Number(rawNumber)),
    };
  } catch (err) {
    throw new HttpError(
      400,
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 1024 * 1024;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export function selectEnabledDrafts(
  store: ReviewHubStore,
  prId: string,
  draftIds?: string[],
): ReturnType<ReviewHubStore['listDraftsByPr']> {
  const allEnabled = store.listDraftsByPr(prId).filter((d) => d.enabled);
  if (!draftIds) {
    return allEnabled;
  }
  const allowed = new Set(draftIds);
  return allEnabled.filter((d) => allowed.has(d.id));
}

export async function runTrackedJob(
  ctx: RouteContext,
  jobId: string,
  prId: string,
  work: (onEvent: (ev: StreamEvent) => void) => Promise<void>,
): Promise<boolean> {
  try {
    await work((ev) => {
      if (ev.type === 'session_started') {
        const job = ctx.activeJobs.get(jobId);
        if (job) {
          job.sessionId = ev.sessionId;
        }
      }
      ctx.broadcast(ev);
    });
    return true;
  } catch (err) {
    const wasAborted = Boolean(ctx.activeJobs.get(jobId)?.controller.signal.aborted);
    if (!wasAborted) {
      ctx.broadcast({
        type: 'job_failed',
        jobId,
        prId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return false;
  } finally {
    ctx.activeJobs.delete(jobId);
  }
}
