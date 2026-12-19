import type { ReviewSession, SessionMessage } from '@review-hub/shared';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
}

export interface ConversationTurn {
  id: string;
  turnNumber: number;
  userContent: string | null;
  assistantContent: string | null;
  isStreaming: boolean;
}

export interface DeriveConversationInput {
  session: ReviewSession | null;
  messages: SessionMessage[];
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

export function deriveConversationState({
  session,
  messages,
  isChatRunning,
  pendingQuestion = null,
  pendingAnswer = null,
}: DeriveConversationInput): ConversationState {
  const visibleMessages = !session
    ? []
    : session.mode === 'chat'
      ? messages
      : messages.slice(2);

  const trimmedPendingQuestion = pendingQuestion?.trim() ?? '';
  let showPendingQuestion = false;
  if ((isChatRunning || Boolean(pendingAnswer)) && trimmedPendingQuestion) {
    const last = visibleMessages.at(-1);
    const prev = visibleMessages.at(-2);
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
    const last = visibleMessages.at(-1);
    showPendingAnswer = !(
      last?.role === 'assistant' && last.content.trim() === trimmedPendingAnswer
    );
  }

  const turns: ConversationTurn[] = [];
  for (const msg of visibleMessages) {
    if (msg.role === 'user') {
      turns.push({
        id: msg.id,
        turnNumber: turns.length + 1,
        userContent: msg.content,
        assistantContent: null,
        isStreaming: false,
      });
    } else {
      const last = turns.at(-1);
      if (last && last.userContent !== null && last.assistantContent === null) {
        last.assistantContent = msg.content;
      } else {
        turns.push({
          id: msg.id,
          turnNumber: turns.length + 1,
          userContent: null,
          assistantContent: msg.content,
          isStreaming: false,
        });
      }
    }
  }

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
