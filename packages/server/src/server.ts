import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http, { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePrId, ReviewHubConfig, StreamEvent } from '@review-hub/shared';
import { z } from 'zod';
import { DeltaVerifier } from './core/delta.js';
import { ReviewRunner } from './core/review-runner.js';
import { WorktreeManager } from './core/worktree.js';
import { ForgeProvider } from './forge/provider.js';
import { HarnessRegistry } from './harness/driver.js';
import { LocalGitSource } from './local/git.js';
import { ActiveJob, HttpError, RouteContext, sendJson } from './routes/context.js';
import { handleDraftRoutes } from './routes/drafts.js';
import { handleHealthRoutes } from './routes/health.js';
import { handleInboxRoutes } from './routes/inbox.js';
import { handleLocalRoutes } from './routes/local.js';
import { handlePrRoutes } from './routes/prs.js';
import { handleSessionRoutes } from './routes/sessions.js';
import { handleSkillRoutes } from './routes/skills.js';
import { ReviewHubStore } from './store/db.js';
import { getPackageVersion } from './version.js';

const SERVER_VERSION = getPackageVersion();

const DEFAULT_WORKTREE_GC_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_WORKTREE_GC_MAX_COUNT = 30;
const DEFAULT_WORKTREE_GC_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface ReviewHubServerOptions {
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  configHomeDir?: string;
  userHomeDir?: string;
  port?: number;
  token?: string;
  staticDir?: string;
  devOrigin?: string;
  demoMode?: boolean;
  initialLocalPaths?: string[];
  worktreeGcMaxAgeMs?: number;
  worktreeGcMaxCount?: number;
  worktreeGcIntervalMs?: number;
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

function defaultStaticDir(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const packagedWebDist = path.resolve(thisDir, '../web-dist');
  if (fsSync.existsSync(packagedWebDist)) {
    return packagedWebDist;
  }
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
  private readonly userHomeDir?: string;
  private readonly runner: ReviewRunner;
  private readonly deltaVerifier: DeltaVerifier;
  private readonly localGit: LocalGitSource;
  private readonly initialLocalPaths: string[];
  private readonly localWorkspacePaths = new Map<string, string>();
  private readonly repoSkillCache = new Map<string, { paths: string[]; fetchedAt: number }>();
  private readonly requestedPort: number;
  private readonly token: string;
  private readonly staticDir: string;
  private readonly devOrigin?: string;
  private readonly devOriginHost: string | null;
  private readonly demoMode: boolean;
  private readonly worktreeGcMaxAgeMs: number;
  private readonly worktreeGcMaxCount: number;
  private readonly worktreeGcIntervalMs: number;

  private server: http.Server | null = null;
  private boundPort = 0;
  private readonly sseClients = new Set<ServerResponse>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private gcTimer: NodeJS.Timeout | null = null;
  private readonly activeJobs = new Map<string, ActiveJob>();
  private shutdownController = new AbortController();

  constructor(opts: ReviewHubServerOptions) {
    this.forge = opts.forge;
    this.store = opts.store;
    this.worktrees = opts.worktrees;
    this.harnesses = opts.harnesses;
    this.config = opts.config;
    this.configHomeDir = opts.configHomeDir;
    this.userHomeDir = opts.userHomeDir;
    this.requestedPort = opts.port ?? 4317;
    this.token = opts.token ?? crypto.randomBytes(32).toString('hex');
    this.staticDir = path.resolve(opts.staticDir ?? defaultStaticDir());
    this.devOrigin = opts.devOrigin;
    if (opts.devOrigin) {
      try {
        this.devOriginHost = new URL(opts.devOrigin).host.toLowerCase();
      } catch {
        this.devOriginHost = null;
      }
    } else {
      this.devOriginHost = null;
    }
    this.demoMode = opts.demoMode ?? false;
    this.worktreeGcMaxAgeMs =
      opts.worktreeGcMaxAgeMs ?? DEFAULT_WORKTREE_GC_MAX_AGE_MS;
    this.worktreeGcMaxCount =
      opts.worktreeGcMaxCount ?? DEFAULT_WORKTREE_GC_MAX_COUNT;
    this.worktreeGcIntervalMs =
      opts.worktreeGcIntervalMs ?? DEFAULT_WORKTREE_GC_INTERVAL_MS;
    this.initialLocalPaths = opts.initialLocalPaths ?? [];
    this.localGit = new LocalGitSource({
      homeDir: this.configHomeDir,
      excludeDirPrefixes: [this.worktrees.worktreesDir],
    });
    this.runner = new ReviewRunner({
      forge: this.forge,
      store: this.store,
      worktrees: this.worktrees,
      harnesses: this.harnesses,
      config: this.config,
      userHomeDir: opts.userHomeDir,
      reviewHubHomeDir: this.configHomeDir,
    });
    this.deltaVerifier = new DeltaVerifier({
      forge: this.forge,
      store: this.store,
      worktrees: this.worktrees,
      harnesses: this.harnesses,
      config: this.config,
      userHomeDir: opts.userHomeDir,
      reviewHubHomeDir: this.configHomeDir,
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
    if (this.shutdownController.signal.aborted) {
      this.shutdownController = new AbortController();
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.requestedPort, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
    } catch (err) {
      this.server = null;
      throw err;
    }

    const address = server.address();
    if (!address || typeof address === 'string') {
      this.server = null;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      throw new Error('Failed to resolve bound server address');
    }
    this.server = server;
    this.boundPort = address.port;

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        if (client.writableEnded || client.destroyed) {
          this.sseClients.delete(client);
          continue;
        }
        try {
          client.write(': ping\n\n');
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref();

    if (!this.demoMode && this.worktreeGcIntervalMs > 0) {
      void this.runWorktreeGc();
      this.gcTimer = setInterval(() => {
        void this.runWorktreeGc();
      }, this.worktreeGcIntervalMs);
      this.gcTimer.unref();
    }

    return { port: this.boundPort, url: this.url, token: this.token };
  }

  private async runWorktreeGc(): Promise<void> {
    if (this.demoMode || this.worktreeGcIntervalMs <= 0) {
      return;
    }
    const getActiveWorktreePaths = (): Set<string> => {
      const paths = new Set<string>();
      for (const job of this.activeJobs.values()) {
        const parsed = parsePrId(job.prId);
        if (!parsed) continue;
        paths.add(
          path.resolve(
            this.worktrees.getWorktreePath(
              parsed.owner,
              parsed.repo,
              parsed.number,
            ),
          ),
        );
      }
      return paths;
    };
    const protectedPaths = getActiveWorktreePaths();
    await this.worktrees
      .gcWorktrees({
        maxAgeMs: this.worktreeGcMaxAgeMs,
        maxCount: this.worktreeGcMaxCount,
        protectedPaths,
        isProtectedPath: (wtPath) =>
          getActiveWorktreePaths().has(path.resolve(wtPath)),
      })
      .catch(() => undefined);
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }

    this.shutdownController.abort();
    for (const job of this.activeJobs.values()) {
      job.controller.abort();
    }
    this.activeJobs.clear();

    for (const client of this.sseClients) {
      client.end();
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
      if (client.writableEnded || client.destroyed) {
        this.sseClients.delete(client);
        continue;
      }
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private get routeContext(): RouteContext {
    const ctx: RouteContext & { shutdownSignal?: AbortSignal } = {
      version: SERVER_VERSION,
      demoMode: this.demoMode,
      forge: this.forge,
      store: this.store,
      worktrees: this.worktrees,
      harnesses: this.harnesses,
      config: this.config,
      configHomeDir: this.configHomeDir,
      userHomeDir: this.userHomeDir,
      runner: this.runner,
      deltaVerifier: this.deltaVerifier,
      activeJobs: this.activeJobs,
      localGit: this.localGit,
      initialLocalPaths: this.initialLocalPaths,
      localWorkspacePaths: this.localWorkspacePaths,
      repoSkillCache: this.repoSkillCache,
      shutdownSignal: this.shutdownController.signal,
      broadcast: (event) => this.broadcast(event),
    };
    return ctx;
  }

  private assertHostHeader(req: IncomingMessage): void {
    const rawHost = req.headers.host;
    if (typeof rawHost !== 'string' || !rawHost.trim()) {
      throw new HttpError(403, 'Missing Host header');
    }
    const normalizedHost = rawHost.trim().toLowerCase();
    const allowedHosts = new Set([
      `127.0.0.1:${this.boundPort}`,
      `localhost:${this.boundPort}`,
      `[::1]:${this.boundPort}`,
    ]);
    if (this.boundPort === 80) {
      allowedHosts.add('127.0.0.1');
      allowedHosts.add('localhost');
      allowedHosts.add('[::1]');
    }
    if (this.devOriginHost) {
      allowedHosts.add(this.devOriginHost);
    }
    if (!allowedHosts.has(normalizedHost)) {
      throw new HttpError(403, `Forbidden Host: ${rawHost}`);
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
      this.assertHostHeader(req);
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
      if (res.headersSent || res.writableEnded) {
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, {
          error: err.message,
          ...(err.details ?? {}),
        });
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
      const removeClient = (): void => {
        this.sseClients.delete(res);
      };
      req.on('close', removeClient);
      res.on('close', removeClient);
      res.on('error', removeClient);
      return;
    }

    const ctx = this.routeContext;
    if (await handleHealthRoutes(ctx, method, pathname, urlObj, req, res)) return;
    if (await handleInboxRoutes(ctx, method, pathname, urlObj, req, res)) return;
    if (await handleLocalRoutes(ctx, method, pathname, urlObj, req, res)) return;
    if (await handleDraftRoutes(ctx, method, pathname, req, res)) return;
    if (await handleSkillRoutes(ctx, method, pathname, urlObj, req, res)) return;
    if (await handlePrRoutes(ctx, method, pathname, req, res)) return;
    if (await handleSessionRoutes(ctx, method, pathname, req, res)) return;

    throw new HttpError(404, `Unknown API route: ${method} ${pathname}`);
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
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'",
      });
      res.end(headOnly ? undefined : injected);
      return;
    }

    const buf = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control':
        ext === '.js' || ext === '.css'
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
    });
    res.end(headOnly ? undefined : buf);
  }
}
