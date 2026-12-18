import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http, { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  InboxScopeSchema,
  makePrId,
  PublishReviewRequestSchema,
  ReviewHubConfig,
  StreamEvent,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from './config.js';
import { computeDeltaStatus, DeltaVerifier } from './core/delta.js';
import { ReviewRunner } from './core/review-runner.js';
import { WorktreeManager } from './core/worktree.js';
import {
  assertValidPrNumber,
  assertValidSlug,
  parseRepoRef,
} from './forge/github.js';
import { DraftThreadInput, ForgeProvider } from './forge/provider.js';
import { HarnessRegistry } from './harness/driver.js';
import { ReviewHubStore } from './store/db.js';

const SERVER_VERSION = (() => {
  try {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(thisDir, '../package.json');
    const raw = fsSync.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall back to default version
  }
  return '0.1.0';
})();

export interface ReviewHubServerOptions {
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  configHomeDir?: string;
  port?: number;
  token?: string;
  staticDir?: string;
  devOrigin?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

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

const StarPrSchema = z.object({
  starred: z.boolean(),
});

const TriggerReviewSchema = z.object({
  harnessId: z.string().optional(),
  model: z.string().optional(),
});

const VerifyFixesSchema = z.object({
  baseSha: z
    .string()
    .regex(/^[0-9a-fA-F]{7,64}$/, 'baseSha must be a 7-64 char hex commit SHA')
    .optional(),
  harnessId: z.string().optional(),
  model: z.string().optional(),
});

const CrossCheckSchema = z.object({
  harnessIds: z.array(z.string().min(1)).min(2).max(4),
  model: z.string().optional(),
  models: z.record(z.string(), z.string().trim().min(1)).optional(),
});

const FollowUpSchema = z.object({
  question: z.string().min(1),
  model: z.string().optional(),
});

const ChatPrSchema = z.object({
  question: z.string().trim().min(1).max(20_000),
  harnessId: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const CreateDraftBodySchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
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
  side: z.enum(['LEFT', 'RIGHT']).optional(),
});

const PendingReviewBodySchema = z.object({
  body: z.string().default(''),
  draftIds: z.array(z.string()).optional(),
});

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function defaultStaticDir(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(thisDir, '../../web/dist');
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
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

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class ReviewHubServer {
  private readonly forge: ForgeProvider;
  private readonly store: ReviewHubStore;
  private readonly worktrees: WorktreeManager;
  private readonly harnesses: HarnessRegistry;
  private readonly config: ReviewHubConfig;
  private readonly configHomeDir?: string;
  private readonly runner: ReviewRunner;
  private readonly deltaVerifier: DeltaVerifier;
  private readonly requestedPort: number;
  private readonly token: string;
  private readonly staticDir: string;
  private readonly devOrigin?: string;

  private server: http.Server | null = null;
  private boundPort = 0;
  private readonly sseClients = new Set<ServerResponse>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly activeJobs = new Map<
    string,
    { controller: AbortController; sessionId?: string; prId: string }
  >();

  constructor(opts: ReviewHubServerOptions) {
    this.forge = opts.forge;
    this.store = opts.store;
    this.worktrees = opts.worktrees;
    this.harnesses = opts.harnesses;
    this.config = opts.config;
    this.configHomeDir = opts.configHomeDir;
    this.requestedPort = opts.port ?? 4317;
    this.token = opts.token ?? crypto.randomBytes(32).toString('hex');
    this.staticDir = path.resolve(opts.staticDir ?? defaultStaticDir());
    this.devOrigin = opts.devOrigin;
    this.runner = new ReviewRunner({
      forge: this.forge,
      store: this.store,
      worktrees: this.worktrees,
      harnesses: this.harnesses,
      config: this.config,
    });
    this.deltaVerifier = new DeltaVerifier({
      forge: this.forge,
      store: this.store,
      worktrees: this.worktrees,
      harnesses: this.harnesses,
      config: this.config,
    });
  }

  get port(): number {
    return this.boundPort;
  }

  get authToken(): string {
    return this.token;
  }

  get url(): string {
    return `http://127.0.0.1:${this.boundPort}`;
  }

  async start(): Promise<{ port: number; url: string; token: string }> {
    if (this.server) {
      return { port: this.boundPort, url: this.url, token: this.token };
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.server = server;

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.requestedPort, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to resolve bound server address');
    }
    this.boundPort = address.port;

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        if (!client.writableEnded) {
          client.write(': ping\n\n');
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref();

    return { port: this.boundPort, url: this.url, token: this.token };
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const job of this.activeJobs.values()) {
      job.controller.abort();
    }
    this.activeJobs.clear();

    for (const client of this.sseClients) {
      if (!client.writableEnded) {
        client.end();
      }
    }
    this.sseClients.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }
  }

  broadcast(event: StreamEvent | Record<string, unknown>): void {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      if (client.writableEnded) {
        this.sseClients.delete(client);
        continue;
      }
      client.write(payload);
    }
  }

  private assertApiSecurity(req: IncomingMessage): void {
    const originHeader = req.headers.origin;
    if (originHeader) {
      const allowedOrigins = new Set([
        `http://127.0.0.1:${this.boundPort}`,
        `http://localhost:${this.boundPort}`,
      ]);
      if (this.devOrigin) {
        allowedOrigins.add(this.devOrigin);
      }
      if (!allowedOrigins.has(originHeader)) {
        throw new HttpError(403, `Forbidden Origin: ${originHeader}`);
      }
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (typeof secFetchSite === 'string' && secFetchSite.length > 0) {
      const allowedSites = new Set(['same-origin', 'none']);
      if (this.devOrigin) {
        allowedSites.add('same-site');
      }
      if (!allowedSites.has(secFetchSite)) {
        throw new HttpError(
          403,
          `Forbidden Sec-Fetch-Site: ${secFetchSite}`,
        );
      }
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new HttpError(401, 'Missing Bearer authorization token');
    }
    const provided = authHeader.slice('Bearer '.length).trim();
    if (!timingSafeMatch(provided, this.token)) {
      throw new HttpError(401, 'Invalid Bearer authorization token');
    }
  }

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    try {
      const urlObj = new URL(
        req.url ?? '/',
        `http://127.0.0.1:${this.boundPort || 4317}`,
      );
      const pathname = urlObj.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      if (pathname.startsWith('/api/')) {
        this.assertApiSecurity(req);
        await this.routeApi(method, pathname, urlObj, req, res);
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }

      await this.serveStatic(pathname, method === 'HEAD', res);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      if (err instanceof z.ZodError) {
        sendJson(res, 400, {
          error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  }

  private async routeApi(
    method: string,
    pathname: string,
    urlObj: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-store',
        Connection: 'keep-alive',
      });
      res.write('retry: 3000\n\n');
      this.sseClients.add(res);
      req.on('close', () => {
        this.sseClients.delete(res);
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      const [auth, harnesses] = await Promise.all([
        this.forge.checkAuth(),
        this.harnesses.detectAll(),
      ]);
      sendJson(res, 200, {
        ok: true,
        version: SERVER_VERSION,
        auth,
        harnesses,
        config: this.config,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/stats/precision') {
      sendJson(res, 200, {
        stats: this.store.getHarnessPrecisionStats(),
      });
      return;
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
      if (!this.harnesses.get(harnessId)) {
        throw new HttpError(404, `Harness '${harnessId}' not found`);
      }
      const refreshParam = urlObj.searchParams.get('refresh');
      const refresh = refreshParam === '1' || refreshParam === 'true';
      const models = await this.harnesses.listModels(harnessId, { refresh });
      sendJson(res, 200, { harnessId, models });
      return;
    }

    if (method === 'GET' && pathname === '/api/inbox') {
      const limitParam = Number(urlObj.searchParams.get('limit') ?? '30');
      const limit =
        Number.isFinite(limitParam) && limitParam > 0
          ? Math.min(limitParam, 100)
          : 30;
      const scopeResult = InboxScopeSchema.safeParse(
        urlObj.searchParams.get('scope') ?? 'all',
      );
      if (!scopeResult.success) {
        throw new HttpError(400, 'Invalid inbox scope');
      }
      const scope = scopeResult.data;
      const prs = await this.forge.listReviewRequests({
        limit,
        scope,
        watchedRepos: this.config.watchedRepos,
      });
      const states = this.store.listPrStates(prs.map((p) => p.id));
      const stateMap = new Map(states.map((s) => [s.prId, s]));

      const enriched = prs.map((pr) => {
        const local = stateMap.get(pr.id) ?? null;
        const drafts = this.store.listDraftsByPr(pr.id);
        return {
          ...pr,
          localState: local,
          activeDraftCount: drafts.filter((d) => d.enabled).length,
          hasNewCommits: computeDeltaStatus(local, pr.headSha).available,
        };
      });

      sendJson(res, 200, {
        prs: enriched,
        scope,
        watchedRepos: this.config.watchedRepos,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/inbox/watched-repos') {
      const body = WatchedRepoBodySchema.parse(await readJsonBody(req));
      const parsed = parseRepoRef(body.ref);
      if (!parsed) {
        throw new HttpError(400, `Invalid repository reference: ${body.ref}`);
      }
      const existing = this.config.watchedRepos.find(
        (r) => r.toLowerCase() === parsed.slug.toLowerCase(),
      );
      if (!existing) {
        if (this.config.watchedRepos.length >= 50) {
          throw new HttpError(400, 'Maximum of 50 watched repositories reached');
        }
        const nextWatched = [...this.config.watchedRepos, parsed.slug];
        await saveConfig(
          { ...this.config, watchedRepos: nextWatched },
          this.configHomeDir,
        );
        this.config.watchedRepos = nextWatched;
      }
      sendJson(res, 200, {
        added: existing ?? parsed.slug,
        watchedRepos: this.config.watchedRepos,
      });
      return;
    }

    const watchedRepoMatch = /^\/api\/inbox\/watched-repos\/([^/]+)\/([^/]+)$/.exec(
      pathname,
    );
    if (
      method === 'DELETE' &&
      watchedRepoMatch?.[1] &&
      watchedRepoMatch[2]
    ) {
      let owner: string;
      let repo: string;
      try {
        owner = assertValidSlug(decodeURIComponent(watchedRepoMatch[1]), 'owner');
        repo = assertValidSlug(decodeURIComponent(watchedRepoMatch[2]), 'repo');
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : String(err),
        );
      }
      const targetLower = `${owner}/${repo}`.toLowerCase();
      const nextWatched = this.config.watchedRepos.filter(
        (r) => r.toLowerCase() !== targetLower,
      );
      await saveConfig(
        { ...this.config, watchedRepos: nextWatched },
        this.configHomeDir,
      );
      this.config.watchedRepos = nextWatched;
      sendJson(res, 200, {
        removed: `${owner}/${repo}`,
        watchedRepos: this.config.watchedRepos,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/inbox/resolve-pr') {
      const body = ResolvePrSchema.parse(await readJsonBody(req));
      const parsed = this.forge.parsePrUrl(body.ref);
      if (!parsed) {
        throw new HttpError(400, `Could not parse PR reference: ${body.ref}`);
      }
      const pr = await this.forge.getPullRequest(
        parsed.owner,
        parsed.repo,
        parsed.number,
      );
      sendJson(res, 200, {
        owner: parsed.owner,
        repo: parsed.repo,
        number: parsed.number,
        pr,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/inbox/batch-review') {
      const body = BatchReviewSchema.parse(await readJsonBody(req));
      const validatedPrs = body.prs.map((item) => {
        try {
          return {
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
      });
      const batchId = crypto.randomUUID();

      void this.runBatchReviews(batchId, validatedPrs, body.harnessId, body.model);
      sendJson(res, 202, {
        started: true,
        batchId,
        count: validatedPrs.length,
      });
      return;
    }

    const prBaseMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)$/.exec(pathname);
    if (method === 'GET' && prBaseMatch?.[1] && prBaseMatch[2] && prBaseMatch[3]) {
      const owner = assertValidSlug(decodeURIComponent(prBaseMatch[1]), 'owner');
      const repo = assertValidSlug(decodeURIComponent(prBaseMatch[2]), 'repo');
      const number = assertValidPrNumber(Number(prBaseMatch[3]));

      const pr = await this.forge.getPullRequest(owner, repo, number);
      const [diff, threads] = await Promise.all([
        this.forge.getPullRequestDiff(owner, repo, number, pr.baseSha, pr.headSha),
        this.forge.listReviewThreads(owner, repo, number),
      ]);

      const localState = this.store.getPrState(pr.id);
      const sessions = this.store.listSessionsByPr(pr.id);
      const messagesBySession: Record<string, ReturnType<ReviewHubStore['listSessionMessages']>> = {};
      for (const sess of sessions.slice(0, 5)) {
        messagesBySession[sess.id] = this.store.listSessionMessages(sess.id);
      }
      const drafts = this.store.listDraftsByPr(pr.id);
      const deltaInfo = computeDeltaStatus(localState, pr.headSha);
      const currentHeadSha = pr.headSha.toLowerCase();
      const resolveSourceSession = sessions.find(
        (s) =>
          s.headSha.toLowerCase() === currentHeadSha &&
          (s.actionPlan?.resolve_thread_ids?.length ?? 0) > 0,
      );
      const suggestedResolveThreadIds =
        resolveSourceSession?.actionPlan?.resolve_thread_ids ?? [];

      sendJson(res, 200, {
        pr,
        diff,
        threads,
        localState,
        sessions,
        messagesBySession,
        drafts,
        deltaInfo,
        suggestedResolveThreadIds,
      });
      return;
    }

    const prActionMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/(star|review|chat|crosscheck|verify-fixes|drafts|pending-review|publish-review)$/.exec(
      pathname,
    );
    if (
      method === 'POST' &&
      prActionMatch?.[1] &&
      prActionMatch[2] &&
      prActionMatch[3] &&
      prActionMatch[4]
    ) {
      const owner = assertValidSlug(decodeURIComponent(prActionMatch[1]), 'owner');
      const repo = assertValidSlug(decodeURIComponent(prActionMatch[2]), 'repo');
      const number = assertValidPrNumber(Number(prActionMatch[3]));
      const action = prActionMatch[4];
      const prId = makePrId(owner, repo, number);

      if (action === 'star') {
        const body = StarPrSchema.parse(await readJsonBody(req));
        const localState = this.store.setStarred(prId, body.starred);
        sendJson(res, 200, { localState });
        return;
      }

      if (action === 'review') {
        const body = TriggerReviewSchema.parse(await readJsonBody(req));
        const jobId = crypto.randomUUID();
        const controller = new AbortController();
        this.activeJobs.set(jobId, { controller, prId });

        void this.runBackgroundReview(jobId, {
          owner,
          repo,
          number,
          harnessId: body.harnessId,
          model: body.model,
          signal: controller.signal,
        });

        sendJson(res, 202, { started: true, jobId, prId });
        return;
      }

      if (action === 'chat') {
        const body = ChatPrSchema.parse(await readJsonBody(req));
        const jobId = crypto.randomUUID();
        const controller = new AbortController();
        this.activeJobs.set(jobId, { controller, prId });

        void this.runBackgroundChat(jobId, {
          owner,
          repo,
          number,
          question: body.question,
          harnessId: body.harnessId,
          model: body.model,
          signal: controller.signal,
        });

        sendJson(res, 202, { started: true, jobId, prId });
        return;
      }

      if (action === 'crosscheck') {
        const body = CrossCheckSchema.parse(await readJsonBody(req));
        const jobId = crypto.randomUUID();
        const controller = new AbortController();
        this.activeJobs.set(jobId, { controller, prId });

        void this.runBackgroundCrossCheck(jobId, {
          owner,
          repo,
          number,
          harnessIds: body.harnessIds,
          model: body.model,
          models: body.models,
          signal: controller.signal,
        });

        sendJson(res, 202, {
          started: true,
          jobId,
          prId,
          harnessIds: body.harnessIds,
        });
        return;
      }

      if (action === 'verify-fixes') {
        const body = VerifyFixesSchema.parse(await readJsonBody(req));
        const localState = this.store.getPrState(prId);
        const fromSha = body.baseSha ?? localState?.lastReviewedSha ?? null;
        if (!fromSha) {
          throw new HttpError(
            400,
            `No last_reviewed_sha recorded for ${prId}. Run an initial review first or provide baseSha.`,
          );
        }
        const pr = await this.forge.getPullRequest(owner, repo, number);
        if (fromSha.toLowerCase() === pr.headSha.toLowerCase()) {
          throw new HttpError(
            400,
            `PR ${prId} has no new commits since ${fromSha.slice(0, 7)}.`,
          );
        }

        const jobId = crypto.randomUUID();
        const controller = new AbortController();
        this.activeJobs.set(jobId, { controller, prId });

        void this.runBackgroundVerifyFixes(jobId, {
          owner,
          repo,
          number,
          baseSha: fromSha,
          harnessId: body.harnessId,
          model: body.model,
          signal: controller.signal,
        });

        sendJson(res, 202, {
          started: true,
          jobId,
          prId,
          fromSha,
          headSha: pr.headSha,
        });
        return;
      }

      if (action === 'drafts') {
        const body = CreateDraftBodySchema.parse(await readJsonBody(req));
        const draft = this.store.createDraft({
          prId,
          file: body.file,
          line: body.line,
          side: body.side,
          severity: body.severity,
          body: body.body,
          source: 'human',
        });
        sendJson(res, 201, { draft });
        return;
      }

      if (action === 'pending-review') {
        const body = PendingReviewBodySchema.parse(await readJsonBody(req));
        const pr = await this.forge.getPullRequest(owner, repo, number);
        const diff = await this.forge.getPullRequestDiff(
          owner,
          repo,
          number,
          pr.baseSha,
          pr.headSha,
        );
        const selected = this.selectEnabledDrafts(prId, body.draftIds);
        const threads: DraftThreadInput[] = selected.map((d) => ({
          path: d.file,
          line: d.line,
          side: d.side,
          body: d.body,
        }));

        const result = await this.forge.savePendingReview({
          owner,
          repo,
          number,
          commitOid: pr.headSha,
          body: body.body,
          threads,
          diffFiles: diff.files,
        });

        sendJson(res, 200, { result });
        return;
      }

      if (action === 'publish-review') {
        const body = PublishReviewRequestSchema.parse(await readJsonBody(req));
        if (body.action === 'PENDING') {
          throw new HttpError(400, 'Use /pending-review endpoint for PENDING action');
        }
        const pr = await this.forge.getPullRequest(owner, repo, number);
        const diff = await this.forge.getPullRequestDiff(
          owner,
          repo,
          number,
          pr.baseSha,
          pr.headSha,
        );
        const selected = this.selectEnabledDrafts(prId, body.draftIds);
        const threads: DraftThreadInput[] = selected.map((d) => ({
          path: d.file,
          line: d.line,
          side: d.side,
          body: d.body,
        }));

        const result = await this.forge.publishReview({
          owner,
          repo,
          number,
          action: body.action,
          commitOid: pr.headSha,
          body: body.body,
          threads,
          resolveThreadIds: body.resolveThreadIds,
          diffFiles: diff.files,
        });

        this.store.markDraftsPublishedAndRecordPrecision(
          prId,
          selected.map((d) => d.id),
        );
        this.store.upsertPrState(prId, {
          lastReviewedSha: pr.headSha,
          lastReviewedAt: new Date().toISOString(),
        });

        sendJson(res, 200, {
          result,
          drafts: this.store.listDraftsByPr(prId),
        });
        return;
      }
    }

    const draftMatch = /^\/api\/drafts\/([^/]+)$/.exec(pathname);
    if (draftMatch?.[1]) {
      const draftId = decodeURIComponent(draftMatch[1]);
      if (method === 'PATCH') {
        const patch = UpdateDraftBodySchema.parse(await readJsonBody(req));
        const updated = this.store.updateDraft(draftId, patch);
        if (!updated) {
          throw new HttpError(404, `Draft '${draftId}' not found`);
        }
        sendJson(res, 200, { draft: updated });
        return;
      }
      if (method === 'DELETE') {
        const deleted = this.store.deleteDraft(draftId);
        if (!deleted) {
          throw new HttpError(404, `Draft '${draftId}' not found`);
        }
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    const followUpMatch = /^\/api\/sessions\/([^/]+)\/followup$/.exec(pathname);
    if (method === 'POST' && followUpMatch?.[1]) {
      const sessionId = decodeURIComponent(followUpMatch[1]);
      const session = this.store.getSession(sessionId);
      if (!session) {
        throw new HttpError(404, `Session '${sessionId}' not found`);
      }
      const body = FollowUpSchema.parse(await readJsonBody(req));
      const jobId = crypto.randomUUID();
      const controller = new AbortController();
      this.activeJobs.set(jobId, {
        controller,
        sessionId,
        prId: session.prId,
      });

      void this.runBackgroundFollowUp(jobId, {
        sessionId,
        question: body.question,
        model: body.model,
        signal: controller.signal,
      });

      sendJson(res, 202, { started: true, jobId, sessionId });
      return;
    }

    const cancelSessionMatch = /^\/api\/sessions\/([^/]+)\/cancel$/.exec(pathname);
    if (method === 'POST' && cancelSessionMatch?.[1]) {
      const sessionId = decodeURIComponent(cancelSessionMatch[1]);
      let cancelled = false;
      for (const job of this.activeJobs.values()) {
        if (job.sessionId === sessionId) {
          job.controller.abort();
          cancelled = true;
        }
      }
      sendJson(res, 200, { cancelled });
      return;
    }

    const cancelJobMatch = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
    if (method === 'POST' && cancelJobMatch?.[1]) {
      const jobId = decodeURIComponent(cancelJobMatch[1]);
      const job = this.activeJobs.get(jobId);
      if (job) {
        job.controller.abort();
        sendJson(res, 200, { cancelled: true });
      } else {
        sendJson(res, 200, { cancelled: false });
      }
      return;
    }

    throw new HttpError(404, `Unknown API route: ${method} ${pathname}`);
  }

  private selectEnabledDrafts(
    prId: string,
    draftIds?: string[],
  ): ReturnType<ReviewHubStore['listDraftsByPr']> {
    const allEnabled = this.store
      .listDraftsByPr(prId)
      .filter((d) => d.enabled);
    if (!draftIds) {
      return allEnabled;
    }
    const allowed = new Set(draftIds);
    return allEnabled.filter((d) => allowed.has(d.id));
  }

  private async runBackgroundReview(
    jobId: string,
    opts: {
      owner: string;
      repo: string;
      number: number;
      harnessId?: string;
      model?: string;
      signal: AbortSignal;
    },
  ): Promise<boolean> {
    const prId = makePrId(opts.owner, opts.repo, opts.number);
    try {
      await this.runner.reviewPullRequest({
        owner: opts.owner,
        repo: opts.repo,
        number: opts.number,
        harnessId: opts.harnessId,
        model: opts.model,
        signal: opts.signal,
        onEvent: (ev) => {
          if (ev.type === 'session_started') {
            const job = this.activeJobs.get(jobId);
            if (job) {
              job.sessionId = ev.sessionId;
            }
          }
          this.broadcast(ev);
        },
      });
      return true;
    } catch (err) {
      this.broadcast({
        type: 'job_failed',
        jobId,
        prId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runBackgroundChat(
    jobId: string,
    opts: {
      owner: string;
      repo: string;
      number: number;
      question: string;
      harnessId?: string;
      model?: string;
      signal: AbortSignal;
    },
  ): Promise<boolean> {
    const prId = makePrId(opts.owner, opts.repo, opts.number);
    try {
      await this.runner.chatPullRequest({
        owner: opts.owner,
        repo: opts.repo,
        number: opts.number,
        question: opts.question,
        harnessId: opts.harnessId,
        model: opts.model,
        signal: opts.signal,
        onEvent: (ev) => {
          if (ev.type === 'session_started') {
            const job = this.activeJobs.get(jobId);
            if (job) {
              job.sessionId = ev.sessionId;
            }
          }
          this.broadcast(ev);
        },
      });
      return true;
    } catch (err) {
      this.broadcast({
        type: 'job_failed',
        jobId,
        prId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runBackgroundVerifyFixes(
    jobId: string,
    opts: {
      owner: string;
      repo: string;
      number: number;
      baseSha?: string;
      harnessId?: string;
      model?: string;
      signal: AbortSignal;
    },
  ): Promise<boolean> {
    const prId = makePrId(opts.owner, opts.repo, opts.number);
    try {
      await this.deltaVerifier.verifyFixes({
        owner: opts.owner,
        repo: opts.repo,
        number: opts.number,
        baseSha: opts.baseSha,
        harnessId: opts.harnessId,
        model: opts.model,
        signal: opts.signal,
        onEvent: (ev) => {
          if (ev.type === 'session_started') {
            const job = this.activeJobs.get(jobId);
            if (job) {
              job.sessionId = ev.sessionId;
            }
          }
          this.broadcast(ev);
        },
      });
      return true;
    } catch (err) {
      this.broadcast({
        type: 'job_failed',
        jobId,
        prId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runBackgroundCrossCheck(
    jobId: string,
    opts: {
      owner: string;
      repo: string;
      number: number;
      harnessIds: string[];
      model?: string;
      models?: Record<string, string>;
      signal: AbortSignal;
    },
  ): Promise<boolean> {
    const prId = makePrId(opts.owner, opts.repo, opts.number);
    try {
      await this.runner.crossCheckPullRequest({
        owner: opts.owner,
        repo: opts.repo,
        number: opts.number,
        harnessIds: opts.harnessIds,
        model: opts.model,
        models: opts.models,
        signal: opts.signal,
        onEvent: (ev) => {
          this.broadcast(ev);
        },
      });
      return true;
    } catch (err) {
      this.broadcast({
        type: 'job_failed',
        jobId,
        prId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runBackgroundFollowUp(
    jobId: string,
    opts: {
      sessionId: string;
      question: string;
      model?: string;
      signal: AbortSignal;
    },
  ): Promise<void> {
    try {
      await this.runner.sendFollowUp({
        sessionId: opts.sessionId,
        question: opts.question,
        model: opts.model,
        signal: opts.signal,
        onEvent: (ev) => {
          this.broadcast(ev);
        },
      });
    } catch (err) {
      this.broadcast({
        type: 'session_error',
        sessionId: opts.sessionId,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runBatchReviews(
    batchId: string,
    prs: Array<{ owner: string; repo: string; number: number }>,
    harnessId?: string,
    model?: string,
  ): Promise<void> {
    const concurrency = 2;
    let index = 0;

    const worker = async (): Promise<void> => {
      while (index < prs.length) {
        const item = prs[index++];
        if (!item) break;
        const jobId = `${batchId}:${item.owner}/${item.repo}#${item.number}`;
        const controller = new AbortController();
        const prId = makePrId(item.owner, item.repo, item.number);
        this.activeJobs.set(jobId, { controller, prId });

        this.broadcast({
          type: 'batch_progress',
          batchId,
          prId,
          status: 'started',
        });

        const ok = await this.runBackgroundReview(jobId, {
          owner: item.owner,
          repo: item.repo,
          number: item.number,
          harnessId,
          model,
          signal: controller.signal,
        });
        this.broadcast({
          type: 'batch_progress',
          batchId,
          prId,
          status: ok ? 'completed' : 'failed',
        });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, prs.length) }, () => worker()),
    );
  }

  private async serveStatic(
    pathname: string,
    headOnly: boolean,
    res: ServerResponse,
  ): Promise<void> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'Invalid URL encoding');
    }
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const candidate = path.resolve(this.staticDir, relative);
    const rootWithSep = this.staticDir.endsWith(path.sep)
      ? this.staticDir
      : `${this.staticDir}${path.sep}`;

    if (candidate !== this.staticDir && !candidate.startsWith(rootWithSep)) {
      throw new HttpError(403, 'Forbidden path');
    }

    let filePath = candidate;
    let stat: Awaited<ReturnType<typeof fs.stat>> | null = null;
    try {
      stat = await fs.stat(filePath);
    } catch {
      stat = null;
    }

    // SPA fallback to index.html for non-asset routes
    if (!stat || !stat.isFile()) {
      const ext = path.extname(relative);
      if (ext && ext !== '.html') {
        throw new HttpError(404, 'Not found');
      }
      filePath = path.join(this.staticDir, 'index.html');
      try {
        stat = await fs.stat(filePath);
      } catch {
        throw new HttpError(
          404,
          'Web UI bundle not built yet. Run `npm run build` first.',
        );
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

    if (path.basename(filePath) === 'index.html') {
      const html = await fs.readFile(filePath, 'utf8');
      const metaTag = `<meta name="review-hub-token" content="${escapeHtmlAttr(this.token)}" />`;
      const injected = html.includes('</head>')
        ? html.replace('</head>', `  ${metaTag}\n  </head>`)
        : `${metaTag}\n${html}`;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(headOnly ? undefined : injected);
      return;
    }

    const buf = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.js' || ext === '.css'
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    });
    res.end(headOnly ? undefined : buf);
  }
}
