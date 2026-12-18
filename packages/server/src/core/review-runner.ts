import {
  DraftComment,
  PullRequestDetail,
  ReviewActionPlan,
  ReviewHubConfig,
  ReviewSession,
  StreamEvent,
} from '@review-hub/shared';
import { ForgeProvider } from '../forge/provider.js';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from '../harness/driver.js';
import { ReviewHubStore } from '../store/db.js';
import {
  buildFollowUpPrompt,
  buildInitialReviewPrompt,
  parseReviewActionPlan,
} from './action-plan.js';
import { discoverRepoRules, DiscoverRepoRulesResult } from './rules.js';
import { WorktreeManager } from './worktree.js';

export interface ReviewRunnerDependencies {
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
}

export interface RunPrReviewOptions {
  owner: string;
  repo: string;
  number: number;
  harnessId?: string;
  model?: string;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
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

export class ReviewRunner {
  private readonly forge: ForgeProvider;
  private readonly store: ReviewHubStore;
  private readonly worktrees: WorktreeManager;
  private readonly harnesses: HarnessRegistry;
  private readonly config: ReviewHubConfig;

  constructor(deps: ReviewRunnerDependencies) {
    this.forge = deps.forge;
    this.store = deps.store;
    this.worktrees = deps.worktrees;
    this.harnesses = deps.harnesses;
    this.config = deps.config;
  }

  private async resolveDriver(preferredId?: string): Promise<HarnessDriver> {
    if (preferredId) {
      const explicit = this.harnesses.get(preferredId);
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

    const driver = await this.harnesses.getDefaultAvailable(
      this.config.defaultHarness,
    );
    if (!driver) {
      throw new Error(
        'No coding agent harness detected. Install agy, claude, codex, or configure a custom ACP harness.',
      );
    }
    return driver;
  }

  private async consumeHarnessStream(
    stream: AsyncIterable<HarnessEvent>,
    sessionId: string,
    onEvent?: (event: StreamEvent) => void,
  ): Promise<{
    externalSessionId: string | null;
    fullText: string;
    errorMessage: string | null;
  }> {
    let externalSessionId: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;

    for await (const ev of stream) {
      switch (ev.type) {
        case 'session_id':
          externalSessionId = ev.sessionId;
          break;
        case 'text_delta':
          fullText += ev.delta;
          onEvent?.({ type: 'text_delta', sessionId, delta: ev.delta });
          break;
        case 'tool_call':
          onEvent?.({
            type: 'tool_call',
            sessionId,
            toolName: ev.toolName,
            inputSummary: ev.inputSummary,
          });
          break;
        case 'permission_request':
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

    return { externalSessionId, fullText, errorMessage };
  }

  async reviewPullRequest(
    opts: RunPrReviewOptions,
  ): Promise<RunPrReviewResult> {
    const driver = await this.resolveDriver(opts.harnessId);

    const pr = await this.forge.getPullRequest(
      opts.owner,
      opts.repo,
      opts.number,
    );
    const [diff, threads] = await Promise.all([
      this.forge.getPullRequestDiff(
        opts.owner,
        opts.repo,
        opts.number,
        pr.baseSha,
        pr.headSha,
      ),
      this.forge.listReviewThreads(opts.owner, opts.repo, opts.number),
    ]);

    const repoSlug = `${opts.owner}/${opts.repo}`;
    const localRepoPath = this.config.linkedRepos[repoSlug];
    const wt = await this.worktrees.ensurePrWorktree({
      owner: opts.owner,
      repo: opts.repo,
      prNumber: opts.number,
      headSha: pr.headSha,
      localRepoPath,
    });

    const rules = await discoverRepoRules({
      worktreePath: wt.worktreePath,
      changedFiles: diff.files.map((f) => f.path),
      rubricGlobs: this.config.rubricGlobs,
    });

    const prompt = buildInitialReviewPrompt({
      pr,
      diff,
      threads,
      rules,
    });

    const session = this.store.createSession({
      prId: pr.id,
      headSha: pr.headSha,
      harnessId: driver.id,
      mode: 'full',
      status: 'running',
    });
    this.store.appendSessionMessage(session.id, 'user', prompt);
    opts.onEvent?.({
      type: 'session_started',
      sessionId: session.id,
      prId: pr.id,
      harnessId: driver.id,
    });

    let externalSessionId: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;

    try {
      const stream = driver.startSession({
        cwd: wt.worktreePath,
        prompt,
        readOnly: true,
        model: opts.model,
        signal: opts.signal,
      });

      const consumed = await this.consumeHarnessStream(
        stream,
        session.id,
        opts.onEvent,
      );
      externalSessionId = consumed.externalSessionId;
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateSession(session.id, {
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: fullText,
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
        externalSessionId,
        status: opts.signal?.aborted ? 'cancelled' : 'failed',
        walkthroughMarkdown: fullText,
      });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: session.id,
        error: errorMessage,
      });
      throw new Error(`Harness '${driver.id}' review failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText);
    this.store.appendSessionMessage(
      session.id,
      'assistant',
      parsed.walkthroughMarkdown || fullText,
    );

    const updatedSession =
      this.store.updateSession(session.id, {
        externalSessionId,
        status: 'completed',
        verdict: parsed.actionPlan?.verdict ?? null,
        risk: parsed.actionPlan?.risk ?? null,
        summary: parsed.actionPlan?.summary ?? null,
        walkthroughMarkdown: parsed.walkthroughMarkdown,
        actionPlan: parsed.actionPlan,
      }) ?? session;

    let drafts: DraftComment[] = this.store.listDraftsByPr(pr.id);
    if (parsed.actionPlan) {
      drafts = this.store.syncActionPlanDrafts(
        pr.id,
        session.id,
        [driver.id],
        parsed.actionPlan.draft_comments,
        'ai',
      );
      this.store.upsertPrState(pr.id, {
        lastReviewedSha: pr.headSha,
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

    opts.onEvent?.({
      type: 'session_completed',
      sessionId: session.id,
      session: updatedSession,
    });

    return {
      pr,
      worktreePath: wt.worktreePath,
      session: updatedSession,
      actionPlan: parsed.actionPlan,
      drafts,
      rules,
      warnings: parsed.warnings,
    };
  }

  async sendFollowUp(opts: SendFollowUpOptions): Promise<SendFollowUpResult> {
    const existing = this.store.getSession(opts.sessionId);
    if (!existing) {
      throw new Error(`Review session '${opts.sessionId}' not found`);
    }
    if (!existing.externalSessionId) {
      throw new Error(
        `Review session '${opts.sessionId}' has no external harness sessionId to resume`,
      );
    }

    const driver = await this.resolveDriver(existing.harnessId);
    const prRef = this.forge.parsePrUrl(existing.prId);
    if (!prRef) {
      throw new Error(`Invalid PR ID on session: ${existing.prId}`);
    }

    const repoSlug = `${prRef.owner}/${prRef.repo}`;
    const wt = await this.worktrees.ensurePrWorktree({
      owner: prRef.owner,
      repo: prRef.repo,
      prNumber: prRef.number,
      headSha: existing.headSha,
      localRepoPath: this.config.linkedRepos[repoSlug],
    });

    const currentDrafts = this.store.listDraftsByPr(existing.prId);
    const prompt = buildFollowUpPrompt({
      question: opts.question,
      currentDrafts,
    });

    this.store.appendSessionMessage(existing.id, 'user', opts.question);
    this.store.updateSession(existing.id, { status: 'running' });

    let fullText = '';
    let errorMessage: string | null = null;
    try {
      const stream = driver.sendFollowUp({
        sessionId: existing.externalSessionId,
        cwd: wt.worktreePath,
        prompt,
        readOnly: true,
        model: opts.model,
        signal: opts.signal,
      });

      const consumed = await this.consumeHarnessStream(
        stream,
        existing.id,
        opts.onEvent,
      );
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateSession(existing.id, { status: existing.status });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: existing.id,
        error: msg,
      });
      throw err;
    }

    if (errorMessage) {
      this.store.updateSession(existing.id, { status: existing.status });
      opts.onEvent?.({
        type: 'session_error',
        sessionId: existing.id,
        error: errorMessage,
      });
      throw new Error(`Follow-up failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText);
    const answerMarkdown = parsed.walkthroughMarkdown || fullText;
    this.store.appendSessionMessage(existing.id, 'assistant', answerMarkdown);

    const updatedActionPlan = parsed.actionPlan ?? existing.actionPlan;
    // Preserve Turn 1's walkthrough while appending Q&A context if desired, or keep Turn 1's walkthrough intact.
    const updatedSession =
      this.store.updateSession(existing.id, {
        status: 'completed',
        verdict: updatedActionPlan?.verdict ?? existing.verdict,
        risk: updatedActionPlan?.risk ?? existing.risk,
        summary: updatedActionPlan?.summary ?? existing.summary,
        walkthroughMarkdown: existing.walkthroughMarkdown,
        actionPlan: updatedActionPlan,
      }) ?? existing;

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
}
