import { appendFollowUpToWalkthrough } from './report-utils.js';
import type {
  CrossCheckResult,
  DraftComment,
  HarnessInfo,
  HarnessModelOption,
  HarnessPrecisionStats,
  PrLocalState,
  PullRequestDetail,
  PullRequestDiff,
  ReviewActionPlan,
  ReviewHubConfig,
  ReviewSession,
  ReviewSkillCatalogItem,
  ReviewThread,
  SessionMessage,
} from './types.js';

export interface DemoPrFixture {
  pr: PullRequestDetail;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  localState: PrLocalState | null;
  sessions: ReviewSession[];
  messagesBySession: Record<string, SessionMessage[]>;
  drafts: DraftComment[];
  crossCheckResult?: CrossCheckResult | null;
  suggestedResolveThreadIds?: string[];
}

export interface DemoDataset {
  username: string;
  config: ReviewHubConfig;
  harnesses: HarnessInfo[];
  precisionStats: HarnessPrecisionStats[];
  prs: DemoPrFixture[];
}

export const DEMO_MODELS_BY_HARNESS: Record<string, HarnessModelOption[]> = {
  agy: [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
  ],
  claude: [
    { id: 'sonnet', label: 'Claude Sonnet (latest)' },
    { id: 'opus', label: 'Claude Opus (latest)' },
    { id: 'haiku', label: 'Claude Haiku (latest)' },
  ],
  codex: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
  ],
};

export const DEMO_LOCAL_SKILLS: ReviewSkillCatalogItem[] = [
  {
    id: 'local:~/.review-hub/REVIEW.md',
    source: 'local',
    path: '~/.review-hub/REVIEW.md',
    label: 'REVIEW',
    description: 'Global Review Hub rubric override with custom confidence & tone guidelines.',
    origin: '~/.review-hub',
    reviewRelevant: true,
  },
  {
    id: 'local:~/.claude/skills/security-code-review/SKILL.md',
    source: 'local',
    path: '~/.claude/skills/security-code-review/SKILL.md',
    label: 'security-code-review',
    description: 'Audit auth boundaries, injection surfaces, crypto misuse, and secret handling.',
    origin: '~/.claude/skills',
    reviewRelevant: true,
  },
  {
    id: 'local:~/.agents/skills/react-perf/SKILL.md',
    source: 'local',
    path: '~/.agents/skills/react-perf/SKILL.md',
    label: 'react-perf',
    description: 'React rendering, memoization, and bundle-size review checklist.',
    origin: '~/.agents/skills',
    reviewRelevant: false,
  },
];

export const DEMO_REPO_SKILLS_BY_SLUG: Record<string, ReviewSkillCatalogItem[]> = {
  'acme/payments-api': [
    {
      id: 'repo:.claude/skills/payments-review/SKILL.md',
      source: 'repo',
      path: '.claude/skills/payments-review/SKILL.md',
      label: 'payments-review',
      description: 'Verify webhook signature checks, idempotency locks, and ledger transactions.',
      origin: '.claude/skills',
      reviewRelevant: true,
    },
    {
      id: 'repo:REVIEW.md',
      source: 'repo',
      path: 'REVIEW.md',
      label: 'REVIEW',
      description: 'Payments API pull request review checklist and severity rubric.',
      origin: 'repo',
      reviewRelevant: true,
    },
  ],
  'acme/web-checkout': [
    {
      id: 'repo:.agents/skills/frontend-review/SKILL.md',
      source: 'repo',
      path: '.agents/skills/frontend-review/SKILL.md',
      label: 'frontend-review',
      description: 'Check accessibility, currency formatting, and checkout error states.',
      origin: '.agents/skills',
      reviewRelevant: true,
    },
  ],
  'acme/auth-gateway': [
    {
      id: 'repo:.github/review-security.md',
      source: 'repo',
      path: '.github/review-security.md',
      label: 'review-security',
      description: 'JWKS rotation, key grace windows, and token verification invariants.',
      origin: 'repo',
      reviewRelevant: true,
    },
  ],
};

const DEMO_NOW = '2026-12-18T19:42:00.000Z';
const DEMO_EARLIER = '2026-12-18T18:10:00.000Z';
const DEMO_PREV = '2026-12-18T16:05:00.000Z';

const STRIPE_PATCH = `@@ -14,22 +14,34 @@ export interface WebhookEvent {
   type: string;
   payload: Record<string, unknown>;
 }
 
-export async function handleStripeWebhook(req: Request): Promise<Response> {
-  const sig = req.headers.get('stripe-signature');
-  if (!sig) {
-    return new Response('Missing signature', { status: 400 });
+export async function handleStripeWebhook(
+  req: Request,
+  deps: WebhookDeps,
+): Promise<Response> {
+  const sig = req.headers.get('stripe-signature');
+  if (!sig) {
+    return new Response('Missing signature', { status: 400 });
   }
 
   const rawBody = await req.text();
-  const event = verifySignature(rawBody, sig);
+  const event = verifySignature(rawBody, sig, deps.webhookSecret);
   if (!event) {
     return new Response('Invalid signature', { status: 401 });
   }
 
-  const seen = await deps.redis.get(\`evt:\${event.id}\`);
-  if (seen) {
+  const lockKey = \`evt:lock:\${event.id}\`;
+  const existing = await deps.store.findByEventId(event.id);
+  if (existing?.status === 'processed') {
     return new Response('Duplicate ignored', { status: 200 });
   }
 
-  await deps.ledger.applyPaymentEvent(event);
-  await deps.redis.set(\`evt:\${event.id}\`, '1', { ex: 86400 });
+  const acquired = await deps.redis.set(lockKey, '1', { ex: 60 });
+  if (!acquired) {
+    return new Response('Event in flight', { status: 409 });
+  }
+
+  await deps.ledger.applyPaymentEvent(event);
+  await deps.store.markProcessed(event.id);
+  await deps.redis.del(lockKey);
   return new Response('ok', { status: 200 });
 }`;

const LEDGER_PATCH = `@@ -41,10 +41,18 @@ export class PaymentLedger {
   async applyPaymentEvent(event: WebhookEvent): Promise<void> {
     const amountCents = Number(event.payload.amount_cents ?? 0);
     const accountId = String(event.payload.account_id ?? '');
-    await this.db.query(
-      'UPDATE accounts SET balance_cents = balance_cents + $1 WHERE id = $2',
-      [amountCents, accountId],
-    );
+    if (!accountId || amountCents <= 0) {
+      throw new Error(\`Invalid payment payload for \${event.id}\`);
+    }
+    await this.db.transaction(async (tx) => {
+      await tx.query(
+        'INSERT INTO ledger_entries (event_id, account_id, amount_cents) VALUES ($1, $2, $3)',
+        [event.id, accountId, amountCents],
+      );
+      await tx.query(
+        'UPDATE accounts SET balance_cents = balance_cents + $1 WHERE id = $2',
+        [amountCents, accountId],
+      );
+    });
   }
 }`;

const CHECKOUT_PATCH = `@@ -22,9 +22,12 @@ export function formatOrderTotal(
   amountCents: number,
   currency: string,
   locale = 'en-US',
 ): string {
-  const formatter = new Intl.NumberFormat(locale, {
+  const cacheKey = \`\${locale}:\${currency}\`;
+  let formatter = formatterCache.get(cacheKey);
+  if (!formatter) {
+    formatter = new Intl.NumberFormat(locale, {
       style: 'currency',
       currency,
-  });
+    });
+    formatterCache.set(cacheKey, formatter);
+  }
   return formatter.format(amountCents / 100);
 }`;

const JWKS_PATCH = `@@ -64,8 +64,13 @@ export async function verifyJwtWithRotation(
   token: string,
   keyStore: JwksStore,
 ): Promise<JwtPayload> {
   const header = decodeProtectedHeader(token);
-  const key = await keyStore.getActiveKey(header.kid);
+  const key =
+    (await keyStore.getActiveKey(header.kid)) ??
+    (await keyStore.getPreviousKeyWithinGrace(header.kid));
+  if (!key) {
+    throw new UnauthorizedError('Unknown signing key');
+  }
   return verifySignature(token, key);
 }`;

const DRIFT_PATCH = `@@ -8,6 +8,10 @@ export interface DriftOptions {
   env: string;
   strict?: boolean;
+  dryRun?: boolean;
+  summary?: boolean;
 }
 
 export async function runDriftCheck(opts: DriftOptions): Promise<number> {
+  if (opts.dryRun) {
+    console.log(\`[dry-run] Would inspect stack \${opts.env}\`);
+    return 0;
+  }`;

export function createDemoDataset(): DemoDataset {
  const pr1Id = 'github:acme/payments-api#142';
  const pr2Id = 'github:acme/web-checkout#88';
  const pr3Id = 'github:acme/auth-gateway#319';
  const pr4Id = 'github:acme/infra-cli#54';

  const pr1ActionPlan: ReviewActionPlan = {
    verdict: 'Needs Work',
    risk: 'High',
    summary:
      'Strong move wrapping ledger writes in a DB transaction, but the Redis lock call omits NX (so concurrent retries still double-apply) and fails to release the lock when applyPaymentEvent throws.',
    draft_comments: [
      {
        file: 'src/webhooks/stripe.ts',
        line: 39,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 96,
        message:
          'Pass nx: true to deps.redis.set(lockKey, "1", { ex: 60, nx: true }). Without NX, two concurrent webhook retries both overwrite the key, receive truthy "OK", and bypass the idempotency lock.',
      },
      {
        file: 'src/webhooks/stripe.ts',
        line: 44,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 92,
        message:
          'Wrap applyPaymentEvent, markProcessed, and redis.del(lockKey) in a try/finally block so a transient DB error does not leave the event stuck returning 409 for 60 seconds.',
      },
      {
        file: 'src/payments/ledger.ts',
        line: 47,
        side: 'RIGHT',
        severity: 'nit',
        confidence: 86,
        message:
          'nit: Consider adding a unique constraint check or catching 23505 (unique_violation) on ledger_entries.event_id so Postgres enforces idempotency even if Redis restarts.',
      },
    ],
    resolve_thread_ids: ['PRRT_demo_sig_secret'],
  };

  const pr1InitialWalkthrough = [
    '## Walkthrough',
    '',
    'This PR hardens Stripe webhook retry handling by moving `verifySignature` to use an injected `webhookSecret`, replacing the check-then-set Redis key with an event lock, and wrapping the `PaymentLedger` balance update in a SQL transaction alongside a `ledger_entries` insert.',
    '',
    '## Architecture & Flow',
    '',
    '```mermaid',
    'flowchart LR',
    '  subgraph Before["Before"]',
    '    direction TB',
    '    B1["Webhook arrives"] --> B2["redis.get(evt:id)"]',
    '    B2 -->|"miss"| B3["applyPaymentEvent"]',
    '    B3 --> B4["redis.set(evt:id)"]',
    '  end',
    '  subgraph After["After"]',
    '    direction TB',
    '    A1["Webhook arrives"] --> A2["store.findByEventId"]',
    '    A2 -->|"not processed"| A3["redis.set(lockKey, 1, ex:60)"]',
    '    A3 -->|"truthy (missing NX)"| A4["applyPaymentEvent + markProcessed"]',
    '    A4 --> A5["redis.del(lockKey)"]',
    '  end',
    '  Before ~~~ After',
    '  style Before stroke:#ef4444,stroke-dasharray:4 4,fill:transparent',
    '  style After stroke:#10b981,stroke-dasharray:4 4,fill:transparent',
    '```',
    '',
    '## Before vs. After Behavior',
    '',
    '| Scenario | Before | After | Compatibility |',
    '| --- | --- | --- | --- |',
    '| Signature verification | Global secret lookup | Injected `deps.webhookSecret` | Signature changed (caller update required) |',
    '| Concurrent retry | Race between `get` and `set` | Lock key without `nx: true` still races | Needs `nx: true` fix |',
    '| DB error mid-flight | Event not marked seen | Lock leaked for 60s (`409` retries) | Needs `try/finally` release |',
    '',
    '### Delta Update (`a1b2c3d..f8e7d6c`)',
    '- Previous thread on passing `deps.webhookSecret` to `verifySignature` is **verified fixed**.',
    '- Two blocking concurrency issues remain on the new Redis lock path in `src/webhooks/stripe.ts`.',
    '',
    '## Risk Assessment',
    '- **High** — Under concurrent Stripe webhook delivery, missing `nx: true` allows both requests through simultaneously, and an unhandled error leaks the lock key for 60s.',
  ].join('\n');

  const pr1FollowUp1Q =
    'If Redis drops right after `applyPaymentEvent`, could a retry double-charge?';
  const pr1FollowUp1A =
    'Yes — unless `ledger_entries.event_id` has a **UNIQUE** constraint. Because `markProcessed(event.id)` runs outside the ledger transaction, a crash between commit and `markProcessed` would allow a retry to re-run `UPDATE accounts`. Move `markProcessed` into the same DB transaction or add `ON CONFLICT (event_id) DO NOTHING`.';
  const pr1FollowUp2Q =
    'Should `redis.del(lockKey)` be wrapped in `finally` if `applyPaymentEvent` throws?';
  const pr1FollowUp2A =
    'Yes — wrap lines 98–99 in `try { ... } finally { await deps.redis.del(lockKey); }` so a transient DB timeout releases the lock immediately instead of pinning retries on `409` for 60 seconds.';
  const pr1FollowUp3Q =
    'What single regression test best guards against the missing NX lock bug?';
  const pr1FollowUp3A =
    'Fire two concurrent `Promise.all([handleStripeWebhook(reqA, deps), handleStripeWebhook(reqB, deps)])` calls with the same `event.id` and assert one returns `200`, the other `409`, and `applyPaymentEvent` runs exactly once.';

  const pr1Session: ReviewSession = {
    id: 'demo-sess-142-main',
    prId: pr1Id,
    headSha: 'f8e7d6c5b4a39281706f5e4d3c2b1a0987654321',
    harnessId: 'codex',
    externalSessionId: 'demo-thread-142',
    mode: 'full',
    status: 'completed',
    verdict: pr1ActionPlan.verdict,
    risk: pr1ActionPlan.risk,
    summary: pr1ActionPlan.summary,
    walkthroughMarkdown: appendFollowUpToWalkthrough(
      appendFollowUpToWalkthrough(
        appendFollowUpToWalkthrough(
          pr1InitialWalkthrough,
          pr1FollowUp1Q,
          pr1FollowUp1A,
        ),
        pr1FollowUp2Q,
        pr1FollowUp2A,
      ),
      pr1FollowUp3Q,
      pr1FollowUp3A,
    ),
    actionPlan: pr1ActionPlan,
    toolTrace: [
      { kind: 'tool', toolName: 'read_file', detail: 'src/webhooks/stripe.ts:1-60' },
      { kind: 'tool', toolName: 'read_file', detail: 'src/payments/ledger.ts:1-85' },
      { kind: 'perm', toolName: 'read_file', detail: "Allowed read-only 'read' tool", granted: true },
      { kind: 'tool', toolName: 'grep_search', detail: '"applyPaymentEvent" in src/' },
      { kind: 'perm', toolName: 'write_file', detail: "Denied non-read-only ACP tool kind 'write'", granted: false },
    ],
    contextSources: [
      { path: 'AGENTS.md', source: 'repo', kind: 'agent-md' },
      {
        path: '.cursor/rules/payments.mdc',
        source: 'repo',
        kind: 'rule',
        reason: 'matched changed files',
      },
      {
        path: '~/.agents/skills/pr-review/SKILL.md',
        source: 'user',
        kind: 'skill',
        label: 'pr-review',
        reason: 'user review skill',
      },
    ],
    createdAt: DEMO_EARLIER,
    updatedAt: DEMO_NOW,
  };

  const pr1Drafts: DraftComment[] = [
    {
      id: 'demo-draft-1',
      prId: pr1Id,
      sessionId: pr1Session.id,
      file: 'src/webhooks/stripe.ts',
      line: 39,
      side: 'RIGHT',
      severity: 'blocking',
      confidence: 96,
      body: 'Pass nx: true to deps.redis.set(lockKey, "1", { ex: 60, nx: true }). Without NX, two concurrent webhook retries both overwrite the key, receive truthy "OK", and bypass the idempotency lock.',
      originalBody:
        'Pass nx: true to deps.redis.set(lockKey, "1", { ex: 60, nx: true }). Without NX, two concurrent webhook retries both overwrite the key, receive truthy "OK", and bypass the idempotency lock.',
      isNit: false,
      enabled: true,
      source: 'consensus',
      harnessIds: ['codex', 'agy'],
      harnessMessages: {
        codex:
          'Pass nx: true to deps.redis.set(lockKey, "1", { ex: 60, nx: true }). Without NX, two concurrent webhook retries both overwrite the key, receive truthy "OK", and bypass the idempotency lock.',
        agy:
          'redis.set without NX unconditionally overwrites the lock key and returns truthy "OK" for both racing webhook retries.',
      },
      status: 'active',
      createdAt: DEMO_EARLIER,
      updatedAt: DEMO_NOW,
    },
    {
      id: 'demo-draft-2',
      prId: pr1Id,
      sessionId: pr1Session.id,
      file: 'src/webhooks/stripe.ts',
      line: 44,
      side: 'RIGHT',
      severity: 'blocking',
      confidence: 92,
      body: 'Wrap applyPaymentEvent, markProcessed, and redis.del(lockKey) in a try/finally block so a transient DB error does not leave the event stuck returning 409 for 60 seconds.',
      originalBody:
        'Wrap applyPaymentEvent, markProcessed, and redis.del(lockKey) in a try/finally block so a transient DB error does not leave the event stuck returning 409 for 60 seconds.',
      isNit: false,
      enabled: true,
      source: 'ai',
      harnessIds: ['codex'],
      status: 'active',
      createdAt: DEMO_EARLIER,
      updatedAt: DEMO_NOW,
    },
    {
      id: 'demo-draft-3',
      prId: pr1Id,
      sessionId: pr1Session.id,
      file: 'src/payments/ledger.ts',
      line: 47,
      side: 'RIGHT',
      severity: 'nit',
      confidence: 86,
      body: 'nit: Consider adding a unique constraint check or catching 23505 (unique_violation) on ledger_entries.event_id so Postgres enforces idempotency even if Redis restarts.',
      originalBody:
        'nit: Consider adding a unique constraint check or catching 23505 (unique_violation) on ledger_entries.event_id so Postgres enforces idempotency even if Redis restarts.',
      isNit: true,
      enabled: true,
      source: 'ai',
      harnessIds: ['agy'],
      status: 'active',
      createdAt: DEMO_EARLIER,
      updatedAt: DEMO_NOW,
    },
  ];

  const pr1CrossCheck: CrossCheckResult = {
    prId: pr1Id,
    headSha: 'f8e7d6c5b4a39281706f5e4d3c2b1a0987654321',
    harnessIds: ['codex', 'agy'],
    sessionIds: { codex: pr1Session.id, agy: 'demo-sess-142-agy' },
    consensusFindings: [
      {
        id: 'cc-cons-1',
        file: 'src/webhooks/stripe.ts',
        line: 39,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 96,
        message:
          'Redis lock acquisition omits `nx: true`, allowing concurrent Stripe webhook deliveries to both enter `applyPaymentEvent`.',
        consensus: true,
        harnessIds: ['codex', 'agy'],
        perHarnessMessages: {
          codex:
            'Pass `nx: true` to `deps.redis.set(lockKey, \'1\', { ex: 60, nx: true })` so only one concurrent retry acquires the lock.',
          agy:
            '`redis.set` without `NX` unconditionally overwrites the lock and returns OK for both racing requests.',
        },
      },
    ],
    singleHarnessFindings: [
      {
        id: 'cc-single-1',
        file: 'src/webhooks/stripe.ts',
        line: 44,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 92,
        message:
          'Lock key is not deleted in a `finally` block — if `applyPaymentEvent` throws, retries return `409` until the 60s TTL expires.',
        consensus: false,
        harnessIds: ['codex'],
        perHarnessMessages: {
          codex:
            'Wrap `applyPaymentEvent` and `markProcessed` in `try/finally` so `deps.redis.del(lockKey)` always runs on error.',
        },
      },
      {
        id: 'cc-single-2',
        file: 'src/payments/ledger.ts',
        line: 47,
        side: 'RIGHT',
        severity: 'nit',
        confidence: 86,
        message:
          'Handle Postgres unique-violation (`23505`) on `ledger_entries.event_id` for defense-in-depth if Redis fails over.',
        consensus: false,
        harnessIds: ['agy'],
        perHarnessMessages: {
          agy:
            'Catch `23505` on `INSERT INTO ledger_entries` so duplicate events remain harmless even without Redis.',
        },
      },
    ],
    combinedVerdict: 'Needs Work',
    combinedRisk: 'High',
    createdAt: DEMO_NOW,
  };

  const pr2Session: ReviewSession = {
    id: 'demo-sess-88',
    prId: pr2Id,
    headSha: '44aa55bb66cc77dd88ee99ff0011223344556677',
    harnessId: 'agy',
    externalSessionId: 'demo-thread-88',
    mode: 'full',
    status: 'completed',
    verdict: 'LGTM with Nits',
    risk: 'Low',
    summary:
      'Clean memoization of `Intl.NumberFormat`. One small nit: bound `formatterCache` size if locales ever come from user input.',
    walkthroughMarkdown:
      '## Walkthrough\n\nCaches `Intl.NumberFormat` instances per `locale:currency` pair in checkout formatting to avoid repeated constructor overhead on cart re-renders.',
    actionPlan: {
      verdict: 'LGTM with Nits',
      risk: 'Low',
      summary: 'Clean memoization with one optional cache-eviction nit.',
      draft_comments: [
        {
          file: 'src/format/currency.ts',
          line: 27,
          side: 'RIGHT',
          severity: 'nit',
          confidence: 84,
          message: 'nit: Consider capping `formatterCache` entries if `locale` can be arbitrary.',
        },
      ],
      resolve_thread_ids: [],
    },
    toolTrace: [
      { kind: 'tool', toolName: 'read_file', detail: 'src/format/currency.ts:1-60' },
    ],
    contextSources: [
      { path: 'AGENTS.md', source: 'repo', kind: 'agent-md' },
      {
        path: '.github/copilot-instructions.md',
        source: 'repo',
        kind: 'agent-md',
      },
    ],
    createdAt: DEMO_PREV,
    updatedAt: DEMO_EARLIER,
  };

  const pr3Session: ReviewSession = {
    id: 'demo-sess-319',
    prId: pr3Id,
    headSha: '9911223344556677889900aabbccddeeff001122',
    harnessId: 'codex',
    externalSessionId: 'demo-thread-319',
    mode: 'full',
    status: 'completed',
    verdict: 'LGTM',
    risk: 'Low',
    summary:
      'Graceful fallback to previous JWKS key during rotation window looks solid with explicit `UnauthorizedError` on unknown `kid`.',
    walkthroughMarkdown:
      '## Walkthrough\n\nAdds a grace-window fallback lookup when verifying JWT headers during key rotation, preventing false `401` spikes.',
    actionPlan: {
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Ready to approve.',
      draft_comments: [],
      resolve_thread_ids: [],
    },
    toolTrace: [
      { kind: 'tool', toolName: 'read_file', detail: 'src/jwt/jwks.ts:45-95' },
    ],
    createdAt: DEMO_PREV,
    updatedAt: DEMO_EARLIER,
  };

  return {
    username: 'demo-reviewer',
    config: {
      defaultHarness: 'codex',
      linkedRepos: {},
      watchedRepos: ['acme/payments-api', 'acme/web-checkout'],
      localRepos: [],
      customAcpHarnesses: [],
      rubricGlobs: ['AGENTS.md', 'CLAUDE.md', '.github/review*.md'],
      discoverLocalContext: false,
    },
    harnesses: [
      {
        id: 'codex',
        label: 'OpenAI Codex CLI',
        kind: 'codex',
        available: true,
        authenticated: true,
        version: '0.169.0 (demo)',
      },
      {
        id: 'agy',
        label: 'Antigravity CLI (ACP)',
        kind: 'acp',
        available: true,
        authenticated: true,
        version: '1.5.17 (demo)',
      },
      {
        id: 'claude',
        label: 'Claude Code CLI',
        kind: 'claude',
        available: true,
        authenticated: true,
        version: '1.0.28 (demo)',
      },
      {
        id: 'gemini',
        label: 'Gemini CLI (ACP)',
        kind: 'acp',
        available: false,
        reason: 'Not installed in demo sandbox',
      },
      {
        id: 'opencode',
        label: 'OpenCode CLI (ACP)',
        kind: 'acp',
        available: false,
        reason: 'Not installed in demo sandbox',
      },
      {
        id: 'copilot',
        label: 'GitHub Copilot CLI (ACP)',
        kind: 'acp',
        available: false,
        reason: 'Not installed in demo sandbox',
      },
      {
        id: 'dsh',
        label: 'DeepSeek Harness (ACP)',
        kind: 'acp',
        available: false,
        reason: 'Not installed in demo sandbox',
      },
    ],
    precisionStats: [
      {
        harnessId: 'codex',
        totalDrafts: 42,
        keptVerbatim: 27,
        edited: 10,
        dropped: 5,
        acceptanceRate: 37 / 42,
      },
      {
        harnessId: 'agy',
        totalDrafts: 36,
        keptVerbatim: 21,
        edited: 9,
        dropped: 6,
        acceptanceRate: 30 / 36,
      },
      {
        harnessId: 'claude',
        totalDrafts: 28,
        keptVerbatim: 19,
        edited: 6,
        dropped: 3,
        acceptanceRate: 25 / 28,
      },
    ],
    prs: [
      {
        pr: {
          id: pr1Id,
          forge: 'github',
          owner: 'acme',
          repo: 'payments-api',
          number: 142,
          title: 'Fix idempotency race condition on Stripe webhook retries',
          url: 'https://github.com/acme/payments-api/pull/142',
          state: 'OPEN',
          isDraft: false,
          author: { login: 'maya-lin' },
          baseRef: 'main',
          headRef: 'fix/stripe-idempotency-lock',
          baseSha: '00112233445566778899aabbccddeeff00112233',
          headSha: 'f8e7d6c5b4a39281706f5e4d3c2b1a0987654321',
          additions: 36,
          deletions: 11,
          changedFiles: 2,
          ciStatus: 'SUCCESS',
          reviewState: 'CHANGES_REQUESTED',
          createdAt: DEMO_PREV,
          updatedAt: DEMO_NOW,
          requestedAt: DEMO_PREV,
          labels: ['payments', 'reliability'],
          body: 'Prevents duplicate ledger updates when Stripe retries a webhook delivery concurrently.',
          nodeId: 'PR_demo_142',
          mergeable: 'MERGEABLE',
          commitsCount: 3,
          linkedIssues: [
            {
              number: 138,
              owner: 'acme',
              repo: 'payments-api',
              title: 'Duplicate ledger credits on concurrent Stripe webhook retries',
              body: [
                'When Stripe delivers the same `payment_intent.succeeded` webhook concurrently within ~50ms, both workers pass the Redis `GET` check and double-credit the customer account.',
                '',
                '### Acceptance Criteria',
                '- Enforce mutual exclusion so only one retry processes an `event.id` at a time.',
                '- Wrap ledger entry insert and balance update in a single DB transaction.',
                '- Ensure lock cleanup runs on transient failures so retries are not stuck in `409`.',
              ].join('\n'),
              url: 'https://github.com/acme/payments-api/issues/138',
              state: 'OPEN',
              author: 'alex-rivera',
              labels: ['bug', 'payments', 'p0'],
              relation: 'closing',
              comments: [
                {
                  author: 'maya-lin',
                  body: 'Working on a fix using a Redis lock + SQL transaction. Will also add a follow-up migration for `UNIQUE(event_id)` if needed.',
                  createdAt: DEMO_PREV,
                },
                {
                  author: 'alex-rivera',
                  body: 'Please make sure a failed `applyPaymentEvent` releases the lock immediately instead of waiting for the full TTL.',
                  createdAt: DEMO_EARLIER,
                },
              ],
            },
          ],
        },
        diff: {
          prId: pr1Id,
          baseSha: '00112233445566778899aabbccddeeff00112233',
          headSha: 'f8e7d6c5b4a39281706f5e4d3c2b1a0987654321',
          rawDiff: `${STRIPE_PATCH}\n${LEDGER_PATCH}`,
          files: [
            {
              path: 'src/webhooks/stripe.ts',
              status: 'modified',
              additions: 24,
              deletions: 8,
              patch: STRIPE_PATCH,
              isBinary: false,
            },
            {
              path: 'src/payments/ledger.ts',
              status: 'modified',
              additions: 12,
              deletions: 3,
              patch: LEDGER_PATCH,
              isBinary: false,
            },
          ],
        },
        threads: [
          {
            id: 'PRRT_demo_sig_secret',
            path: 'src/webhooks/stripe.ts',
            line: 28,
            originalLine: 25,
            side: 'RIGHT',
            isResolved: false,
            isOutdated: false,
            comments: [
              {
                id: 'PRRC_demo_1',
                author: 'alex-rivera',
                body: 'Please pass deps.webhookSecret explicitly into verifySignature instead of reading process.env implicitly.',
                createdAt: DEMO_PREV,
              },
            ],
          },
        ],
        localState: {
          prId: pr1Id,
          starred: true,
          lastReviewedSha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
          lastReviewedAt: DEMO_EARLIER,
          latestVerdict: 'Needs Work',
          latestRisk: 'High',
          latestSummary: pr1ActionPlan.summary,
          updatedAt: DEMO_NOW,
        },
        sessions: [pr1Session],
        messagesBySession: {
          [pr1Session.id]: [
            {
              id: 'demo-msg-1',
              sessionId: pr1Session.id,
              role: 'user',
              content: 'Initial PR review prompt',
              createdAt: DEMO_EARLIER,
            },
            {
              id: 'demo-msg-2',
              sessionId: pr1Session.id,
              role: 'assistant',
              content: pr1InitialWalkthrough,
              createdAt: DEMO_EARLIER,
            },
            {
              id: 'demo-msg-3',
              sessionId: pr1Session.id,
              role: 'user',
              content: pr1FollowUp1Q,
              createdAt: DEMO_NOW,
            },
            {
              id: 'demo-msg-4',
              sessionId: pr1Session.id,
              role: 'assistant',
              content: pr1FollowUp1A,
              createdAt: DEMO_NOW,
            },
            {
              id: 'demo-msg-5',
              sessionId: pr1Session.id,
              role: 'user',
              content: pr1FollowUp2Q,
              createdAt: DEMO_NOW,
            },
            {
              id: 'demo-msg-6',
              sessionId: pr1Session.id,
              role: 'assistant',
              content: pr1FollowUp2A,
              createdAt: DEMO_NOW,
            },
            {
              id: 'demo-msg-7',
              sessionId: pr1Session.id,
              role: 'user',
              content: pr1FollowUp3Q,
              createdAt: DEMO_NOW,
            },
            {
              id: 'demo-msg-8',
              sessionId: pr1Session.id,
              role: 'assistant',
              content: pr1FollowUp3A,
              createdAt: DEMO_NOW,
            },
          ],
        },
        drafts: pr1Drafts,
        crossCheckResult: pr1CrossCheck,
        suggestedResolveThreadIds: ['PRRT_demo_sig_secret'],
      },
      {
        pr: {
          id: pr2Id,
          forge: 'github',
          owner: 'acme',
          repo: 'web-checkout',
          number: 88,
          title: 'Memoize currency formatter and debounce promo input',
          url: 'https://github.com/acme/web-checkout/pull/88',
          state: 'OPEN',
          isDraft: false,
          author: { login: 'dev-kai' },
          baseRef: 'main',
          headRef: 'perf/memo-currency',
          baseSha: '11223344556677889900aabbccddeeff11223344',
          headSha: '44aa55bb66cc77dd88ee99ff0011223344556677',
          additions: 14,
          deletions: 4,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'COMMENTED',
          createdAt: DEMO_PREV,
          updatedAt: DEMO_EARLIER,
          requestedAt: DEMO_PREV,
          labels: ['perf'],
          body: 'Reduces checkout re-render time by caching Intl.NumberFormat instances.',
          nodeId: 'PR_demo_88',
          mergeable: 'MERGEABLE',
          commitsCount: 1,
        },
        diff: {
          prId: pr2Id,
          baseSha: '11223344556677889900aabbccddeeff11223344',
          headSha: '44aa55bb66cc77dd88ee99ff0011223344556677',
          rawDiff: CHECKOUT_PATCH,
          files: [
            {
              path: 'src/format/currency.ts',
              status: 'modified',
              additions: 8,
              deletions: 4,
              patch: CHECKOUT_PATCH,
              isBinary: false,
            },
          ],
        },
        threads: [],
        localState: {
          prId: pr2Id,
          starred: false,
          lastReviewedSha: '44aa55bb66cc77dd88ee99ff0011223344556677',
          lastReviewedAt: DEMO_EARLIER,
          latestVerdict: 'LGTM with Nits',
          latestRisk: 'Low',
          latestSummary: pr2Session.summary,
          updatedAt: DEMO_EARLIER,
        },
        sessions: [pr2Session],
        messagesBySession: { [pr2Session.id]: [] },
        drafts: [
          {
            id: 'demo-draft-88-1',
            prId: pr2Id,
            sessionId: pr2Session.id,
            file: 'src/format/currency.ts',
            line: 27,
            side: 'RIGHT',
            severity: 'nit',
            confidence: 84,
            body: 'nit: Consider capping `formatterCache` entries if `locale` can be arbitrary.',
            originalBody:
              'nit: Consider capping `formatterCache` entries if `locale` can be arbitrary.',
            isNit: true,
            enabled: true,
            source: 'ai',
            harnessIds: ['agy'],
            status: 'active',
            createdAt: DEMO_EARLIER,
            updatedAt: DEMO_EARLIER,
          },
        ],
      },
      {
        pr: {
          id: pr3Id,
          forge: 'github',
          owner: 'acme',
          repo: 'auth-gateway',
          number: 319,
          title: 'Rotate JWKS keys gracefully during grace window',
          url: 'https://github.com/acme/auth-gateway/pull/319',
          state: 'OPEN',
          isDraft: false,
          author: { login: 'priya-k' },
          baseRef: 'main',
          headRef: 'feat/jwks-grace-window',
          baseSha: '22334455667788990011223344556677889900aa',
          headSha: '9911223344556677889900aabbccddeeff001122',
          additions: 6,
          deletions: 1,
          changedFiles: 1,
          ciStatus: 'SUCCESS',
          reviewState: 'APPROVED',
          createdAt: DEMO_PREV,
          updatedAt: DEMO_EARLIER,
          requestedAt: DEMO_PREV,
          labels: ['security'],
          body: 'Avoids transient 401s while edge caches pick up newly rotated JWKS keys.',
          nodeId: 'PR_demo_319',
          mergeable: 'MERGEABLE',
          commitsCount: 1,
          linkedIssues: [
            {
              number: 310,
              owner: 'acme',
              repo: 'auth-gateway',
              title: 'Brief 401 spike during scheduled JWKS key rotation',
              body: 'Edge nodes cache tokens signed with the previous `kid` for up to 5 minutes after rotation. Verification should fall back to the previous key within the grace window.',
              url: 'https://github.com/acme/auth-gateway/issues/310',
              state: 'OPEN',
              author: 'priya-k',
              labels: ['security', 'reliability'],
              relation: 'closing',
              comments: [],
            },
          ],
        },
        diff: {
          prId: pr3Id,
          baseSha: '22334455667788990011223344556677889900aa',
          headSha: '9911223344556677889900aabbccddeeff001122',
          rawDiff: JWKS_PATCH,
          files: [
            {
              path: 'src/jwt/jwks.ts',
              status: 'modified',
              additions: 6,
              deletions: 1,
              patch: JWKS_PATCH,
              isBinary: false,
            },
          ],
        },
        threads: [],
        localState: {
          prId: pr3Id,
          starred: false,
          lastReviewedSha: '9911223344556677889900aabbccddeeff001122',
          lastReviewedAt: DEMO_EARLIER,
          latestVerdict: 'LGTM',
          latestRisk: 'Low',
          latestSummary: pr3Session.summary,
          updatedAt: DEMO_EARLIER,
        },
        sessions: [pr3Session],
        messagesBySession: { [pr3Session.id]: [] },
        drafts: [],
      },
      {
        pr: {
          id: pr4Id,
          forge: 'github',
          owner: 'acme',
          repo: 'infra-cli',
          number: 54,
          title: 'Add dry-run summary flag to terraform drift check',
          url: 'https://github.com/acme/infra-cli/pull/54',
          state: 'OPEN',
          isDraft: true,
          author: { login: 'sam-o' },
          baseRef: 'main',
          headRef: 'feat/drift-dry-run',
          baseSha: '334455667788990011223344556677889900aabb',
          headSha: '55667788990011223344556677889900aabbccdd',
          additions: 6,
          deletions: 0,
          changedFiles: 1,
          ciStatus: 'PENDING',
          reviewState: 'NONE',
          createdAt: DEMO_NOW,
          updatedAt: DEMO_NOW,
          requestedAt: DEMO_NOW,
          labels: ['cli'],
          body: 'Adds `--dry-run` and `--summary` options for safer CI dry runs.',
          nodeId: 'PR_demo_54',
          mergeable: 'MERGEABLE',
          commitsCount: 1,
        },
        diff: {
          prId: pr4Id,
          baseSha: '334455667788990011223344556677889900aabb',
          headSha: '55667788990011223344556677889900aabbccdd',
          rawDiff: DRIFT_PATCH,
          files: [
            {
              path: 'src/commands/drift.ts',
              status: 'modified',
              additions: 6,
              deletions: 0,
              patch: DRIFT_PATCH,
              isBinary: false,
            },
          ],
        },
        threads: [],
        localState: null,
        sessions: [],
        messagesBySession: {},
        drafts: [],
      },
    ],
  };
}

export function generateDemoChatReply(question: string): string {
  const refs = [...question.matchAll(/### #(\d+)\s+([^\n]+)/g)];
  if (refs.length > 0) {
    const bullets = refs.map((m) => {
      const idx = m[1];
      const loc = m[2];
      return `- **#${idx} (${loc})**: Checked against the read-only worktree. Adding \`nx: true\` plus a \`try/finally\` lock release (and a unique DB index on \`event_id\`) removes the race window cleanly.`;
    });
    return [
      `I inspected the **${refs.length} quoted reference${refs.length === 1 ? '' : 's'}** in the simulated read-only worktree:`,
      '',
      ...bullets,
      '',
      '*(Interactive demo reply — run `npx @review-hub/cli` locally to execute your own Claude, Codex, or ACP CLI against real repos.)*',
    ].join('\n');
  }

  return [
    'In this demo worktree, the safest fix is to make idempotency **atomic at both layers**:',
    '',
    '1. Pass `{ ex: 60, nx: true }` when acquiring the Redis lock so concurrent deliveries fail fast with `409`.',
    '2. Release `lockKey` inside a `finally` block so transient DB failures never pin an event for 60 seconds.',
    '3. Keep `markProcessed(event.id)` inside the same SQL transaction as `applyPaymentEvent`.',
    '',
    '*(Interactive demo reply — zero external API calls, zero GitHub writes.)*',
  ].join('\n');
}
