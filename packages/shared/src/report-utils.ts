const FOLLOW_UP_HEADING = '## Follow-up Updates';
const FOLLOW_UP_HEADING_RE = /^## Follow-up Updates\s*$/m;
const FENCED_BLOCK_RE = /```[\s\S]*?```/g;
const QUOTE_HEADER_RE = /^#{1,6}\s*#\d+\s+/;
const DRAFT_QUOTE_RE = /^>\s*Draft comment:/i;
const QUESTION_FOR_QUOTE_RE = /^Question for #\d+:\s*/i;
const LEADING_MD_RE = /^(?:(?:#{1,6}\s+)|(?:>\s*)|(?:[*\-]\s+))+/;
const FENCE_MARKER_RE = /^\s*(`{3,}|~{3,})/;
const TOP_HEADING_RE = /^(#{1,3})(\s+.+)$/;

function demoteHeadingsOutsideFences(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let activeFence: { char: string; len: number } | null = null;

  return lines
    .map((line) => {
      const fenceMatch = FENCE_MARKER_RE.exec(line);
      if (fenceMatch?.[1]) {
        const marker = fenceMatch[1];
        const ch = marker[0]!;
        if (!activeFence) {
          activeFence = { char: ch, len: marker.length };
        } else if (activeFence.char === ch && marker.length >= activeFence.len) {
          activeFence = null;
        }
        return line;
      }
      if (activeFence) {
        return line;
      }
      return line.replace(TOP_HEADING_RE, '####$2');
    })
    .join('\n');
}

/**
 * Produces a concise single-line label from a reviewer follow-up question
 * (including composed diff-quote prompts with fenced code blocks).
 */
export function summarizeQuestionLabel(question: string, maxLen = 88): string {
  const withoutFences = question.replace(FENCED_BLOCK_RE, ' ');
  const lines = withoutFences
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !DRAFT_QUOTE_RE.test(line));

  const preferred =
    lines.find((line) => !QUOTE_HEADER_RE.test(line)) ?? lines[0] ?? '';

  const cleaned = preferred
    .replace(QUESTION_FOR_QUOTE_RE, '')
    .replace(LEADING_MD_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return 'Follow-up';
  }
  if (cleaned.length <= maxLen) {
    return cleaned;
  }
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Appends a follow-up Q&A answer into the review session's walkthrough markdown
 * under a single `## Follow-up Updates` section.
 */
export function appendFollowUpToWalkthrough(
  existingWalkthrough: string,
  question: string,
  answerMarkdown: string,
): string {
  const trimmedAnswer = answerMarkdown.trim();
  if (!trimmedAnswer) {
    return existingWalkthrough;
  }

  const heading = summarizeQuestionLabel(question, 96);
  const safeAnswer = demoteHeadingsOutsideFences(trimmedAnswer);
  const entry = `### ${heading}\n\n${safeAnswer}`;
  const trimmedExisting = existingWalkthrough.trim();

  if (!trimmedExisting) {
    return `${FOLLOW_UP_HEADING}\n\n${entry}`;
  }
  if (FOLLOW_UP_HEADING_RE.test(trimmedExisting)) {
    return `${trimmedExisting}\n\n${entry}`;
  }
  return `${trimmedExisting}\n\n---\n\n${FOLLOW_UP_HEADING}\n\n${entry}`;
}
