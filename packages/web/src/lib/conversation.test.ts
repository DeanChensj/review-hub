import type { ReviewSession, SessionMessage } from '@review-hub/shared';
import { describe, expect, it } from 'vitest';
import { deriveConversationState } from './conversation.js';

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
      showPendingQuestion: false,
      showPendingAnswer: false,
      displayCount: 0,
      hasContent: false,
    });
  });

  it('marks hasContent true when session is null but chat is running with pending question', () => {
    const state = deriveConversationState({
      session: null,
      messages: [],
      isChatRunning: true,
      pendingQuestion: 'Explain this diff',
    });

    expect(state.messages).toEqual([]);
    expect(state.showPendingQuestion).toBe(true);
    expect(state.showPendingAnswer).toBe(false);
    expect(state.displayCount).toBe(1);
    expect(state.hasContent).toBe(true);
  });

  it('keeps all messages for chat mode sessions', () => {
    const msgs = [
      makeMessage('m1', 'user', '说中文'),
      makeMessage('m2', 'assistant', '本次审查结论为 LGTM。'),
    ];
    const state = deriveConversationState({
      session: makeSession('chat'),
      messages: msgs,
      isChatRunning: false,
    });

    expect(state.messages).toEqual(msgs);
    expect(state.displayCount).toBe(2);
    expect(state.hasContent).toBe(true);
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
    expect(fullState.displayCount).toBe(2);

    const deltaState = deriveConversationState({
      session: makeSession('delta'),
      messages: msgs.slice(0, 2),
      isChatRunning: false,
    });
    expect(deltaState.messages).toEqual([]);
    expect(deltaState.displayCount).toBe(0);
    expect(deltaState.hasContent).toBe(false);
  });

  it('deduplicates pendingQuestion against last user message and user message before assistant reply', () => {
    const session = makeSession('chat');

    const lastUser = deriveConversationState({
      session,
      messages: [makeMessage('m1', 'user', ' Check edge cases ')],
      isChatRunning: true,
      pendingQuestion: 'Check edge cases',
    });
    expect(lastUser.showPendingQuestion).toBe(false);
    expect(lastUser.displayCount).toBe(1);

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
    expect(beforeAssistant.displayCount).toBe(3);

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
    expect(nonDup.displayCount).toBe(3);
  });

  it('hides pendingAnswer while running, shows it after completion, and hides once persisted', () => {
    const session = makeSession('chat');
    const persistedMsgs = [makeMessage('m1', 'user', 'Why?')];

    const running = deriveConversationState({
      session,
      messages: persistedMsgs,
      isChatRunning: true,
      pendingQuestion: 'Why?',
      pendingAnswer: 'Because X.',
    });
    expect(running.showPendingAnswer).toBe(false);
    expect(running.displayCount).toBe(1);

    const afterDone = deriveConversationState({
      session,
      messages: persistedMsgs,
      isChatRunning: false,
      pendingQuestion: 'Why?',
      pendingAnswer: 'Because X.',
    });
    expect(afterDone.showPendingAnswer).toBe(true);
    expect(afterDone.displayCount).toBe(2);

    const reloaded = deriveConversationState({
      session,
      messages: [...persistedMsgs, makeMessage('m2', 'assistant', ' Because X. ')],
      isChatRunning: false,
      pendingQuestion: 'Why?',
      pendingAnswer: 'Because X.',
    });
    expect(reloaded.showPendingAnswer).toBe(false);
    expect(reloaded.displayCount).toBe(2);
  });
});
