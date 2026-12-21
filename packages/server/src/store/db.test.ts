import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReviewHubStore } from './db.js';

describe('ReviewHubStore', () => {
  let store: ReviewHubStore;

  beforeEach(() => {
    store = new ReviewHubStore(':memory:');
  });

  afterEach(() => {
    store.close();
  });

  it('manages pr_state starring and last_reviewed_sha updates', () => {
    expect(store.getPrState('github:acme/api#10')).toBeNull();

    const starred = store.setStarred('github:acme/api#10', true);
    expect(starred.starred).toBe(true);
    expect(starred.lastReviewedSha).toBeNull();

    const updated = store.upsertPrState('github:acme/api#10', {
      lastReviewedSha: 'abcdef1234567',
      lastReviewedAt: '2026-12-18T00:00:00.000Z',
      latestVerdict: 'LGTM with Nits',
      latestRisk: 'Low',
      latestSummary: 'Clean endpoint addition.',
    });

    expect(updated.starred).toBe(true);
    expect(updated.lastReviewedSha).toBe('abcdef1234567');
    expect(updated.latestVerdict).toBe('LGTM with Nits');
    expect(store.listPrStates(['github:acme/api#10'])).toHaveLength(1);
    expect(store.listPrStates([])).toEqual([]);
  });

  it('persists review sessions and ordered messages', () => {
    const session = store.createSession({
      prId: 'github:acme/api#12',
      headSha: '1111111',
      harnessId: 'agy',
      mode: 'full',
    });

    expect(session.status).toBe('running');

    const m1 = store.appendSessionMessage(
      session.id,
      'user',
      'Review this PR carefully.',
    );
    const m2 = store.appendSessionMessage(
      session.id,
      'assistant',
      'Checked callers, found 1 null-deref.',
    );

    expect(m1.role).toBe('user');
    expect(m2.role).toBe('assistant');
    expect(
      store.listSessionMessages(session.id).map((m) => m.role),
    ).toEqual(['user', 'assistant']);

    const completed = store.updateSession(session.id, {
      externalSessionId: 'acp-999',
      status: 'completed',
      verdict: 'Needs Work',
      risk: 'High',
      summary: 'Unhandled null check on line 42.',
      walkthroughMarkdown: '## Walkthrough\nDetails here.',
      actionPlan: {
        verdict: 'Needs Work',
        risk: 'High',
        summary: 'Unhandled null check on line 42.',
        draft_comments: [
          {
            file: 'src/auth.ts',
            line: 42,
            side: 'RIGHT',
            severity: 'blocking',
            message: 'Guard against null session before dereferencing userId.',
          },
        ],
        resolve_thread_ids: [],
      },
      contextSources: [
        { path: 'AGENTS.md', source: 'repo', kind: 'agent-md' },
        {
          path: '~/.claude/skills/code-review/SKILL.md',
          source: 'user',
          kind: 'skill',
          label: 'code-review',
          reason: 'user review skill',
        },
      ],
    });

    expect(completed?.status).toBe('completed');
    expect(completed?.actionPlan?.draft_comments).toHaveLength(1);
    expect(completed?.contextSources).toEqual([
      { path: 'AGENTS.md', source: 'repo', kind: 'agent-md' },
      {
        path: '~/.claude/skills/code-review/SKILL.md',
        source: 'user',
        kind: 'skill',
        label: 'code-review',
        reason: 'user review skill',
      },
    ]);
    expect(store.listSessionsByPr('github:acme/api#12')).toHaveLength(1);
  });

  it('reconciles action plan drafts without clobbering human or manually edited drafts', () => {
    const prId = 'github:acme/api#15';
    const session1 = store.createSession({
      prId,
      headSha: '2222222',
      harnessId: 'agy',
      mode: 'full',
    });

    // Human-authored draft
    const humanDraft = store.createDraft({
      prId,
      file: 'src/index.ts',
      line: 10,
      source: 'human',
      body: 'Please rename this variable.',
      severity: 'style',
    });

    // Turn 1 AI drafts
    const turn1 = store.syncActionPlanDrafts(prId, session1.id, ['agy'], [
      {
        file: 'src/a.ts',
        line: 20,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Original blocking comment',
      },
      {
        file: 'src/b.ts',
        line: 30,
        side: 'RIGHT',
        severity: 'nit',
        message: 'Original nit comment',
      },
    ]);
    expect(turn1).toHaveLength(3);

    const draftA = turn1.find((d) => d.file === 'src/a.ts');
    expect(draftA).toBeDefined();
    if (!draftA) throw new Error('missing draftA');

    // User edits draftA manually
    store.updateDraft(draftA.id, { body: 'Edited by human reviewer' });

    // Turn 2 refresh modifies both lines and drops src/b.ts
    const turn2 = store.syncActionPlanDrafts(prId, session1.id, ['agy'], [
      {
        file: 'src/a.ts',
        line: 20,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'AI wants to overwrite this',
      },
      {
        file: 'src/c.ts',
        line: 55,
        side: 'RIGHT',
        severity: 'nit',
        message: 'New finding on line 55',
      },
    ]);

    const refreshedA = turn2.find((d) => d.file === 'src/a.ts');
    const refreshedB = turn2.find((d) => d.file === 'src/b.ts');
    const refreshedC = turn2.find((d) => d.file === 'src/c.ts');
    const refreshedHuman = turn2.find((d) => d.id === humanDraft.id);

    expect(refreshedA?.body).toBe('Edited by human reviewer');
    expect(refreshedB).toBeUndefined(); // dropped because unedited & absent in Turn 2
    expect(refreshedC?.body).toBe('New finding on line 55');
    expect(refreshedHuman?.body).toBe('Please rename this variable.');
  });

  it('records precision telemetry accurately on publish', () => {
    const prId = 'github:acme/api#20';
    const session = store.createSession({
      prId,
      headSha: '3333333',
      harnessId: 'codex',
      mode: 'full',
    });

    const verbatim = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/1.ts',
      line: 1,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'Fix race condition',
    });
    const edited = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/2.ts',
      line: 2,
      source: 'ai',
      harnessIds: ['codex', 'agy'],
      body: 'Original message',
    });
    store.updateDraft(edited.id, { body: 'Tightened wording' });

    // Disabled / unpublished AI draft => dropped
    store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/3.ts',
      line: 3,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'False positive',
      enabled: false,
    });

    store.markDraftsPublishedAndRecordPrecision(prId, [verbatim.id, edited.id]);

    const stats = store.getHarnessPrecisionStats();
    const codex = stats.find((s) => s.harnessId === 'codex');
    const agy = stats.find((s) => s.harnessId === 'agy');

    expect(codex).toEqual({
      harnessId: 'codex',
      totalDrafts: 3,
      keptVerbatim: 1,
      edited: 1,
      dropped: 1,
      acceptanceRate: 2 / 3,
    });
    expect(agy).toEqual({
      harnessId: 'agy',
      totalDrafts: 1,
      keptVerbatim: 0,
      edited: 1,
      dropped: 0,
      acceptanceRate: 1,
    });
  });

  it('records dropped precision telemetry when deleting an unpublished AI draft', () => {
    const prId = 'github:acme/api#21';
    const session = store.createSession({
      prId,
      headSha: '4444444',
      harnessId: 'claude',
      mode: 'full',
    });

    const aiDraft = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/x.ts',
      line: 5,
      source: 'ai',
      harnessIds: ['claude'],
      body: 'Noisy suggestion',
    });
    const humanDraft = store.createDraft({
      prId,
      file: 'src/x.ts',
      line: 6,
      source: 'human',
      body: 'Human note',
    });

    expect(store.deleteDraft(aiDraft.id)).toBe(true);
    expect(store.deleteDraft(humanDraft.id)).toBe(true);
    expect(store.deleteDraft('non-existent')).toBe(false);

    const stats = store.getHarnessPrecisionStats();
    expect(stats).toEqual([
      {
        harnessId: 'claude',
        totalDrafts: 1,
        keptVerbatim: 0,
        edited: 0,
        dropped: 1,
        acceptanceRate: 0,
      },
    ]);
  });

  it('syncs AI drafts without shadowing when a human draft occupies the same line', () => {
    const prId = 'github:acme/api#22';
    const session = store.createSession({
      prId,
      headSha: '5555555',
      harnessId: 'agy',
      mode: 'full',
    });

    const human = store.createDraft({
      prId,
      file: 'src/same.ts',
      line: 10,
      side: 'RIGHT',
      source: 'human',
      body: 'Human question on line 10',
    });

    const afterTurn1 = store.syncActionPlanDrafts(prId, session.id, ['agy'], [
      {
        file: 'src/same.ts',
        line: 10,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'AI finding v1 on line 10',
      },
    ]);
    expect(afterTurn1).toHaveLength(2);

    const afterTurn2 = store.syncActionPlanDrafts(prId, session.id, ['agy'], [
      {
        file: 'src/same.ts',
        line: 10,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'AI finding v2 on line 10',
      },
    ]);
    expect(afterTurn2).toHaveLength(2);
    expect(afterTurn2.find((d) => d.id === human.id)?.body).toBe(
      'Human question on line 10',
    );
    expect(afterTurn2.find((d) => d.source === 'ai')?.body).toBe(
      'AI finding v2 on line 10',
    );
  });

  it('persists errorMessage and errorKind on failed sessions and clears them on completion', () => {
    const session = store.createSession({
      prId: 'github:acme/api#25',
      headSha: '6666666',
      harnessId: 'codex',
      mode: 'full',
    });

    const failed = store.updateSession(session.id, {
      status: 'failed',
      errorMessage: 'HTTP 429: quota exceeded',
      errorKind: 'QUOTA',
    });
    expect(failed?.status).toBe('failed');
    expect(failed?.errorMessage).toBe('HTTP 429: quota exceeded');
    expect(failed?.errorKind).toBe('QUOTA');

    const loaded = store.getSession(session.id);
    expect(loaded?.errorMessage).toBe('HTTP 429: quota exceeded');
    expect(loaded?.errorKind).toBe('QUOTA');

    const recovered = store.updateSession(session.id, {
      status: 'completed',
      verdict: 'LGTM',
    });
    expect(recovered?.errorMessage).toBeNull();
    expect(recovered?.errorKind).toBeNull();
  });

  it('persists per-harness original messages from syncCrossCheckDrafts', () => {
    const prId = 'github:acme/api#26';
    const session = store.createSession({
      prId,
      headSha: '7777777',
      harnessId: 'agy',
      mode: 'crosscheck',
    });

    const drafts = store.syncCrossCheckDrafts(prId, session.id, [
      {
        file: 'src/auth.ts',
        line: 12,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Agy original finding',
        source: 'consensus',
        harnessIds: ['agy', 'codex'],
        harnessMessages: {
          agy: 'Agy original finding',
          codex: 'Codex original finding',
        },
      },
    ]);

    expect(drafts).toHaveLength(1);
    const loaded = store.getDraft(drafts[0]!.id);
    expect(loaded?.harnessMessages).toEqual({
      agy: 'Agy original finding',
      codex: 'Codex original finding',
    });
  });

  it('persists and updates draft confidence scores in SQLite', () => {
    const prId = 'github:acme/api#27';
    const session = store.createSession({
      prId,
      headSha: '8888888',
      harnessId: 'codex',
      mode: 'full',
    });

    const synced = store.syncActionPlanDrafts(prId, session.id, ['codex'], [
      {
        file: 'src/lock.ts',
        line: 22,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 91,
        message: 'Missing NX flag on Redis lock.',
      },
      {
        file: 'src/util.ts',
        line: 5,
        side: 'RIGHT',
        severity: 'nit',
        message: 'Legacy draft without confidence.',
      },
    ]);

    expect(synced.find((d) => d.file === 'src/lock.ts')?.confidence).toBe(91);
    expect(synced.find((d) => d.file === 'src/util.ts')?.confidence).toBeUndefined();

    const updated = store.syncActionPlanDrafts(prId, session.id, ['codex'], [
      {
        file: 'src/lock.ts',
        line: 22,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 97,
        message: 'Missing NX flag on Redis lock (verified caller path).',
      },
    ]);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.confidence).toBe(97);
  });

  it('configures PRAGMA busy_timeout and degrades gracefully on corrupted JSON columns', () => {
    const rawDb = (store as unknown as { db: { prepare: (sql: string) => { get: (...args: unknown[]) => unknown; run: (...args: unknown[]) => unknown } } }).db;
    const timeoutRow = rawDb.prepare('PRAGMA busy_timeout;').get() as { timeout?: number };
    expect(timeoutRow?.timeout).toBe(5000);

    const session = store.createSession({
      prId: 'github:acme/api#28',
      headSha: '9999999',
      harnessId: 'codex',
      mode: 'full',
    });
    rawDb.prepare('UPDATE review_sessions SET action_plan_json = ? WHERE id = ?').run('{not-json', session.id);
    expect(store.getSession(session.id)?.actionPlan).toBeNull();

    rawDb
      .prepare('UPDATE review_sessions SET action_plan_json = ? WHERE id = ?')
      .run(JSON.stringify({ verdict: 'INVALID', risk: 'Low', summary: 'bad', draft_comments: [] }), session.id);
    expect(store.getSession(session.id)?.actionPlan).toBeNull();

    const draft = store.createDraft({
      prId: 'github:acme/api#28',
      file: 'a.ts',
      line: 1,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'msg',
    });
    rawDb.prepare('UPDATE draft_comments SET harness_ids_json = ? WHERE id = ?').run('{broken', draft.id);
    expect(store.getDraft(draft.id)?.harnessIds).toEqual([]);
  });

  it('persists session model and migrates legacy review_sessions tables without model column', async () => {
    const created = store.createSession({
      prId: 'github:acme/api#29',
      headSha: 'aaaa111',
      harnessId: 'codex',
      model: '  o3-mini  ',
      mode: 'full',
    });
    expect(created.model).toBe('o3-mini');
    expect(store.getSession(created.id)?.model).toBe('o3-mini');

    const cleared = store.updateSession(created.id, { model: '   ' });
    expect(cleared?.model).toBeNull();

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rh-db-mig-'));
    try {
      const legacyPath = path.join(tmpDir, 'legacy.db');
      const legacyDb = new DatabaseSync(legacyPath);
      legacyDb.exec(`
        CREATE TABLE review_sessions (
          id TEXT PRIMARY KEY,
          pr_id TEXT NOT NULL,
          head_sha TEXT NOT NULL,
          harness_id TEXT NOT NULL,
          external_session_id TEXT,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          verdict TEXT,
          risk TEXT,
          summary TEXT,
          walkthrough_markdown TEXT NOT NULL DEFAULT '',
          action_plan_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO review_sessions (
          id, pr_id, head_sha, harness_id, external_session_id,
          mode, status, verdict, risk, summary, walkthrough_markdown,
          action_plan_json, created_at, updated_at
        ) VALUES (
          'legacy-s1', 'github:acme/api#1', 'abc1234', 'agy', NULL,
          'full', 'completed', 'LGTM', 'Low', 'old', '',
          NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
        );
      `);
      legacyDb.close();

      const migrated = new ReviewHubStore(legacyPath);
      try {
        expect(migrated.getSession('legacy-s1')?.model).toBeNull();
        const fresh = migrated.createSession({
          prId: 'github:acme/api#2',
          headSha: 'def5678',
          harnessId: 'claude',
          model: 'sonnet',
          mode: 'full',
        });
        expect(fresh.model).toBe('sonnet');
      } finally {
        migrated.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('loads recent bundle messages plus older sessions that hold conversation turns', () => {
    const prId = 'github:acme/api#99';

    const oldChatWithMessages = store.createSession({
      prId,
      headSha: 'sha0001',
      harnessId: 'codex',
      mode: 'chat',
    });
    store.appendSessionMessage(oldChatWithMessages.id, 'user', 'Old chat Q');
    store.appendSessionMessage(oldChatWithMessages.id, 'assistant', 'Old chat A');

    const oldChatEmpty = store.createSession({
      prId,
      headSha: 'sha0002',
      harnessId: 'codex',
      mode: 'chat',
    });

    const oldFullWithFollowUp = store.createSession({
      prId,
      headSha: 'sha0003',
      harnessId: 'agy',
      mode: 'full',
    });
    store.appendSessionMessage(oldFullWithFollowUp.id, 'user', 'Prompt');
    store.appendSessionMessage(oldFullWithFollowUp.id, 'assistant', 'Report');
    store.appendSessionMessage(oldFullWithFollowUp.id, 'user', 'Follow-up Q');
    store.appendSessionMessage(oldFullWithFollowUp.id, 'assistant', 'Follow-up A');

    const oldFullNoFollowUp = store.createSession({
      prId,
      headSha: 'sha0004',
      harnessId: 'agy',
      mode: 'full',
    });
    store.appendSessionMessage(oldFullNoFollowUp.id, 'user', 'Prompt only');
    store.appendSessionMessage(oldFullNoFollowUp.id, 'assistant', 'Report only');

    // Create 5 newer sessions (the recent window)
    const newerIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const s = store.createSession({
        prId,
        headSha: `sha001${i}`,
        harnessId: 'agy',
        mode: i === 4 ? 'delta' : 'full',
      });
      newerIds.push(s.id);
    }

    // Order newest-first to match listSessionsByPr contract
    const sessions = [
      ...newerIds.slice().reverse(),
      oldFullNoFollowUp.id,
      oldFullWithFollowUp.id,
      oldChatEmpty.id,
      oldChatWithMessages.id,
    ].map((id) => store.getSession(id)!);

    const bundleMessages = store.listBundleMessagesByPr(prId, sessions, 5);

    // Recent 5 sessions are always included even when empty
    for (const id of newerIds) {
      expect(bundleMessages[id]).toEqual([]);
    }
    // Older sessions with conversation turns are retained
    expect(bundleMessages[oldChatWithMessages.id]?.map((m) => m.content)).toEqual([
      'Old chat Q',
      'Old chat A',
    ]);
    expect(bundleMessages[oldFullWithFollowUp.id]?.map((m) => m.content)).toEqual([
      'Prompt',
      'Report',
      'Follow-up Q',
      'Follow-up A',
    ]);
    // Older sessions without conversation turns are skipped
    expect(oldChatEmpty.id in bundleMessages).toBe(false);
    expect(oldFullNoFollowUp.id in bundleMessages).toBe(false);
  });

  it('counts enabled active drafts across >900 PR IDs with deduplication and omission of zeros', () => {
    store.createDraft({
      prId: 'github:acme/api#1',
      file: 'a.ts',
      line: 1,
      source: 'ai',
      body: 'active 1',
      enabled: true,
    });
    store.createDraft({
      prId: 'github:acme/api#1',
      file: 'a.ts',
      line: 2,
      source: 'human',
      body: 'active 2',
      enabled: true,
    });
    store.createDraft({
      prId: 'github:acme/api#1',
      file: 'a.ts',
      line: 3,
      source: 'ai',
      body: 'disabled',
      enabled: false,
    });
    store.createDraft({
      prId: 'github:acme/api#1',
      file: 'a.ts',
      line: 4,
      source: 'ai',
      body: 'published',
      status: 'published',
      enabled: true,
    });
    store.createDraft({
      prId: 'github:acme/api#1',
      file: 'a.ts',
      line: 5,
      source: 'ai',
      body: 'dropped',
      status: 'dropped',
      enabled: true,
    });
    store.createDraft({
      prId: 'github:acme/api#950',
      file: 'b.ts',
      line: 1,
      source: 'ai',
      body: 'second chunk',
      enabled: true,
    });
    store.createDraft({
      prId: 'github:acme/api#2',
      file: 'c.ts',
      line: 1,
      source: 'ai',
      body: 'only disabled',
      enabled: false,
    });

    const ids = Array.from({ length: 1000 }, (_, i) => `github:acme/api#${i + 1}`);
    ids.push('github:acme/api#1', '');
    const counts = store.getActiveDraftCountsByPrIds(ids);

    expect(counts.get('github:acme/api#1')).toBe(2);
    expect(counts.get('github:acme/api#950')).toBe(1);
    expect(counts.has('github:acme/api#2')).toBe(false);
    expect(counts.has('github:acme/api#3')).toBe(false);
    expect(counts.size).toBe(2);
    expect(store.getActiveDraftCountsByPrIds([])).toEqual(new Map());
  });

  it('recovers stale running sessions as failed transient errors without touching finished sessions', () => {
    const running1 = store.createSession({
      prId: 'github:acme/api#50',
      headSha: 'aaaa111',
      harnessId: 'agy',
      mode: 'full',
      status: 'running',
    });
    const running2 = store.createSession({
      prId: 'github:acme/api#51',
      headSha: 'bbbb222',
      harnessId: 'codex',
      mode: 'delta',
      status: 'running',
    });
    const completed = store.createSession({
      prId: 'github:acme/api#52',
      headSha: 'cccc333',
      harnessId: 'claude',
      mode: 'full',
      status: 'completed',
    });
    const cancelled = store.createSession({
      prId: 'github:acme/api#53',
      headSha: 'dddd444',
      harnessId: 'agy',
      mode: 'chat',
      status: 'cancelled',
    });

    expect(store.recoverStaleRunningSessions()).toBe(2);
    expect(store.recoverStaleRunningSessions()).toBe(0);

    for (const id of [running1.id, running2.id]) {
      const recovered = store.getSession(id);
      expect(recovered?.status).toBe('failed');
      expect(recovered?.errorMessage).toBe('Interrupted by server restart');
      expect(recovered?.errorKind).toBe('TRANSIENT');
    }
    expect(store.getSession(completed.id)?.status).toBe('completed');
    expect(store.getSession(cancelled.id)?.status).toBe('cancelled');
  });

  it('reconciles shifted findings within ±5 lines without duplicating or losing reviewer edits', () => {
    const prId = 'github:acme/api#60';
    const session1 = store.createSession({
      prId,
      headSha: 'aaaa111',
      harnessId: 'codex',
      mode: 'full',
    });
    const session2 = store.createSession({
      prId,
      headSha: 'bbbb222',
      harnessId: 'codex',
      mode: 'delta',
    });

    const initial = store.syncActionPlanDrafts(prId, session1.id, ['codex'], [
      {
        file: 'src/auth.ts',
        line: 20,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 88,
        message: 'Guard against null session before dereferencing userId.',
      },
      {
        file: 'src/auth.ts',
        line: 50,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 90,
        message: 'Missing await on async token revocation causes race condition.',
      },
      {
        file: 'src/auth.ts',
        line: 80,
        side: 'RIGHT',
        severity: 'nit',
        confidence: 85,
        message: 'Avoid allocating compiled regex inside webhook request loop.',
      },
      {
        file: 'src/auth.ts',
        line: 120,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 92,
        message: 'Validate webhook signature digest with timingSafeEqual.',
      },
      {
        file: 'src/auth.ts',
        line: 150,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 86,
        message: 'Handle error when parsing JSON payload from upstream response.',
      },
    ]);
    expect(initial).toHaveLength(5);

    const uneditedDraft = initial.find((d) => d.line === 20)!;
    const editedDraft = initial.find((d) => d.line === 50)!;
    const disabledDraft = initial.find((d) => d.line === 80)!;
    const farDraft = initial.find((d) => d.line === 120)!;
    const dissimilarDraft = initial.find((d) => d.line === 150)!;

    // Reviewer edits line 50 draft and disables line 80 draft
    store.updateDraft(editedDraft.id, {
      body: 'Reviewer note: please await revokeToken() before returning 200.',
      severity: 'nit',
      isNit: true,
    });
    store.updateDraft(disabledDraft.id, { enabled: false });

    // Rebase shifts findings:
    // - line 20 -> line 23 (unedited, ±3 shift): should move & update in-place
    // - line 50 -> line 53 (edited, ±3 shift): should preserve edited body/severity & move to line 53
    // - line 80 -> line 77 (disabled, ±3 shift): should NOT duplicate & stay disabled
    // - line 120 -> line 126 (>5 lines): should NOT match (old dropped, new created)
    // - line 150 -> line 152 (dissimilar message within ±5): should NOT falsely merge
    const refreshed = store.syncActionPlanDrafts(prId, session2.id, ['codex'], [
      {
        file: 'src/auth.ts',
        line: 23,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 95,
        message: 'Guard against null session before dereferencing userId in handler.',
      },
      {
        file: 'src/auth.ts',
        line: 53,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 91,
        message: 'Await async token revocation to prevent race condition.',
      },
      {
        file: 'src/auth.ts',
        line: 77,
        side: 'RIGHT',
        severity: 'nit',
        confidence: 85,
        message: 'Avoid allocating compiled regex inside webhook request loop.',
      },
      {
        file: 'src/auth.ts',
        line: 126,
        side: 'RIGHT',
        severity: 'blocking',
        confidence: 92,
        message: 'Validate webhook signature digest with timingSafeEqual.',
      },
      {
        file: 'src/auth.ts',
        line: 152,
        side: 'RIGHT',
        severity: 'nit',
        confidence: 84,
        message: 'Log error with structured request correlation identifier.',
      },
    ]);

    // 1. Unedited shifted draft keeps ID, updates line & body
    const movedUnedited = refreshed.find((d) => d.id === uneditedDraft.id);
    expect(movedUnedited).toBeDefined();
    expect(movedUnedited?.line).toBe(23);
    expect(movedUnedited?.sessionId).toBe(session2.id);
    expect(movedUnedited?.confidence).toBe(95);
    expect(movedUnedited?.body).toContain('in handler');

    // 2. Edited shifted draft keeps ID, preserves edits, updates line to 53
    const movedEdited = refreshed.find((d) => d.id === editedDraft.id);
    expect(movedEdited).toBeDefined();
    expect(movedEdited?.line).toBe(53);
    expect(movedEdited?.body).toBe(
      'Reviewer note: please await revokeToken() before returning 200.',
    );
    expect(movedEdited?.severity).toBe('nit');
    expect(movedEdited?.isNit).toBe(true);
    expect(movedEdited?.enabled).toBe(true);

    // 3. Disabled shifted draft is NOT re-enabled and NOT duplicated at line 77
    const keptDisabled = refreshed.find((d) => d.id === disabledDraft.id);
    expect(keptDisabled).toBeDefined();
    expect(keptDisabled?.enabled).toBe(false);
    expect(keptDisabled?.status).toBe('disabled');
    expect(refreshed.filter((d) => d.line === 77)).toHaveLength(0);

    // 4. >5 line shift does NOT match: old draft dropped, new draft created with new ID
    expect(refreshed.find((d) => d.id === farDraft.id)).toBeUndefined();
    expect(store.getDraft(farDraft.id)?.status).toBe('dropped');
    const newFarDraft = refreshed.find((d) => d.line === 126);
    expect(newFarDraft).toBeDefined();
    expect(newFarDraft?.id).not.toBe(farDraft.id);

    // 5. Dissimilar message within ±5 lines does NOT falsely merge
    expect(refreshed.find((d) => d.id === dissimilarDraft.id)).toBeUndefined();
    expect(store.getDraft(dissimilarDraft.id)?.status).toBe('dropped');
    const newDissimilar = refreshed.find((d) => d.line === 152);
    expect(newDissimilar).toBeDefined();
    expect(newDissimilar?.id).not.toBe(dissimilarDraft.id);
  });

  it('prefers exact matches over fuzzy matches and tie-breaks fuzzy matches by closest line distance', () => {
    const prId = 'github:acme/api#61';
    const session = store.createSession({
      prId,
      headSha: 'cccc333',
      harnessId: 'agy',
      mode: 'full',
    });

    const d1 = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/dup.ts',
      line: 10,
      source: 'ai',
      harnessIds: ['agy'],
      body: 'Null pointer dereference when reading cached session token.',
    });
    const d2 = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/dup.ts',
      line: 14,
      source: 'ai',
      harnessIds: ['agy'],
      body: 'Null pointer dereference when reading cached session token.',
    });

    // Item at line 12 comes BEFORE item at line 14; Pass 1 must let line 14 keep d2,
    // and Pass 2 matches line 12 to d1 (line 10).
    const after = store.syncActionPlanDrafts(prId, session.id, ['agy'], [
      {
        file: 'src/dup.ts',
        line: 12,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Null pointer dereference when reading cached session token.',
      },
      {
        file: 'src/dup.ts',
        line: 14,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Null pointer dereference when reading cached session token.',
      },
    ]);

    expect(after.find((d) => d.id === d2.id)?.line).toBe(14);
    expect(after.find((d) => d.id === d1.id)?.line).toBe(12);
  });

  it('does not falsely merge unrelated findings within ±5 lines that only share generic review verbs', () => {
    const prId = 'github:acme/api#61b';
    const session1 = store.createSession({
      prId,
      headSha: 'cccc334',
      harnessId: 'codex',
      mode: 'full',
    });
    const session2 = store.createSession({
      prId,
      headSha: 'cccc335',
      harnessId: 'codex',
      mode: 'delta',
    });

    const original = store.createDraft({
      prId,
      sessionId: session1.id,
      file: 'src/worker.ts',
      line: 40,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'Ensure fix avoids race condition.',
    });
    // Mark as edited so if it falsely merged, the reviewer body would stay and line would move to 42.
    store.updateDraft(original.id, {
      body: 'Ensure fix avoids race condition (edited by reviewer).',
    });

    const after = store.syncActionPlanDrafts(prId, session2.id, ['codex'], [
      {
        file: 'src/worker.ts',
        line: 42,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Ensure fix for memory leak.',
      },
    ]);

    expect(after).toHaveLength(2);
    expect(after.find((d) => d.id === original.id)?.line).toBe(40);
    const created = after.find((d) => d.id !== original.id);
    expect(created?.line).toBe(42);
    expect(created?.body).toBe('Ensure fix for memory leak.');
  });

  it('supports keepUnpublishedDrafts in markDraftsPublishedAndRecordPrecision without dropping remaining drafts', () => {
    const prId = 'github:acme/api#62';
    const session = store.createSession({
      prId,
      headSha: 'dddd444',
      harnessId: 'codex',
      mode: 'full',
    });

    const publishedDraft = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/a.ts',
      line: 1,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'Blocking issue to publish now',
    });
    const keptEnabledAi = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/b.ts',
      line: 2,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'Keep for later pass',
      enabled: true,
    });
    const keptDisabledAi = store.createDraft({
      prId,
      sessionId: session.id,
      file: 'src/c.ts',
      line: 3,
      source: 'ai',
      harnessIds: ['codex'],
      body: 'Unchecked draft to keep locally',
      enabled: false,
    });
    const humanDraft = store.createDraft({
      prId,
      file: 'src/d.ts',
      line: 4,
      source: 'human',
      body: 'Human note',
    });

    store.markDraftsPublishedAndRecordPrecision(prId, [publishedDraft.id], {
      keepUnpublishedDrafts: true,
    });

    expect(store.getDraft(publishedDraft.id)?.status).toBe('published');
    expect(store.getDraft(keptEnabledAi.id)?.status).toBe('active');
    expect(store.getDraft(keptEnabledAi.id)?.enabled).toBe(true);
    expect(store.getDraft(keptDisabledAi.id)?.status).toBe('disabled');
    expect(store.getDraft(keptDisabledAi.id)?.enabled).toBe(false);
    expect(store.getDraft(humanDraft.id)?.status).toBe('active');

    expect(store.getHarnessPrecisionStats()).toEqual([
      {
        harnessId: 'codex',
        totalDrafts: 1,
        keptVerbatim: 1,
        edited: 0,
        dropped: 0,
        acceptanceRate: 1,
      },
    ]);

    // Default / false behavior still drops remaining non-human drafts and records dropped telemetry
    store.markDraftsPublishedAndRecordPrecision(prId, [], {
      keepUnpublishedDrafts: false,
    });
    expect(store.getDraft(keptEnabledAi.id)?.status).toBe('dropped');
    expect(store.getDraft(keptDisabledAi.id)?.status).toBe('dropped');
    expect(store.getDraft(humanDraft.id)?.status).toBe('active');

    expect(store.getHarnessPrecisionStats()).toEqual([
      {
        harnessId: 'codex',
        totalDrafts: 3,
        keptVerbatim: 1,
        edited: 0,
        dropped: 2,
        acceptanceRate: 1 / 3,
      },
    ]);
  });

  it('persists session warnings, filteredLowConfidenceCount, fallbackToFullDiff, and pr_state crossCheckResult with legacy migrations', async () => {
    const prId = 'github:acme/api#63';
    const session = store.createSession({
      prId,
      headSha: 'eeee555',
      harnessId: 'codex',
      mode: 'delta',
    });

    const updated = store.updateSession(session.id, {
      status: 'completed',
      verdict: 'LGTM with Nits',
      risk: 'Low',
      warnings: ['Prior session resume failed; ran fresh session.'],
      filteredLowConfidenceCount: 3,
      fallbackToFullDiff: true,
    });
    expect(updated?.warnings).toEqual([
      'Prior session resume failed; ran fresh session.',
    ]);
    expect(updated?.filteredLowConfidenceCount).toBe(3);
    expect(updated?.fallbackToFullDiff).toBe(true);

    // Subsequent partial update preserves diagnostic metadata
    const afterPartial = store.updateSession(session.id, {
      summary: 'Updated summary',
    });
    expect(afterPartial?.warnings).toEqual([
      'Prior session resume failed; ran fresh session.',
    ]);
    expect(afterPartial?.filteredLowConfidenceCount).toBe(3);
    expect(afterPartial?.fallbackToFullDiff).toBe(true);

    // Clearing crossCheckResult when no pr_state row exists is a safe no-op
    store.saveCrossCheckResult(prId, null);
    expect(store.getPrState(prId)).toBeNull();

    // Seed starred + lastReviewedSha, then save crossCheckResult without clobbering them
    store.upsertPrState(prId, {
      starred: true,
      lastReviewedSha: 'eeee555',
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
      latestVerdict: 'Needs Work',
      latestRisk: 'High',
      latestSummary: 'Initial review',
    });

    const crossCheck = {
      prId,
      headSha: 'eeee555',
      harnessIds: ['codex', 'claude'],
      sessionIds: { codex: session.id, claude: 'sess-claude' },
      consensusFindings: [],
      singleHarnessFindings: [],
      combinedVerdict: 'Needs Work' as const,
      combinedRisk: 'High' as const,
      createdAt: '2026-12-20T00:01:00.000Z',
    };
    store.saveCrossCheckResult(prId, crossCheck);

    const stateAfterSave = store.getPrState(prId);
    expect(stateAfterSave?.starred).toBe(true);
    expect(stateAfterSave?.lastReviewedSha).toBe('eeee555');
    expect(stateAfterSave?.latestVerdict).toBe('Needs Work');
    expect(stateAfterSave?.crossCheckResult).toEqual(crossCheck);

    // setStarred preserves crossCheckResult
    const afterStarToggle = store.setStarred(prId, false);
    expect(afterStarToggle.starred).toBe(false);
    expect(afterStarToggle.crossCheckResult).toEqual(crossCheck);

    // Clearing crossCheckResult resets only crossCheckResult
    store.saveCrossCheckResult(prId, null);
    const stateAfterClear = store.getPrState(prId);
    expect(stateAfterClear?.lastReviewedSha).toBe('eeee555');
    expect(stateAfterClear?.latestSummary).toBe('Initial review');
    expect(stateAfterClear?.crossCheckResult).toBeNull();

    // Corrupt cross_check_json and warnings_json degrade gracefully
    const rawDb = (
      store as unknown as {
        db: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } };
      }
    ).db;
    rawDb
      .prepare('UPDATE pr_state SET cross_check_json = ? WHERE pr_id = ?')
      .run('{broken-json', prId);
    expect(store.getPrState(prId)?.crossCheckResult).toBeNull();
    rawDb
      .prepare('UPDATE review_sessions SET warnings_json = ? WHERE id = ?')
      .run('{broken-json', session.id);
    expect(store.getSession(session.id)?.warnings).toBeUndefined();

    // Legacy DB migration adds new columns idempotently
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rh-db-p3-mig-'));
    try {
      const legacyPath = path.join(tmpDir, 'legacy-p3.db');
      const legacyDb = new DatabaseSync(legacyPath);
      legacyDb.exec(`
        CREATE TABLE pr_state (
          pr_id TEXT PRIMARY KEY,
          starred INTEGER NOT NULL DEFAULT 0,
          last_reviewed_sha TEXT,
          last_reviewed_at TEXT,
          latest_verdict TEXT,
          latest_risk TEXT,
          latest_summary TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE review_sessions (
          id TEXT PRIMARY KEY,
          pr_id TEXT NOT NULL,
          head_sha TEXT NOT NULL,
          harness_id TEXT NOT NULL,
          external_session_id TEXT,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          verdict TEXT,
          risk TEXT,
          summary TEXT,
          walkthrough_markdown TEXT NOT NULL DEFAULT '',
          action_plan_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      legacyDb.close();

      const migrated1 = new ReviewHubStore(legacyPath);
      try {
        migrated1.saveCrossCheckResult(prId, crossCheck);
        expect(migrated1.getPrState(prId)?.crossCheckResult).toEqual(crossCheck);
        const s = migrated1.createSession({
          prId,
          headSha: 'ffff666',
          harnessId: 'codex',
          mode: 'delta',
        });
        const u = migrated1.updateSession(s.id, {
          status: 'completed',
          warnings: ['Migrated warning'],
          filteredLowConfidenceCount: 2,
          fallbackToFullDiff: true,
        });
        expect(u?.warnings).toEqual(['Migrated warning']);
        expect(u?.filteredLowConfidenceCount).toBe(2);
        expect(u?.fallbackToFullDiff).toBe(true);
      } finally {
        migrated1.close();
      }

      // Opening a second time proves ensureColumn is idempotent
      const migrated2 = new ReviewHubStore(legacyPath);
      try {
        expect(migrated2.getPrState(prId)?.crossCheckResult).toEqual(crossCheck);
      } finally {
        migrated2.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists startLine on drafts, clears invalid ranges on line moves, and reconciles updates', () => {
    const prId = 'github:acme/app#77';
    const created = store.createDraft({
      prId,
      file: 'src/a.ts',
      startLine: 10,
      line: 12,
      side: 'RIGHT',
      severity: 'nit',
      body: '```suggestion\nconst x = 2;\n```',
      source: 'human',
    });
    expect(created.startLine).toBe(10);

    // Moving end line to <= startLine automatically clears startLine
    const moved = store.updateDraft(created.id, { line: 9 });
    expect(moved?.line).toBe(9);
    expect(moved?.startLine).toBeUndefined();

    // Syncing action-plan drafts preserves startLine
    const sess = store.createSession({
      prId,
      headSha: 'abc1234',
      harnessId: 'codex',
      mode: 'full',
    });
    const synced = store.syncActionPlanDrafts(prId, sess.id, ['codex'], [
      {
        file: 'src/b.ts',
        startLine: 20,
        line: 23,
        side: 'RIGHT',
        severity: 'blocking',
        message: 'Replace block:\n```suggestion\nreturn null;\n```',
      },
    ]);
    const aiDraft = synced.find((d) => d.file === 'src/b.ts');
    expect(aiDraft?.startLine).toBe(20);
  });
});
