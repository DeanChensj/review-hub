import crypto from 'node:crypto';
import type {
  AutoReviewConfig,
  PullRequestSummary,
  ReviewHubConfig,
  StreamEvent,
} from '@review-hub/shared';
import type { ForgeProvider } from '../forge/provider.js';
import type { ActiveJob } from '../routes/context.js';
import { runTrackedJob } from '../routes/context.js';
import type { ReviewHubStore } from '../store/db.js';
import { computeDeltaStatus, DeltaVerifier } from './delta.js';
import type { ReviewRunner } from './review-runner.js';

export interface AutoReviewStatus {
  enabled: boolean;
  runningPrIds: string[];
  lastRunAt?: string;
}

export interface AutoReviewerOptions {
  forge: ForgeProvider;
  store: ReviewHubStore;
  runner: ReviewRunner;
  deltaVerifier: DeltaVerifier;
  config: ReviewHubConfig;
  activeJobs: Map<string, ActiveJob>;
  broadcast: (event: StreamEvent | Record<string, unknown>) => void;
  demoMode?: boolean;
}

const DEFAULT_AUTO_REVIEW: AutoReviewConfig = {
  enabled: false,
  verifyOnNewCommits: true,
  maxConcurrent: 1,
  maxPerPoll: 3,
  pollIntervalSeconds: 180,
};

function resolveAutoReviewConfig(config: ReviewHubConfig): AutoReviewConfig {
  const cfg = config.autoReview;
  return {
    enabled: cfg?.enabled ?? DEFAULT_AUTO_REVIEW.enabled,
    verifyOnNewCommits:
      cfg?.verifyOnNewCommits ?? DEFAULT_AUTO_REVIEW.verifyOnNewCommits,
    maxConcurrent: cfg?.maxConcurrent ?? DEFAULT_AUTO_REVIEW.maxConcurrent,
    maxPerPoll: cfg?.maxPerPoll ?? DEFAULT_AUTO_REVIEW.maxPerPoll,
    pollIntervalSeconds:
      cfg?.pollIntervalSeconds ?? DEFAULT_AUTO_REVIEW.pollIntervalSeconds,
    harnessId: cfg?.harnessId,
    model: cfg?.model,
  };
}

/**
 * Private-by-default background reviewer that watches requested PRs and
 * triggers local read-only reviews or incremental Delta Verify Fixes passes.
 * Never writes or publishes anything to GitHub.
 */
export class AutoReviewer {
  private readonly forge: ForgeProvider;
  private readonly store: ReviewHubStore;
  private readonly runner: ReviewRunner;
  private readonly deltaVerifier: DeltaVerifier;
  private readonly config: ReviewHubConfig;
  private readonly activeJobs: Map<string, ActiveJob>;
  private readonly broadcast: (event: StreamEvent | Record<string, unknown>) => void;
  private readonly demoMode: boolean;

  private timer: NodeJS.Timeout | null = null;
  private passInFlight = false;
  private lastRunAt: string | undefined;
  private readonly autoJobIds = new Set<string>();
  private readonly runningPrIds = new Set<string>();
  private readonly failedShaKeys = new Set<string>();

  constructor(opts: AutoReviewerOptions) {
    this.forge = opts.forge;
    this.store = opts.store;
    this.runner = opts.runner;
    this.deltaVerifier = opts.deltaVerifier;
    this.config = opts.config;
    this.activeJobs = opts.activeJobs;
    this.broadcast = opts.broadcast;
    this.demoMode = opts.demoMode ?? false;
  }

  getStatus(): AutoReviewStatus {
    const cfg = resolveAutoReviewConfig(this.config);
    return {
      enabled: cfg.enabled,
      runningPrIds: Array.from(this.runningPrIds),
      ...(this.lastRunAt ? { lastRunAt: this.lastRunAt } : {}),
    };
  }

  private emitStatus(): void {
    this.broadcast({
      type: 'auto_review_status',
      ...this.getStatus(),
    });
  }

  start(): void {
    const cfg = resolveAutoReviewConfig(this.config);
    this.clearTimer();
    if (!cfg.enabled || this.demoMode) {
      return;
    }
    const intervalMs = Math.max(30, cfg.pollIntervalSeconds) * 1000;
    this.timer = setInterval(() => {
      void this.runPassNow();
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.clearTimer();
    for (const jobId of this.autoJobIds) {
      const job = this.activeJobs.get(jobId);
      if (job) {
        job.controller.abort();
        this.activeJobs.delete(jobId);
      }
    }
    this.autoJobIds.clear();
    if (this.runningPrIds.size > 0) {
      this.runningPrIds.clear();
      this.emitStatus();
    }
  }

  reconfigure(opts: { runImmediately?: boolean } = {}): void {
    const cfg = resolveAutoReviewConfig(this.config);
    this.clearTimer();
    if (!cfg.enabled) {
      this.stop();
      this.emitStatus();
      return;
    }
    this.start();
    this.emitStatus();
    if (opts.runImmediately && !this.demoMode) {
      void this.runPassNow();
    }
  }

  async runPassNow(): Promise<void> {
    const cfg = resolveAutoReviewConfig(this.config);
    if (!cfg.enabled || this.passInFlight) {
      return;
    }
    this.passInFlight = true;
    try {
      const prs = await this.forge.listReviewRequests({
        limit: 30,
        scope: 'requested',
        watchedRepos: this.config.watchedRepos,
      });
      this.lastRunAt = new Date().toISOString();

      const activePrIds = new Set<string>();
      for (const job of this.activeJobs.values()) {
        activePrIds.add(job.prId);
      }

      const candidates: Array<{
        pr: PullRequestSummary;
        mode: 'full' | 'delta';
        fromSha?: string;
      }> = [];

      for (const pr of prs) {
        if (candidates.length >= cfg.maxPerPoll) {
          break;
        }
        if (pr.isDraft) continue;
        if (activePrIds.has(pr.id)) continue;
        const shaKey = `${pr.id}@${pr.headSha}`;
        if (this.failedShaKeys.has(shaKey)) continue;

        const localState = this.store.getPrState(pr.id);
        if (localState?.dismissed) continue;

        if (!localState?.lastReviewedSha) {
          candidates.push({ pr, mode: 'full' });
        } else if (cfg.verifyOnNewCommits) {
          const delta = computeDeltaStatus(localState, pr.headSha);
          if (delta.available && delta.lastReviewedSha) {
            candidates.push({
              pr,
              mode: 'delta',
              fromSha: delta.lastReviewedSha,
            });
          }
        }
      }

      if (candidates.length === 0) {
        return;
      }

      let cursor = 0;
      const workerCount = Math.min(cfg.maxConcurrent, candidates.length);
      const runWorker = async (): Promise<void> => {
        while (cursor < candidates.length) {
          const latestCfg = resolveAutoReviewConfig(this.config);
          if (!latestCfg.enabled) {
            return;
          }
          const item = candidates[cursor++];
          if (!item) return;

          const { pr, mode, fromSha } = item;
          const jobId = `auto:${crypto.randomUUID()}`;
          const controller = new AbortController();
          const shaKey = `${pr.id}@${pr.headSha}`;

          this.activeJobs.set(jobId, { controller, prId: pr.id });
          this.autoJobIds.add(jobId);
          this.runningPrIds.add(pr.id);
          this.emitStatus();

          const ctxLike = {
            activeJobs: this.activeJobs,
            broadcast: this.broadcast,
          };

          const ok = await runTrackedJob(
            ctxLike as Parameters<typeof runTrackedJob>[0],
            jobId,
            pr.id,
            async (onEvent) => {
              if (mode === 'delta' && fromSha) {
                await this.deltaVerifier.verifyFixes({
                  owner: pr.owner,
                  repo: pr.repo,
                  number: pr.number,
                  baseSha: fromSha,
                  harnessId: latestCfg.harnessId,
                  model: latestCfg.model,
                  signal: controller.signal,
                  onEvent,
                });
              } else {
                await this.runner.reviewPullRequest({
                  owner: pr.owner,
                  repo: pr.repo,
                  number: pr.number,
                  harnessId: latestCfg.harnessId,
                  model: latestCfg.model,
                  signal: controller.signal,
                  onEvent,
                });
              }
            },
          );

          this.autoJobIds.delete(jobId);
          this.runningPrIds.delete(pr.id);
          if (!ok && !controller.signal.aborted) {
            this.failedShaKeys.add(shaKey);
          }
          this.emitStatus();
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } catch {
      // Polling errors (offline / transient gh failures) are silently skipped
      // until the next interval without crashing the daemon.
    } finally {
      this.passInFlight = false;
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
