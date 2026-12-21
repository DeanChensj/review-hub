import type {
  ActiveJobInfo,
  ActiveJobKind,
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

export function applyBatchProgressEvent(
  batch: BatchProgressState | null,
  ev: {
    batchId: string;
    prId: string;
    status: 'started' | 'completed' | 'failed';
  },
): {
  next: BatchProgressState | null;
  finished: boolean;
  completedCount: number;
  failedCount: number;
} {
  if (!batch || batch.batchId !== ev.batchId) {
    return {
      next: batch,
      finished: false,
      completedCount: batch?.completedPrIds.length ?? 0,
      failedCount: batch?.failedPrIds.length ?? 0,
    };
  }

  let completedPrIds = batch.completedPrIds;
  let failedPrIds = batch.failedPrIds;

  if (ev.status === 'completed') {
    if (!completedPrIds.includes(ev.prId)) {
      completedPrIds = [...completedPrIds, ev.prId];
    }
    if (failedPrIds.includes(ev.prId)) {
      failedPrIds = failedPrIds.filter((id) => id !== ev.prId);
    }
  } else if (ev.status === 'failed') {
    if (!failedPrIds.includes(ev.prId)) {
      failedPrIds = [...failedPrIds, ev.prId];
    }
    if (completedPrIds.includes(ev.prId)) {
      completedPrIds = completedPrIds.filter((id) => id !== ev.prId);
    }
  }

  const next: BatchProgressState =
    completedPrIds === batch.completedPrIds && failedPrIds === batch.failedPrIds
      ? batch
      : {
          ...batch,
          completedPrIds,
          failedPrIds,
        };

  const completedCount = next.completedPrIds.length;
  const failedCount = next.failedPrIds.length;
  const finished = next.total > 0 && completedCount + failedCount >= next.total;

  return { next, finished, completedCount, failedCount };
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
