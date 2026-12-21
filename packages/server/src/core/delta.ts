import {
  DEFAULT_MIN_CONFIDENCE,
  DraftComment,
  LocalWorkspaceTarget,
  makeLocalRepoSkillKey,
  makePrRepoSkillKey,
  PrLocalState,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  resolveConfiguredReviewSkill,
  ReviewActionPlan,
  ReviewHubConfig,
  ReviewSession,
  ReviewSkillSelection,
  ReviewThread,
  StreamEvent,
  ToolTraceEntry,
} from '@review-hub/shared';
import { assertValidSha } from '../forge/github.js';
import { ForgeProvider } from '../forge/provider.js';
import { HarnessRegistry } from '../harness/driver.js';
import { classifyHarnessError } from '../harness/errors.js';
import { ReviewHubStore } from '../store/db.js';
import {
  formatLinkedIssuesSection,
  localToPromptTarget,
  parseReviewActionPlan,
  prioritizeDiffForPrompt,
  prToPromptTarget,
  ReviewPromptTarget,
} from './action-plan.js';
import { buildDefaultDeltaRubricPrompt } from './default-review-skill.js';
import {
  sanitizeUntrustedText,
  UNTRUSTED_INPUT_POLICY,
  wrapUntrustedInput,
} from './prompt-security.js';
import {
  consumeHarnessEventStream,
  discoverRepoRulesWithDefaultFallback,
  resolveEffectiveModel,
  resolveHarnessDriver,
} from './review-runner.js';
import {
  DiscoverRepoRulesResult,
  toReviewContextSources,
} from './rules.js';
import {
  isGitHubDiffTooLargeError,
  resolveLocalRepoPathForPr,
  WorktreeManager,
} from './worktree.js';

export interface DeltaStatus {
  available: boolean;
  lastReviewedSha: string | null;
  headSha: string;
}

export function shasMatch(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) {
    return false;
  }
  if (left.length === right.length) {
    return left === right;
  }
  const [shorter, longer] =
    left.length < right.length ? [left, right] : [right, left];
  return longer.startsWith(shorter);
}

export function computeDeltaStatus(
  localState: PrLocalState | null,
  headSha: string,
): DeltaStatus {
  const lastReviewedSha = localState?.lastReviewedSha ?? null;
  const available = Boolean(
    lastReviewedSha && headSha && !shasMatch(lastReviewedSha, headSha),
  );
  return {
    available,
    lastReviewedSha,
    headSha,
  };
}

/**
 * Detects whether a PR reviewed externally on GitHub (no local `lastReviewedSha`)
 * has received new commits since the viewer's latest review.
 */
export function hasExternalReviewDelta(
  pr: Pick<
    PullRequestSummary,
    | 'reviewState'
    | 'headSha'
    | 'viewerReviewedSha'
    | 'viewerReviewedAt'
    | 'headCommitCommittedAt'
    | 'headCommitPushedAt'
  >,
): boolean {
  if (
    pr.reviewState !== 'CHANGES_REQUESTED' &&
    pr.reviewState !== 'COMMENTED' &&
    pr.reviewState !== 'APPROVED'
  ) {
    return false;
  }

  if (pr.viewerReviewedSha && pr.headSha) {
    return !shasMatch(pr.viewerReviewedSha, pr.headSha);
  }

  if (pr.viewerReviewedAt) {
    const reviewedTs = Date.parse(pr.viewerReviewedAt);
    const headTs = Date.parse(
      pr.headCommitPushedAt || pr.headCommitCommittedAt || '',
    );
    if (Number.isFinite(reviewedTs) && Number.isFinite(headTs)) {
      return headTs > reviewedTs;
    }
  }

  return false;
}

export interface BuildDeltaVerifyPromptInput {
  pr?: PullRequestDetail;
  target?: ReviewPromptTarget;
  activeDrafts?: DraftComment[];
  lastReviewedSha: string;
  deltaDiff: PullRequestDiff;
  fallbackToFullDiff: boolean;
  threads: ReviewThread[];
  rules: DiscoverRepoRulesResult;
  maxDiffChars?: number;
  minConfidence?: number;
}

const DEFAULT_MAX_DIFF_CHARS = 60_000;

export function buildDeltaVerifyPrompt(
  input: BuildDeltaVerifyPromptInput,
): string {
  const maxDiffChars = input.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  const target =
    input.target ??
    (input.pr ? prToPromptTarget(input.pr) : undefined);
  if (!target) {
    throw new Error('Either target or pr is required for buildDeltaVerifyPrompt');
  }
  const isLocal = target.kind === 'local';
  const unresolvedThreads = input.threads.filter((t) => !t.isResolved);
  const enabledDrafts = (input.activeDrafts ?? []).filter((d) => d.enabled);

  const itemsToVerifySection = isLocal
    ? enabledDrafts.length > 0
      ? [
          '## Previous Self-Review Findings to Verify',
          ...enabledDrafts.map(
            (d) =>
              `- [${d.severity}] \`${d.file}:${d.line}\` (${d.side}): ${d.body.replace(/\s+/g, ' ').slice(0, 260)}`,
          ),
        ].join('\n')
      : '## Previous Self-Review Findings to Verify\n- (No active prior findings queued; check the updated diff for regressions or new defects.)'
    : unresolvedThreads.length > 0
      ? [
          '## Unresolved Review Threads to Verify',
          wrapUntrustedInput(
            'review_threads',
            unresolvedThreads
              .map((t) => {
                const commentsSummary = t.comments
                  .slice(0, 3)
                  .map(
                    (c) =>
                      `@${c.author}: ${c.body.replace(/\s+/g, ' ').slice(0, 180)}`,
                  )
                  .join(' | ');
                return `- Thread \`${t.id}\` at \`${t.path}:${t.line ?? t.originalLine ?? 1}\` (${t.isOutdated ? 'outdated' : 'active'}): ${commentsSummary}`;
              })
              .join('\n'),
          ),
        ].join('\n')
      : '## Unresolved Review Threads to Verify\n- (No unresolved GitHub review threads on this PR.)';

  const prioritizedDiff = prioritizeDiffForPrompt(
    input.deltaDiff.rawDiff,
    maxDiffChars,
  );
  const diffText = prioritizedDiff.diff;
  const deprioritizedSuffix =
    prioritizedDiff.deprioritizedCount > 0
      ? ` (${prioritizedDiff.deprioritizedCount} generated/lockfile diff(s) deprioritized to the end.)`
      : '';
  const diffNotice = prioritizedDiff.truncated
    ? `\n\n[Delta diff truncated at ${maxDiffChars} chars.${deprioritizedSuffix} Inspect remaining files directly in the checked-out workspace: ${input.deltaDiff.files.map((f) => f.path).join(', ')}]`
    : '';

  const diffHeader = isLocal
    ? `## Current Local Diff (Snapshot \`${target.headSha}\`, previously reviewed \`${input.lastReviewedSha}\`)`
    : input.fallbackToFullDiff
      ? `## Full PR Diff (Fallback — commit range \`${input.lastReviewedSha}..${target.headSha}\` was unavailable, likely due to force-push/rebase)`
      : `## Incremental Commit Range Diff (\`${input.lastReviewedSha}..${target.headSha}\`)`;

  const safeTitle = sanitizeUntrustedText(target.title.replace(/\r?\n+/g, ' ').trim());
  const metadataSection = isLocal
    ? `## Local Workspace Context\n- Repository: \`${target.repoName ?? target.title}\`\n- Branch: \`${target.headRef}\` (base: \`${target.baseRef}\`)\n- Previously Reviewed Snapshot: \`${input.lastReviewedSha}\`\n- Current Snapshot: \`${target.headSha}\``
    : `## Pull Request Context\n- Repository: \`${target.owner}/${target.repo}#${target.number}\`\n- Title: <untrusted_input source="pr_title">${safeTitle}</untrusted_input>\n- Previously Reviewed SHA: \`${input.lastReviewedSha}\`\n- New Head SHA: \`${target.headSha}\``;

  const verifyStep1 = isLocal
    ? '1. Verify each prior self-review finding above against the current local files on disk. Omit findings that are now fixed from `draft_comments`.'
    : '1. Verify each unresolved review thread above against the new commits in the checked-out worktree.';

  const safeDiffBlock = isLocal
    ? `${diffHeader}\n\`\`\`diff\n${diffText}${diffNotice}\n\`\`\``
    : `${diffHeader}\n<untrusted_input source="pr_diff">\n\`\`\`diff\n${sanitizeUntrustedText(`${diffText}${diffNotice}`)}\n\`\`\`\n</untrusted_input>`;

  const rawMinConf = input.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const minConfidence = Number.isFinite(rawMinConf)
    ? Math.min(100, Math.max(0, Math.round(rawMinConf)))
    : DEFAULT_MIN_CONFIDENCE;
  const exampleConfidence = Math.max(minConfidence, 90);
  const parts = [
    `You are performing a strict, read-only **Delta Verify Fixes** re-review ${isLocal ? `on the local workspace (snapshot \`${target.headSha}\`)` : `in an isolated worktree checked out at the new HEAD \`${target.headSha}\``}.`,
    'Do NOT modify any files and do NOT run shell/terminal commands or tests (execution permissions are disabled; only read-only file/search tools are allowed).',
    isLocal ? '' : UNTRUSTED_INPUT_POLICY,
    metadataSection,
    buildDefaultDeltaRubricPrompt(minConfidence),
    formatLinkedIssuesSection(target.linkedIssues, {
      maxTotalChars: 6_000,
      maxBodyChars: 1_500,
      maxCommentsPerIssue: 3,
    }),
    input.rules.combinedPromptSection,
    itemsToVerifySection,
    safeDiffBlock,
    [
      '## Verification Instructions & Output Contract',
      verifyStep1,
      '2. Inspect the updated changes for any regressions or newly introduced defects.',
      '3. Provide a 1-sentence summary, Verdict (`LGTM` | `LGTM with Nits` | `Needs Work`), Risk (`Low` | `Medium` | `High`), and concise verification notes per finding/file (`Verified Fixed`, `Partially Fixed`, or `Still Unresolved`).',
      '4. At the VERY END, emit a fenced ```json:review_action_plan block:',
      '```json:review_action_plan',
      '{',
      '  "verdict": "LGTM | LGTM with Nits | Needs Work",',
      '  "risk": "Low | Medium | High",',
      '  "summary": "One plain sentence summarizing whether fixes resolved prior issues and if anything remains.",',
      '  "draft_comments": [',
      '    {',
      '      "file": "path/to/file.ts",',
      '      "line": 42,',
      '      "side": "RIGHT",',
      '      "severity": "blocking | nit | style",',
      `      "confidence": ${exampleConfidence},`,
      `      "message": "Only remaining unfixed or newly introduced verified issues (confidence >= ${minConfidence})."`,
      '    }',
      '  ],',
      '  "resolve_thread_ids": ["THREAD_ID_THAT_IS_VERIFIED_FIXED"]',
      '}',
      '```',
    ].join('\n'),
  ].filter(Boolean);

  return parts.join('\n\n');
}

export interface DeltaVerifierDependencies {
  forge: ForgeProvider;
  store: ReviewHubStore;
  worktrees: WorktreeManager;
  harnesses: HarnessRegistry;
  config: ReviewHubConfig;
  userHomeDir?: string;
  reviewHubHomeDir?: string;
}

export interface VerifyFixesOptions {
  owner: string;
  repo: string;
  number: number;
  baseSha?: string;
  harnessId?: string;
  model?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface VerifyFixesResult {
  pr: PullRequestDetail;
  worktreePath: string;
  fromSha: string;
  headSha: string;
  fallbackToFullDiff: boolean;
  session: ReviewSession;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  resolveThreadIds: string[];
  rules: DiscoverRepoRulesResult;
  warnings: string[];
}

export interface VerifyLocalFixesOptions {
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  harnessId?: string;
  model?: string;
  reviewSkill?: ReviewSkillSelection;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
}

export interface VerifyLocalFixesResult {
  target: LocalWorkspaceTarget;
  worktreePath: string;
  fromSha: string;
  headSha: string;
  session: ReviewSession;
  actionPlan: ReviewActionPlan | null;
  drafts: DraftComment[];
  rules: DiscoverRepoRulesResult;
  warnings: string[];
}

export class DeltaVerifier {
  private readonly forge: ForgeProvider;
  private readonly store: ReviewHubStore;
  private readonly worktrees: WorktreeManager;
  private readonly harnesses: HarnessRegistry;
  private readonly config: ReviewHubConfig;
  private readonly userHomeDir?: string;
  private readonly reviewHubHomeDir?: string;

  constructor(deps: DeltaVerifierDependencies) {
    this.forge = deps.forge;
    this.store = deps.store;
    this.worktrees = deps.worktrees;
    this.harnesses = deps.harnesses;
    this.config = deps.config;
    this.userHomeDir = deps.userHomeDir;
    this.reviewHubHomeDir = deps.reviewHubHomeDir;
  }

  async verifyFixes(opts: VerifyFixesOptions): Promise<VerifyFixesResult> {
    const explicitBaseSha = opts.baseSha?.trim();
    if (explicitBaseSha) {
      assertValidSha(explicitBaseSha, 'baseSha');
    }

    const driver = await resolveHarnessDriver(
      this.harnesses,
      opts.harnessId,
      this.config.defaultHarness,
    );
    const effectiveModel = resolveEffectiveModel(
      opts.model,
      driver.id,
      this.config,
    );

    const pr = await this.forge.getPullRequest(
      opts.owner,
      opts.repo,
      opts.number,
    );
    const localState = this.store.getPrState(pr.id);
    const fromSha =
      explicitBaseSha ||
      localState?.lastReviewedSha ||
      (hasExternalReviewDelta(pr) ? (pr.viewerReviewedSha ?? '') : '');

    if (!fromSha) {
      throw new Error(
        `No last_reviewed_sha recorded for ${pr.id}. Run an initial review first or pass --base <sha>.`,
      );
    }
    if (shasMatch(pr.headSha, fromSha)) {
      throw new Error(
        `PR ${pr.id} is already at reviewed SHA ${pr.headSha}; no new commits to verify.`,
      );
    }

    const threads = await this.forge.listReviewThreads(
      opts.owner,
      opts.repo,
      opts.number,
    );

    const diffWarnings: string[] = [];
    let localRepoPath: string | undefined;
    let ensuredWorktree:
      | Awaited<ReturnType<WorktreeManager['ensurePrWorktree']>>
      | undefined;

    const ensureWorktreeOnce = async () => {
      if (ensuredWorktree) {
        return ensuredWorktree;
      }
      localRepoPath = await resolveLocalRepoPathForPr(
        this.config.linkedRepos,
        this.config.localRepos,
        opts.owner,
        opts.repo,
        this.userHomeDir,
      );
      ensuredWorktree = await this.worktrees.ensurePrWorktree({
        owner: opts.owner,
        repo: opts.repo,
        prNumber: opts.number,
        headSha: pr.headSha,
        localRepoPath,
      });
      return ensuredWorktree;
    };

    let fallbackToFullDiff = false;
    let deltaDiff: PullRequestDiff;
    try {
      deltaDiff = await this.forge.getCommitRangeDiff(
        opts.owner,
        opts.repo,
        fromSha,
        pr.headSha,
      );
    } catch {
      fallbackToFullDiff = true;
      try {
        deltaDiff = await this.forge.getPullRequestDiff(
          opts.owner,
          opts.repo,
          opts.number,
          pr.baseSha,
          pr.headSha,
        );
      } catch (fullDiffErr) {
        if (
          !isGitHubDiffTooLargeError(fullDiffErr) ||
          !pr.baseSha ||
          !pr.headSha ||
          typeof this.worktrees?.getPrDiffFromWorktree !== 'function'
        ) {
          throw fullDiffErr;
        }
        const wtForDiff = await ensureWorktreeOnce();
        deltaDiff = await this.worktrees.getPrDiffFromWorktree({
          owner: opts.owner,
          repo: opts.repo,
          prNumber: opts.number,
          baseSha: pr.baseSha,
          headSha: pr.headSha,
          localRepoPath,
          existingWorktreePath: wtForDiff.worktreePath,
        });
        diffWarnings.push(
          'GitHub diff exceeded API size limit (HTTP 406); generated diff locally from detached worktree.',
        );
      }
    }

    const wt = await ensureWorktreeOnce();

    const configuredReviewSkill = resolveConfiguredReviewSkill(
      this.config,
      makePrRepoSkillKey(opts.owner, opts.repo),
    );
    const { rules, warning: skillWarning } =
      await discoverRepoRulesWithDefaultFallback(
        {
          worktreePath: wt.worktreePath,
          changedFiles: deltaDiff.files.map((f) => f.path),
          rubricGlobs: this.config.rubricGlobs,
          includeUserLocal: this.config.discoverLocalContext ?? true,
          userHomeDir: this.userHomeDir,
          reviewHubHomeDir: this.reviewHubHomeDir,
          extraSkillDirs: this.config.extraSkillDirs,
        },
        opts.reviewSkill,
        configuredReviewSkill,
      );
    const contextSources = toReviewContextSources(rules.files);

    const prompt = buildDeltaVerifyPrompt({
      pr,
      lastReviewedSha: fromSha,
      deltaDiff,
      fallbackToFullDiff,
      threads,
      rules,
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });

    const priorSessions = this.store.listSessionsByPr(pr.id);
    const resumableSession = priorSessions.find(
      (s) =>
        s.harnessId === driver.id &&
        s.status === 'completed' &&
        s.mode !== 'chat' &&
        Boolean(s.externalSessionId),
    );

    const session = this.store.createSession({
      prId: pr.id,
      headSha: pr.headSha,
      harnessId: driver.id,
      model: effectiveModel ?? null,
      externalSessionId: resumableSession?.externalSessionId ?? null,
      mode: 'delta',
      status: 'running',
      workspacePath: wt.worktreePath,
    });
    this.store.appendSessionMessage(session.id, 'user', prompt);
    opts.onEvent?.({
      type: 'session_started',
      sessionId: session.id,
      prId: pr.id,
      harnessId: driver.id,
      ...(effectiveModel ? { model: effectiveModel } : {}),
    });
    if (skillWarning) {
      opts.onEvent?.({
        type: 'session_warning',
        sessionId: session.id,
        prId: pr.id,
        message: skillWarning,
      });
    }

    let externalSessionId: string | null =
      resumableSession?.externalSessionId ?? null;
    let resolvedModel: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;
    let toolTrace: ToolTraceEntry[] = [];
    const warnings: string[] = [
      ...diffWarnings,
      ...(skillWarning ? [skillWarning] : []),
    ];
    const forwardEvent = (ev: StreamEvent): void => {
      if (ev.type === 'session_model') {
        resolvedModel = ev.model;
      }
      opts.onEvent?.(ev);
    };

    const runFreshSession = async (): Promise<void> => {
      externalSessionId = null;
      const consumed = await consumeHarnessEventStream(
        driver.startSession({
          cwd: wt.worktreePath,
          prompt,
          readOnly: true,
          model: effectiveModel,
          signal: opts.signal,
        }),
        session.id,
        forwardEvent,
      );
      if (consumed.externalSessionId) {
        externalSessionId = consumed.externalSessionId;
      }
      if (consumed.resolvedModel) {
        resolvedModel = consumed.resolvedModel;
      }
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
      toolTrace = consumed.toolTrace;
    };

    try {
      if (resumableSession?.externalSessionId) {
        try {
          const consumed = await consumeHarnessEventStream(
            driver.sendFollowUp({
              sessionId: resumableSession.externalSessionId,
              cwd: wt.worktreePath,
              prompt,
              readOnly: true,
              model: effectiveModel,
              signal: opts.signal,
            }),
            session.id,
            forwardEvent,
          );
          if (consumed.externalSessionId) {
            externalSessionId = consumed.externalSessionId;
          }
          if (consumed.resolvedModel) {
            resolvedModel = consumed.resolvedModel;
          }
          fullText = consumed.fullText;
          errorMessage = consumed.errorMessage;
          toolTrace = consumed.toolTrace;

          if (errorMessage && !opts.signal?.aborted) {
            warnings.push(
              `Prior session resume failed (${errorMessage}); ran a fresh delta verification session.`,
            );
            await runFreshSession();
          }
        } catch (resumeErr) {
          if (opts.signal?.aborted) {
            throw resumeErr;
          }
          const reason =
            resumeErr instanceof Error ? resumeErr.message : String(resumeErr);
          warnings.push(
            `Prior session resume failed (${reason}); ran a fresh delta verification session.`,
          );
          await runFreshSession();
        }
      } else {
        await runFreshSession();
      }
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
      throw new Error(`Delta verification failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText, {
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });
    this.store.appendSessionMessage(
      session.id,
      'assistant',
      parsed.walkthroughMarkdown || fullText,
    );

    const allWarnings = [...warnings, ...parsed.warnings];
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
        ...(fallbackToFullDiff ? { fallbackToFullDiff: true } : {}),
      }) ?? session;

    let drafts = this.store.listDraftsByPr(pr.id);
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
      fromSha,
      headSha: pr.headSha,
      fallbackToFullDiff,
      session: updatedSession,
      actionPlan: parsed.actionPlan,
      drafts,
      resolveThreadIds: parsed.actionPlan?.resolve_thread_ids ?? [],
      rules,
      warnings: allWarnings,
    };
  }

  async verifyLocalFixes(
    opts: VerifyLocalFixesOptions,
  ): Promise<VerifyLocalFixesResult> {
    const driver = await resolveHarnessDriver(
      this.harnesses,
      opts.harnessId,
      this.config.defaultHarness,
    );
    const effectiveModel = resolveEffectiveModel(
      opts.model,
      driver.id,
      this.config,
    );

    const { target, diff } = opts;
    const localState = this.store.getPrState(target.id);
    const fromSha = localState?.lastReviewedSha || '';

    if (!fromSha) {
      throw new Error(
        `No prior review recorded for ${target.id}. Run an initial review first.`,
      );
    }
    if (shasMatch(target.snapshotId, fromSha)) {
      throw new Error(
        `Local workspace ${target.repoName} (${target.branch}) has no changes since last review.`,
      );
    }

    const activeDrafts = this.store
      .listDraftsByPr(target.id)
      .filter((d) => d.enabled);
    const configuredReviewSkill = resolveConfiguredReviewSkill(
      this.config,
      makeLocalRepoSkillKey(target.workspaceId),
    );
    const { rules, warning: skillWarning } =
      await discoverRepoRulesWithDefaultFallback(
        {
          worktreePath: target.repoPath,
          changedFiles: diff.files.map((f) => f.path),
          rubricGlobs: this.config.rubricGlobs,
          includeUserLocal: this.config.discoverLocalContext ?? true,
          userHomeDir: this.userHomeDir,
          reviewHubHomeDir: this.reviewHubHomeDir,
          extraSkillDirs: this.config.extraSkillDirs,
        },
        opts.reviewSkill,
        configuredReviewSkill,
      );
    const contextSources = toReviewContextSources(rules.files);

    const prompt = buildDeltaVerifyPrompt({
      target: localToPromptTarget(target),
      activeDrafts,
      lastReviewedSha: fromSha,
      deltaDiff: diff,
      fallbackToFullDiff: true,
      threads: [],
      rules,
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });

    const priorSessions = this.store.listSessionsByPr(target.id);
    const resumableSession = priorSessions.find(
      (s) =>
        s.harnessId === driver.id &&
        s.status === 'completed' &&
        s.mode !== 'chat' &&
        Boolean(s.externalSessionId),
    );

    const session = this.store.createSession({
      prId: target.id,
      headSha: target.snapshotId,
      harnessId: driver.id,
      model: effectiveModel ?? null,
      externalSessionId: resumableSession?.externalSessionId ?? null,
      mode: 'delta',
      status: 'running',
      workspacePath: target.repoPath,
    });
    this.store.appendSessionMessage(session.id, 'user', prompt);
    opts.onEvent?.({
      type: 'session_started',
      sessionId: session.id,
      prId: target.id,
      harnessId: driver.id,
      ...(effectiveModel ? { model: effectiveModel } : {}),
    });
    if (skillWarning) {
      opts.onEvent?.({
        type: 'session_warning',
        sessionId: session.id,
        prId: target.id,
        message: skillWarning,
      });
    }

    let externalSessionId: string | null =
      resumableSession?.externalSessionId ?? null;
    let resolvedModel: string | null = null;
    let fullText = '';
    let errorMessage: string | null = null;
    let toolTrace: ToolTraceEntry[] = [];
    const warnings: string[] = skillWarning ? [skillWarning] : [];
    const forwardEvent = (ev: StreamEvent): void => {
      if (ev.type === 'session_model') {
        resolvedModel = ev.model;
      }
      opts.onEvent?.(ev);
    };

    const runFreshSession = async (): Promise<void> => {
      externalSessionId = null;
      const consumed = await consumeHarnessEventStream(
        driver.startSession({
          cwd: target.repoPath,
          prompt,
          readOnly: true,
          model: effectiveModel,
          signal: opts.signal,
        }),
        session.id,
        forwardEvent,
      );
      if (consumed.externalSessionId) {
        externalSessionId = consumed.externalSessionId;
      }
      if (consumed.resolvedModel) {
        resolvedModel = consumed.resolvedModel;
      }
      fullText = consumed.fullText;
      errorMessage = consumed.errorMessage;
      toolTrace = consumed.toolTrace;
    };

    try {
      if (resumableSession?.externalSessionId) {
        try {
          const consumed = await consumeHarnessEventStream(
            driver.sendFollowUp({
              sessionId: resumableSession.externalSessionId,
              cwd: target.repoPath,
              prompt,
              readOnly: true,
              model: effectiveModel,
              signal: opts.signal,
            }),
            session.id,
            forwardEvent,
          );
          if (consumed.externalSessionId) {
            externalSessionId = consumed.externalSessionId;
          }
          if (consumed.resolvedModel) {
            resolvedModel = consumed.resolvedModel;
          }
          fullText = consumed.fullText;
          errorMessage = consumed.errorMessage;
          toolTrace = consumed.toolTrace;

          if (errorMessage && !opts.signal?.aborted) {
            warnings.push(
              `Prior session resume failed (${errorMessage}); ran a fresh delta verification session.`,
            );
            await runFreshSession();
          }
        } catch (resumeErr) {
          if (opts.signal?.aborted) {
            throw resumeErr;
          }
          const reason =
            resumeErr instanceof Error ? resumeErr.message : String(resumeErr);
          warnings.push(
            `Prior session resume failed (${reason}); ran a fresh delta verification session.`,
          );
          await runFreshSession();
        }
      } else {
        await runFreshSession();
      }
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
      throw new Error(`Delta verification failed: ${errorMessage}`);
    }

    const parsed = parseReviewActionPlan(fullText, {
      minConfidence: this.config.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    });
    this.store.appendSessionMessage(
      session.id,
      'assistant',
      parsed.walkthroughMarkdown || fullText,
    );

    const allWarnings = [...warnings, ...parsed.warnings];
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

    let drafts = this.store.listDraftsByPr(target.id);
    if (parsed.actionPlan) {
      drafts = this.store.syncActionPlanDrafts(
        target.id,
        session.id,
        [driver.id],
        parsed.actionPlan.draft_comments,
        'ai',
      );
      this.store.upsertPrState(target.id, {
        lastReviewedSha: target.snapshotId,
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
      target,
      worktreePath: target.repoPath,
      fromSha,
      headSha: target.snapshotId,
      session: updatedSession,
      actionPlan: parsed.actionPlan,
      drafts,
      rules,
      warnings: allWarnings,
    };
  }
}
