import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type {
  ActiveJobInfo,
  ActiveJobKind,
  ReviewHubConfig,
  ReviewSkillSelection,
  StreamEvent,
} from '@review-hub/shared';
import { getReviewHubHome } from '../config.js';
import type { DeltaVerifier } from '../core/delta.js';
import type { ReviewRunner } from '../core/review-runner.js';
import { assertSafeRepoRelativeSkillPath } from '../core/rules.js';
import type { WorktreeManager } from '../core/worktree.js';
import { assertValidPrNumber, assertValidSlug } from '../forge/github.js';
import type { ForgeProvider } from '../forge/provider.js';
import type { HarnessRegistry } from '../harness/driver.js';
import type { LocalGitSource } from '../local/git.js';
import type { ReviewHubStore } from '../store/db.js';

export interface ActiveJob {
  controller: AbortController;
  sessionId?: string;
  sessionIds?: Set<string>;
  prId: string;
  kind: ActiveJobKind;
  harnessId?: string;
  model?: string;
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
    ...(job.harnessId ? { harnessId: job.harnessId } : {}),
    ...(job.model ? { model: job.model } : {}),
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
  userHomeDir?: string;
  shutdownSignal?: AbortSignal;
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

const configMutationLocks = new Map<string, Promise<void>>();

export async function withConfigMutationLock<T>(
  ctx: RouteContext,
  fn: () => Promise<T>,
): Promise<T> {
  const lockKey = path.resolve(getReviewHubHome(ctx.configHomeDir));
  const prev = configMutationLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => current);
  configMutationLocks.set(lockKey, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (configMutationLocks.get(lockKey) === tail) {
      configMutationLocks.delete(lockKey);
    }
  }
}

export function decodeRouteParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'Invalid URL encoding');
  }
}

const EXCLUSIVE_TARGET_JOB_KINDS = new Set<ActiveJobKind>([
  'review',
  'verify',
  'crosscheck',
  'batch',
]);

export function assertNoActiveReviewJob(ctx: RouteContext, prId: string): void {
  for (const job of ctx.activeJobs.values()) {
    if (job.prId === prId && EXCLUSIVE_TARGET_JOB_KINDS.has(job.kind)) {
      throw new HttpError(
        409,
        `A '${job.kind}' job is already running for '${prId}'`,
      );
    }
  }
}

export function parsePrRouteParams(
  rawOwner: string,
  rawRepo: string,
  rawNumber: string,
): { owner: string; repo: string; number: number } {
  const ownerDecoded = decodeRouteParam(rawOwner);
  const repoDecoded = decodeRouteParam(rawRepo);
  try {
    return {
      owner: assertValidSlug(ownerDecoded, 'owner'),
      repo: assertValidSlug(repoDecoded, 'repo'),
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

export function assertValidReviewSkillInput(selection?: ReviewSkillSelection): void {
  if (!selection || selection.mode !== 'skill') return;
  if (selection.source === 'repo') {
    try {
      assertSafeRepoRelativeSkillPath(selection.path);
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : String(err));
    }
  } else if (selection.path.includes('\0') || !selection.path.trim()) {
    throw new HttpError(400, 'Invalid local review skill path');
  }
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
          if (job.kind !== 'crosscheck') {
            job.harnessId = ev.harnessId;
            job.model = ev.model;
          }
          if (!job.sessionIds) {
            job.sessionIds = new Set<string>();
          }
          job.sessionIds.add(ev.sessionId);
        }
      } else if (ev.type === 'session_model') {
        const job = ctx.activeJobs.get(jobId);
        if (job && job.kind !== 'crosscheck') {
          job.model = ev.model;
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
