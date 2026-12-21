import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CiCheckLogResponse,
  createDemoDataset,
  DEMO_LOCAL_SKILLS,
  DEMO_MODELS_BY_HARNESS,
  DEMO_REPO_SKILLS_BY_SLUG,
  DemoDataset,
  generateDemoChatReply,
  HarnessInfo,
  HarnessModelOption,
  makePrId,
  parsePrId,
  PrReviewState,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  PublishReviewAction,
  PublishReviewResult,
  ReviewHubConfig,
  ReviewSkillCatalogItem,
  ReviewThread,
} from '@review-hub/shared';
import {
  EnsurePrWorktreeInput,
  EnsurePrWorktreeResult,
  WorktreeManager,
} from '../core/worktree.js';
import {
  ForgeAuthStatus,
  ForgeProvider,
  ListReviewRequestsOptions,
  ParsedPrReference,
  PublishReviewInput,
  SavePendingReviewInput,
} from '../forge/provider.js';
import {
  HarnessDetectResult,
  HarnessDriver,
  HarnessEvent,
  HarnessFollowUpOptions,
  HarnessRegistry,
  HarnessStartSessionOptions,
} from '../harness/driver.js';
import { ReviewHubStore } from '../store/db.js';

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function reviewStateForPublishAction(
  action: Exclude<PublishReviewAction, 'PENDING'>,
): PrReviewState {
  if (action === 'APPROVE') return 'APPROVED';
  if (action === 'REQUEST_CHANGES') return 'CHANGES_REQUESTED';
  return 'COMMENTED';
}

export class DemoForgeProvider implements ForgeProvider {
  readonly name = 'github';
  private readonly dataset: DemoDataset;
  private readonly threadResolved = new Set<string>();

  constructor(dataset: DemoDataset) {
    this.dataset = dataset;
  }

  private findFixture(owner: string, repo: string, number: number) {
    const id = makePrId(owner, repo, number);
    return this.dataset.prs.find((item) => item.pr.id === id) ?? null;
  }

  async checkAuth(): Promise<ForgeAuthStatus> {
    return {
      authenticated: true,
      username: this.dataset.username,
      host: 'github.com (demo)',
    };
  }

  async listReviewRequestsPage(
    opts?: ListReviewRequestsOptions,
  ): Promise<{ prs: PullRequestSummary[]; hasMore: boolean }> {
    const rawLimit = opts?.limit ?? 30;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 30;
    const scope = opts?.scope ?? 'all';
    const watched = new Set(
      (opts?.watchedRepos ?? []).map((r) => r.toLowerCase()),
    );
    const filtered = this.dataset.prs.filter((item) => {
      if (scope === 'my_repos') {
        if (watched.size > 0) {
          return (
            watched.has(`${item.pr.owner}/${item.pr.repo}`.toLowerCase()) ||
            item.pr.owner.toLowerCase() === this.dataset.username.toLowerCase()
          );
        }
        return true;
      }
      if (scope === 'authored') {
        return item.pr.author.login === this.dataset.username;
      }
      if (scope === 'requested') {
        return item.pr.author.login !== this.dataset.username;
      }
      return true;
    });
    const prs = filtered.slice(0, limit).map((item) => {
      const {
        body: _b,
        nodeId: _n,
        mergeable: _m,
        commitsCount: _c,
        linkedIssues: _l,
        ...summary
      } = item.pr;
      return summary;
    });
    return {
      prs,
      hasMore: filtered.length > limit,
    };
  }

  async listReviewRequests(
    opts?: ListReviewRequestsOptions,
  ): Promise<PullRequestSummary[]> {
    const page = await this.listReviewRequestsPage(opts);
    return page.prs;
  }

  async getPullRequest(
    owner: string,
    repo: string,
    number: number,
  ): Promise<PullRequestDetail> {
    const found = this.findFixture(owner, repo, number);
    if (!found) {
      throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
    }
    return found.pr;
  }

  async getPullRequestDiff(
    owner: string,
    repo: string,
    number: number,
  ): Promise<PullRequestDiff> {
    const found = this.findFixture(owner, repo, number);
    if (!found) {
      throw new Error(`Demo diff not found: ${owner}/${repo}#${number}`);
    }
    return found.diff;
  }

  async getCommitRangeDiff(
    owner: string,
    repo: string,
    _baseSha: string,
    headSha: string,
  ): Promise<PullRequestDiff> {
    const found = this.dataset.prs.find(
      (item) =>
        item.pr.owner === owner &&
        item.pr.repo === repo &&
        item.pr.headSha === headSha,
    );
    if (found) {
      return found.diff;
    }
    throw new Error('Demo commit range unavailable');
  }

  async listReviewThreads(
    owner: string,
    repo: string,
    number: number,
  ): Promise<ReviewThread[]> {
    const found = this.findFixture(owner, repo, number);
    if (!found) {
      return [];
    }
    return found.threads.map((t) => ({
      ...t,
      isResolved: t.isResolved || this.threadResolved.has(t.id),
    }));
  }

  async savePendingReview(
    input: SavePendingReviewInput,
  ): Promise<PublishReviewResult> {
    return {
      reviewId: `demo-pending-${crypto.randomUUID().slice(0, 8)}`,
      state: 'PENDING',
      url: `https://github.com/${input.owner}/${input.repo}/pull/${input.number}`,
      publishedCommentCount: input.threads.length,
      resolvedThreadCount: 0,
    };
  }

  async publishReview(input: PublishReviewInput): Promise<PublishReviewResult> {
    const resolveIds = input.resolveThreadIds ?? [];
    for (const tid of resolveIds) {
      this.threadResolved.add(tid);
    }
    const found = this.findFixture(input.owner, input.repo, input.number);
    if (found) {
      found.pr.reviewState = reviewStateForPublishAction(input.action);
      found.pr.updatedAt = new Date().toISOString();
    }
    return {
      reviewId: `demo-review-${crypto.randomUUID().slice(0, 8)}`,
      state: input.action,
      url: `https://github.com/${input.owner}/${input.repo}/pull/${input.number}`,
      publishedCommentCount: input.threads.length,
      resolvedThreadCount: resolveIds.length,
    };
  }

  async resolveReviewThread(threadId: string): Promise<void> {
    this.threadResolved.add(threadId);
  }

  async listRepoSkillPaths(
    owner: string,
    repo: string,
    _ref: string,
  ): Promise<string[]> {
    const key = `${owner}/${repo}`;
    const items = DEMO_REPO_SKILLS_BY_SLUG[key] ?? [];
    return items.map((item) => item.path);
  }

  async getCiCheckLog(
    _owner: string,
    _repo: string,
    checkId: string,
  ): Promise<CiCheckLogResponse> {
    return {
      checkId,
      lines: [
        'RUN  v2.1.8 /workspace/acme/payments-api',
        ' ❯ tests/webhooks/stripe.test.ts (4 tests | 1 failed) 84ms',
        '   × handleStripeWebhook > deduplicates concurrent retries',
        '     AssertionError: expected spy "applyPaymentEvent" to be called 1 time, but got 2',
        '       at tests/webhooks/stripe.test.ts:52:34',
        'ERROR: Process completed with exit code 1.',
      ],
      truncated: true,
      source: 'actions_job_log',
    };
  }

  parsePrUrl(urlOrRef: string): ParsedPrReference | null {
    const trimmed = urlOrRef.trim();
    const prIdParsed = parsePrId(trimmed);
    if (prIdParsed) {
      return {
        owner: prIdParsed.owner,
        repo: prIdParsed.repo,
        number: prIdParsed.number,
      };
    }
    const slugMatch = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/.exec(
      trimmed,
    );
    if (slugMatch?.[1] && slugMatch[2] && slugMatch[3]) {
      return {
        owner: slugMatch[1],
        repo: slugMatch[2],
        number: Number(slugMatch[3]),
      };
    }
    const urlMatch =
      /github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)/.exec(
        urlOrRef.trim(),
      );
    if (urlMatch?.[1] && urlMatch[2] && urlMatch[3]) {
      return {
        owner: urlMatch[1],
        repo: urlMatch[2],
        number: Number(urlMatch[3]),
      };
    }
    return null;
  }
}

async function materializeDemoSkillFile(
  targetPath: string,
  item: ReviewSkillCatalogItem,
): Promise<void> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const description = item.reviewRelevant
    ? `Review pull requests and code changes using the ${item.label} checklist`
    : `General coding tips for ${item.label}`;
  const content = [
    '---',
    `name: ${item.label}`,
    `description: ${description}`,
    '---',
    '',
    `# ${item.label}`,
    '',
    `Demo ${item.source} skill file materialized from \`${item.path}\`.`,
    '',
    ...(item.reviewRelevant
      ? [
          '- Verify edge cases, error handling, and boundary conditions.',
          '- Confirm changes remain minimal, well-scoped, and safe.',
          '- Flag missing tests or regressions in critical paths.',
        ]
      : [
          '- Prefer memoization only when profiling shows unnecessary re-renders.',
          '- Keep component state local and avoid redundant derived effects.',
        ]),
    '',
  ].join('\n');
  await fs.writeFile(targetPath, content, 'utf8');
}

export class DemoWorktreeManager extends WorktreeManager {
  override async ensurePrWorktree(
    input: EnsurePrWorktreeInput,
  ): Promise<EnsurePrWorktreeResult> {
    const wtPath = path.join(
      this.homeDir,
      'worktrees',
      `${input.owner}--${input.repo}`,
      `pr-${input.prNumber}`,
    );
    await fs.mkdir(wtPath, { recursive: true });
    const repoSkills = DEMO_REPO_SKILLS_BY_SLUG[`${input.owner}/${input.repo}`] ?? [];
    for (const item of repoSkills) {
      await materializeDemoSkillFile(path.join(wtPath, item.path), item);
    }
    return {
      worktreePath: wtPath,
      bareRepoPath: path.join(this.homeDir, 'repos', `${input.owner}--${input.repo}.git`),
      headSha: input.headSha,
      reused: true,
      source: 'existing',
    };
  }
}

class DemoHarnessDriver implements HarnessDriver {
  readonly id: string;
  readonly label: string;
  readonly kind: 'acp' | 'claude' | 'codex';
  private readonly info: HarnessInfo;

  constructor(info: HarnessInfo) {
    this.id = info.id;
    this.label = info.label;
    this.kind = info.kind;
    this.info = info;
  }

  async detect(): Promise<HarnessDetectResult> {
    return {
      available: this.info.available,
      authenticated: this.info.authenticated,
      version: this.info.version,
      reason: this.info.reason,
    };
  }

  async listModels(): Promise<HarnessModelOption[]> {
    return (DEMO_MODELS_BY_HARNESS[this.id] ?? []).map((m) => ({ ...m }));
  }

  private isChatPrompt(prompt: string): boolean {
    return (
      prompt.includes('Reviewer follow-up question:') ||
      prompt.includes('## Reviewer Question') ||
      prompt.includes('User question:') ||
      prompt.includes('### #') ||
      prompt.includes('direct question')
    );
  }

  private buildFullReviewOutput(): string {
    const draftComments =
      this.id === 'agy'
        ? [
            {
              file: 'src/webhooks/stripe.ts',
              line: 39,
              side: 'RIGHT',
              severity: 'blocking',
              message:
                'redis.set without nx: true unconditionally overwrites the lock and lets both concurrent webhook retries proceed.',
            },
            {
              file: 'src/payments/ledger.ts',
              line: 47,
              side: 'RIGHT',
              severity: 'nit',
              message:
                'nit: Handle Postgres unique violation (23505) on ledger_entries.event_id for defense-in-depth if Redis fails over.',
            },
          ]
        : [
            {
              file: 'src/webhooks/stripe.ts',
              line: 39,
              side: 'RIGHT',
              severity: 'blocking',
              message:
                'Pass nx: true to deps.redis.set(lockKey, "1", { ex: 60, nx: true }) so only one concurrent retry acquires the lock.',
            },
            {
              file: 'src/webhooks/stripe.ts',
              line: 44,
              side: 'RIGHT',
              severity: 'blocking',
              message:
                'Wrap applyPaymentEvent, markProcessed, and redis.del(lockKey) in try/finally so a DB error never pins the event returning 409 for 60s.',
            },
          ];

    const plan = {
      verdict: 'Needs Work',
      risk: 'High',
      summary:
        'Good transactional ledger update, but the Redis lock omits nx: true (race condition) and lacks try/finally cleanup on failure.',
      draft_comments: draftComments,
      resolve_thread_ids: ['PRRT_demo_sig_secret'],
    };

    return [
      '## Walkthrough',
      '',
      `Inspected the PR diff in a read-only detached worktree using **${this.label}**.`,
      '',
      '- **Verified fixed:** `verifySignature` now receives `deps.webhookSecret` explicitly.',
      '- **Blocking:** `deps.redis.set` omits `nx: true`, allowing racing webhook deliveries to both execute.',
      '',
      '```json:review_action_plan',
      JSON.stringify(plan, null, 2),
      '```',
    ].join('\n');
  }

  private async *simulateStream(
    prompt: string,
    sessionId: string,
    signal?: AbortSignal,
  ): AsyncIterable<HarnessEvent> {
    if (signal?.aborted) {
      yield { type: 'error', error: 'Review session aborted before start' };
      return;
    }
    yield { type: 'session_id', sessionId };
    yield {
      type: 'tool_call',
      toolName: 'read_file',
      inputSummary: 'src/webhooks/stripe.ts:1-60',
    };
    yield {
      type: 'permission_request',
      toolName: 'read_file',
      granted: true,
      reason: "Allowed read-only 'read' tool",
    };
    await delay(25, signal);
    if (signal?.aborted) {
      yield { type: 'error', error: 'Review session aborted by caller' };
      return;
    }

    const isChat = this.isChatPrompt(prompt);
    const fullText = isChat
      ? generateDemoChatReply(prompt)
      : this.buildFullReviewOutput();

    const chunks = fullText.match(/[\s\S]{1,48}/g) ?? [fullText];
    for (const chunk of chunks) {
      if (signal?.aborted) {
        yield { type: 'error', error: 'Review session aborted by caller' };
        return;
      }
      yield { type: 'text_delta', delta: chunk };
      await delay(10, signal);
    }

    if (signal?.aborted) {
      yield { type: 'error', error: 'Review session aborted by caller' };
      return;
    }
    yield { type: 'done', fullText, stopReason: 'end_turn' };
  }

  startSession(opts: HarnessStartSessionOptions): AsyncIterable<HarnessEvent> {
    return this.simulateStream(
      opts.prompt,
      `demo-${this.id}-${crypto.randomUUID().slice(0, 8)}`,
      opts.signal,
    );
  }

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent> {
    return this.simulateStream(opts.prompt, opts.sessionId, opts.signal);
  }
}

export function createDemoHarnessRegistry(dataset: DemoDataset): HarnessRegistry {
  const registry = new HarnessRegistry();
  for (const h of dataset.harnesses) {
    registry.register(new DemoHarnessDriver(h));
  }
  return registry;
}

export async function createDemoRuntime(): Promise<{
  homeDir: string;
  userHomeDir: string;
  forge: DemoForgeProvider;
  store: ReviewHubStore;
  worktrees: DemoWorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  dataset: DemoDataset;
  cleanup: () => Promise<void>;
}> {
  const dataset = createDemoDataset();
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-demo-'));
  const configHomeDir = path.join(tempRoot, '.review-hub');
  await fs.mkdir(configHomeDir, { recursive: true });
  for (const item of DEMO_LOCAL_SKILLS) {
    const relPath = item.path.replace(/^~\//, '');
    await materializeDemoSkillFile(path.join(tempRoot, relPath), item);
  }
  const store = new ReviewHubStore(path.join(configHomeDir, 'demo.db'));
  const forge = new DemoForgeProvider(dataset);
  const worktrees = new DemoWorktreeManager({ homeDir: configHomeDir });
  const harnesses = createDemoHarnessRegistry(dataset);

  // Seed SQLite with realistic demo data in a single transaction to avoid
  // ~150 sequential fsyncs under slow disks / parallel CI runners.
  store.runInTransaction(() => {
    for (const item of dataset.prs) {
      if (item.localState) {
        store.upsertPrState(item.pr.id, {
          starred: item.localState.starred,
          lastReviewedSha: item.localState.lastReviewedSha,
          lastReviewedAt: item.localState.lastReviewedAt,
          latestVerdict: item.localState.latestVerdict,
          latestRisk: item.localState.latestRisk,
          latestSummary: item.localState.latestSummary,
        });
      }

      for (const s of item.sessions) {
        store.createSession({
          id: s.id,
          prId: s.prId,
          headSha: s.headSha,
          harnessId: s.harnessId,
          externalSessionId: s.externalSessionId,
          mode: s.mode,
          status: s.status,
        });
        store.updateSession(s.id, {
          status: s.status,
          verdict: s.verdict,
          risk: s.risk,
          summary: s.summary,
          walkthroughMarkdown: s.walkthroughMarkdown,
          actionPlan: s.actionPlan,
          toolTrace: s.toolTrace ?? [],
          contextSources: s.contextSources ?? [],
        });
        const msgs = item.messagesBySession[s.id] ?? [];
        for (const m of msgs) {
          store.appendSessionMessage(s.id, m.role, m.content);
        }
      }

      for (const d of item.drafts) {
        store.createDraft({
          id: d.id,
          prId: d.prId,
          sessionId: d.sessionId,
          file: d.file,
          line: d.line,
          side: d.side,
          severity: d.severity,
          ...(typeof d.confidence === 'number'
            ? { confidence: d.confidence }
            : {}),
          body: d.body,
          originalBody: d.originalBody,
          isNit: d.isNit,
          enabled: d.enabled,
          source: d.source,
          harnessIds: d.harnessIds,
          ...(d.harnessMessages ? { harnessMessages: d.harnessMessages } : {}),
          status: d.status,
        });
      }
    }

    // Seed local precision events
    for (const stat of dataset.precisionStats) {
      const outcomes: Array<['kept_verbatim' | 'edited' | 'dropped', number]> = [
        ['kept_verbatim', stat.keptVerbatim],
        ['edited', stat.edited],
        ['dropped', stat.dropped],
      ];
      for (const [outcome, count] of outcomes) {
        for (let i = 0; i < count; i++) {
          store.recordPrecisionEvent({
            prId: 'github:acme/payments-api#142',
            draftId: null,
            harnessId: stat.harnessId,
            outcome,
          });
        }
      }
    }
  });

  return {
    homeDir: configHomeDir,
    userHomeDir: tempRoot,
    forge,
    store,
    worktrees,
    harnesses,
    // Demo mode uses an isolated temp userHomeDir containing only materialized demo skills.
    config: { ...dataset.config, discoverLocalContext: true },
    dataset,
    cleanup: async () => {
      store.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}
