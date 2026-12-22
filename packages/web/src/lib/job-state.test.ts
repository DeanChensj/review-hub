import { describe, expect, it } from 'vitest';
import {
  appendCrossCheckStreamingActivity,
  applyBatchProgressEvent,
  applyBatchProgressToPrJob,
  applyCrossCheckProgressEvent,
  createEmptyPrJobState,
  deriveJobStatusByPrId,
  hydrateJobsFromActiveList,
  isMatchingSavedEngineDefault,
  reconcileJobsWithActiveList,
  resolveEffectiveCrossCheckResult,
  summarizeRunningJobs,
  updatePrJob,
} from './job-state.js';

describe('job-state helpers', () => {
  it('hydrates active jobs including per-PR batch jobs and ignores placeholder batch', () => {
    const existing = updatePrJob({}, 'o/r#1', (prev) => ({
      ...prev,
      jobId: 'job-1',
      streamingText: 'partial output',
      liveActivity: [{ id: 'a1', kind: 'tool', label: 'read_file' }],
    }));

    const hydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'job-1',
          prId: 'o/r#1',
          kind: 'review',
          sessionId: 'sess-1',
          startedAt: '2026-12-19T00:00:00.000Z',
        },
        {
          jobId: 'job-2',
          prId: 'o/r#2',
          kind: 'verify',
          startedAt: '2026-12-19T00:00:01.000Z',
        },
        {
          jobId: 'job-3',
          prId: 'o/r#3',
          kind: 'chat',
          sessionId: 'sess-3',
          startedAt: '2026-12-19T00:00:02.000Z',
        },
        {
          jobId: 'job-4',
          prId: 'o/r#4',
          kind: 'crosscheck',
          startedAt: '2026-12-19T00:00:03.000Z',
        },
        {
          jobId: 'batch-pr-5',
          prId: 'o/r#5',
          kind: 'batch',
          startedAt: '2026-12-19T00:00:04.000Z',
        },
        {
          jobId: 'batch-1',
          prId: 'batch',
          kind: 'batch',
          startedAt: '2026-12-19T00:00:05.000Z',
        },
      ],
      existing,
    );

    expect(hydrated['o/r#1']).toMatchObject({
      status: 'running',
      kind: 'review',
      jobId: 'job-1',
      sessionId: 'sess-1',
      isReviewRunning: true,
      isChatRunning: false,
      crossCheckRunning: false,
      streamingText: 'partial output',
    });
    expect(hydrated['o/r#1']?.liveActivity).toHaveLength(1);
    expect(hydrated['o/r#2']).toMatchObject({
      status: 'running',
      kind: 'verify',
      isReviewRunning: true,
      isChatRunning: false,
      crossCheckRunning: false,
    });
    expect(hydrated['o/r#3']).toMatchObject({
      status: 'running',
      kind: 'chat',
      sessionId: 'sess-3',
      isReviewRunning: false,
      isChatRunning: true,
      crossCheckRunning: false,
    });
    expect(hydrated['o/r#4']).toMatchObject({
      status: 'running',
      kind: 'crosscheck',
      isReviewRunning: false,
      isChatRunning: false,
      crossCheckRunning: true,
    });
    expect(hydrated['o/r#5']).toMatchObject({
      status: 'running',
      kind: 'batch',
      jobId: 'batch-pr-5',
      isReviewRunning: true,
      isChatRunning: false,
      crossCheckRunning: false,
    });
    expect(hydrated.batch).toBeUndefined();
  });

  it('reconciles stale running PRs on reconnect while preserving failed state and crossCheckResult', () => {
    const fakeResult = {
      prId: 'o/r#1',
      headSha: 'abc1234',
      harnessIds: ['claude', 'codex'],
      sessionIds: {},
      consensusFindings: [],
      singleHarnessFindings: [],
      combinedVerdict: 'LGTM' as const,
      combinedRisk: 'Low' as const,
      createdAt: '2026-12-19T00:00:00.000Z',
    };
    const existing = {
      'o/r#1': {
        ...createEmptyPrJobState('o/r#1'),
        status: 'running' as const,
        kind: 'review' as const,
        jobId: 'stale-job',
        isReviewRunning: true,
        streamingText: 'partial',
        crossCheckResult: fakeResult,
      },
      'o/r#2': {
        ...createEmptyPrJobState('o/r#2'),
        status: 'failed' as const,
        kind: 'verify' as const,
        lastError: 'quota exceeded',
      },
    };

    const reconciled = reconcileJobsWithActiveList(
      [
        {
          jobId: 'new-job',
          prId: 'o/r#3',
          kind: 'batch',
          startedAt: '2026-12-19T00:01:00.000Z',
        },
      ],
      existing,
    );

    expect(reconciled['o/r#1']).toMatchObject({
      status: 'idle',
      isReviewRunning: false,
      isChatRunning: false,
      crossCheckRunning: false,
      jobId: null,
      streamingText: '',
      crossCheckResult: fakeResult,
    });
    expect(reconciled['o/r#2']).toMatchObject({
      status: 'failed',
      kind: 'verify',
      lastError: 'quota exceeded',
    });
    expect(reconciled['o/r#3']).toMatchObject({
      status: 'running',
      kind: 'batch',
      jobId: 'new-job',
      isReviewRunning: true,
    });
  });

  it('clears streaming buffer when hydrating a different jobId for same PR', () => {
    const existing = updatePrJob({}, 'o/r#1', (prev) => ({
      ...prev,
      jobId: 'old-job',
      streamingText: 'stale text',
    }));

    const hydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'new-job',
          prId: 'o/r#1',
          kind: 'review',
          startedAt: '2026-12-19T00:00:05.000Z',
        },
      ],
      existing,
    );

    expect(hydrated['o/r#1']?.streamingText).toBe('');
    expect(hydrated['o/r#1']?.jobId).toBe('new-job');
  });

  it('isolates streaming and failure updates per prId', () => {
    let map = updatePrJob({}, 'o/r#1', (prev) => ({
      ...prev,
      status: 'running',
      isReviewRunning: true,
      streamingText: 'hello ',
    }));
    const pr1Ref = map['o/r#1'];

    map = updatePrJob(map, 'o/r#2', (prev) => ({
      ...prev,
      status: 'failed',
      lastError: 'quota exceeded',
    }));

    expect(map['o/r#1']).toBe(pr1Ref);
    expect(map['o/r#1']?.streamingText).toBe('hello ');
    expect(map['o/r#1']?.status).toBe('running');
    expect(map['o/r#2']?.status).toBe('failed');
    expect(map['o/r#2']?.lastError).toBe('quota exceeded');
  });

  it('tracks batch progress without double-counting and ignores mismatched batchId', () => {
    const initial = {
      batchId: 'b-1',
      total: 2,
      completedPrIds: [],
      failedPrIds: [],
      prIds: ['o/r#1', 'o/r#2'],
    };

    const ignored = applyBatchProgressEvent(initial, {
      batchId: 'other',
      prId: 'o/r#1',
      status: 'completed',
    });
    expect(ignored.next).toBe(initial);
    expect(ignored.finished).toBe(false);

    const started = applyBatchProgressEvent(initial, {
      batchId: 'b-1',
      prId: 'o/r#1',
      status: 'started',
    });
    expect(started.completedCount).toBe(0);
    expect(started.failedCount).toBe(0);
    expect(started.finished).toBe(false);

    const firstDone = applyBatchProgressEvent(started.next, {
      batchId: 'b-1',
      prId: 'o/r#1',
      status: 'completed',
    });
    expect(firstDone.completedCount).toBe(1);
    expect(firstDone.finished).toBe(false);

    // Duplicate completion should not double-count or finish early
    const dupDone = applyBatchProgressEvent(firstDone.next, {
      batchId: 'b-1',
      prId: 'o/r#1',
      status: 'completed',
    });
    expect(dupDone.completedCount).toBe(1);
    expect(dupDone.finished).toBe(false);

    // Second PR fails -> batch completes with 1 succeeded, 1 failed
    const secondFailed = applyBatchProgressEvent(dupDone.next, {
      batchId: 'b-1',
      prId: 'o/r#2',
      status: 'failed',
    });
    expect(secondFailed.completedCount).toBe(1);
    expect(secondFailed.failedCount).toBe(1);
    expect(secondFailed.finished).toBe(true);
  });

  it('derives card job statuses for running, failed, and idle PRs', () => {
    const statuses = deriveJobStatusByPrId({
      'o/r#1': {
        ...createEmptyPrJobState('o/r#1'),
        status: 'running',
        kind: 'review',
        isReviewRunning: true,
      },
      'o/r#2': {
        ...createEmptyPrJobState('o/r#2'),
        status: 'failed',
        kind: 'verify',
        lastError: 'timeout after 180s',
      },
      'o/r#3': createEmptyPrJobState('o/r#3'),
    });

    expect(statuses).toEqual({
      'o/r#1': { status: 'running', kind: 'review' },
      'o/r#2': { status: 'failed', kind: 'verify', error: 'timeout after 180s' },
    });
  });

  it('clears stale sessionId, pending chat, and crossCheckProgress when hydrating a different jobId', () => {
    const existing = updatePrJob({}, 'o/r#1', (prev) => ({
      ...prev,
      status: 'running',
      kind: 'chat',
      jobId: 'old-job',
      sessionId: 'old-session',
      pendingChatQuestion: 'rejected question',
      pendingChatAnswer: 'stale answer',
      crossCheckProgress: { claude: 'started' },
      crossCheckMessages: { claude: 'previous failure' },
    }));

    const hydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'server-job',
          prId: 'o/r#1',
          kind: 'review',
          startedAt: '2026-12-20T00:00:00.000Z',
        },
      ],
      existing,
    );

    expect(hydrated['o/r#1']).toMatchObject({
      jobId: 'server-job',
      sessionId: null,
      harnessId: null,
      model: null,
      pendingChatQuestion: null,
      pendingChatAnswer: null,
      crossCheckProgress: {},
      crossCheckMessages: {},
      isReviewRunning: true,
      isChatRunning: false,
      crossCheckRunning: false,
    });
  });

  it('hydrates and resets harnessId and model from active jobs', () => {
    const existing = updatePrJob({}, 'o/r#1', (prev) => ({
      ...prev,
      jobId: 'job-a',
      harnessId: 'claude',
      model: 'opus',
    }));

    const sameHydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'job-a',
          prId: 'o/r#1',
          kind: 'review',
          startedAt: '2026-12-20T00:00:00.000Z',
        },
      ],
      existing,
    );
    expect(sameHydrated['o/r#1']?.harnessId).toBe('claude');
    expect(sameHydrated['o/r#1']?.model).toBe('opus');

    const replacedHydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'job-b',
          prId: 'o/r#1',
          kind: 'review',
          harnessId: 'codex',
          model: 'o4-mini',
          startedAt: '2026-12-20T00:00:05.000Z',
        },
      ],
      sameHydrated,
    );
    expect(replacedHydrated['o/r#1']?.harnessId).toBe('codex');
    expect(replacedHydrated['o/r#1']?.model).toBe('o4-mini');

    const cliDefaultHydrated = hydrateJobsFromActiveList(
      [
        {
          jobId: 'job-b',
          prId: 'o/r#1',
          kind: 'review',
          harnessId: 'codex',
          model: '',
          startedAt: '2026-12-20T00:00:06.000Z',
        },
      ],
      replacedHydrated,
    );
    expect(cliDefaultHydrated['o/r#1']?.model).toBeNull();
  });

  it('tracks skipped batch PRs cleanly and finishes batch without marking running jobs failed', () => {
    const initial = {
      batchId: 'b-2',
      total: 2,
      completedPrIds: [],
      failedPrIds: [],
      skippedPrIds: [],
      prIds: ['o/r#1', 'o/r#2'],
    };

    const skipped = applyBatchProgressEvent(initial, {
      batchId: 'b-2',
      prId: 'o/r#1',
      status: 'skipped',
    });
    expect(skipped.skippedCount).toBe(1);
    expect(skipped.completedCount).toBe(0);
    expect(skipped.failedCount).toBe(0);
    expect(skipped.finished).toBe(false);

    // Duplicate skipped event is idempotent
    const dupSkipped = applyBatchProgressEvent(skipped.next, {
      batchId: 'b-2',
      prId: 'o/r#1',
      status: 'skipped',
    });
    expect(dupSkipped.skippedCount).toBe(1);
    expect(dupSkipped.finished).toBe(false);

    const completed = applyBatchProgressEvent(dupSkipped.next, {
      batchId: 'b-2',
      prId: 'o/r#2',
      status: 'completed',
    });
    expect(completed.completedCount).toBe(1);
    expect(completed.skippedCount).toBe(1);
    expect(completed.failedCount).toBe(0);
    expect(completed.finished).toBe(true);
  });

  it('does not overwrite active running PR jobs on skipped or already-running batch_progress events', () => {
    const runningReview = {
      ...createEmptyPrJobState('o/r#1'),
      status: 'running' as const,
      kind: 'review' as const,
      jobId: 'manual-job-1',
      isReviewRunning: true,
    };

    expect(
      applyBatchProgressToPrJob(runningReview, {
        batchId: 'b-3',
        prId: 'o/r#1',
        status: 'skipped',
      }),
    ).toBe(runningReview);

    // Failed event with an already-running message leaves live job untouched
    expect(
      applyBatchProgressToPrJob(runningReview, {
        batchId: 'b-3',
        prId: 'o/r#1',
        status: 'failed',
        error: 'A review job is already running for this PR',
      }),
    ).toBe(runningReview);

    // Failed event for a different jobId leaves live manual review untouched
    expect(
      applyBatchProgressToPrJob(runningReview, {
        batchId: 'b-3',
        prId: 'o/r#1',
        status: 'failed',
      }),
    ).toBe(runningReview);

    // Genuine batch failure still transitions to failed
    const batchRunning = {
      ...createEmptyPrJobState('o/r#2'),
      status: 'running' as const,
      kind: 'batch' as const,
      jobId: 'b-3:o/r#2:0:abcd',
      isReviewRunning: true,
    };
    expect(
      applyBatchProgressToPrJob(batchRunning, {
        batchId: 'b-3',
        prId: 'o/r#2',
        status: 'failed',
      }),
    ).toMatchObject({
      status: 'failed',
      isReviewRunning: false,
      lastError: 'Batch review failed',
    });

    // Live chat/crosscheck job is never clobbered by batch failure
    const runningChat = {
      ...createEmptyPrJobState('o/r#3'),
      status: 'running' as const,
      kind: 'chat' as const,
      isChatRunning: true,
    };
    expect(
      applyBatchProgressToPrJob(runningChat, {
        batchId: 'b-3',
        prId: 'o/r#3',
        status: 'failed',
      }),
    ).toBe(runningChat);
  });

  it('tracks crossCheckMessages per harness and clears on started retry', () => {
    let state = createEmptyPrJobState('o/r#10');
    state = applyCrossCheckProgressEvent(state, {
      harnessId: 'claude',
      status: 'started',
    });
    state = applyCrossCheckProgressEvent(state, {
      harnessId: 'codex',
      status: 'failed',
      message: '  rate limit exceeded  ',
    });

    expect(state.crossCheckProgress).toEqual({
      claude: 'started',
      codex: 'failed',
    });
    expect(state.crossCheckMessages).toEqual({
      codex: 'rate limit exceeded',
    });

    // Retrying codex clears its previous failure message without affecting others
    state = applyCrossCheckProgressEvent(state, {
      harnessId: 'claude',
      status: 'completed',
      message: '3 findings',
    });
    state = applyCrossCheckProgressEvent(state, {
      harnessId: 'codex',
      status: 'started',
      message: 'ignored on start',
    });

    expect(state.crossCheckProgress).toEqual({
      claude: 'completed',
      codex: 'started',
    });
    expect(state.crossCheckMessages).toEqual({
      claude: '3 findings',
    });
  });

  it('deduplicates per-harness streaming activity during CrossCheck without garbling markdown', () => {
    let state = {
      ...createEmptyPrJobState('o/r#11'),
      crossCheckRunning: true,
    };

    state = appendCrossCheckStreamingActivity(state, 'claude');
    expect(state.liveActivity).toHaveLength(1);
    expect(state.liveActivity[0]?.label).toBe('claude · writing');

    // Repeated text deltas from claude do not spam liveActivity
    const sameRef = appendCrossCheckStreamingActivity(state, 'claude');
    expect(sameRef).toBe(state);

    // Parallel text delta from codex adds its own concise entry
    state = appendCrossCheckStreamingActivity(state, 'codex');
    expect(state.liveActivity).toHaveLength(2);
    expect(state.liveActivity[1]?.label).toBe('codex · writing');
    expect(state.streamingText).toBe('');

    // Intervening tool call for claude allows a new writing entry afterwards
    state = {
      ...state,
      liveActivity: [
        ...state.liveActivity,
        { id: 't1', kind: 'tool', label: 'claude · read_file', detail: 'src/a.ts' },
      ],
    };
    state = appendCrossCheckStreamingActivity(state, 'claude');
    expect(state.liveActivity).toHaveLength(4);
    expect(state.liveActivity[3]?.label).toBe('claude · writing');
  });

  it('resolves CrossCheckResult from in-memory job or persisted localState and hides while re-running', () => {
    const persisted = {
      prId: 'o/r#12',
      headSha: 'abc1234',
      harnessIds: ['claude', 'codex'],
      sessionIds: { claude: 's1', codex: 's2' },
      consensusFindings: [],
      singleHarnessFindings: [],
      combinedVerdict: 'LGTM' as const,
      combinedRisk: 'Low' as const,
      createdAt: '2026-12-21T00:00:00.000Z',
    };
    const inMemory = {
      ...persisted,
      combinedVerdict: 'Needs Work' as const,
    };

    // Hydrates from persisted localState after reload (no currentJob)
    expect(
      resolveEffectiveCrossCheckResult({
        currentJob: undefined,
        persistedResult: persisted,
      }),
    ).toBe(persisted);

    // Prefers fresh in-memory result when available
    expect(
      resolveEffectiveCrossCheckResult({
        currentJob: {
          ...createEmptyPrJobState('o/r#12'),
          crossCheckResult: inMemory,
        },
        persistedResult: persisted,
      }),
    ).toBe(inMemory);

    // Hides stale persisted result while a new full review or crosscheck runs
    expect(
      resolveEffectiveCrossCheckResult({
        currentJob: {
          ...createEmptyPrJobState('o/r#12'),
          status: 'running',
          kind: 'review',
          isReviewRunning: true,
        },
        persistedResult: persisted,
      }),
    ).toBeNull();
    expect(
      resolveEffectiveCrossCheckResult({
        currentJob: {
          ...createEmptyPrJobState('o/r#12'),
          status: 'running',
          kind: 'crosscheck',
          crossCheckRunning: true,
        },
        persistedResult: persisted,
      }),
    ).toBeNull();

    // Clears cleanly once persisted result is cleared after single-engine review
    expect(
      resolveEffectiveCrossCheckResult({
        currentJob: createEmptyPrJobState('o/r#12'),
        persistedResult: null,
      }),
    ).toBeNull();
  });

  it('compares current engine/model against saved global defaults accurately', () => {
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'codex',
        model: 'o4-mini',
        savedDefaultHarness: 'codex',
        savedDefaultModels: { codex: 'o4-mini' },
      }),
    ).toBe(true);

    // Ephemeral model change differs
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'codex',
        model: 'gpt-5',
        savedDefaultHarness: 'codex',
        savedDefaultModels: { codex: 'o4-mini' },
      }),
    ).toBe(false);

    // Clearing model back to CLI default differs when saved default has a model
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'codex',
        model: '',
        savedDefaultHarness: 'codex',
        savedDefaultModels: { codex: 'o4-mini' },
      }),
    ).toBe(false);

    // CLI default matches when savedDefaultModels has no entry for that harness
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'codex',
        model: '',
        savedDefaultHarness: 'codex',
        savedDefaultModels: { claude: 'sonnet' },
      }),
    ).toBe(true);

    // Harness mismatch or unset default harness returns false
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'claude',
        model: 'sonnet',
        savedDefaultHarness: 'codex',
        savedDefaultModels: { claude: 'sonnet' },
      }),
    ).toBe(false);
    expect(
      isMatchingSavedEngineDefault({
        harnessId: 'codex',
        model: '',
        savedDefaultHarness: null,
        savedDefaultModels: {},
      }),
    ).toBe(false);
  });

  it('summarizes running jobs and batch progress for the global status pill', () => {
    expect(summarizeRunningJobs({}, null)).toBeNull();
    expect(
      summarizeRunningJobs({ 'o/r#1': { status: 'failed', error: 'boom' } }, null),
    ).toBeNull();

    expect(
      summarizeRunningJobs(
        { 'o/r#1': { status: 'running', kind: 'review' } },
        null,
      ),
    ).toEqual({
      runningPrIds: ['o/r#1'],
      count: 1,
      batchDone: 0,
      batchTotal: 0,
      isBatch: false,
      label: 'Running 1',
    });

    expect(
      summarizeRunningJobs(
        {
          'o/r#1': { status: 'running', kind: 'review' },
          'o/r#2': { status: 'running', kind: 'chat' },
          'o/r#3': { status: 'failed' },
        },
        null,
      ),
    ).toEqual({
      runningPrIds: ['o/r#1', 'o/r#2'],
      count: 2,
      batchDone: 0,
      batchTotal: 0,
      isBatch: false,
      label: 'Running 2',
    });

    expect(
      summarizeRunningJobs(
        { 'o/r#3': { status: 'running', kind: 'batch' } },
        {
          batchId: 'b1',
          total: 4,
          completedPrIds: ['o/r#1'],
          failedPrIds: ['o/r#2'],
          skippedPrIds: ['o/r#4'],
          prIds: ['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4'],
        },
      ),
    ).toEqual({
      runningPrIds: ['o/r#3'],
      count: 1,
      batchDone: 3,
      batchTotal: 4,
      isBatch: true,
      label: 'Reviewing 3/4',
    });

    expect(
      summarizeRunningJobs(
        {},
        {
          batchId: 'b2',
          total: 0,
          completedPrIds: [],
          failedPrIds: [],
          prIds: [],
        },
      ),
    ).toEqual({
      runningPrIds: [],
      count: 1,
      batchDone: 0,
      batchTotal: 0,
      isBatch: true,
      label: 'Reviewing...',
    });
  });
});
