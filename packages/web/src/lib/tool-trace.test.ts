import { describe, expect, it } from 'vitest';
import { formatToolTraceEntry, summarizeToolTrace } from './tool-trace.js';

describe('tool-trace formatter', () => {
  it('formats raw JSON and worktree paths into clean repo-relative file ranges', () => {
    const entry = formatToolTraceEntry({
      id: '1',
      kind: 'tool',
      label: 'read_file',
      detail: JSON.stringify({
        Path: '/Users/dev/.review-hub/worktrees/acme_app/pr-7/src/google/adk/events/event.py',
        StartLine: 1,
        EndLine: 150,
      }),
    });

    expect(entry.action).toBe('read_file');
    expect(entry.target).toBe('src/google/adk/events/event.py:1-150');
    expect(entry.filePath).toBe('src/google/adk/events/event.py');
    expect(entry.target).not.toContain('{');
  });

  it('handles truncated JSON safely without leaking raw braces', () => {
    const entry = formatToolTraceEntry({
      id: '2',
      kind: 'tool',
      label: 'view_file',
      detail: '{"AbsolutePath":"/tmp/worktrees/repo/sha/src/index.ts","StartLine":12,"EndLine":80',
    });

    expect(entry.target).toBe('src/index.ts:12-80');
    expect(entry.filePath).toBe('src/index.ts');
    expect(entry.target).not.toContain('{');
  });

  it('counts unique inspected files accurately in summaryText', () => {
    const entries = [
      formatToolTraceEntry({
        kind: 'tool',
        label: 'read',
        detail: 'src/a.ts:1-50',
      }, 0),
      formatToolTraceEntry({
        kind: 'tool',
        label: 'read',
        detail: 'src/a.ts:51-120',
      }, 1),
      formatToolTraceEntry({
        kind: 'tool',
        label: 'read',
        detail: 'src/b.ts:1-30',
      }, 2),
    ];

    const summary = summarizeToolTrace(entries);
    expect(summary.fileCount).toBe(2);
    expect(summary.actionCount).toBe(3);
    expect(summary.summaryText).toBe('Inspected 2 files in read-only worktree');
  });
});
