import type { ReviewSession, SessionMessage } from '@review-hub/shared';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

export interface ConversationSessionBreak {
  sessionId: string;
  harnessId: string;
  mode: ReviewSession['mode'];
  headSha: string;
  createdAt: string;
  isCurrent: boolean;
}

export interface ConversationContinuationNotice {
  targetSessionId: string;
  mode: ReviewSession['mode'];
  harnessId: string;
  headSha: string;
  resumedFromPrior: boolean;
  targetHasExternalSession: boolean;
}

export interface ConversationTurn {
  id: string;
  turnNumber: number;
  userContent: string | null;
  assistantContent: string | null;
  isStreaming: boolean;
  sessionId?: string;
  harnessId?: string;
  sessionBreak?: ConversationSessionBreak;
}

export interface DeriveConversationInput {
  session: ReviewSession | null;
  messages: SessionMessage[];
  isChatRunning: boolean;
  pendingQuestion?: string | null;
  pendingAnswer?: string | null;
}

export interface DerivePrConversationInput {
  activeSession: ReviewSession | null;
  sessions: ReviewSession[];
  messagesBySession: Record<string, SessionMessage[]>;
  isChatRunning: boolean;
  pendingQuestion?: string | null;
  pendingAnswer?: string | null;
}

export interface ConversationState {
  messages: SessionMessage[];
  turns: ConversationTurn[];
  turnCount: number;
  showPendingQuestion: boolean;
  showPendingAnswer: boolean;
  hasContent: boolean;
}

export interface PrConversationState extends ConversationState {
  continuationNotice: ConversationContinuationNotice | null;
}

function getVisibleSessionMessages(
  session: ReviewSession | null,
  messages: SessionMessage[],
): SessionMessage[] {
  if (!session) return [];
  return session.mode === 'chat' ? messages : messages.slice(2);
}

function computePendingFlags(input: {
  dedupMessages: SessionMessage[];
  isChatRunning: boolean;
  pendingQuestion: string | null;
  pendingAnswer: string | null;
}): { showPendingQuestion: boolean; showPendingAnswer: boolean } {
  const { dedupMessages, isChatRunning, pendingQuestion, pendingAnswer } = input;
  const trimmedPendingQuestion = pendingQuestion?.trim() ?? '';
  let showPendingQuestion = false;
  if ((isChatRunning || Boolean(pendingAnswer)) && trimmedPendingQuestion) {
    const last = dedupMessages.at(-1);
    const prev = dedupMessages.at(-2);
    const alreadyLastUser =
      last?.role === 'user' && last.content.trim() === trimmedPendingQuestion;
    const alreadyBeforeAssistant =
      !isChatRunning &&
      last?.role === 'assistant' &&
      prev?.role === 'user' &&
      prev.content.trim() === trimmedPendingQuestion;
    showPendingQuestion = !alreadyLastUser && !alreadyBeforeAssistant;
  }

  const trimmedPendingAnswer = pendingAnswer?.trim() ?? '';
  let showPendingAnswer = false;
  if (!isChatRunning && trimmedPendingAnswer) {
    const last = dedupMessages.at(-1);
    showPendingAnswer = !(
      last?.role === 'assistant' && last.content.trim() === trimmedPendingAnswer
    );
  }

  return { showPendingQuestion, showPendingAnswer };
}

function pairMessagesIntoTurns(
  visibleMessages: SessionMessage[],
  startTurnNumber: number,
  meta?: { sessionId: string; harnessId: string },
): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  for (const msg of visibleMessages) {
    if (msg.role === 'user') {
      turns.push({
        id: msg.id,
        turnNumber: startTurnNumber + turns.length,
        userContent: msg.content,
        assistantContent: null,
        isStreaming: false,
        ...(meta ? { sessionId: meta.sessionId, harnessId: meta.harnessId } : {}),
      });
    } else {
      const last = turns.at(-1);
      if (last && last.userContent !== null && last.assistantContent === null) {
        last.assistantContent = msg.content;
      } else {
        turns.push({
          id: msg.id,
          turnNumber: startTurnNumber + turns.length,
          userContent: null,
          assistantContent: msg.content,
          isStreaming: false,
          ...(meta
            ? { sessionId: meta.sessionId, harnessId: meta.harnessId }
            : {}),
        });
      }
    }
  }
  return turns;
}

export function deriveConversationState({
  session,
  messages,
  isChatRunning,
  pendingQuestion = null,
  pendingAnswer = null,
}: DeriveConversationInput): ConversationState {
  const visibleMessages = getVisibleSessionMessages(session, messages);
  const { showPendingQuestion, showPendingAnswer } = computePendingFlags({
    dedupMessages: visibleMessages,
    isChatRunning,
    pendingQuestion,
    pendingAnswer,
  });

  const turns = pairMessagesIntoTurns(visibleMessages, 1);

  if (showPendingQuestion && pendingQuestion) {
    turns.push({
      id: `pending-turn-${turns.length + 1}`,
      turnNumber: turns.length + 1,
      userContent: pendingQuestion,
      assistantContent: null,
      isStreaming: isChatRunning,
    });
  }

  if (isChatRunning) {
    const last = turns.at(-1);
    if (last && last.assistantContent === null) {
      last.isStreaming = true;
    } else {
      turns.push({
        id: `pending-turn-${turns.length + 1}`,
        turnNumber: turns.length + 1,
        userContent: null,
        assistantContent: null,
        isStreaming: true,
      });
    }
  } else if (showPendingAnswer && pendingAnswer) {
    const last = turns.at(-1);
    if (last && last.assistantContent === null) {
      last.assistantContent = pendingAnswer;
    } else {
      turns.push({
        id: `pending-answer-${turns.length + 1}`,
        turnNumber: turns.length + 1,
        userContent: null,
        assistantContent: pendingAnswer,
        isStreaming: false,
      });
    }
  }

  return {
    messages: visibleMessages,
    turns,
    turnCount: turns.length,
    showPendingQuestion,
    showPendingAnswer,
    hasContent: turns.length > 0,
  };
}

function toSessionBreak(
  session: ReviewSession,
  activeSession: ReviewSession | null,
): ConversationSessionBreak {
  return {
    sessionId: session.id,
    harnessId: session.harnessId,
    mode: session.mode,
    headSha: session.headSha,
    createdAt: session.createdAt,
    isCurrent: activeSession?.id === session.id,
  };
}

/**
 * Aggregates follow-up conversation turns across all sessions belonging to a PR
 * or local workspace in chronological order, so running Delta Verify, Re-run, or
 * Cross-check never hides prior conversation history.
 */
export function derivePrConversationState({
  activeSession,
  sessions,
  messagesBySession,
  isChatRunning,
  pendingQuestion = null,
  pendingAnswer = null,
}: DerivePrConversationInput): PrConversationState {
  const orderedSessions = sessions
    .map((session, idx) => ({
      session,
      idx,
      ts: Date.parse(session.createdAt),
    }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid && a.ts !== b.ts) {
        return a.ts - b.ts;
      }
      // API lists sessions newest-first, so higher index is older.
      return b.idx - a.idx;
    })
    .map((entry) => entry.session);

  if (activeSession && !orderedSessions.some((s) => s.id === activeSession.id)) {
    orderedSessions.push(activeSession);
  }

  const contributing: Array<{
    session: ReviewSession;
    visible: SessionMessage[];
  }> = [];
  const allVisibleMessages: SessionMessage[] = [];
  for (const sess of orderedSessions) {
    const visible = getVisibleSessionMessages(
      sess,
      messagesBySession[sess.id] ?? [],
    );
    if (visible.length > 0) {
      contributing.push({ session: sess, visible });
      allVisibleMessages.push(...visible);
    }
  }

  // Follow-ups only append to activeSession when it carries an externalSessionId;
  // otherwise sending starts a brand-new chat session.
  const targetSession = activeSession?.externalSessionId ? activeSession : null;
  const dedupMessages = targetSession
    ? getVisibleSessionMessages(
        targetSession,
        messagesBySession[targetSession.id] ?? [],
      )
    : [];

  const { showPendingQuestion, showPendingAnswer } = computePendingFlags({
    dedupMessages,
    isChatRunning,
    pendingQuestion,
    pendingAnswer,
  });

  const hasPendingTurn =
    showPendingQuestion || isChatRunning || showPendingAnswer;
  const distinctSessionIds = new Set(contributing.map((c) => c.session.id));
  if (hasPendingTurn && targetSession) {
    distinctSessionIds.add(targetSession.id);
  }
  const showSessionBreaks =
    distinctSessionIds.size > 1 ||
    (distinctSessionIds.size === 1 &&
      Boolean(activeSession) &&
      !distinctSessionIds.has(activeSession!.id));

  const turns: ConversationTurn[] = [];
  for (const { session, visible } of contributing) {
    const groupTurns = pairMessagesIntoTurns(visible, turns.length + 1, {
      sessionId: session.id,
      harnessId: session.harnessId,
    });
    if (showSessionBreaks && groupTurns[0]) {
      groupTurns[0].sessionBreak = toSessionBreak(session, activeSession);
    }
    turns.push(...groupTurns);
  }

  const pendingSessionId = targetSession?.id ?? '__pending_new_chat__';
  const makePendingBreak = (): ConversationSessionBreak | undefined => {
    if (!showSessionBreaks || !targetSession) {
      return undefined;
    }
    const prevSessionId = turns.at(-1)?.sessionId;
    if (prevSessionId === targetSession.id) {
      return undefined;
    }
    return toSessionBreak(targetSession, activeSession);
  };

  if (showPendingQuestion && pendingQuestion) {
    const sessionBreak = makePendingBreak();
    turns.push({
      id: `pending-turn-${turns.length + 1}`,
      turnNumber: turns.length + 1,
      userContent: pendingQuestion,
      assistantContent: null,
      isStreaming: isChatRunning,
      sessionId: pendingSessionId,
      ...(targetSession ? { harnessId: targetSession.harnessId } : {}),
      ...(sessionBreak ? { sessionBreak } : {}),
    });
  }

  if (isChatRunning) {
    const last = turns.at(-1);
    if (last && last.sessionId === pendingSessionId && last.assistantContent === null) {
      last.isStreaming = true;
    } else {
      const sessionBreak = makePendingBreak();
      turns.push({
        id: `pending-turn-${turns.length + 1}`,
        turnNumber: turns.length + 1,
        userContent: null,
        assistantContent: null,
        isStreaming: true,
        sessionId: pendingSessionId,
        ...(targetSession ? { harnessId: targetSession.harnessId } : {}),
        ...(sessionBreak ? { sessionBreak } : {}),
      });
    }
  } else if (showPendingAnswer && pendingAnswer) {
    const last = turns.at(-1);
    if (last && last.sessionId === pendingSessionId && last.assistantContent === null) {
      last.assistantContent = pendingAnswer;
    } else {
      const sessionBreak = makePendingBreak();
      turns.push({
        id: `pending-answer-${turns.length + 1}`,
        turnNumber: turns.length + 1,
        userContent: null,
        assistantContent: pendingAnswer,
        isStreaming: false,
        sessionId: pendingSessionId,
        ...(targetSession ? { harnessId: targetSession.harnessId } : {}),
        ...(sessionBreak ? { sessionBreak } : {}),
      });
    }
  }

  let continuationNotice: ConversationContinuationNotice | null = null;
  const lastContributed = contributing.at(-1)?.session ?? null;
  const activeHasTurn = activeSession
    ? turns.some((t) => t.sessionId === activeSession.id)
    : false;
  if (
    !isChatRunning &&
    !showPendingAnswer &&
    activeSession &&
    lastContributed &&
    lastContributed.id !== activeSession.id &&
    !activeHasTurn
  ) {
    const resumedFromPrior = Boolean(
      activeSession.externalSessionId &&
        lastContributed.externalSessionId &&
        activeSession.externalSessionId === lastContributed.externalSessionId,
    );
    continuationNotice = {
      targetSessionId: activeSession.id,
      mode: activeSession.mode,
      harnessId: activeSession.harnessId,
      headSha: activeSession.headSha,
      resumedFromPrior,
      targetHasExternalSession: Boolean(activeSession.externalSessionId),
    };
  }

  return {
    messages: allVisibleMessages,
    turns,
    turnCount: turns.length,
    showPendingQuestion,
    showPendingAnswer,
    hasContent: turns.length > 0,
    continuationNotice,
  };
}

export interface HarnessResumeInfo {
  harnessId: string;
  sessionId: string;
  worktreePath: string | null;
  command: string | null;
  primaryText: string;
  primaryLabel: string;
  acpNote: string | null;
}

const SAFE_SHELL_ARG = /^[A-Za-z0-9._/~:-]+$/;
const ACP_RESUME_NOTE =
  'ACP agents do not expose a universal CLI resume flag — copy the session ID or worktree path instead.';

function shellQuote(value: string): string {
  if (SAFE_SHELL_ARG.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildHarnessResumeInfo(input: {
  session: ReviewSession | null;
  worktreePath?: string | null;
  harnessKind?: 'acp' | 'claude' | 'codex' | null;
}): HarnessResumeInfo | null {
  const session = input.session;
  const sessionId = session?.externalSessionId?.trim() ?? '';
  if (!session || !sessionId) {
    return null;
  }

  const worktreePath = input.worktreePath?.trim() || null;
  const kind =
    input.harnessKind ??
    (session.harnessId === 'codex'
      ? 'codex'
      : session.harnessId === 'claude'
        ? 'claude'
        : 'acp');

  let command: string | null = null;
  if (kind === 'codex') {
    command = worktreePath
      ? `cd ${shellQuote(worktreePath)} && codex resume ${shellQuote(sessionId)}`
      : `codex resume ${shellQuote(sessionId)}`;
  } else if (kind === 'claude') {
    command = worktreePath
      ? `cd ${shellQuote(worktreePath)} && claude --resume ${shellQuote(sessionId)}`
      : `claude --resume ${shellQuote(sessionId)}`;
  }

  return {
    harnessId: session.harnessId,
    sessionId,
    worktreePath,
    command,
    primaryText: command ?? sessionId,
    primaryLabel: command ? 'Copy resume cmd' : 'Copy session ID',
    acpNote: command ? null : ACP_RESUME_NOTE,
  };
}
