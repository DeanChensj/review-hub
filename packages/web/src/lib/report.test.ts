import type { DraftComment } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  hasReviewReportContent,
  shouldHideToolbarRunButton,
  shouldShowReportLaunchCard,
  sortDraftsForChecklist,
  stripRedundantReportHeader,
  toggleNitPrefix,
} from './report.js';

describe('stripRedundantReportHeader', () => {
  it('removes duplicated numbered summary, verdict, and risk while keeping walkthrough', () => {
    const md = [
      '1. **Summary:** Adds TTL caching to the PR loader.',
      '2. **Verdict:** LGTM with Nits | **Risk:** Low',
      '',
      '### 3. Architecture Walkthrough',
      'Checked `src/loader.ts` and callers.',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    const cleaned = stripRedundantReportHeader(md, {
      summary: 'Adds TTL caching to the PR loader.',
      verdict: 'LGTM with Nits',
      risk: 'Low',
    });

    expect(cleaned).not.toContain('Summary:');
    expect(cleaned).not.toContain('Verdict:');
    expect(cleaned).toContain('### Architecture Walkthrough');
    expect(cleaned).toContain('Checked `src/loader.ts` and callers.');
    expect(cleaned).toContain('```mermaid');
  });

  it('removes heading-based Summary and Overall Verdict sections', () => {
    const md = [
      '## 1. Plain Summary',
      'Updates auth middleware to enforce bearer headers.',
      '',
      '## 2. Overall Verdict',
      '- Verdict: Needs Work',
      '- Risk: High',
      '',
      '## Architecture Walkthrough',
      'Reviewed `src/auth.ts:10-45` and found missing null check.',
    ].join('\n');

    const cleaned = stripRedundantReportHeader(md, {
      summary: 'Updates auth middleware to enforce bearer headers.',
      verdict: 'Needs Work',
      risk: 'High',
    });

    expect(cleaned).not.toContain('Plain Summary');
    expect(cleaned).not.toContain('Overall Verdict');
    expect(cleaned).toContain('## Architecture Walkthrough');
    expect(cleaned).toContain('Reviewed `src/auth.ts:10-45`');
  });
});

describe('hasReviewReportContent', () => {
  it('returns false when no report fields or review traces exist', () => {
    expect(hasReviewReportContent({})).toBe(false);
    expect(
      hasReviewReportContent({
        verdict: null,
        summary: '',
        cleanedWalkthrough: '',
        sessionMode: 'review',
        traceCount: 0,
        contextSourceCount: 0,
      }),
    ).toBe(false);
  });

  it('returns true when verdict, summary, or walkthrough is present', () => {
    expect(hasReviewReportContent({ verdict: 'LGTM' })).toBe(true);
    expect(hasReviewReportContent({ summary: 'Looks solid.' })).toBe(true);
    expect(hasReviewReportContent({ cleanedWalkthrough: '### Flow' })).toBe(
      true,
    );
  });

  it('ignores trace and context counts when sessionMode is chat', () => {
    expect(
      hasReviewReportContent({
        sessionMode: 'chat',
        traceCount: 3,
        contextSourceCount: 2,
      }),
    ).toBe(false);
    expect(
      hasReviewReportContent({
        sessionMode: 'review',
        traceCount: 1,
        contextSourceCount: 0,
      }),
    ).toBe(true);
    expect(
      hasReviewReportContent({
        sessionMode: 'delta',
        traceCount: 0,
        contextSourceCount: 1,
      }),
    ).toBe(true);
  });
});

describe('shouldShowReportLaunchCard', () => {
  it('returns true only for idle, error-free, non-empty targets without a report', () => {
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: false,
        crossCheckRunning: false,
        hasError: false,
        localChangedFiles: 5,
      }),
    ).toBe(true);
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: null,
      }),
    ).toBe(true);
  });

  it('returns false when report exists, running, errored, or local working tree is clean', () => {
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: true,
        isRunning: false,
        hasError: false,
        localChangedFiles: 5,
      }),
    ).toBe(false);
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: true,
        hasError: false,
        localChangedFiles: 5,
      }),
    ).toBe(false);
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: false,
        crossCheckRunning: true,
        hasError: false,
        localChangedFiles: 5,
      }),
    ).toBe(false);
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: false,
        hasError: true,
        localChangedFiles: 5,
      }),
    ).toBe(false);
    expect(
      shouldShowReportLaunchCard({
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: 0,
      }),
    ).toBe(false);
  });
});

describe('shouldHideToolbarRunButton', () => {
  it('hides on clean local tree without a report regardless of tab', () => {
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'report',
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: 0,
      }),
    ).toBe(true);
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'files',
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: 0,
      }),
    ).toBe(true);
  });

  it('hides on empty report tab for launch card and error banner', () => {
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'report',
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: 3,
      }),
    ).toBe(true);
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'report',
        hasReportBody: false,
        isRunning: false,
        hasError: true,
        localChangedFiles: 3,
      }),
    ).toBe(true);
  });

  it('shows on files tab, populated reports, or when running', () => {
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'files',
        hasReportBody: false,
        isRunning: false,
        hasError: false,
        localChangedFiles: 3,
      }),
    ).toBe(false);
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'report',
        hasReportBody: true,
        isRunning: false,
        hasError: false,
        localChangedFiles: 0,
      }),
    ).toBe(false);
    expect(
      shouldHideToolbarRunButton({
        activeTab: 'report',
        hasReportBody: false,
        isRunning: true,
        hasError: false,
        localChangedFiles: 0,
      }),
    ).toBe(false);
  });
});

describe('sortDraftsForChecklist', () => {
  const makeDraft = (
    id: string,
    severity: DraftComment['severity'],
    file: string,
    line: number,
  ): DraftComment => ({
    id,
    prId: 'github:acme/app#1',
    sessionId: null,
    file,
    line,
    side: 'RIGHT',
    severity,
    body: id,
    originalBody: id,
    isNit: severity === 'nit',
    enabled: true,
    source: 'ai',
    harnessIds: ['codex'],
    status: 'active',
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
  });

  it('orders blocking above nit and style stably without mutating input', () => {
    const input = [
      makeDraft('nit-ledger', 'nit', 'src/payments/ledger.ts', 47),
      makeDraft('style-a', 'style', 'src/a.ts', 5),
      makeDraft('blocking-stripe-39', 'blocking', 'src/webhooks/stripe.ts', 39),
      makeDraft('nit-z', 'nit', 'src/z.ts', 10),
      makeDraft('blocking-stripe-44', 'blocking', 'src/webhooks/stripe.ts', 44),
    ];

    const sorted = sortDraftsForChecklist(input);
    expect(sorted.map((d) => d.id)).toEqual([
      'blocking-stripe-39',
      'blocking-stripe-44',
      'nit-ledger',
      'nit-z',
      'style-a',
    ]);
    expect(input.map((d) => d.id)).toEqual([
      'nit-ledger',
      'style-a',
      'blocking-stripe-39',
      'nit-z',
      'blocking-stripe-44',
    ]);
  });
});

describe('toggleNitPrefix', () => {
  it('keeps fenced suggestion blocks at column 0 when toggling nit:', () => {
    const suggestionOnly = '```suggestion\nconst x = 2;\n```';
    const enabled = toggleNitPrefix(suggestionOnly);
    expect(enabled).toEqual({
      nextBody: 'nit:\n```suggestion\nconst x = 2;\n```',
      enablingNit: true,
    });
    expect(toggleNitPrefix(enabled.nextBody)).toEqual({
      nextBody: suggestionOnly,
      enablingNit: false,
    });

    const prose = 'Rename variable';
    expect(toggleNitPrefix(prose)).toEqual({
      nextBody: 'nit: Rename variable',
      enablingNit: true,
    });
    expect(toggleNitPrefix('nit: Rename variable')).toEqual({
      nextBody: 'Rename variable',
      enablingNit: false,
    });
  });
});
