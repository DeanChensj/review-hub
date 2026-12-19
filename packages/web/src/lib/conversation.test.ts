import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildHarnessResumeInfo,
  deriveConversationState,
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
