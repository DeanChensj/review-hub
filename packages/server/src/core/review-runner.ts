import {
  appendFollowUpToWalkthrough,
  CommentSeverity,
  CommentSide,
  CrossCheckResult,
  DEFAULT_MIN_CONFIDENCE,
  DraftComment,
  LocalWorkspaceTarget,
  makeLocalRepoSkillKey,
  makePrRepoSkillKey,
  PullRequestDetail,
  PullRequestDiff,
  resolveConfiguredReviewSkill,
  ReviewActionPlan,
  ReviewHubConfig,
  ReviewPerspective,
  ReviewSession,
  ReviewSessionMode,
  ReviewSkillSelection,
  ReviewThread,
  ReviewVerdict,
  RiskLevel,
  StreamEvent,
  ToolTraceEntry,
} from '@review-hub/shared';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { ForgeProvider } from '../forge/provider.js';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from '../harness/driver.js';
import { classifyHarnessError } from '../harness/errors.js';
import { ReviewHubStore } from '../store/db.js';
import { clusterCrossCheckFindings } from './crosscheck.js';
import {
  buildAdHocChatPrompt,
  buildFollowUpPrompt,
  buildInitialReviewPrompt,
  localToPromptTarget,
  parseReviewActionPlan,
  prToPromptTarget,
  ReviewPromptTarget,
} from './action-plan.js';
import {
  discoverRepoRules,
  DiscoverRepoRulesResult,
  MissingReviewSkillError,
  toReviewContextSources,
} from './rules.js';
import {
  isGitHubDiffTooLargeError,
  resolveLocalRepoPathForPr,
  WorktreeManager,
} from './worktree.js';

export interface ReviewRunnerDependencies {
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  userHomeDir?: string;
  reviewHubHomeDir?: string;
}

export interface PreparedReviewContext {
  target: ReviewPromptTarget;
  pr?: PullRequestDetail;
  localTarget?: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  worktreePath: string;
  rules: DiscoverRepoRulesResult;
  perspective: ReviewPerspective;
  warnings?: string[];
}

export interface PreparedPrContext {
  pr: PullRequestDetail;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  worktreePath: string;
  rules: DiscoverRepoRulesResult;
  warnings?: string[];
}

export interface RunPrReviewOptions {
  owner: string;
  repo: string;
  number: number;
  harnessId?: string;
  model?: string;
  perspective?: ReviewPerspective;
  focus?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
  mode?: ReviewSessionMode;
  skipDraftSync?: boolean;
  preparedContext?: PreparedPrContext;
}

export interface RunLocalReviewOptions {
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  harnessId?: string;
  model?: string;
  focus?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
  mode?: ReviewSessionMode;
  skipDraftSync?: boolean;
  preparedContext?: PreparedReviewContext;
}

export interface CrossCheckPullRequestOptions {
  owner: string;
  repo: string;
  number: number;
  harnessIds: string[];
  model?: string;
  models?: Record<string, string>;
  perspective?: ReviewPerspective;
  focus?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface CrossCheckLocalTargetOptions {
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  harnessIds: string[];
  model?: string;
  models?: Record<string, string>;
  focus?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface RunReviewContextResult {
  target: ReviewPromptTarget;
  worktreePath: string;
  session: ReviewSession;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  rules: DiscoverRepoRulesResult;
  warnings: string[];
}

export interface RunPrReviewResult {
  pr: PullRequestDetail;
  worktreePath: string;
  session: ReviewSession;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  rules: DiscoverRepoRulesResult;
  warnings: string[];
}

export interface RunLocalReviewResult {
  target: LocalWorkspaceTarget;
  worktreePath: string;
  session: ReviewSession;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  rules: DiscoverRepoRulesResult;
  warnings: string[];
}

export interface SendFollowUpOptions {
  sessionId: string;
  question: string;
  model?: string;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface SendFollowUpResult {
  session: ReviewSession;
  answerMarkdown: string;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  warnings: string[];
}

export interface ChatPullRequestOptions {
  owner: string;
  repo: string;
  number: number;
  question: string;
  harnessId?: string;
  model?: string;
  perspective?: ReviewPerspective;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface ChatLocalTargetOptions {
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  question: string;
  harnessId?: string;
  model?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface ChatContextResult {
  target: ReviewPromptTarget;
  worktreePath: string;
  session: ReviewSession;
  answerMarkdown: string;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  warnings: string[];
}

export interface ChatPullRequestResult {
  pr: PullRequestDetail;
  worktreePath: string;
  session: ReviewSession;
  answerMarkdown: string;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  warnings: string[];
}

export function resolveEffectiveModel(
  explicitModel: string | undefined,
  harnessId: string,
  config: ReviewHubConfig,
): string | undefined {
  if (explicitModel !== undefined) {
    const trimmed = explicitModel.trim();
    return trimmed || undefined;
  }
  const configured = config.defaultModels?.[harnessId]?.trim();
  return configured || undefined;
}

export async function resolveHarnessDriver(
  harnesses: HarnessRegistry,
  preferredId?: string,
  configDefaultId?: string,
): Promise<HarnessDriver> {
  if (preferredId) {
    const explicit = harnesses.get(preferredId);
    if (!explicit) {
      throw new Error(`Unknown harness '${preferredId}'`);
    }
    const detected = await explicit.detect();
    if (!detected.available) {
      throw new Error(
        `Harness '${preferredId}' is not available: ${detected.reason ?? 'not found'}`,
      );
    }
    return explicit;
  }

  const driver = await harnesses.getDefaultAvailable(configDefaultId);
  if (!driver) {
    throw new Error(
      'No coding agent harness detected. Install agy, claude, codex, or configure a custom ACP harness.',
    );
  }
  return driver;
}

export async function discoverRepoRulesWithDefaultFallback(
  opts: Omit<Parameters<typeof discoverRepoRules>[0], 'reviewSkill'>,
  explicitReviewSkill: ReviewSkillSelection | undefined,
  defaultReviewSkill: ReviewSkillSelection | undefined,
): Promise<{ rules: DiscoverRepoRulesResult; warning?: string }> {
  const effectiveSkill = explicitReviewSkill ?? defaultReviewSkill;
  try {
    const rules = await discoverRepoRules({
      ...opts,
      reviewSkill: effectiveSkill,
    });
    return { rules };
  } catch (err) {
    if (
      err instanceof MissingReviewSkillError &&
      !explicitReviewSkill &&
      defaultReviewSkill?.mode === 'skill'
    ) {
      const reason = err.message;
      const rules = await discoverRepoRules({
        ...opts,
        reviewSkill: { mode: 'auto' },
      });
      return {
        rules,
        warning: `Default review skill '${defaultReviewSkill.path}' could not be loaded (${reason}); fell back to auto discovery.`,
      };
    }
    throw err;
  }
}

export async function consumeHarnessEventStream(
  stream: AsyncIterable<HarnessEvent>,
  sessionId: string,
  onEvent?: (event: StreamEvent) => void,
): Promise<{
  externalSessionId: string | null;
  resolvedModel: string | null;
  fullText: string;
  errorMessage: string | null;
  toolTrace: ToolTraceEntry[];
}> {
  let externalSessionId: string | null = null;
  let resolvedModel: string | null = null;
  let fullText = '';
  let errorMessage: string | null = null;
  const toolTrace: ToolTraceEntry[] = [];

  for await (const ev of stream) {
    switch (ev.type) {
      case 'session_id':
        externalSessionId = ev.sessionId;
        break;
      case 'model_resolved': {
        const trimmed = ev.model.trim();
        if (trimmed && trimmed !== resolvedModel) {
          resolvedModel = trimmed;
          onEvent?.({ type: 'session_model', sessionId, model: trimmed });
        }
        break;
      }
      case 'text_delta':
        fullText += ev.delta;
        onEvent?.({ type: 'text_delta', sessionId, delta: ev.delta });
        break;
      case 'tool_call':
        toolTrace.push({
          kind: 'tool',
          toolName: ev.toolName,
          detail: ev.inputSummary,
        });
        onEvent?.({
          type: 'tool_call',
          sessionId,
          toolName: ev.toolName,
          inputSummary: ev.inputSummary,
        });
        break;
      case 'permission_request':
        toolTrace.push({
          kind: 'perm',
          toolName: ev.toolName,
          granted: ev.granted,
          detail: ev.reason,
        });
        onEvent?.({
          type: 'permission_request',
          sessionId,
          toolName: ev.toolName,
          granted: ev.granted,
          reason: ev.reason,
        });
        break;
      case 'done':
        if (ev.fullText) {
          fullText = ev.fullText;
        }
        break;
      case 'error':
        errorMessage = ev.error;
        break;
    }
  }

  return { externalSessionId, resolvedModel, fullText, errorMessage, toolTrace };
}

export class ReviewRunner {
  private readonly forge: ForgeProvider;
  private readonly store: ReviewHubStore;
  private readonly worktrees: WorktreeManager;
  private readonly harnesses: HarnessRegistry;
  private readonly config: ReviewHubConfig;
  private readonly userHomeDir?: string;
  private readonly reviewHubHomeDir?: string;

  constructor(deps: ReviewRunnerDependencies) {
    this.forge = deps.forge;
    this.store = deps.store;
    this.worktrees = deps.worktrees;
    this.harnesses = deps.harnesses;
    this.config = deps.config;
    this.userHomeDir = deps.userHomeDir;
    this.reviewHubHomeDir = deps.reviewHubHomeDir;
  }

  private resolveDriver(preferredId?: string): Promise<HarnessDriver> {
    return resolveHarnessDriver(
      this.harnesses,
      preferredId,
      this.config.defaultHarness,
    );
  }

  private consumeHarnessStream(
    stream: AsyncIterable<HarnessEvent>,
    sessionId: string,
    onEvent?: (event: StreamEvent) => void,
  ) {
    return consumeHarnessEventStream(stream, sessionId, onEvent);
  }

  private async preparePrContext(opts: {
    owner: string;
    repo: string;
    number: number;
    reviewSkill?: ReviewSkillSelection;
    fallbackDefaultSkill?: boolean;
  }): Promise<PreparedPrContext> {
    const pr = await this.forge.getPullRequest(
      opts.owner,
      opts.repo,
      opts.number,
    );
    const warnings: string[] = [];
    let diffTooLargeErr: unknown = null;
    const [maybeDiff, threads] = await Promise.all([
      this.forge
        .getPullRequestDiff(
          opts.owner,
          opts.repo,
          opts.number,
          pr.baseSha,
          pr.headSha,
        )
        .catch((err: unknown) => {
          if (isGitHubDiffTooLargeError(err)) {
            diffTooLargeErr = err;
            return null;
          }
          throw err;
        }),
      this.forge.listReviewThreads(opts.owner, opts.repo, opts.number),
    ]);

    const localRepoPath = await resolveLocalRepoPathForPr(
      this.config.linkedRepos,
      this.config.localRepos,
      opts.owner,
      opts.repo,
      this.userHomeDir,
    );
    const wt = await this.worktrees.ensurePrWorktree({
      owner: opts.owner,
      repo: opts.repo,
      prNumber: opts.number,
      headSha: pr.headSha,
      localRepoPath,
    });

    let diff: PullRequestDiff;
    if (maybeDiff !== null) {
      diff = maybeDiff;
    } else {
      if (
        !pr.baseSha ||
        !pr.headSha ||
        typeof this.worktrees?.getPrDiffFromWorktree !== 'function'
      ) {
        throw diffTooLargeErr;
      }
      diff = await this.worktrees.getPrDiffFromWorktree({
        owner: opts.owner,
        repo: opts.repo,
        prNumber: opts.number,
        baseSha: pr.baseSha,
        headSha: pr.headSha,
        localRepoPath,
        existingWorktreePath: wt.worktreePath,
      });
      warnings.push(
        'GitHub diff exceeded API size limit (HTTP 406); generated diff locally from detached worktree.',
      );
    }

    const ruleOpts = {
      worktreePath: wt.worktreePath,
      changedFiles: diff.files.map((f) => f.path),
      rubricGlobs: this.config.rubricGlobs,
      includeUserLocal: this.config.discoverLocalContext ?? true,
      userHomeDir: this.userHomeDir,
      reviewHubHomeDir: this.reviewHubHomeDir,
      extraSkillDirs: this.config.extraSkillDirs,
    };
    const configuredReviewSkill = resolveConfiguredReviewSkill(
      this.config,
      makePrRepoSkillKey(opts.owner, opts.repo),
    );
    const { rules, warning } = opts.fallbackDefaultSkill
      ? await discoverRepoRulesWithDefaultFallback(
          ruleOpts,
          opts.reviewSkill,
          configuredReviewSkill,
        )
      : {
          rules: await discoverRepoRules({
            ...ruleOpts,
            reviewSkill: opts.reviewSkill ?? configuredReviewSkill,
          }),
          warning: undefined,
        };
    if (warning) {
      warnings.push(warning);
    }

    return {
      pr,
      diff,
      threads,
      worktreePath: wt.worktreePath,
      rules,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  private async prepareLocalContext(
    target: LocalWorkspaceTarget,
    diff: PullRequestDiff,
    opts: {
      allowEmptyDiff?: boolean;
      reviewSkill?: ReviewSkillSelection;
      fallbackDefaultSkill?: boolean;
    } = {},
  ): Promise<PreparedReviewContext> {
    if (!opts.allowEmptyDiff && diff.files.length === 0) {
      throw new Error('No local changes to review');
    }

    const ruleOpts = {
      worktreePath: target.repoPath,
      changedFiles: diff.files.map((f) => f.path),
      rubricGlobs: this.config.rubricGlobs,
      includeUserLocal: this.config.discoverLocalContext ?? true,
      userHomeDir: this.userHomeDir,
      reviewHubHomeDir: this.reviewHubHomeDir,
      extraSkillDirs: this.config.extraSkillDirs,
    };
    const configuredReviewSkill = resolveConfiguredReviewSkill(
      this.config,
      makeLocalRepoSkillKey(target.workspaceId),
    );
    const { rules, warning } = opts.fallbackDefaultSkill
      ? await discoverRepoRulesWithDefaultFallback(
          ruleOpts,
          opts.reviewSkill,
          configuredReviewSkill,
        )
      : {
          rules: await discoverRepoRules({
            ...ruleOpts,
            reviewSkill: opts.reviewSkill ?? configuredReviewSkill,
          }),
          warning: undefined,
        };

    return {
      target: localToPromptTarget(target),
      localTarget: target,
      diff,
      threads: [],
      worktreePath: target.repoPath,
      rules,
      perspective: 'self',
      ...(warning ? { warnings: [warning] } : {}),
    };
  }

  private async runReviewContext(
    ctx: PreparedReviewContext,
    opts: {
      harnessId?: string;
      model?: string;
      focus?: string;
      signal?: AbortSignal;
      onEvent?: (event: StreamEvent) => void;
      mode?: ReviewSessionMode;
      skipDraftSync?: boolean;
    },
  ): Promise<RunReviewContextResult> {
    const driver = await this.resolveDriver(opts.harnessId);
    const effectiveModel = resolveEffectiveModel(
      opts.model,
      driver.id,
      this.config,
    );
    const { target, diff, threads, worktreePath, rules, perspective } = ctx;
    const contextSources = toReviewContextSources(rules.files);

    const prompt = buildInitialReviewPrompt({
      target,
      perspective,
      focus: opts.focus,
      diff,
      threads,
      rules,
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });

    const session = this.store.createSession({
      prId: target.id,
      headSha: target.headSha,
      harnessId: driver.id,
      model: effectiveModel ?? null,
      mode: opts.mode ?? 'full',
      status: 'running',
      workspacePath: worktreePath,
    });
    this.store.appendSessionMessage(session.id, 'user', prompt);
    opts.onEvent?.({
      type: 'session_started',
      sessionId: session.id,
      prId: target.id,
      harnessId: driver.id,
      ...(effectiveModel ? { model: effectiveModel } : {}),
    });

    let externalSessionId: string | null = null;
    let resolvedModel: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;
    let toolTrace: ToolTraceEntry[] = [];
    const forwardEvent = (ev: StreamEvent): void => {
      if (ev.type === 'session_model') {
        resolvedModel = ev.model;
      }
      opts.onEvent?.(ev);
    };

    try {
      const stream = driver.startSession({
        cwd: worktreePath,
        prompt,
        readOnly: true,
        model: effectiveModel,
        signal: opts.signal,
      });

      const consumed = await this.consumeHarnessStream(
        stream,
        session.id,
        forwardEvent,
      );
      externalSessionId = consumed.externalSessionId;
      resolvedModel = consumed.resolvedModel;
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
      toolTrace = consumed.toolTrace;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: fullText,
        toolTrace,
        contextSources,
        errorMessage: msg,
        errorKind: classifyHarnessError(msg),
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: session.id,
        error: msg,
      });
      throw err;
    }

    if (errorMessage) {
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: fullText,
        toolTrace,
        contextSources,
        errorMessage,
        errorKind: classifyHarnessError(errorMessage),
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: session.id,
        error: errorMessage,
      });
      throw new Error(`Harness '${driver.id}' review failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText, {
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });
    this.store.appendSessionMessage(
      session.id,
      'assistant',
      parsed.walkthroughMarkdown || fullText,
    );

    const allWarnings = [...(ctx.warnings ?? []), ...parsed.warnings];
    const updatedSession =
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: 'completed',
        verdict: parsed.actionPlan?.verdict ?? null,
        risk: parsed.actionPlan?.risk ?? null,
        summary: parsed.actionPlan?.summary ?? null,
        walkthroughMarkdown: parsed.walkthroughMarkdown,
        actionPlan: parsed.actionPlan,
        toolTrace,
        contextSources,
        ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
        ...(parsed.filteredLowConfidenceCount &&
        parsed.filteredLowConfidenceCount > 0
          ? { filteredLowConfidenceCount: parsed.filteredLowConfidenceCount }
          : {}),
      }) ?? session;

    let drafts: DraftComment[] = this.store.listDraftsByPr(target.id);
    if (parsed.actionPlan && !opts.skipDraftSync) {
      drafts = this.store.syncActionPlanDrafts(
        target.id,
        session.id,
        [driver.id],
        parsed.actionPlan.draft_comments,
        'ai',
      );
      this.store.upsertPrState(target.id, {
        lastReviewedSha: target.headSha,
        lastReviewedAt: new Date().toISOString(),
        latestVerdict: parsed.actionPlan.verdict,
        latestRisk: parsed.actionPlan.risk,
        latestSummary: parsed.actionPlan.summary,
      });
      opts.onEvent?.({
        type: 'action_plan_updated',
        sessionId: session.id,
        actionPlan: parsed.actionPlan,
      });
    }

    if ((opts.mode ?? 'full') === 'full' && !opts.skipDraftSync) {
      this.store.saveCrossCheckResult(target.id, null);
    }

    opts.onEvent?.({
      type: 'session_completed',
      sessionId: session.id,
      session: updatedSession,
    });

    return {
      target,
      worktreePath,
      session: updatedSession,
      actionPlan: parsed.actionPlan,
      drafts,
      rules,
      warnings: allWarnings,
    };
  }

  async reviewPullRequest(
    opts: RunPrReviewOptions,
  ): Promise<RunPrReviewResult> {
    await this.resolveDriver(opts.harnessId);

    const prCtx =
      opts.preparedContext ??
      (await this.preparePrContext({
        owner: opts.owner,
        repo: opts.repo,
        number: opts.number,
        reviewSkill: opts.reviewSkill,
      }));
    const ctx: PreparedReviewContext = {
      target: prToPromptTarget(prCtx.pr),
      pr: prCtx.pr,
      diff: prCtx.diff,
      threads: prCtx.threads,
      worktreePath: prCtx.worktreePath,
      rules: prCtx.rules,
      perspective: opts.perspective ?? 'peer',
      ...(prCtx.warnings ? { warnings: prCtx.warnings } : {}),
    };

    const res = await this.runReviewContext(ctx, opts);
    return {
      pr: prCtx.pr,
      worktreePath: res.worktreePath,
      session: res.session,
      actionPlan: res.actionPlan,
      drafts: res.drafts,
      rules: res.rules,
      warnings: res.warnings,
    };
  }

  async reviewLocalTarget(
    opts: RunLocalReviewOptions,
  ): Promise<RunLocalReviewResult> {
    await this.resolveDriver(opts.harnessId);
    const ctx =
      opts.preparedContext ??
      (await this.prepareLocalContext(opts.target, opts.diff, {
        reviewSkill: opts.reviewSkill,
      }));
    const res = await this.runReviewContext(ctx, opts);
    return {
      target: opts.target,
      worktreePath: res.worktreePath,
      session: res.session,
      actionPlan: res.actionPlan,
      drafts: res.drafts,
      rules: res.rules,
      warnings: res.warnings,
    };
  }

  async sendFollowUp(opts: SendFollowUpOptions): Promise<SendFollowUpResult> {
    const existing = this.store.getSession(opts.sessionId);
    if (!existing) {
      throw new Error(`Review session '${opts.sessionId}' not found`);
    }
    if (existing.status === 'running') {
      throw new Error(
        `Review session '${opts.sessionId}' already has a running turn`,
      );
    }
    if (!existing.externalSessionId) {
      throw new Error(
        `Review session '${opts.sessionId}' has no external harness sessionId to resume`,
      );
    }

    const driver = await this.resolveDriver(existing.harnessId);
    const effectiveModel = resolveEffectiveModel(
      opts.model,
      driver.id,
      this.config,
    );

    let cwd: string | null = null;
    const savedWorkspacePath = this.store.getSessionWorkspacePath(existing.id);
    if (savedWorkspacePath) {
      try {
        await fs.access(savedWorkspacePath);
        cwd = savedWorkspacePath;
      } catch {
        cwd = null;
      }
    }

    if (!cwd) {
      const prRef = this.forge.parsePrUrl(existing.prId);
      if (!prRef) {
        throw new Error(
          `Workspace directory unavailable for session '${opts.sessionId}' (${existing.prId})`,
        );
      }
      const localRepoPath = await resolveLocalRepoPathForPr(
        this.config.linkedRepos,
        this.config.localRepos,
        prRef.owner,
        prRef.repo,
        this.userHomeDir,
      );
      const wt = await this.worktrees.ensurePrWorktree({
        owner: prRef.owner,
        repo: prRef.repo,
        prNumber: prRef.number,
        headSha: existing.headSha,
        localRepoPath,
      });
      cwd = wt.worktreePath;
    }

    const currentDrafts = this.store.listDraftsByPr(existing.prId);
    const prompt = buildFollowUpPrompt({
      question: opts.question,
      currentDrafts,
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });

    if (this.store.getSession(existing.id)?.status === 'running') {
      throw new Error(
        `Review session '${opts.sessionId}' already has a running turn`,
      );
    }
    this.store.appendSessionMessage(existing.id, 'user', opts.question);
    this.store.updateSession(existing.id, { status: 'running' });

    let nextExternalSessionId: string | null = existing.externalSessionId;
    let fullText = '';
    let errorMessage: string | null = null;
    let followUpTrace: ToolTraceEntry[] = [];
    try {
      const stream = driver.sendFollowUp({
        sessionId: existing.externalSessionId,
        cwd,
        prompt,
        readOnly: true,
        model: effectiveModel,
        signal: opts.signal,
      });

      const consumed = await this.consumeHarnessStream(
        stream,
        existing.id,
        opts.onEvent,
      );
      nextExternalSessionId =
        consumed.externalSessionId ?? existing.externalSessionId;
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
      followUpTrace = consumed.toolTrace;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateSession(existing.id, {
        status: existing.status,
        externalSessionId: nextExternalSessionId,
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: existing.id,
        error: msg,
      });
      throw err;
    }

    if (errorMessage) {
      this.store.updateSession(existing.id, {
        status: existing.status,
        externalSessionId: nextExternalSessionId,
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: existing.id,
        error: errorMessage,
      });
      throw new Error(`Follow-up failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText, {
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });
    const answerMarkdown =
      parsed.walkthroughMarkdown || parsed.actionPlan?.summary || fullText;
    this.store.appendSessionMessage(existing.id, 'assistant', answerMarkdown);

    const latest = this.store.getSession(existing.id) ?? existing;
    const updatedActionPlan = parsed.actionPlan ?? latest.actionPlan;
    const combinedTrace = [...(latest.toolTrace ?? []), ...followUpTrace];
    const nextWalkthrough =
      latest.mode !== 'chat' || parsed.actionPlan !== null
        ? appendFollowUpToWalkthrough(
            latest.walkthroughMarkdown,
            opts.question,
            answerMarkdown,
          )
        : latest.walkthroughMarkdown;
    // Preserve Turn 1's walkthrough while incorporating follow-up findings into the review report.
    const followUpWarnings =
      parsed.actionPlan && parsed.warnings.length > 0
        ? Array.from(new Set([...(latest.warnings ?? []), ...parsed.warnings]))
        : undefined;
    const followUpFilteredCount =
      parsed.actionPlan &&
      parsed.filteredLowConfidenceCount &&
      parsed.filteredLowConfidenceCount > 0
        ? (latest.filteredLowConfidenceCount ?? 0) +
          parsed.filteredLowConfidenceCount
        : undefined;
    const updatedSession =
      this.store.updateSession(existing.id, {
        externalSessionId: nextExternalSessionId ?? latest.externalSessionId,
        status: 'completed',
        verdict: updatedActionPlan?.verdict ?? latest.verdict,
        risk: updatedActionPlan?.risk ?? latest.risk,
        summary: updatedActionPlan?.summary ?? latest.summary,
        walkthroughMarkdown: nextWalkthrough,
        actionPlan: updatedActionPlan,
        toolTrace: combinedTrace,
        ...(followUpWarnings ? { warnings: followUpWarnings } : {}),
        ...(followUpFilteredCount !== undefined
          ? { filteredLowConfidenceCount: followUpFilteredCount }
          : {}),
      }) ?? latest;

    let drafts = currentDrafts;
    if (parsed.actionPlan) {
      drafts = this.store.syncActionPlanDrafts(
        existing.prId,
        existing.id,
        [driver.id],
        parsed.actionPlan.draft_comments,
        'ai',
      );
      this.store.upsertPrState(existing.prId, {
        latestVerdict: parsed.actionPlan.verdict,
        latestRisk: parsed.actionPlan.risk,
        latestSummary: parsed.actionPlan.summary,
      });
      opts.onEvent?.({
        type: 'action_plan_updated',
        sessionId: existing.id,
        actionPlan: parsed.actionPlan,
      });
    }

    opts.onEvent?.({
      type: 'session_completed',
      sessionId: existing.id,
      session: updatedSession,
    });

    return {
      session: updatedSession,
      answerMarkdown,
      actionPlan: updatedActionPlan,
      drafts,
      warnings: parsed.warnings,
    };
  }

  private async crossCheckContext(
    preparedContext: PreparedReviewContext,
    opts: {
      harnessIds: string[];
      model?: string;
      models?: Record<string, string>;
      focus?: string;
      signal?: AbortSignal;
      onEvent?: (event: StreamEvent) => void;
    },
  ): Promise<CrossCheckResult> {
    const uniqueHarnesses = Array.from(
      new Set(opts.harnessIds.map((h) => h.trim()).filter(Boolean)),
    );
    if (uniqueHarnesses.length < 2) {
      throw new Error('Cross-check requires at least 2 distinct harnesses');
    }

    if (opts.signal?.aborted) {
      throw new Error('Cross-check cancelled before start');
    }

    await Promise.all(uniqueHarnesses.map((id) => this.resolveDriver(id)));

    if (opts.signal?.aborted) {
      throw new Error('Cross-check cancelled before start');
    }

    const { target } = preparedContext;

    const settled = await Promise.allSettled(
      uniqueHarnesses.map(async (harnessId) => {
        opts.onEvent?.({
          type: 'crosscheck_progress',
          prId: target.id,
          harnessId,
          status: 'started',
        });
        try {
          const result = await this.runReviewContext(preparedContext, {
            harnessId,
            model:
              opts.models &&
              Object.prototype.hasOwnProperty.call(opts.models, harnessId)
                ? opts.models[harnessId]
                : opts.model,
            focus: opts.focus,
            signal: opts.signal,
            mode: 'crosscheck',
            skipDraftSync: true,
            onEvent: opts.onEvent,
          });
          opts.onEvent?.({
            type: 'crosscheck_progress',
            prId: target.id,
            harnessId,
            status: 'completed',
          });
          return { harnessId, result };
        } catch (err) {
          opts.onEvent?.({
            type: 'crosscheck_progress',
            prId: target.id,
            harnessId,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      }),
    );

    const successes: Array<{ harnessId: string; result: RunReviewContextResult }> = [];
    const failures: string[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        successes.push(outcome.value);
      } else {
        failures.push(
          outcome.reason instanceof Error
            ? outcome.reason.message
            : String(outcome.reason),
        );
      }
    }

    if (opts.signal?.aborted) {
      throw new Error('Cross-check cancelled');
    }

    if (successes.length === 0) {
      throw new Error(
        `All cross-check harnesses failed: ${failures.join('; ')}`,
      );
    }

    const sessionIds: Record<string, string> = {};
    for (const s of successes) {
      sessionIds[s.harnessId] = s.result.session.id;
    }

    const verdictRank: Record<ReviewVerdict, number> = {
      LGTM: 1,
      'LGTM with Nits': 2,
      'Needs Work': 3,
    };
    const riskRank: Record<RiskLevel, number> = {
      Low: 1,
      Medium: 2,
      High: 3,
    };

    const { consensusFindings, singleHarnessFindings } =
      clusterCrossCheckFindings(
        successes.map((s) => ({
          harnessId: s.harnessId,
          comments: s.result.actionPlan?.draft_comments ?? [],
        })),
      );

    let combinedVerdict: ReviewVerdict | null = null;
    let combinedRisk: RiskLevel | null = null;
    const summaries: string[] = [];

    for (const s of successes) {
      const plan = s.result.actionPlan;
      if (plan) {
        if (
          combinedVerdict === null ||
          verdictRank[plan.verdict] > verdictRank[combinedVerdict]
        ) {
          combinedVerdict = plan.verdict;
        }
        if (
          combinedRisk === null ||
          riskRank[plan.risk] > riskRank[combinedRisk]
        ) {
          combinedRisk = plan.risk;
        }
        if (plan.summary.trim()) {
          summaries.push(`[${s.harnessId}] ${plan.summary.trim()}`);
        }
      }
    }

    const hasActionPlan = successes.some((s) => s.result.actionPlan !== null);
    if (hasActionPlan) {
      const primarySessionId = (
        successes.find((s) => s.result.actionPlan !== null) ?? successes[0]!
      ).result.session.id;
      const allFindings = [...consensusFindings, ...singleHarnessFindings];
      this.store.syncCrossCheckDrafts(
        target.id,
        primarySessionId,
        allFindings.map((f) => ({
          file: f.file,
          line: f.line,
          ...(typeof f.startLine === 'number' ? { startLine: f.startLine } : {}),
          side: f.side,
          severity: f.severity,
          ...(typeof f.confidence === 'number'
            ? { confidence: f.confidence }
            : {}),
          message: f.message,
          source: f.consensus ? 'consensus' : 'ai',
          harnessIds: f.harnessIds,
          harnessMessages: f.perHarnessMessages,
        })),
      );

      const combinedSummary =
        summaries[0]?.replace(/^\[[^\]]+\]\s*/, '') ??
        `Cross-check across ${successes.map((s) => s.harnessId).join(' + ')}`;

      this.store.upsertPrState(target.id, {
        lastReviewedSha: target.headSha,
        lastReviewedAt: new Date().toISOString(),
        latestVerdict: combinedVerdict,
        latestRisk: combinedRisk,
        latestSummary: combinedSummary,
      });
    }

    const crossCheckResult: CrossCheckResult = {
      prId: target.id,
      headSha: target.headSha,
      harnessIds: uniqueHarnesses,
      sessionIds,
      consensusFindings,
      singleHarnessFindings,
      combinedVerdict,
      combinedRisk,
      createdAt: new Date().toISOString(),
    };

    if (hasActionPlan) {
      this.store.saveCrossCheckResult(target.id, crossCheckResult);
    }

    opts.onEvent?.({
      type: 'crosscheck_completed',
      prId: target.id,
      result: crossCheckResult,
    });

    return crossCheckResult;
  }

  async crossCheckPullRequest(
    opts: CrossCheckPullRequestOptions,
  ): Promise<CrossCheckResult> {
    if (opts.signal?.aborted) {
      throw new Error('Cross-check cancelled before start');
    }
    const uniqueHarnesses = Array.from(
      new Set(opts.harnessIds.map((h) => h.trim()).filter(Boolean)),
    );
    if (uniqueHarnesses.length < 2) {
      throw new Error('Cross-check requires at least 2 distinct harnesses');
    }
    await Promise.all(uniqueHarnesses.map((id) => this.resolveDriver(id)));

    const prCtx = await this.preparePrContext({
      owner: opts.owner,
      repo: opts.repo,
      number: opts.number,
      reviewSkill: opts.reviewSkill,
    });
    const ctx: PreparedReviewContext = {
      target: prToPromptTarget(prCtx.pr),
      pr: prCtx.pr,
      diff: prCtx.diff,
      threads: prCtx.threads,
      worktreePath: prCtx.worktreePath,
      rules: prCtx.rules,
      perspective: opts.perspective ?? 'peer',
      ...(prCtx.warnings ? { warnings: prCtx.warnings } : {}),
    };
    return this.crossCheckContext(ctx, opts);
  }

  async crossCheckLocalTarget(
    opts: CrossCheckLocalTargetOptions,
  ): Promise<CrossCheckResult> {
    if (opts.signal?.aborted) {
      throw new Error('Cross-check cancelled before start');
    }
    const uniqueHarnesses = Array.from(
      new Set(opts.harnessIds.map((h) => h.trim()).filter(Boolean)),
    );
    if (uniqueHarnesses.length < 2) {
      throw new Error('Cross-check requires at least 2 distinct harnesses');
    }
    await Promise.all(uniqueHarnesses.map((id) => this.resolveDriver(id)));

    const ctx = await this.prepareLocalContext(opts.target, opts.diff, {
      reviewSkill: opts.reviewSkill,
    });
    return this.crossCheckContext(ctx, opts);
  }

  private async chatContext(
    ctx: PreparedReviewContext,
    opts: {
      question: string;
      harnessId?: string;
      model?: string;
      signal?: AbortSignal;
      onEvent?: (event: StreamEvent) => void;
    },
  ): Promise<ChatContextResult> {
    const driver = await this.resolveDriver(opts.harnessId);
    const effectiveModel = resolveEffectiveModel(
      opts.model,
      driver.id,
      this.config,
    );
    const { target, diff, threads, worktreePath, rules, perspective } = ctx;
    const contextSources = toReviewContextSources(rules.files);

    const currentDrafts = this.store.listDraftsByPr(target.id);
    const cleanQuestion = opts.question.trim();
    const prompt = buildAdHocChatPrompt({
      target,
      perspective,
      diff,
      threads,
      rules,
      currentDrafts,
      question: cleanQuestion,
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });

    const session = this.store.createSession({
      prId: target.id,
      headSha: target.headSha,
      harnessId: driver.id,
      model: effectiveModel ?? null,
      mode: 'chat',
      status: 'running',
      workspacePath: worktreePath,
    });
    this.store.appendSessionMessage(session.id, 'user', cleanQuestion);
    opts.onEvent?.({
      type: 'session_started',
      sessionId: session.id,
      prId: target.id,
      harnessId: driver.id,
      ...(effectiveModel ? { model: effectiveModel } : {}),
    });
    for (const message of ctx.warnings ?? []) {
      opts.onEvent?.({
        type: 'session_warning',
        sessionId: session.id,
        prId: target.id,
        message,
      });
    }

    let externalSessionId: string | null = null;
    let resolvedModel: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;
    let toolTrace: ToolTraceEntry[] = [];
    const forwardEvent = (ev: StreamEvent): void => {
      if (ev.type === 'session_model') {
        resolvedModel = ev.model;
      }
      opts.onEvent?.(ev);
    };

    try {
      const stream = driver.startSession({
        cwd: worktreePath,
        prompt,
        readOnly: true,
        model: effectiveModel,
        signal: opts.signal,
      });

      const consumed = await this.consumeHarnessStream(
        stream,
        session.id,
        forwardEvent,
      );
      externalSessionId = consumed.externalSessionId;
      resolvedModel = consumed.resolvedModel;
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
      toolTrace = consumed.toolTrace;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: '',
        toolTrace,
        contextSources,
        errorMessage: msg,
        errorKind: classifyHarnessError(msg),
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: session.id,
        error: msg,
      });
      throw err;
    }

    if (errorMessage) {
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: '',
        toolTrace,
        contextSources,
        errorMessage,
        errorKind: classifyHarnessError(errorMessage),
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: session.id,
        error: errorMessage,
      });
      throw new Error(`Harness '${driver.id}' chat failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText, {
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });
    const answerMarkdown = parsed.walkthroughMarkdown || fullText;
    this.store.appendSessionMessage(session.id, 'assistant', answerMarkdown);

    const persistedChatWarnings = [
      ...(ctx.warnings ?? []),
      ...(parsed.actionPlan ? parsed.warnings : []),
    ];
    const updatedSession =
      this.store.updateSession(session.id, {
        ...(resolvedModel ? { model: resolvedModel } : {}),
        externalSessionId,
        status: 'completed',
        verdict: parsed.actionPlan?.verdict ?? null,
        risk: parsed.actionPlan?.risk ?? null,
        summary: parsed.actionPlan?.summary ?? null,
        walkthroughMarkdown: '',
        actionPlan: parsed.actionPlan,
        toolTrace,
        contextSources,
        ...(persistedChatWarnings.length > 0
          ? { warnings: persistedChatWarnings }
          : {}),
        ...(parsed.filteredLowConfidenceCount &&
        parsed.filteredLowConfidenceCount > 0
          ? { filteredLowConfidenceCount: parsed.filteredLowConfidenceCount }
          : {}),
      }) ?? session;

    let drafts = currentDrafts;
    if (parsed.actionPlan) {
      drafts = this.store.syncActionPlanDrafts(
        target.id,
        session.id,
        [driver.id],
        parsed.actionPlan.draft_comments,
        'ai',
      );
      this.store.upsertPrState(target.id, {
        latestVerdict: parsed.actionPlan.verdict,
        latestRisk: parsed.actionPlan.risk,
        latestSummary: parsed.actionPlan.summary,
      });
      opts.onEvent?.({
        type: 'action_plan_updated',
        sessionId: session.id,
        actionPlan: parsed.actionPlan,
      });
    }

    opts.onEvent?.({
      type: 'session_completed',
      sessionId: session.id,
      session: updatedSession,
    });

    return {
      target,
      worktreePath,
      session: updatedSession,
      answerMarkdown,
      actionPlan: parsed.actionPlan,
      drafts,
      warnings: [...(ctx.warnings ?? []), ...parsed.warnings],
    };
  }

  async chatPullRequest(
    opts: ChatPullRequestOptions,
  ): Promise<ChatPullRequestResult> {
    await this.resolveDriver(opts.harnessId);
    const prCtx = await this.preparePrContext({
      owner: opts.owner,
      repo: opts.repo,
      number: opts.number,
      reviewSkill: opts.reviewSkill,
      fallbackDefaultSkill: true,
    });
    const ctx: PreparedReviewContext = {
      target: prToPromptTarget(prCtx.pr),
      pr: prCtx.pr,
      diff: prCtx.diff,
      threads: prCtx.threads,
      worktreePath: prCtx.worktreePath,
      rules: prCtx.rules,
      perspective: opts.perspective ?? 'peer',
      ...(prCtx.warnings ? { warnings: prCtx.warnings } : {}),
    };
    const res = await this.chatContext(ctx, opts);
    return {
      pr: prCtx.pr,
      worktreePath: res.worktreePath,
      session: res.session,
      answerMarkdown: res.answerMarkdown,
      actionPlan: res.actionPlan,
      drafts: res.drafts,
      warnings: res.warnings,
    };
  }

  async chatLocalTarget(
    opts: ChatLocalTargetOptions,
  ): Promise<ChatContextResult> {
    await this.resolveDriver(opts.harnessId);
    const ctx = await this.prepareLocalContext(opts.target, opts.diff, {
      allowEmptyDiff: true,
      reviewSkill: opts.reviewSkill,
      fallbackDefaultSkill: true,
    });
    return this.chatContext(ctx, opts);
  }
}
