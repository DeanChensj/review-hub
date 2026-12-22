import type {
  ActiveJobInfo,
  ActiveJobKind,
  BatchProgressStatus,
  CrossCheckResult,
} from '@review-hub/shared';
import type { LiveActivityItem } from './conversation.js';

export interface PrJobState {
  prId: string;
  status: 'idle' | 'running' | 'failed';
  kind?: ActiveJobKind;
  jobId: string | null;
  sessionId: string | null;
  harnessId: string | null;
  model: string | null;
  isReviewRunning: boolean;
  isChatRunning: boolean;
  crossCheckRunning: boolean;
  crossCheckProgress: Record<string, 'started' | 'completed' | 'failed'>;
  crossCheckMessages: Record<string, string>;
  crossCheckResult: CrossCheckResult | null;
  streamingText: string;
  liveActivity: LiveActivityItem[];
  pendingChatQuestion: string | null;
  pendingChatAnswer: string | null;
  lastError: string | null;
}

export interface BatchProgressState {
  batchId: string;
  total: number;
  completedPrIds: string[];
  failedPrIds: string[];
  skippedPrIds?: string[];
  prIds: string[];
}

export interface PrCardJobStatus {
  status: 'running' | 'failed';
  kind?: ActiveJobKind;
  error?: string;
}

export function createEmptyPrJobState(prId: string): PrJobState {
  return {
    prId,
    status: 'idle',
    jobId: null,
    sessionId: null,
    harnessId: null,
    model: null,
    isReviewRunning: false,
    isChatRunning: false,
    crossCheckRunning: false,
    crossCheckProgress: {},
    crossCheckMessages: {},
    crossCheckResult: null,
    streamingText: '',
    liveActivity: [],
    pendingChatQuestion: null,
    pendingChatAnswer: null,
    lastError: null,
  };
}

export function updatePrJob(
  map: Record<string, PrJobState>,
  prId: string,
  updater: (prev: PrJobState) => PrJobState,
): Record<string, PrJobState> {
  const prev = map[prId] ?? createEmptyPrJobState(prId);
  const next = updater(prev);
  if (next === prev && prId in map) {
    return map;
  }
  return {
    ...map,
    [prId]: next,
  };
}

export function hydrateJobsFromActiveList(
  activeJobs: ActiveJobInfo[],
  existing: Record<string, PrJobState> = {},
): Record<string, PrJobState> {
  let next: Record<string, PrJobState> = { ...existing };

  for (const job of activeJobs) {
    if (job.prId === 'batch') {
      continue;
    }
    const prev = next[job.prId] ?? createEmptyPrJobState(job.prId);
    const sameJob = prev.jobId === job.jobId;
    const isReview =
      job.kind === 'review' || job.kind === 'verify' || job.kind === 'batch';
    const isChat = job.kind === 'chat';
    const isCrossCheck = job.kind === 'crosscheck';

    next[job.prId] = {
      ...prev,
      prId: job.prId,
      status: 'running',
      kind: job.kind,
      jobId: job.jobId,
      sessionId: job.sessionId ?? (sameJob ? prev.sessionId : null),
      harnessId: job.harnessId ?? (sameJob ? prev.harnessId : null),
      model:
        job.model !== undefined
          ? job.model || null
          : sameJob
            ? prev.model
            : null,
      isReviewRunning: isReview,
      isChatRunning: isChat,
      crossCheckRunning: isCrossCheck,
      pendingChatQuestion: sameJob ? prev.pendingChatQuestion : null,
      pendingChatAnswer: sameJob ? prev.pendingChatAnswer : null,
      crossCheckProgress: sameJob ? prev.crossCheckProgress : {},
      crossCheckMessages: sameJob ? prev.crossCheckMessages : {},
      streamingText: sameJob ? prev.streamingText : '',
      liveActivity: sameJob ? prev.liveActivity : [],
      lastError: null,
    };
  }

  return next;
}

export function reconcileJobsWithActiveList(
  activeJobs: ActiveJobInfo[],
  existing: Record<string, PrJobState>,
): Record<string, PrJobState> {
  const activePrIds = new Set(
    activeJobs.filter((job) => job.prId !== 'batch').map((job) => job.prId),
  );
  const cleaned: Record<string, PrJobState> = { ...existing };

  for (const [prId, job] of Object.entries(existing)) {
    const isRunning =
      job.isReviewRunning ||
      job.isChatRunning ||
      job.crossCheckRunning ||
      job.status === 'running';
    if (isRunning && !activePrIds.has(prId)) {
      cleaned[prId] = {
        ...createEmptyPrJobState(prId),
        crossCheckResult: job.crossCheckResult,
      };
    }
  }

  return hydrateJobsFromActiveList(activeJobs, cleaned);
}

const ALREADY_RUNNING_MESSAGE_RE =
  /\balready\s+(?:running|active|in\s+progress)\b|\bactive\s+(?:review\s+)?job\b/i;

export function applyBatchProgressToPrJob(
  prev: PrJobState,
  ev: {
    batchId: string;
    prId: string;
    status: BatchProgressStatus;
    error?: string;
    message?: string;
  },
  batchMeta?: { harnessId: string; model: string | null } | null,
): PrJobState {
  if (ev.status === 'skipped') {
    return prev;
  }
  if (ev.status === 'started') {
    return {
      ...prev,
      status: 'running',
      kind: prev.kind ?? 'review',
      harnessId: prev.harnessId ?? batchMeta?.harnessId ?? null,
      model: prev.harnessId ? prev.model : (batchMeta?.model ?? prev.model),
      isReviewRunning: true,
      lastError: null,
    };
  }
  if (ev.status === 'completed') {
    if (prev.status !== 'running') {
      return prev;
    }
    return {
      ...prev,
      status: 'idle',
      isReviewRunning: false,
      harnessId: null,
      model: null,
    };
  }
  // ev.status === 'failed'
  const errText = ev.error ?? ev.message ?? '';
  if (errText && ALREADY_RUNNING_MESSAGE_RE.test(errText)) {
    return prev;
  }
  if (prev.isChatRunning || prev.crossCheckRunning) {
    return prev;
  }
  const isRunning = prev.status === 'running' || prev.isReviewRunning;
  if (isRunning && prev.jobId !== null && !prev.jobId.startsWith(`${ev.batchId}:`)) {
    return prev;
  }
  return {
    ...prev,
    status: 'failed',
    isReviewRunning: false,
    harnessId: null,
    model: null,
    lastError: prev.lastError ?? (errText || 'Batch review failed'),
  };
}

export function applyBatchProgressEvent(
  batch: BatchProgressState | null,
  ev: {
    batchId: string;
    prId: string;
    status: BatchProgressStatus;
  },
): {
  next: BatchProgressState | null;
  finished: boolean;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
} {
  if (!batch || batch.batchId !== ev.batchId) {
    return {
      next: batch,
      finished: false,
      completedCount: batch?.completedPrIds.length ?? 0,
      failedCount: batch?.failedPrIds.length ?? 0,
      skippedCount: batch?.skippedPrIds?.length ?? 0,
    };
  }

  let completedPrIds = batch.completedPrIds;
  let failedPrIds = batch.failedPrIds;
  let skippedPrIds = batch.skippedPrIds ?? [];

  if (ev.status === 'completed') {
    if (!completedPrIds.includes(ev.prId)) {
      completedPrIds = [...completedPrIds, ev.prId];
    }
    if (failedPrIds.includes(ev.prId)) {
      failedPrIds = failedPrIds.filter((id) => id !== ev.prId);
    }
    if (skippedPrIds.includes(ev.prId)) {
      skippedPrIds = skippedPrIds.filter((id) => id !== ev.prId);
    }
  } else if (ev.status === 'failed') {
    if (!failedPrIds.includes(ev.prId)) {
      failedPrIds = [...failedPrIds, ev.prId];
    }
    if (completedPrIds.includes(ev.prId)) {
      completedPrIds = completedPrIds.filter((id) => id !== ev.prId);
    }
    if (skippedPrIds.includes(ev.prId)) {
      skippedPrIds = skippedPrIds.filter((id) => id !== ev.prId);
    }
  } else if (ev.status === 'skipped') {
    if (
      !skippedPrIds.includes(ev.prId) &&
      !completedPrIds.includes(ev.prId) &&
      !failedPrIds.includes(ev.prId)
    ) {
      skippedPrIds = [...skippedPrIds, ev.prId];
    }
  }

  const unchanged =
    completedPrIds === batch.completedPrIds &&
    failedPrIds === batch.failedPrIds &&
    skippedPrIds === (batch.skippedPrIds ?? []);
  const next: BatchProgressState = unchanged
    ? batch
    : {
        ...batch,
        completedPrIds,
        failedPrIds,
        skippedPrIds,
      };

  const completedCount = next.completedPrIds.length;
  const failedCount = next.failedPrIds.length;
  const skippedCount = next.skippedPrIds?.length ?? 0;
  const finished =
    next.total > 0 && completedCount + failedCount + skippedCount >= next.total;

  return { next, finished, completedCount, failedCount, skippedCount };
}

export function deriveJobStatusByPrId(
  jobsByPrId: Record<string, PrJobState>,
): Record<string, PrCardJobStatus> {
  const out: Record<string, PrCardJobStatus> = {};

  for (const [prId, job] of Object.entries(jobsByPrId)) {
    if (
      job.isReviewRunning ||
      job.isChatRunning ||
      job.crossCheckRunning ||
      job.status === 'running'
    ) {
      out[prId] = {
        status: 'running',
        ...(job.kind ? { kind: job.kind } : {}),
      };
    } else if (job.status === 'failed') {
      out[prId] = {
        status: 'failed',
        ...(job.kind ? { kind: job.kind } : {}),
        ...(job.lastError ? { error: job.lastError } : {}),
      };
    }
  }

  return out;
}

export function applyCrossCheckProgressEvent(
  prev: PrJobState,
  ev: {
    harnessId: string;
    status: 'started' | 'completed' | 'failed';
    message?: string;
  },
): PrJobState {
  const nextMessages = { ...prev.crossCheckMessages };
  const trimmedMsg = ev.message?.trim();
  if (ev.status === 'started') {
    delete nextMessages[ev.harnessId];
  } else if (trimmedMsg) {
    nextMessages[ev.harnessId] = trimmedMsg;
  } else {
    delete nextMessages[ev.harnessId];
  }
  return {
    ...prev,
    crossCheckProgress: {
      ...prev.crossCheckProgress,
      [ev.harnessId]: ev.status,
    },
    crossCheckMessages: nextMessages,
  };
}

/**
 * Records concise streaming activity for a harness during multi-agent CrossCheck
 * without interleaving raw markdown chunks from multiple harnesses.
 */
export function appendCrossCheckStreamingActivity(
  prev: PrJobState,
  harnessId?: string | null,
): PrJobState {
  const cleanHarness = harnessId?.trim() || '';
  const writingLabel = cleanHarness ? `${cleanHarness} · writing` : 'writing';
  const harnessPrefix = cleanHarness ? `${cleanHarness} · ` : '';

  for (let i = prev.liveActivity.length - 1; i >= 0; i -= 1) {
    const item = prev.liveActivity[i]!;
    if (!harnessPrefix) {
      if (item.label === writingLabel) {
        return prev;
      }
      break;
    }
    if (
      item.label.startsWith(harnessPrefix) ||
      item.label.startsWith(`ALLOW ${harnessPrefix}`) ||
      item.label.startsWith(`DENY ${harnessPrefix}`)
    ) {
      if (item.label === writingLabel) {
        return prev;
      }
      break;
    }
  }

  return {
    ...prev,
    liveActivity: [
      ...prev.liveActivity.slice(-80),
      {
        id: `${Date.now()}-${Math.random()}`,
        kind: 'tool',
        label: writingLabel,
        detail: 'Drafting review findings…',
      },
    ],
  };
}

/**
 * Resolves the effective CrossCheckResult for a target, falling back to the
 * persisted SQLite `localState.crossCheckResult` when idle, and hiding stale
 * persisted results while a new CrossCheck or full review is actively running.
 */
export function resolveEffectiveCrossCheckResult(input: {
  currentJob?: PrJobState;
  persistedResult?: CrossCheckResult | null;
}): CrossCheckResult | null {
  if (input.currentJob?.crossCheckResult) {
    return input.currentJob.crossCheckResult;
  }
  if (
    input.currentJob?.crossCheckRunning ||
    (input.currentJob?.isReviewRunning && input.currentJob.kind === 'review')
  ) {
    return null;
  }
  return input.persistedResult ?? null;
}

/**
 * Returns true when the currently selected (harnessId, model) matches the
 * saved global default engine & model from `~/.review-hub/config.json`.
 */
export function isMatchingSavedEngineDefault(input: {
  harnessId: string;
  model: string;
  savedDefaultHarness: string | null;
  savedDefaultModels: Record<string, string>;
}): boolean {
  const currentHarness = input.harnessId.trim();
  const savedHarness = input.savedDefaultHarness?.trim() ?? '';
  if (!currentHarness || !savedHarness || currentHarness !== savedHarness) {
    return false;
  }
  const currentModel = input.model.trim();
  const savedModel = (input.savedDefaultModels[currentHarness] ?? '').trim();
  return currentModel === savedModel;
}

export interface RunningJobsSummary {
  runningPrIds: string[];
  count: number;
  batchDone: number;
  batchTotal: number;
  isBatch: boolean;
  label: string;
}

/**
 * Summarizes active background review/chat/batch jobs for the conditional
 * Global Bar status pill. Returns `null` when idle.
 */
export function summarizeRunningJobs(
  jobStatusByPrId: Record<string, PrCardJobStatus>,
  batchProgress: BatchProgressState | null,
): RunningJobsSummary | null {
  const runningPrIds = Object.entries(jobStatusByPrId)
    .filter(([, info]) => info.status === 'running')
    .map(([prId]) => prId);

  if (batchProgress) {
    const batchDone =
      batchProgress.completedPrIds.length +
      batchProgress.failedPrIds.length +
      (batchProgress.skippedPrIds?.length ?? 0);
    const batchTotal = batchProgress.total;
    return {
      runningPrIds,
      count: Math.max(runningPrIds.length, 1),
      batchDone,
      batchTotal,
      isBatch: true,
      label: batchTotal > 0 ? `Reviewing ${batchDone}/${batchTotal}` : 'Reviewing...',
    };
  }

  if (runningPrIds.length > 0) {
    return {
      runningPrIds,
      count: runningPrIds.length,
      batchDone: 0,
      batchTotal: 0,
      isBatch: false,
      label: `Running ${runningPrIds.length}`,
    };
  }

  return null;
}
