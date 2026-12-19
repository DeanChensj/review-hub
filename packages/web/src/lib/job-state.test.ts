import { describe, expect, it } from 'vitest';
import {
  applyBatchProgressEvent,
  createEmptyPrJobState,
  deriveJobStatusByPrId,
  hydrateJobsFromActiveList,
  updatePrJob,
} from './job-state.js';

describe('job-state helpers', () => {
  it('hydrates active jobs by kind and ignores batch jobs', () => {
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
          jobId: 'batch-1',
          prId: 'batch',
          kind: 'batch',
          startedAt: '2026-12-19T00:00:04.000Z',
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
    expect(hydrated.batch).toBeUndefined();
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
});
