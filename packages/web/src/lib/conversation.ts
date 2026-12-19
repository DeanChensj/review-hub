import type { ReviewSession, SessionMessage } from '@review-hub/shared';

export interface LiveActivityItem {
  id: string;
  kind: 'tool' | 'perm';
  label: string;
  granted?: boolean;
  detail?: string;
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
  showPendingQuestion: boolean;
  showPendingAnswer: boolean;
  displayCount: number;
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

  const displayCount =
    visibleMessages.length +
    (showPendingQuestion ? 1 : 0) +
    (showPendingAnswer ? 1 : 0);

  return {
    messages: visibleMessages,
    showPendingQuestion,
    showPendingAnswer,
    displayCount,
    hasContent: displayCount > 0 || isChatRunning,
  };
}
