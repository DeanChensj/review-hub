import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildHarnessResumeInfo,
  deriveConversationState,
  derivePrConversationState,
} from './conversation.js';

function makeSession(mode: ReviewSession['mode']): ReviewSession {
  return {
    id: 'sess-1',
    prId: 'pr-1',
    headSha: 'abc1234',
    harnessId: 'codex',
    externalSessionId: 'ext-1',
    mode,
    status: 'completed',
    verdict: 'LGTM',
    risk: 'Low',
    summary: 'Looks good.',
    walkthroughMarkdown: '',
    actionPlan: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

function makeMessage(
  id: string,
  role: SessionMessage['role'],
  content: string,
): SessionMessage {
  return {
    id,
    sessionId: 'sess-1',
    role,
    content,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

describe('deriveConversationState', () => {
  it('returns empty state when session is null and chat is idle', () => {
    const state = deriveConversationState({
      session: null,
      messages: [makeMessage('m1', 'user', 'hi')],
      isChatRunning: false,
    });

    expect(state).toEqual({
      messages: [],
      turns: [],
      turnCount: 0,
      showPendingQuestion: false,
      showPendingAnswer: false,
      hasContent: false,
    });
  });

  it('creates a streaming turn when session is null and chat is running', () => {
    const withQuestion = deriveConversationState({
      session: null,
      messages: [],
      isChatRunning: true,
      pendingQuestion: 'Explain this diff',
    });

    expect(withQuestion.messages).toEqual([]);
    expect(withQuestion.showPendingQuestion).toBe(true);
    expect(withQuestion.showPendingAnswer).toBe(false);
    expect(withQuestion.turnCount).toBe(1);
    expect(withQuestion.hasContent).toBe(true);
    expect(withQuestion.turns).toEqual([
      {
        id: 'pending-turn-1',
        turnNumber: 1,
        userContent: 'Explain this diff',
        assistantContent: null,
        isStreaming: true,
      },
    ]);

    const withoutQuestion = deriveConversationState({
      session: null,
      messages: [],
      isChatRunning: true,
    });
    expect(withoutQuestion.turnCount).toBe(1);
    expect(withoutQuestion.hasContent).toBe(true);
    expect(withoutQuestion.turns).toEqual([
      {
        id: 'pending-turn-1',
        turnNumber: 1,
        userContent: null,
        assistantContent: null,
        isStreaming: true,
      },
    ]);
  });

  it('pairs messages into numbered turns for chat mode sessions', () => {
    const msgs = [
      makeMessage('m1', 'user', '说中文'),
      makeMessage('m2', 'assistant', '本次审查结论为 LGTM。'),
      makeMessage('m3', 'user', '有没有边界问题？'),
      makeMessage('m4', 'assistant', '暂时没有发现。'),
    ];
    const state = deriveConversationState({
      session: makeSession('chat'),
      messages: msgs,
      isChatRunning: false,
    });

    expect(state.messages).toEqual(msgs);
    expect(state.turnCount).toBe(2);
    expect(state.hasContent).toBe(true);
    expect(state.turns).toEqual([
      {
        id: 'm1',
        turnNumber: 1,
        userContent: '说中文',
        assistantContent: '本次审查结论为 LGTM。',
        isStreaming: false,
      },
      {
        id: 'm3',
        turnNumber: 2,
        userContent: '有没有边界问题？',
        assistantContent: '暂时没有发现。',
        isStreaming: false,
      },
    ]);
  });

  it('skips the initial review prompt and walkthrough for full and delta sessions', () => {
    const msgs = [
      makeMessage('m1', 'user', 'Review this PR'),
      makeMessage('m2', 'assistant', 'Initial walkthrough'),
      makeMessage('m3', 'user', 'Follow-up question'),
      makeMessage('m4', 'assistant', 'Follow-up answer'),
    ];

    const fullState = deriveConversationState({
      session: makeSession('full'),
      messages: msgs,
      isChatRunning: false,
    });
    expect(fullState.messages).toEqual(msgs.slice(2));
    expect(fullState.turnCount).toBe(1);
    expect(fullState.turns[0]?.turnNumber).toBe(1);

    const deltaState = deriveConversationState({
      session: makeSession('delta'),
      messages: msgs.slice(0, 2),
      isChatRunning: false,
    });
    expect(deltaState.messages).toEqual([]);
    expect(deltaState.turns).toEqual([]);
    expect(deltaState.turnCount).toBe(0);
    expect(deltaState.hasContent).toBe(false);
  });

  it('keeps turnCount stable across streaming, pending answer, and reload', () => {
    const session = makeSession('chat');

    const sending = deriveConversationState({
      session,
      messages: [],
      isChatRunning: true,
      pendingQuestion: 'Why?',
    });
    expect(sending.turnCount).toBe(1);
    expect(sending.turns[0]).toMatchObject({
      turnNumber: 1,
      userContent: 'Why?',
      assistantContent: null,
      isStreaming: true,
    });

    const pendingDone = deriveConversationState({
      session,
      messages: [makeMessage('m1', 'user', 'Why?')],
      isChatRunning: false,
      pendingQuestion: 'Why?',
      pendingAnswer: 'Because X.',
    });
    expect(pendingDone.showPendingQuestion).toBe(false);
    expect(pendingDone.showPendingAnswer).toBe(true);
    expect(pendingDone.turnCount).toBe(1);
    expect(pendingDone.turns[0]).toMatchObject({
      id: 'm1',
      turnNumber: 1,
      userContent: 'Why?',
      assistantContent: 'Because X.',
      isStreaming: false,
    });

    const reloaded = deriveConversationState({
      session,
      messages: [
        makeMessage('m1', 'user', 'Why?'),
        makeMessage('m2', 'assistant', ' Because X. '),
      ],
      isChatRunning: false,
      pendingQuestion: 'Why?',
      pendingAnswer: 'Because X.',
    });
    expect(reloaded.showPendingAnswer).toBe(false);
    expect(reloaded.turnCount).toBe(1);
    expect(reloaded.turns[0]).toMatchObject({
      id: 'm1',
      turnNumber: 1,
      userContent: 'Why?',
      assistantContent: ' Because X. ',
      isStreaming: false,
    });
  });

  it('handles unanswered user turns and orphan assistant messages cleanly', () => {
    const session = makeSession('chat');

    const state = deriveConversationState({
      session,
      messages: [
        makeMessage('m1', 'user', 'Aborted question'),
        makeMessage('m2', 'user', 'Retry question'),
        makeMessage('m3', 'assistant', 'Retry answer'),
        makeMessage('m4', 'assistant', 'Orphan reply'),
      ],
      isChatRunning: false,
    });

    expect(state.turnCount).toBe(3);
    expect(state.turns).toEqual([
      {
        id: 'm1',
        turnNumber: 1,
        userContent: 'Aborted question',
        assistantContent: null,
        isStreaming: false,
      },
      {
        id: 'm2',
        turnNumber: 2,
        userContent: 'Retry question',
        assistantContent: 'Retry answer',
        isStreaming: false,
      },
      {
        id: 'm4',
        turnNumber: 3,
        userContent: null,
        assistantContent: 'Orphan reply',
        isStreaming: false,
      },
    ]);
  });

  it('deduplicates pendingQuestion against user message immediately before assistant reply', () => {
    const session = makeSession('chat');

    const beforeAssistant = deriveConversationState({
      session,
      messages: [
        makeMessage('m1', 'user', 'Check edge cases'),
        makeMessage('m2', 'assistant', 'Looks covered.'),
      ],
      isChatRunning: false,
      pendingQuestion: 'Check edge cases',
      pendingAnswer: 'Another text not yet persisted',
    });
    expect(beforeAssistant.showPendingQuestion).toBe(false);
    expect(beforeAssistant.showPendingAnswer).toBe(true);
    expect(beforeAssistant.turnCount).toBe(2);
    expect(beforeAssistant.turns[1]).toEqual({
      id: 'pending-answer-2',
      turnNumber: 2,
      userContent: null,
      assistantContent: 'Another text not yet persisted',
      isStreaming: false,
    });

    const nonDup = deriveConversationState({
      session,
      messages: [
        makeMessage('m1', 'user', 'First question'),
        makeMessage('m2', 'assistant', 'First answer'),
      ],
      isChatRunning: true,
      pendingQuestion: 'Second question',
    });
    expect(nonDup.showPendingQuestion).toBe(true);
    expect(nonDup.turnCount).toBe(2);
    expect(nonDup.turns[1]).toMatchObject({
      turnNumber: 2,
      userContent: 'Second question',
      assistantContent: null,
      isStreaming: true,
    });
  });

  it('shows pendingQuestion when repeating the previous turn question while streaming', () => {
    const session = makeSession('chat');

    const repeated = deriveConversationState({
      session,
      messages: [
        makeMessage('m1', 'user', 'Same question'),
        makeMessage('m2', 'assistant', 'First answer'),
      ],
      isChatRunning: true,
      pendingQuestion: 'Same question',
    });

    expect(repeated.showPendingQuestion).toBe(true);
    expect(repeated.turnCount).toBe(2);
    expect(repeated.turns[1]).toMatchObject({
      turnNumber: 2,
      userContent: 'Same question',
      assistantContent: null,
      isStreaming: true,
    });
  });
});

describe('derivePrConversationState', () => {
  function makeDetailedSession(
    overrides: Partial<ReviewSession> & Pick<ReviewSession, 'id' | 'mode'>,
  ): ReviewSession {
    return {
      ...makeSession(overrides.mode),
      ...overrides,
    };
  }

  it('preserves earlier full-session follow-ups after a delta verify session takes activeSession', () => {
    const full = makeDetailedSession({
      id: 'sess-full',
      mode: 'full',
      harnessId: 'agy',
      headSha: 'aaa1111',
      externalSessionId: 'ext-shared',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const delta = makeDetailedSession({
      id: 'sess-delta',
      mode: 'delta',
      harnessId: 'agy',
      headSha: 'bbb2222',
      externalSessionId: 'ext-shared',
      createdAt: '2026-01-01T01:00:00Z',
    });

    const state = derivePrConversationState({
      activeSession: delta,
      sessions: [delta, full],
      messagesBySession: {
        [delta.id]: [
          makeMessage('d0', 'user', 'Delta prompt'),
          makeMessage('d1', 'assistant', 'Delta report'),
        ],
        [full.id]: [
          makeMessage('f0', 'user', 'Initial prompt'),
          makeMessage('f1', 'assistant', 'Initial walkthrough'),
          makeMessage('f2', 'user', 'Is this thread safe?'),
          makeMessage('f3', 'assistant', 'Yes, single-threaded event loop.'),
        ],
      },
      isChatRunning: false,
    });

    expect(state.hasContent).toBe(true);
    expect(state.turnCount).toBe(1);
    expect(state.turns[0]).toEqual({
      id: 'f2',
      turnNumber: 1,
      userContent: 'Is this thread safe?',
      assistantContent: 'Yes, single-threaded event loop.',
      isStreaming: false,
      sessionId: 'sess-full',
      harnessId: 'agy',
      sessionBreak: {
        sessionId: 'sess-full',
        harnessId: 'agy',
        mode: 'full',
        headSha: 'aaa1111',
        createdAt: '2026-01-01T00:00:00Z',
        isCurrent: false,
      },
    });
    expect(state.continuationNotice).toEqual({
      targetSessionId: 'sess-delta',
      mode: 'delta',
      harnessId: 'agy',
      headSha: 'bbb2222',
      resumedFromPrior: true,
      targetHasExternalSession: true,
    });
  });

  it('preserves earlier chat-session history when delta verify creates a separate session', () => {
    const chat = makeDetailedSession({
      id: 'sess-chat',
      mode: 'chat',
      harnessId: 'codex',
      headSha: 'aaa1111',
      externalSessionId: 'ext-chat',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const emptyMiddle = makeDetailedSession({
      id: 'sess-empty',
      mode: 'crosscheck',
      harnessId: 'claude',
      headSha: 'aaa1111',
      externalSessionId: 'ext-mid',
      createdAt: '2026-01-01T00:30:00Z',
    });
    const delta = makeDetailedSession({
      id: 'sess-delta',
      mode: 'delta',
      harnessId: 'agy',
      headSha: 'bbb2222',
      externalSessionId: 'ext-delta',
      createdAt: '2026-01-01T01:00:00Z',
    });

    const state = derivePrConversationState({
      activeSession: delta,
      sessions: [delta, emptyMiddle, chat],
      messagesBySession: {
        [delta.id]: [
          makeMessage('d0', 'user', 'Delta prompt'),
          makeMessage('d1', 'assistant', 'Delta report'),
        ],
        [emptyMiddle.id]: [
          makeMessage('e0', 'user', 'Cross-check prompt'),
          makeMessage('e1', 'assistant', 'Cross-check report'),
        ],
        [chat.id]: [
          makeMessage('c0', 'user', 'Explain this change'),
          makeMessage('c1', 'assistant', 'It narrows the cache key.'),
        ],
      },
      isChatRunning: false,
    });

    expect(state.turnCount).toBe(1);
    expect(state.turns[0]?.userContent).toBe('Explain this change');
    expect(state.turns[0]?.harnessId).toBe('codex');
    expect(state.turns[0]?.sessionBreak?.mode).toBe('chat');
    expect(state.continuationNotice).toEqual({
      targetSessionId: 'sess-delta',
      mode: 'delta',
      harnessId: 'agy',
      headSha: 'bbb2222',
      resumedFromPrior: false,
      targetHasExternalSession: true,
    });
  });

  it('orders same-timestamp sessions chronologically and avoids pairing across sessions', () => {
    const older = makeDetailedSession({
      id: 'sess-old',
      mode: 'chat',
      harnessId: 'codex',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const newer = makeDetailedSession({
      id: 'sess-new',
      mode: 'chat',
      harnessId: 'claude',
      createdAt: '2026-01-01T00:00:00Z',
    });

    // API returns newest-first
    const state = derivePrConversationState({
      activeSession: newer,
      sessions: [newer, older],
      messagesBySession: {
        [older.id]: [makeMessage('o1', 'user', 'Unanswered older question')],
        [newer.id]: [makeMessage('n1', 'assistant', 'Orphan newer reply')],
      },
      isChatRunning: false,
    });

    expect(state.turnCount).toBe(2);
    expect(state.turns[0]).toMatchObject({
      id: 'o1',
      turnNumber: 1,
      userContent: 'Unanswered older question',
      assistantContent: null,
      sessionId: 'sess-old',
      harnessId: 'codex',
    });
    expect(state.turns[0]?.sessionBreak?.isCurrent).toBe(false);
    expect(state.turns[1]).toMatchObject({
      id: 'n1',
      turnNumber: 2,
      userContent: null,
      assistantContent: 'Orphan newer reply',
      sessionId: 'sess-new',
      harnessId: 'claude',
    });
    expect(state.turns[1]?.sessionBreak?.isCurrent).toBe(true);
    expect(state.continuationNotice).toBeNull();
  });

  it('keeps turnCount stable across streaming, pending answer, and reload on a new delta session', () => {
    const full = makeDetailedSession({
      id: 'sess-full',
      mode: 'full',
      harnessId: 'agy',
      headSha: 'aaa1111',
      externalSessionId: 'ext-1',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const delta = makeDetailedSession({
      id: 'sess-delta',
      mode: 'delta',
      harnessId: 'agy',
      headSha: 'bbb2222',
      externalSessionId: 'ext-1',
      createdAt: '2026-01-01T01:00:00Z',
    });
    const baseMessages = {
      [full.id]: [
        makeMessage('f0', 'user', 'Initial prompt'),
        makeMessage('f1', 'assistant', 'Initial walkthrough'),
        makeMessage('f2', 'user', 'Any edge cases?'),
        makeMessage('f3', 'assistant', 'Watch for empty input.'),
      ],
      [delta.id]: [
        makeMessage('d0', 'user', 'Delta prompt'),
        makeMessage('d1', 'assistant', 'Delta report'),
      ],
    };

    // Repeating the same question on delta should still create Turn 2
    const streaming = derivePrConversationState({
      activeSession: delta,
      sessions: [delta, full],
      messagesBySession: baseMessages,
      isChatRunning: true,
      pendingQuestion: 'Any edge cases?',
    });
    expect(streaming.turnCount).toBe(2);
    expect(streaming.turns[1]).toMatchObject({
      turnNumber: 2,
      userContent: 'Any edge cases?',
      assistantContent: null,
      isStreaming: true,
      sessionId: 'sess-delta',
    });
    expect(streaming.turns[1]?.sessionBreak?.isCurrent).toBe(true);
    expect(streaming.continuationNotice).toBeNull();

    const pendingDone = derivePrConversationState({
      activeSession: delta,
      sessions: [delta, full],
      messagesBySession: baseMessages,
      isChatRunning: false,
      pendingQuestion: 'Any edge cases?',
      pendingAnswer: 'All covered now.',
    });
    expect(pendingDone.turnCount).toBe(2);
    expect(pendingDone.turns[1]).toMatchObject({
      turnNumber: 2,
      userContent: 'Any edge cases?',
      assistantContent: 'All covered now.',
      isStreaming: false,
      sessionId: 'sess-delta',
    });

    const reloaded = derivePrConversationState({
      activeSession: delta,
      sessions: [delta, full],
      messagesBySession: {
        ...baseMessages,
        [delta.id]: [
          ...baseMessages[delta.id]!,
          makeMessage('d2', 'user', 'Any edge cases?'),
          makeMessage('d3', 'assistant', ' All covered now. '),
        ],
      },
      isChatRunning: false,
      pendingQuestion: 'Any edge cases?',
      pendingAnswer: 'All covered now.',
    });
    expect(reloaded.turnCount).toBe(2);
    expect(reloaded.showPendingQuestion).toBe(false);
    expect(reloaded.showPendingAnswer).toBe(false);
    expect(reloaded.turns[1]).toMatchObject({
      id: 'd2',
      turnNumber: 2,
      userContent: 'Any edge cases?',
      assistantContent: ' All covered now. ',
      isStreaming: false,
      sessionId: 'sess-delta',
    });
  });

  it('omits session breaks and continuation notice for a single active session', () => {
    const only = makeDetailedSession({
      id: 'sess-only',
      mode: 'chat',
      createdAt: '2026-01-01T00:00:00Z',
    });

    const state = derivePrConversationState({
      activeSession: only,
      sessions: [only],
      messagesBySession: {
        [only.id]: [
          makeMessage('m1', 'user', 'Hi'),
          makeMessage('m2', 'assistant', 'Hello'),
        ],
      },
      isChatRunning: false,
    });

    expect(state.turnCount).toBe(1);
    expect(state.turns[0]?.sessionBreak).toBeUndefined();
    expect(state.continuationNotice).toBeNull();
  });

  it('keeps fresh pending chat separate when activeSession has no externalSessionId', () => {
    const prior = makeDetailedSession({
      id: 'sess-prior',
      mode: 'full',
      externalSessionId: 'ext-old',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const noExt = makeDetailedSession({
      id: 'sess-no-ext',
      mode: 'delta',
      externalSessionId: null,
      createdAt: '2026-01-01T01:00:00Z',
    });

    const idle = derivePrConversationState({
      activeSession: noExt,
      sessions: [noExt, prior],
      messagesBySession: {
        [prior.id]: [
          makeMessage('p0', 'user', 'Prompt'),
          makeMessage('p1', 'assistant', 'Report'),
          makeMessage('p2', 'user', 'Old question'),
          makeMessage('p3', 'assistant', 'Old answer'),
        ],
        [noExt.id]: [makeMessage('n0', 'user', 'Failed delta prompt')],
      },
      isChatRunning: false,
    });
    expect(idle.continuationNotice).toMatchObject({
      targetSessionId: 'sess-no-ext',
      targetHasExternalSession: false,
      resumedFromPrior: false,
    });

    const sending = derivePrConversationState({
      activeSession: noExt,
      sessions: [noExt, prior],
      messagesBySession: {
        [prior.id]: [
          makeMessage('p0', 'user', 'Prompt'),
          makeMessage('p1', 'assistant', 'Report'),
          makeMessage('p2', 'user', 'Old question'),
          makeMessage('p3', 'assistant', 'Old answer'),
        ],
        [noExt.id]: [makeMessage('n0', 'user', 'Failed delta prompt')],
      },
      isChatRunning: true,
      pendingQuestion: 'Fresh question',
    });
    expect(sending.turnCount).toBe(2);
    expect(sending.turns[1]).toMatchObject({
      turnNumber: 2,
      userContent: 'Fresh question',
      isStreaming: true,
      sessionId: '__pending_new_chat__',
    });
    expect(sending.continuationNotice).toBeNull();
  });
});

describe('buildHarnessResumeInfo', () => {
  it('returns null when session is missing or externalSessionId is empty', () => {
    expect(buildHarnessResumeInfo({ session: null })).toBeNull();

    const noExt = { ...makeSession('chat'), externalSessionId: null };
    expect(buildHarnessResumeInfo({ session: noExt })).toBeNull();

    const blankExt = { ...makeSession('chat'), externalSessionId: '   ' };
    expect(buildHarnessResumeInfo({ session: blankExt })).toBeNull();
  });

  it('builds codex resume command with and without worktreePath', () => {
    const session = {
      ...makeSession('chat'),
      harnessId: 'codex',
      externalSessionId: '019c8e4a-7b3d',
    };

    const withWt = buildHarnessResumeInfo({
      session,
      worktreePath: '/Users/dev/.review-hub/worktrees/acme--api/pr-142',
    });
    expect(withWt).toEqual({
      harnessId: 'codex',
      sessionId: '019c8e4a-7b3d',
      worktreePath: '/Users/dev/.review-hub/worktrees/acme--api/pr-142',
      command:
        'cd /Users/dev/.review-hub/worktrees/acme--api/pr-142 && codex resume 019c8e4a-7b3d',
      primaryText:
        'cd /Users/dev/.review-hub/worktrees/acme--api/pr-142 && codex resume 019c8e4a-7b3d',
      primaryLabel: 'Copy resume cmd',
      acpNote: null,
    });

    const withoutWt = buildHarnessResumeInfo({ session });
    expect(withoutWt?.command).toBe('codex resume 019c8e4a-7b3d');
    expect(withoutWt?.worktreePath).toBeNull();
  });

  it('builds claude resume command and respects explicit harnessKind', () => {
    const session = {
      ...makeSession('chat'),
      harnessId: 'claude-custom',
      externalSessionId: '6f9a2c18-4b7d',
    };

    const info = buildHarnessResumeInfo({
      session,
      harnessKind: 'claude',
      worktreePath: '~/.review-hub/worktrees/acme--api/pr-7',
    });
    expect(info?.command).toBe(
      'cd ~/.review-hub/worktrees/acme--api/pr-7 && claude --resume 6f9a2c18-4b7d',
    );
    expect(info?.primaryLabel).toBe('Copy resume cmd');
    expect(info?.acpNote).toBeNull();
  });

  it('falls back to session ID copy for ACP harnesses', () => {
    const session = {
      ...makeSession('chat'),
      harnessId: 'agy',
      externalSessionId: 'sess_agy_9f2a',
    };

    const info = buildHarnessResumeInfo({
      session,
      worktreePath: '~/.review-hub/worktrees/acme--api/pr-9',
    });
    expect(info?.command).toBeNull();
    expect(info?.primaryText).toBe('sess_agy_9f2a');
    expect(info?.primaryLabel).toBe('Copy session ID');
    expect(info?.acpNote).toContain('ACP agents');
  });

  it('shell-quotes worktree paths containing spaces or single quotes', () => {
    const session = {
      ...makeSession('chat'),
      harnessId: 'codex',
      externalSessionId: 'tid 123',
    };

    const info = buildHarnessResumeInfo({
      session,
      worktreePath: "/Users/dev's mac/worktrees/acme--api/pr-1",
    });
    expect(info?.command).toBe(
      "cd '/Users/dev'\\''s mac/worktrees/acme--api/pr-1' && codex resume 'tid 123'",
    );
  });
});
