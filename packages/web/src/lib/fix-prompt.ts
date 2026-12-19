import type { CommentSeverity, DraftComment } from '@review-hub/shared';

const SEVERITY_ORDER: Record<CommentSeverity, number> = {
  blocking: 0,
  nit: 1,
  style: 2,
};

export interface BuildFixPromptInput {
  title: string;
  contextLine?: string;
  drafts: DraftComment[];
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

  if (enabled.length === 0) {
    return '';
  }

  const headerContext = input.contextLine?.trim()
    ? ` (${input.contextLine.trim()})`
    : '';
  const items = enabled.map((d, idx) => {
    const indentedBody = d.body
      .trim()
      .split(/\r?\n/)
      .map((line) => `   ${line}`)
      .join('\n');
    return `${idx + 1}. **[${d.severity}]** \`${d.file}:${d.line}\` (${d.side})\n${indentedBody}`;
  });

  return [
    `Please fix the following code review findings for ${input.title}${headerContext}:`,
    '',
    ...items,
    '',
    'After fixing each item, verify the changes with build/typecheck/tests and summarize what was updated.',
  ].join('\n');
}
