import { describe, expect, it } from 'vitest';
import {
  HarnessInfoSchema,
  HarnessModelOptionSchema,
  InboxScopeSchema,
  LinkedIssueSchema,
  makePrId,
  parsePrId,
  PrLocalStateSchema,
  PublishReviewRequestSchema,
  PullRequestDetailSchema,
  ReviewActionPlanSchema,
  ReviewContextSourceSchema,
  ReviewHubConfigSchema,
  ReviewSessionSchema,
  StreamEventSchema,
} from './types.js';

describe('shared schemas & PR ID helpers', () => {
  it('round-trips PR IDs cleanly and rejects malformed IDs', () => {
    const id = makePrId('acme-org', 'web.app', 42);
    expect(id).toBe('github:acme-org/web.app#42');
    expect(parsePrId(id)).toEqual({
      forge: 'github',
      owner: 'acme-org',
      repo: 'web.app',
      number: 42,
    });

    expect(parsePrId('gitlab:acme/repo#1')).toBeNull();
    expect(parsePrId('github:acme/repo#0')).toBeNull();
    expect(parsePrId('github:acme/repo#abc')).toBeNull();
    expect(parsePrId('github:../etc/passwd#1')).toBeNull();
  });

  it('validates ReviewActionPlanSchema with defaults', () => {
    const parsed = ReviewActionPlanSchema.parse({
      verdict: 'LGTM with Nits',
      risk: 'Medium',
      summary: 'Adds retry backoff to the GitHub client.',
      draft_comments: [
        {
          file: 'packages/server/src/forge/github.ts',
          line: 42,
          message: 'nit: cap maximum delay at 10s.',
        },
      ],
    });

    expect(parsed.resolve_thread_ids).toEqual([]);
    expect(parsed.draft_comments[0]?.side).toBe('RIGHT');
    expect(parsed.draft_comments[0]?.severity).toBe('nit');
  });

  it('validates ReviewHubConfigSchema defaults and StreamEventSchema union', () => {
    const cfg = ReviewHubConfigSchema.parse({});
    expect(cfg.linkedRepos).toEqual({});
    expect(cfg.watchedRepos).toEqual([]);
    expect(cfg.customAcpHarnesses).toEqual([]);
    expect(cfg.rubricGlobs).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      '.github/review*.md',
    ]);

    expect(InboxScopeSchema.parse('all')).toBe('all');
    expect(InboxScopeSchema.parse('my_repos')).toBe('my_repos');
    expect(() => InboxScopeSchema.parse('invalid')).toThrow();

    const ev = StreamEventSchema.parse({
      type: 'text_delta',
      sessionId: 'sess-1',
      delta: 'Checking callers...',
    });
    expect(ev.type).toBe('text_delta');

    const warningEv = StreamEventSchema.parse({
      type: 'session_warning',
      sessionId: 'sess-1',
      prId: 'github:acme/app#1',
      message: 'Default review skill missing; fell back to auto.',
    });
    expect(warningEv).toEqual({
      type: 'session_warning',
      sessionId: 'sess-1',
      prId: 'github:acme/app#1',
      message: 'Default review skill missing; fell back to auto.',
    });
    const warningNoPr = StreamEventSchema.parse({
      type: 'session_warning',
      sessionId: 'sess-2',
      message: 'Fallback active.',
    });
    expect(warningNoPr.type).toBe('session_warning');

    const harness = HarnessInfoSchema.parse({
      id: 'codex',
      label: 'OpenAI Codex CLI',
      kind: 'codex',
      available: false,
      authenticated: false,
      version: 'codex-cli 0.169.0',
      reason: 'Not signed in',
    });
    expect(harness.authenticated).toBe(false);

    const cfgWithCommands = ReviewHubConfigSchema.parse({
      harnessCommands: { codex: '  /custom/bin/codex  ' },
    });
    expect(cfgWithCommands.harnessCommands).toEqual({
      codex: '/custom/bin/codex',
    });
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessCommands: { codex: '' } }),
    ).toThrow();
    expect(() =>
      ReviewHubConfigSchema.parse({ harnessCommands: { codex: '   ' } }),
    ).toThrow();

    const modelOption = HarnessModelOptionSchema.parse({
      id: 'gemini-4-neon-high',
      label: 'Gemini Neon (High)',
      description: 'High reasoning depth',
    });
    expect(modelOption.id).toBe('gemini-4-neon-high');
    expect(() => HarnessModelOptionSchema.parse({ id: '', label: 'X' })).toThrow();
  });

  it('validates linked issues, context sources, and optional local context config', () => {
    const issue = LinkedIssueSchema.parse({
      number: 138,
      owner: 'acme',
      repo: 'payments-api',
      title: 'Race condition on webhook retry',
      body: 'Details...',
      url: 'https://github.com/acme/payments-api/issues/138',
      state: 'OPEN',
    });
    expect(issue.relation).toBe('closing');
    expect(issue.labels).toEqual([]);
    expect(issue.comments).toEqual([]);

    const detail = PullRequestDetailSchema.parse({
      id: 'github:acme/payments-api#142',
      forge: 'github',
      owner: 'acme',
      repo: 'payments-api',
      number: 142,
      title: 'Fix race',
      url: 'https://github.com/acme/payments-api/pull/142',
      state: 'OPEN',
      isDraft: false,
      author: { login: 'alice' },
      baseRef: 'main',
      headRef: 'fix/race',
      baseSha: '1111111',
      headSha: '2222222',
      additions: 10,
      deletions: 2,
      changedFiles: 1,
      ciStatus: 'SUCCESS',
      reviewState: 'NONE',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
      labels: [],
      body: 'Fixes #138',
      nodeId: 'PR_142',
      commitsCount: 1,
      linkedIssues: [issue],
    });
    expect(detail.linkedIssues).toHaveLength(1);

    const ctxSource = ReviewContextSourceSchema.parse({
      path: '~/.claude/skills/code-review/SKILL.md',
      source: 'user',
      kind: 'skill',
      label: 'code-review',
      reason: 'user review skill',
    });
    expect(ctxSource.kind).toBe('skill');

    const session = ReviewSessionSchema.parse({
      id: 'sess-1',
      prId: 'github:acme/payments-api#142',
      headSha: '2222222',
      harnessId: 'codex',
      externalSessionId: null,
      mode: 'full',
      status: 'completed',
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Clean.',
      walkthroughMarkdown: 'Ok.',
      actionPlan: null,
      contextSources: [ctxSource],
      warnings: ['Fallback used'],
      filteredLowConfidenceCount: 2,
      fallbackToFullDiff: true,
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    });
    expect(session.contextSources).toHaveLength(1);
    expect(session.warnings).toEqual(['Fallback used']);
    expect(session.filteredLowConfidenceCount).toBe(2);
    expect(session.fallbackToFullDiff).toBe(true);

    const prState = PrLocalStateSchema.parse({
      prId: 'github:acme/payments-api#142',
      starred: true,
      lastReviewedSha: '2222222',
      lastReviewedAt: '2026-12-18T00:00:00Z',
      latestVerdict: 'LGTM',
      latestRisk: 'Low',
      latestSummary: 'Clean.',
      crossCheckResult: {
        prId: 'github:acme/payments-api#142',
        headSha: '2222222',
        harnessIds: ['codex', 'claude'],
        sessionIds: { codex: 's1', claude: 's2' },
        consensusFindings: [],
        singleHarnessFindings: [],
        combinedVerdict: 'LGTM',
        combinedRisk: 'Low',
        createdAt: '2026-12-18T00:00:00Z',
      },
      updatedAt: '2026-12-18T00:00:00Z',
    });
    expect(prState.crossCheckResult?.harnessIds).toEqual(['codex', 'claude']);

    const prStateNullCrossCheck = PrLocalStateSchema.parse({
      prId: 'github:acme/payments-api#142',
      starred: false,
      lastReviewedSha: null,
      lastReviewedAt: null,
      latestVerdict: null,
      latestRisk: null,
      latestSummary: null,
      crossCheckResult: null,
      updatedAt: '2026-12-18T00:00:00Z',
    });
    expect(prStateNullCrossCheck.crossCheckResult).toBeNull();

    const publishReq = PublishReviewRequestSchema.parse({
      action: 'COMMENT',
      body: 'Summary',
      keepUnpublishedDrafts: true,
    });
    expect(publishReq.keepUnpublishedDrafts).toBe(true);

    const cfgLocal = ReviewHubConfigSchema.parse({
      discoverLocalContext: false,
      extraSkillDirs: ['  ~/my-skills  '],
    });
    expect(cfgLocal.discoverLocalContext).toBe(false);
    expect(cfgLocal.extraSkillDirs).toEqual(['~/my-skills']);
  });
});
