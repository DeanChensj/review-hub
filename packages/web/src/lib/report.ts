import type { CommentSeverity, DraftComment } from '@review-hub/shared';

export { stripRedundantReportHeader } from '@review-hub/shared';

const CHECKLIST_SEVERITY_ORDER: Record<CommentSeverity, number> = {
  blocking: 0,
  nit: 1,
  style: 2,
};

export function sortDraftsForChecklist(
  drafts: readonly DraftComment[],
): DraftComment[] {
  return [...drafts].sort((a, b) => {
    const orderA = CHECKLIST_SEVERITY_ORDER[a.severity] ?? 3;
    const orderB = CHECKLIST_SEVERITY_ORDER[b.severity] ?? 3;
    return orderA - orderB;
  });
}

export interface ReportContentCheckInput {
  verdict?: string | null;
  summary?: string | null;
  cleanedWalkthrough?: string | null;
  sessionMode?: string | null;
  traceCount?: number;
  contextSourceCount?: number;
}

export function hasReviewReportContent(
  input: ReportContentCheckInput,
): boolean {
  return Boolean(
    input.verdict ||
      input.summary ||
      input.cleanedWalkthrough ||
      (input.sessionMode !== 'chat' &&
        ((input.traceCount ?? 0) > 0 || (input.contextSourceCount ?? 0) > 0)),
  );
}

export interface ReportLaunchCardCheckInput {
  hasReportBody: boolean;
  isRunning: boolean;
  crossCheckRunning?: boolean;
  hasError: boolean;
  localChangedFiles?: number | null;
}

export function shouldShowReportLaunchCard(
  input: ReportLaunchCardCheckInput,
): boolean {
  if (
    input.hasReportBody ||
    input.isRunning ||
    input.crossCheckRunning ||
    input.hasError ||
    input.localChangedFiles === 0
  ) {
    return false;
  }
  return true;
}

export interface ToolbarRunButtonCheckInput {
  activeTab: string;
  hasReportBody: boolean;
  isRunning: boolean;
  crossCheckRunning?: boolean;
  hasError: boolean;
  localChangedFiles?: number | null;
}

export function shouldHideToolbarRunButton(
  input: ToolbarRunButtonCheckInput,
): boolean {
  if (input.isRunning || input.crossCheckRunning) {
    return false;
  }
  if (input.localChangedFiles === 0 && !input.hasReportBody) {
    return true;
  }
  if (input.activeTab !== 'report' || input.hasReportBody) {
    return false;
  }
  return true;
}
