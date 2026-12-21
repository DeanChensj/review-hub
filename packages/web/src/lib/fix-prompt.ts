import type {
  CommentSeverity,
  DraftComment,
  ReviewThread,
} from '@review-hub/shared';

const SEVERITY_ORDER: Record<CommentSeverity, number> = {
  blocking: 0,
  nit: 1,
  style: 2,
};

export interface BuildFixPromptInput {
  title: string;
  contextLine?: string;
  drafts: DraftComment[];
  threads?: ReviewThread[];
}

export function selectUnresolvedThreads(
  threads: readonly ReviewThread[] | undefined,
): ReviewThread[] {
  if (!threads || threads.length === 0) {
    return [];
  }
  return threads
    .filter(
      (t) =>
        !t.isResolved && t.comments.some((c) => c.body.trim().length > 0),
    )
    .slice()
    .sort((a, b) => {
      const pathDiff = a.path.localeCompare(b.path);
      if (pathDiff !== 0) return pathDiff;
      return (a.line ?? a.originalLine ?? 0) - (b.line ?? b.originalLine ?? 0);
    });
}

export function countFixPromptItems(
  drafts: readonly DraftComment[],
  threads?: readonly ReviewThread[],
): {
  enabledDraftCount: number;
  unresolvedThreadCount: number;
  totalCount: number;
} {
  const enabledDraftCount = drafts.filter((d) => d.enabled).length;
  const unresolvedThreadCount = selectUnresolvedThreads(threads).length;
  return {
    enabledDraftCount,
    unresolvedThreadCount,
    totalCount: enabledDraftCount + unresolvedThreadCount,
  };
}

function indentBlock(text: string, prefix: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function formatThreadItem(thread: ReviewThread, idx: number): string {
  const line = thread.line ?? thread.originalLine;
  const location = `${thread.path}${line ? `:${line}` : ''}`;
  const side = thread.side ?? 'RIGHT';
  const outdatedTag = thread.isOutdated ? ' [outdated]' : '';
  const nonEmpty = thread.comments.filter((c) => c.body.trim().length > 0);
  const first = nonEmpty[0]!;
  const rest = nonEmpty.slice(1);

  const lines = [
    `${idx + 1}. \`${location}\` (${side})${outdatedTag} — @${first.author}`,
    indentBlock(first.body, '   '),
  ];
  for (const reply of rest) {
    lines.push(`   - @${reply.author}:`);
    lines.push(indentBlock(reply.body, '     '));
  }
  return lines.join('\n');
}

export function buildFixPrompt(input: BuildFixPromptInput): string {
  const enabled = input.drafts
    .filter((d) => d.enabled)
    .slice()
    .sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      const fileDiff = a.file.localeCompare(b.file);
      if (fileDiff !== 0) return fileDiff;
      return a.line - b.line;
    });
  const unresolvedThreads = selectUnresolvedThreads(input.threads);

  if (enabled.length === 0 && unresolvedThreads.length === 0) {
    return '';
  }

  const headerContext = input.contextLine?.trim()
    ? ` (${input.contextLine.trim()})`
    : '';
  const draftItems = enabled.map((d, idx) => {
    const loc =
      typeof d.startLine === 'number' && d.startLine < d.line
        ? `${d.file}:${d.startLine}-${d.line}`
        : `${d.file}:${d.line}`;
    return `${idx + 1}. **[${d.severity}]** \`${loc}\` (${d.side})\n${indentBlock(d.body, '   ')}`;
  });
  const threadItems = unresolvedThreads.map((t, idx) => formatThreadItem(t, idx));

  if (unresolvedThreads.length === 0) {
    return [
      `Please fix the following code review findings for ${input.title}${headerContext}:`,
      '',
      ...draftItems,
      '',
      'After fixing each item, verify the changes with build/typecheck/tests and summarize what was updated.',
    ].join('\n');
  }

  if (enabled.length === 0) {
    return [
      `Please address the following unresolved GitHub review threads for ${input.title}${headerContext}:`,
      '',
      ...threadItems,
      '',
      'After addressing each item, verify the changes with build/typecheck/tests and summarize what was updated.',
    ].join('\n');
  }

  return [
    `Please fix the following code review findings and unresolved GitHub review threads for ${input.title}${headerContext}:`,
    '',
    '### Local Review Findings',
    ...draftItems,
    '',
    '### Unresolved GitHub Review Threads',
    ...threadItems,
    '',
    'After fixing each item, verify the changes with build/typecheck/tests and summarize what was updated.',
  ].join('\n');
}
