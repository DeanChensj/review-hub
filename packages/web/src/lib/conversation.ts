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
