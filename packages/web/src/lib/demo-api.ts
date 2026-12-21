import {
  ActiveJobInfo,
  appendFollowUpToWalkthrough,
  CiCheckLogResponse,
  createDemoDataset,
  DEMO_LOCAL_SKILLS,
  DEMO_MODELS_BY_HARNESS,
  DEMO_REPO_SKILLS_BY_SLUG,
  DemoDataset,
  DemoPrFixture,
  DraftComment,
  generateDemoChatReply,
  HarnessModelOption,
  HarnessPrecisionStats,
  InboxScope,
  makePrId,
  makePrRepoSkillKey,
  normalizeRepoSkillKey,
  PrLocalState,
  PrReviewState,
  PublishReviewAction,
  PublishReviewResult,
  resolveConfiguredReviewSkill,
  ResolvePrResponse,
  ReviewContextSource,
  ReviewHubConfig,
  ReviewSession,
  ReviewSkillSelection,
  SessionMessage,
} from '@review-hub/shared';
import type {
  HealthResponse,
  InboxPullRequest,
  PullRequestBundleResponse,
  ServerStreamEvent,
  SkillsResponse,
  SkillsTarget,
} from './api.js';
import { INBOX_DEFAULT_LIMIT, INBOX_MAX_LIMIT } from './inbox-view.js';
import { APP_VERSION } from './version.js';

interface DemoStoreState {
  dataset: DemoDataset;
  watchedRepos: string[];
  stats: HarnessPrecisionStats[];
  defaultReviewSkill: ReviewSkillSelection;
  repoReviewSkills: Record<string, ReviewSkillSelection>;
  extraSkillDirs: string[];
  listeners: Set<(event: ServerStreamEvent) => void>;
}

let singleton: DemoStoreState | null = null;

function getState(): DemoStoreState {
  if (!singleton) {
    const dataset = createDemoDataset();
    singleton = {
      dataset,
      watchedRepos: [...dataset.config.watchedRepos],
      stats: dataset.precisionStats.map((s) => ({ ...s })),
      defaultReviewSkill: dataset.config.defaultReviewSkill ?? { mode: 'auto' },
      repoReviewSkills: { ...(dataset.config.repoReviewSkills ?? {}) },
      extraSkillDirs: [...(dataset.config.extraSkillDirs ?? [])],
      listeners: new Set(),
    };
  }
  return singleton;
}

function emit(event: ServerStreamEvent): void {
  const state = getState();
  for (const listener of state.listeners) {
    listener(event);
  }
}

function findPr(owner: string, repo: string, number: number): DemoPrFixture | null {
  const id = makePrId(owner, repo, number);
  return getState().dataset.prs.find((p) => p.pr.id === id) ?? null;
}

function findDraft(draftId: string): { fixture: DemoPrFixture; draft: DraftComment } | null {
  for (const fixture of getState().dataset.prs) {
    const draft = fixture.drafts.find((d) => d.id === draftId);
    if (draft) {
      return { fixture, draft };
    }
  }
  return null;
}

function findSession(sessionId: string): { fixture: DemoPrFixture; session: ReviewSession } | null {
  for (const fixture of getState().dataset.prs) {
    const session = fixture.sessions.find((s) => s.id === sessionId);
    if (session) {
      return { fixture, session };
    }
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildBundle(fixture: DemoPrFixture): PullRequestBundleResponse {
  const deltaAvailable = Boolean(
    fixture.localState?.lastReviewedSha &&
      fixture.localState.lastReviewedSha !== fixture.pr.headSha,
  );
  return {
    pr: fixture.pr,
    diff: fixture.diff,
    threads: fixture.threads.map((t) => ({ ...t })),
    localState: fixture.localState ? { ...fixture.localState } : null,
    sessions: fixture.sessions.map((s) => ({ ...s })),
    messagesBySession: Object.fromEntries(
      Object.entries(fixture.messagesBySession).map(([k, v]) => [k, v.map((m) => ({ ...m }))]),
    ),
    drafts: fixture.drafts
      .filter((d) => d.status === 'active' || d.status === 'disabled')
      .map((d) => ({ ...d })),
    deltaInfo: {
      available: deltaAvailable,
      lastReviewedSha: fixture.localState?.lastReviewedSha ?? null,
      headSha: fixture.pr.headSha,
    },
    suggestedResolveThreadIds: fixture.suggestedResolveThreadIds ?? [],
    worktreePath: `~/.review-hub/worktrees/${fixture.pr.owner}--${fixture.pr.repo}/pr-${fixture.pr.number}`,
  };
}

export async function demoFetchHarnessModels(
  harnessId: string,
): Promise<{ harnessId: string; models: HarnessModelOption[] }> {
  const models = (DEMO_MODELS_BY_HARNESS[harnessId] ?? []).map((m) => ({
    ...m,
  }));
  return { harnessId, models };
}

export async function demoUpdateConfigDefaults(patch: {
  defaultHarness?: string;
  defaultModels?: Record<string, string | null>;
}): Promise<{ config: ReviewHubConfig }> {
  const state = getState();
  if (patch.defaultHarness !== undefined) {
    state.dataset.config.defaultHarness = patch.defaultHarness;
  }
  if (patch.defaultModels !== undefined) {
    const nextModels = { ...(state.dataset.config.defaultModels ?? {}) };
    for (const [k, v] of Object.entries(patch.defaultModels)) {
      if (v === null || v === '') {
        delete nextModels[k];
      } else {
        nextModels[k] = v;
      }
    }
    state.dataset.config.defaultModels = nextModels;
  }
  return {
    config: {
      ...state.dataset.config,
      ...(state.dataset.config.defaultModels
        ? { defaultModels: { ...state.dataset.config.defaultModels } }
        : {}),
      watchedRepos: [...state.watchedRepos],
    },
  };
}

export async function demoFetchHealth(): Promise<HealthResponse> {
  const state = getState();
  return {
    ok: true,
    version: `${APP_VERSION}-demo`,
    demoMode: true,
    auth: {
      authenticated: true,
      username: state.dataset.username,
      host: 'github.com (demo)',
    },
    harnesses: state.dataset.harnesses,
    config: {
      ...state.dataset.config,
      watchedRepos: [...state.watchedRepos],
    },
    activeJobs: [],
  };
}

export async function demoFetchActiveJobs(): Promise<{ jobs: ActiveJobInfo[] }> {
  return { jobs: [] };
}

export async function demoFetchInbox(
  limit = INBOX_DEFAULT_LIMIT,
  scope: InboxScope = 'all',
): Promise<{
  prs: InboxPullRequest[];
  scope?: InboxScope;
  watchedRepos?: string[];
  limit?: number;
  truncated?: boolean;
}> {
  const effectiveLimit = Math.max(
    1,
    Math.min(
      INBOX_MAX_LIMIT,
      Number.isFinite(limit) ? Math.floor(limit) : INBOX_DEFAULT_LIMIT,
    ),
  );
  const state = getState();
  const watchedSet = new Set(state.watchedRepos.map((r) => r.toLowerCase()));
  const matched = state.dataset.prs.filter((item) => {
    if (scope === 'my_repos') {
      if (watchedSet.size > 0) {
        return (
          watchedSet.has(`${item.pr.owner}/${item.pr.repo}`.toLowerCase()) ||
          item.pr.owner.toLowerCase() === state.dataset.username.toLowerCase()
        );
      }
      return true;
    }
    if (scope === 'authored') {
      return item.pr.author.login === state.dataset.username;
    }
    if (scope === 'requested') {
      return item.pr.author.login !== state.dataset.username;
    }
    return true;
  });
  const prs: InboxPullRequest[] = matched
    .slice(0, effectiveLimit)
    .map((item) => {
      const {
        body: _b,
        nodeId: _n,
        mergeable: _m,
        commitsCount: _c,
        linkedIssues: _l,
        ...summary
      } = item.pr;
      const hasNewCommits = Boolean(
        item.localState?.lastReviewedSha &&
          item.localState.lastReviewedSha !== item.pr.headSha,
      );
      return {
        ...summary,
        localState: item.localState ? { ...item.localState } : null,
        activeDraftCount: item.drafts.filter(
          (d) => (d.status === 'active' || d.status === 'disabled') && d.enabled,
        ).length,
        hasNewCommits,
      };
    });

  return {
    prs,
    scope,
    watchedRepos: [...state.watchedRepos],
    limit: effectiveLimit,
    truncated: matched.length > effectiveLimit,
  };
}

export async function demoAddWatchedRepo(ref: string): Promise<{
  added: string;
  watchedRepos: string[];
}> {
  const state = getState();
  const slug = ref.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
  if (!state.watchedRepos.some((r) => r.toLowerCase() === slug.toLowerCase())) {
    state.watchedRepos.push(slug);
  }
  return { added: slug, watchedRepos: [...state.watchedRepos] };
}

export async function demoRemoveWatchedRepo(
  owner: string,
  repo: string,
): Promise<{ removed: string; watchedRepos: string[] }> {
  const state = getState();
  const target = `${owner}/${repo}`.toLowerCase();
  state.watchedRepos = state.watchedRepos.filter((r) => r.toLowerCase() !== target);
  return { removed: `${owner}/${repo}`, watchedRepos: [...state.watchedRepos] };
}

export async function demoResolvePrRef(_ref: string): Promise<ResolvePrResponse> {
  const first = getState().dataset.prs[0]!;
  const hasNewCommits = Boolean(
    first.localState?.lastReviewedSha &&
      first.localState.lastReviewedSha.toLowerCase() !==
        first.pr.headSha.toLowerCase(),
  );
  return {
    owner: first.pr.owner,
    repo: first.pr.repo,
    number: first.pr.number,
    pr: first.pr,
    localState: first.localState ? { ...first.localState } : null,
    activeDraftCount: first.drafts.filter(
      (d) => (d.status === 'active' || d.status === 'disabled') && d.enabled,
    ).length,
    hasNewCommits,
  };
}

export async function demoTriggerBatchReview(input: {
  prs: Array<{ owner: string; repo: string; number: number }>;
  harnessId?: string;
  model?: string;
}): Promise<{ started: boolean; batchId: string; count: number }> {
  const batchId = `demo-batch-${Date.now()}`;
  const prIds = input.prs.map((p) => makePrId(p.owner, p.repo, p.number));
  void (async () => {
    for (const prId of prIds) {
      emit({ type: 'batch_progress', batchId, prId, status: 'started' });
      await delay(120);
      emit({ type: 'batch_progress', batchId, prId, status: 'completed' });
    }
  })();
  return {
    started: true,
    batchId,
    count: input.prs.length,
  };
}

export async function demoFetchPullRequestBundle(
  owner: string,
  repo: string,
  number: number,
): Promise<PullRequestBundleResponse> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  return buildBundle(fixture);
}

export async function demoSetPrStarred(
  owner: string,
  repo: string,
  number: number,
  starred: boolean,
): Promise<{ localState: PrLocalState }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const now = new Date().toISOString();
  fixture.localState = {
    prId: fixture.pr.id,
    starred,
    lastReviewedSha: fixture.localState?.lastReviewedSha ?? null,
    lastReviewedAt: fixture.localState?.lastReviewedAt ?? null,
    latestVerdict: fixture.localState?.latestVerdict ?? null,
    latestRisk: fixture.localState?.latestRisk ?? null,
    latestSummary: fixture.localState?.latestSummary ?? null,
    crossCheckResult: fixture.localState?.crossCheckResult ?? null,
    updatedAt: now,
  };
  return { localState: { ...fixture.localState } };
}

function applyDemoReviewSkillContext(
  existing: ReviewContextSource[] | undefined,
  selection: ReviewSkillSelection,
  target?: SkillsTarget,
): ReviewContextSource[] {
  if (selection.mode === 'auto') {
    return existing ? [...existing] : [];
  }
  const base = (existing ?? []).filter((s) => s.kind !== 'skill');
  if (selection.mode === 'builtin') {
    return base;
  }
  const repoSkills =
    target?.kind === 'pr'
      ? (DEMO_REPO_SKILLS_BY_SLUG[`${target.owner}/${target.repo}`] ?? [])
      : [];
  const catalog = [...repoSkills, ...DEMO_LOCAL_SKILLS];
  const matched = catalog.find(
    (item) => item.source === selection.source && item.path === selection.path,
  );
  const pathParts = selection.path.split('/').filter(Boolean);
  const fileName = pathParts[pathParts.length - 1] ?? selection.path;
  const fallbackLabel =
    fileName.toLowerCase() === 'skill.md' && pathParts.length >= 2
      ? pathParts[pathParts.length - 2]!
      : fileName.replace(/\.(md|mdc|txt)$/i, '');
  const selectedSource: ReviewContextSource = {
    path: selection.path,
    source: selection.source === 'repo' ? 'repo' : 'user',
    kind: 'skill',
    label: matched?.label ?? fallbackLabel,
    reason: 'selected review skill',
    truncated: false,
  };
  return [selectedSource, ...base.filter((s) => s.path !== selectedSource.path)];
}

export async function demoTriggerPrReview(
  owner: string,
  repo: string,
  number: number,
  input: { harnessId?: string; model?: string; focus?: string; reviewSkill?: ReviewSkillSelection },
  opts?: { markVerified?: boolean },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const jobId = `demo-job-${Date.now()}`;
  const harnessId = input.harnessId ?? 'codex';
  const model = input.model?.trim() || undefined;
  const state = getState();
  const effectiveSkill =
    input.reviewSkill ??
    resolveConfiguredReviewSkill(state, makePrRepoSkillKey(owner, repo)) ??
    { mode: 'auto' };
  const existing = fixture.sessions[0];
  const sessionId = `demo-sess-${Date.now()}`;

  void (async () => {
    emit({
      type: 'session_started',
      sessionId,
      prId: fixture.pr.id,
      harnessId,
      ...(model ? { model } : {}),
    });
    emit({ type: 'tool_call', sessionId, toolName: 'read_file', inputSummary: fixture.diff.files[0]?.path });
    await delay(180);
    const walkthrough =
      existing?.walkthroughMarkdown ??
      `## Walkthrough\n\nSimulated read-only review by **${harnessId}** for **${owner}/${repo}#${number}**.`;
    const chunks = walkthrough.match(/[\s\S]{1,42}/g) ?? [walkthrough];
    for (const delta of chunks) {
      emit({ type: 'text_delta', sessionId, delta });
      await delay(18);
    }
    const now = new Date().toISOString();
    const session: ReviewSession = {
      id: sessionId,
      prId: fixture.pr.id,
      headSha: fixture.pr.headSha,
      harnessId,
      model: model ?? null,
      externalSessionId: `demo-ext-${Date.now()}`,
      mode: 'full',
      status: 'completed',
      verdict: existing?.verdict ?? 'LGTM with Nits',
      risk: existing?.risk ?? 'Low',
      summary: existing?.summary ?? 'Simulated demo review completed.',
      walkthroughMarkdown: walkthrough,
      actionPlan: existing?.actionPlan ?? null,
      toolTrace: [
        { kind: 'tool', toolName: 'read_file', detail: fixture.diff.files[0]?.path ?? 'diff' },
        { kind: 'perm', toolName: 'read_file', detail: "Allowed read-only 'read' tool", granted: true },
      ],
      contextSources: applyDemoReviewSkillContext(
        existing?.contextSources,
        effectiveSkill,
        { kind: 'pr', owner, repo, number },
      ),
      createdAt: now,
      updatedAt: now,
    };
    fixture.sessions.unshift(session);
    fixture.messagesBySession[sessionId] = [];
    if (opts?.markVerified) {
      fixture.localState = {
        prId: fixture.pr.id,
        starred: fixture.localState?.starred ?? false,
        lastReviewedSha: fixture.pr.headSha,
        lastReviewedAt: now,
        latestVerdict: session.verdict,
        latestRisk: session.risk,
        latestSummary: session.summary,
        crossCheckResult: fixture.localState?.crossCheckResult ?? null,
        updatedAt: now,
      };
    } else if (fixture.localState) {
      fixture.localState = {
        ...fixture.localState,
        latestVerdict: session.verdict,
        latestRisk: session.risk,
        latestSummary: session.summary,
        crossCheckResult: null,
        updatedAt: now,
      };
    }
    emit({ type: 'session_completed', sessionId, session });
  })();

  return { started: true, jobId, prId: fixture.pr.id };
}

export async function demoFetchPrecisionStats(): Promise<{
  stats: HarnessPrecisionStats[];
}> {
  return { stats: getState().stats.map((s) => ({ ...s })) };
}

export async function demoTriggerVerifyFixes(
  owner: string,
  repo: string,
  number: number,
  input: { harnessId?: string; model?: string },
): Promise<{
  started: boolean;
  jobId: string;
  prId: string;
  fromSha: string;
  headSha: string;
}> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const fromSha = fixture.localState?.lastReviewedSha ?? fixture.pr.baseSha;
  const res = await demoTriggerPrReview(
    owner,
    repo,
    number,
    { harnessId: input.harnessId ?? 'codex', model: input.model },
    { markVerified: true },
  );
  return {
    ...res,
    fromSha,
    headSha: fixture.pr.headSha,
  };
}

export async function demoTriggerCrossCheck(
  owner: string,
  repo: string,
  number: number,
  input: { harnessIds: string[]; focus?: string; reviewSkill?: ReviewSkillSelection },
): Promise<{ started: boolean; jobId: string; prId: string; harnessIds: string[] }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const jobId = `demo-cc-${Date.now()}`;
  const harnessIds = input.harnessIds;
  void (async () => {
    for (const h of harnessIds) {
      emit({ type: 'crosscheck_progress', prId: fixture.pr.id, harnessId: h, status: 'started' });
    }
    await delay(260);
    for (const h of harnessIds) {
      emit({ type: 'crosscheck_progress', prId: fixture.pr.id, harnessId: h, status: 'completed' });
    }
    const result = fixture.crossCheckResult ?? {
      prId: fixture.pr.id,
      headSha: fixture.pr.headSha,
      harnessIds,
      sessionIds: Object.fromEntries(harnessIds.map((h) => [h, fixture.sessions[0]?.id ?? 'demo'])),
      consensusFindings: [],
      singleHarnessFindings: [],
      combinedVerdict: fixture.localState?.latestVerdict ?? 'LGTM',
      combinedRisk: fixture.localState?.latestRisk ?? 'Low',
      createdAt: new Date().toISOString(),
    };
    const now = new Date().toISOString();
    fixture.localState = {
      prId: fixture.pr.id,
      starred: fixture.localState?.starred ?? false,
      lastReviewedSha: fixture.localState?.lastReviewedSha ?? null,
      lastReviewedAt: fixture.localState?.lastReviewedAt ?? null,
      latestVerdict: result.combinedVerdict ?? fixture.localState?.latestVerdict ?? null,
      latestRisk: result.combinedRisk ?? fixture.localState?.latestRisk ?? null,
      latestSummary: fixture.localState?.latestSummary ?? null,
      crossCheckResult: result,
      updatedAt: now,
    };
    emit({ type: 'crosscheck_completed', prId: fixture.pr.id, result });
  })();

  return { started: true, jobId, prId: fixture.pr.id, harnessIds };
}

async function runDemoChatTurn(
  fixture: DemoPrFixture,
  session: ReviewSession,
  question: string,
  explicitModel?: string,
): Promise<void> {
  const now = new Date().toISOString();
  const list = fixture.messagesBySession[session.id] ?? [];
  const userMsg: SessionMessage = {
    id: `demo-msg-u-${Date.now()}`,
    sessionId: session.id,
    role: 'user',
    content: question,
    createdAt: now,
  };
  list.push(userMsg);
  fixture.messagesBySession[session.id] = list;
  const model =
    explicitModel !== undefined
      ? explicitModel.trim() || undefined
      : (session.model ?? undefined);

  emit({
    type: 'session_started',
    sessionId: session.id,
    prId: fixture.pr.id,
    harnessId: session.harnessId,
    ...(model ? { model } : {}),
  });
  await delay(120);
  const reply = generateDemoChatReply(question);
  const chunks = reply.match(/[\s\S]{1,36}/g) ?? [reply];
  for (const delta of chunks) {
    emit({ type: 'text_delta', sessionId: session.id, delta });
    await delay(16);
  }
  const assistantMsg: SessionMessage = {
    id: `demo-msg-a-${Date.now()}`,
    sessionId: session.id,
    role: 'assistant',
    content: reply,
    createdAt: new Date().toISOString(),
  };
  list.push(assistantMsg);
  if (session.mode !== 'chat') {
    session.walkthroughMarkdown = appendFollowUpToWalkthrough(
      session.walkthroughMarkdown,
      question,
      reply,
    );
  }
  session.updatedAt = new Date().toISOString();
  emit({
    type: 'session_completed',
    sessionId: session.id,
    session: { ...session },
  });
}

export async function demoSendSessionFollowUp(
  sessionId: string,
  input: { question: string; model?: string; harnessId?: string },
): Promise<{ started: boolean; jobId: string; sessionId: string }> {
  const found = findSession(sessionId);
  if (!found) {
    throw new Error(`Demo session not found: ${sessionId}`);
  }
  if (input.harnessId && input.harnessId !== found.session.harnessId) {
    throw new Error(
      `Session '${found.session.id}' is locked to harness '${found.session.harnessId}' and cannot switch to '${input.harnessId}'`,
    );
  }
  const jobId = `demo-fu-${Date.now()}`;
  void runDemoChatTurn(found.fixture, found.session, input.question, input.model);
  return { started: true, jobId, sessionId };
}

export async function demoSendPrChat(
  owner: string,
  repo: string,
  number: number,
  input: { question: string; harnessId?: string; model?: string },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const model = input.model?.trim() || null;
  let session = fixture.sessions[0];
  if (!session) {
    const now = new Date().toISOString();
    session = {
      id: `demo-chat-${Date.now()}`,
      prId: fixture.pr.id,
      headSha: fixture.pr.headSha,
      harnessId: input.harnessId ?? 'codex',
      model,
      externalSessionId: `demo-ext-${Date.now()}`,
      mode: 'chat',
      status: 'completed',
      verdict: null,
      risk: null,
      summary: null,
      walkthroughMarkdown: '',
      actionPlan: null,
      toolTrace: [],
      createdAt: now,
      updatedAt: now,
    };
    fixture.sessions.unshift(session);
    fixture.messagesBySession[session.id] = [];
  }
  const jobId = `demo-chat-job-${Date.now()}`;
  void runDemoChatTurn(fixture, session, input.question, input.model);
  return { started: true, jobId, prId: fixture.pr.id };
}

export async function demoCancel(): Promise<{ cancelled: boolean }> {
  return { cancelled: true };
}

export async function demoCreateHumanDraft(
  owner: string,
  repo: string,
  number: number,
  input: {
    file: string;
    line: number;
    startLine?: number;
    side: 'LEFT' | 'RIGHT';
    severity: 'blocking' | 'nit' | 'style';
    body: string;
  },
): Promise<{ draft: DraftComment }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const now = new Date().toISOString();
  const validStartLine =
    typeof input.startLine === 'number' && input.startLine < input.line
      ? input.startLine
      : undefined;
  const draft: DraftComment = {
    id: `demo-draft-${Date.now()}`,
    prId: fixture.pr.id,
    sessionId: fixture.sessions[0]?.id ?? null,
    file: input.file,
    line: input.line,
    ...(validStartLine !== undefined ? { startLine: validStartLine } : {}),
    side: input.side,
    severity: input.severity,
    body: input.body,
    originalBody: input.body,
    isNit: input.severity === 'nit' || /^\s*nit:\s*/i.test(input.body),
    enabled: true,
    source: 'human',
    harnessIds: [],
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  fixture.drafts.push(draft);
  return { draft: { ...draft } };
}

export async function demoUpdateDraft(
  draftId: string,
  patch: Partial<
    Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity' | 'line' | 'side'>
  > & { startLine?: number | null },
): Promise<{ draft: DraftComment }> {
  const found = findDraft(draftId);
  if (!found) {
    throw new Error(`Demo draft not found: ${draftId}`);
  }
  const { startLine, ...rest } = patch;
  Object.assign(found.draft, rest, { updatedAt: new Date().toISOString() });
  if (startLine === null) {
    delete found.draft.startLine;
  } else if (typeof startLine === 'number' && startLine < found.draft.line) {
    found.draft.startLine = startLine;
  } else if (found.draft.startLine !== undefined && found.draft.startLine >= found.draft.line) {
    delete found.draft.startLine;
  }
  if (patch.enabled !== undefined) {
    found.draft.status = patch.enabled ? 'active' : 'disabled';
  }
  return { draft: { ...found.draft } };
}

export async function demoFetchCiCheckLog(
  _owner: string,
  _repo: string,
  _number: number,
  checkId: string,
): Promise<CiCheckLogResponse> {
  await delay(180);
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

export async function demoDeleteDraft(draftId: string): Promise<{ deleted: boolean }> {
  const found = findDraft(draftId);
  if (!found) {
    return { deleted: false };
  }
  found.fixture.drafts = found.fixture.drafts.filter((d) => d.id !== draftId);
  return { deleted: true };
}

export async function demoSavePendingReview(
  owner: string,
  repo: string,
  number: number,
  input: {
    body?: string;
    draftIds?: string[];
    expectedHeadSha?: string;
    replaceExistingPending?: boolean;
  },
): Promise<{ result: PublishReviewResult }> {
  const fixture = findPr(owner, repo, number);
  const count = input.draftIds?.length ?? fixture?.drafts.filter((d) => d.enabled).length ?? 0;
  return {
    result: {
      reviewId: `demo-pending-${Date.now()}`,
      state: 'PENDING',
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      publishedCommentCount: count,
      resolvedThreadCount: 0,
    },
  };
}

export async function demoPublishReview(
  owner: string,
  repo: string,
  number: number,
  input: {
    action: Exclude<PublishReviewAction, 'PENDING'>;
    body: string;
    draftIds?: string[];
    resolveThreadIds?: string[];
    expectedHeadSha?: string;
    replaceExistingPending?: boolean;
    keepUnpublishedDrafts?: boolean;
  },
): Promise<{ result: PublishReviewResult; drafts: DraftComment[] }> {
  const fixture = findPr(owner, repo, number);
  if (!fixture) {
    throw new Error(`Demo PR not found: ${owner}/${repo}#${number}`);
  }
  const idSet = new Set(
    input.draftIds ?? fixture.drafts.filter((d) => d.enabled).map((d) => d.id),
  );
  for (const d of fixture.drafts) {
    if (idSet.has(d.id)) {
      d.status = 'published';
      d.enabled = false;
    } else if (
      !input.keepUnpublishedDrafts &&
      d.source !== 'human' &&
      (d.status === 'active' || d.status === 'disabled')
    ) {
      d.status = 'dropped';
      d.enabled = false;
    }
  }
  const resolveIds = input.resolveThreadIds ?? [];
  for (const t of fixture.threads) {
    if (resolveIds.includes(t.id)) {
      t.isResolved = true;
    }
  }
  const now = new Date().toISOString();
  const nextReviewState: PrReviewState =
    input.action === 'APPROVE'
      ? 'APPROVED'
      : input.action === 'REQUEST_CHANGES'
        ? 'CHANGES_REQUESTED'
        : 'COMMENTED';
  fixture.pr.reviewState = nextReviewState;
  fixture.pr.updatedAt = now;
  fixture.localState = {
    prId: fixture.pr.id,
    starred: fixture.localState?.starred ?? false,
    lastReviewedSha: fixture.pr.headSha,
    lastReviewedAt: now,
    latestVerdict: fixture.localState?.latestVerdict ?? null,
    latestRisk: fixture.localState?.latestRisk ?? null,
    latestSummary: fixture.localState?.latestSummary ?? null,
    crossCheckResult: fixture.localState?.crossCheckResult ?? null,
    updatedAt: now,
  };
  return {
    result: {
      reviewId: `demo-pub-${Date.now()}`,
      state: input.action,
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      publishedCommentCount: idSet.size,
      resolvedThreadCount: resolveIds.length,
    },
    drafts: fixture.drafts
      .filter((d) => d.status === 'active' || d.status === 'disabled')
      .map((d) => ({ ...d })),
  };
}

export function demoSubscribeEvents(
  onEvent: (event: ServerStreamEvent) => void,
  onStatus?: (connected: boolean) => void,
): () => void {
  const state = getState();
  state.listeners.add(onEvent);
  queueMicrotask(() => onStatus?.(true));
  return () => {
    state.listeners.delete(onEvent);
  };
}

export async function demoFetchLocalTargets(): Promise<{
  targets: [];
  localRepos: [];
}> {
  return { targets: [], localRepos: [] };
}

export async function demoAddLocalRepo(_repoPath: string): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoRemoveLocalRepo(_workspaceId: string): Promise<{
  removed: string;
  localRepos: [];
}> {
  return { removed: '', localRepos: [] };
}

export async function demoFetchLocalTargetRefs(): Promise<{
  refs: string[];
  currentBaseRef: string;
}> {
  return { refs: [], currentBaseRef: 'origin/main' };
}

export async function demoFetchLocalTargetBundle(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoSetLocalTargetStarred(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoTriggerLocalReview(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoTriggerLocalVerifyFixes(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoTriggerLocalCrossCheck(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoSendLocalChat(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

export async function demoCreateLocalHumanDraft(): Promise<never> {
  throw new Error('Local repositories are unavailable in static demo mode.');
}

function buildDemoSkillsResponse(target?: SkillsTarget): SkillsResponse {
  const state = getState();
  const repoSkills =
    target?.kind === 'pr'
      ? (DEMO_REPO_SKILLS_BY_SLUG[`${target.owner}/${target.repo}`] ?? [])
      : [];
  return {
    defaultReviewSkill: state.defaultReviewSkill,
    repoReviewSkills: { ...state.repoReviewSkills },
    extraSkillDirs: [...state.extraSkillDirs],
    skills: [...repoSkills, ...DEMO_LOCAL_SKILLS].map((s) => ({ ...s })),
  };
}

export async function demoFetchSkills(target?: SkillsTarget): Promise<SkillsResponse> {
  return buildDemoSkillsResponse(target);
}

export async function demoUpdateSkillsConfig(patch: {
  defaultReviewSkill?: ReviewSkillSelection;
  extraSkillDirs?: string[];
  repoReviewSkill?: { repoKey: string; skill: ReviewSkillSelection | null };
}): Promise<SkillsResponse> {
  const state = getState();
  if (patch.defaultReviewSkill !== undefined) {
    state.defaultReviewSkill = patch.defaultReviewSkill;
  }
  if (patch.extraSkillDirs !== undefined) {
    state.extraSkillDirs = [...patch.extraSkillDirs];
  }
  if (patch.repoReviewSkill !== undefined) {
    const key = normalizeRepoSkillKey(patch.repoReviewSkill.repoKey);
    if (!key) {
      throw new Error('Invalid repository key for review skill.');
    }
    if (patch.repoReviewSkill.skill === null) {
      delete state.repoReviewSkills[key];
    } else {
      state.repoReviewSkills[key] = patch.repoReviewSkill.skill;
    }
  }
  return buildDemoSkillsResponse();
}
