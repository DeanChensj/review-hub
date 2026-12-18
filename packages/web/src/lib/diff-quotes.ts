import type { CommentSide } from '@review-hub/shared';

export interface DiffQuoteInput {
  file: string;
  side: CommentSide;
  startLine: number;
  endLine: number;
  snippet: string;
  draftBody?: string;
}

export interface DiffQuote extends DiffQuoteInput {
  id: string;
  question: string;
}

export const MAX_DIFF_QUOTES = 12;

export function formatQuoteLocation(
  quote: Pick<DiffQuoteInput, 'file' | 'side' | 'startLine' | 'endLine'>,
): string {
  const start = Math.min(quote.startLine, quote.endLine);
  const end = Math.max(quote.startLine, quote.endLine);
  const lineRange = start === end ? `L${start}` : `L${start}-${end}`;
  const deletedSuffix = quote.side === 'LEFT' ? ' (-)' : '';
  return `${quote.file}:${lineRange}${deletedSuffix}`;
}

export function isLineQuoted(
  quotes: readonly DiffQuote[],
  file: string,
  side: CommentSide,
  line: number,
): boolean {
  return quotes.some((q) => {
    if (q.file !== file || q.side !== side) return false;
    const start = Math.min(q.startLine, q.endLine);
    const end = Math.max(q.startLine, q.endLine);
    return line >= start && line <= end;
  });
}

function makeQuoteKey(q: DiffQuoteInput): string {
  const start = Math.min(q.startLine, q.endLine);
  const end = Math.max(q.startLine, q.endLine);
  return `${q.file}:${q.side}:${start}-${end}:${q.draftBody?.trim() ?? ''}`;
}

export function addOrReplaceQuote(
  quotes: readonly DiffQuote[],
  input: DiffQuoteInput,
  idFactory: () => string = () =>
    `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
): DiffQuote[] {
  const startLine = Math.min(input.startLine, input.endLine);
  const endLine = Math.max(input.startLine, input.endLine);
  const normalized: DiffQuoteInput = {
    ...input,
    startLine,
    endLine,
    snippet: input.snippet.trimEnd(),
    draftBody: input.draftBody?.trim() || undefined,
  };
  const key = makeQuoteKey(normalized);
  const existingIdx = quotes.findIndex((q) => makeQuoteKey(q) === key);
  if (existingIdx !== -1) {
    return quotes.map((q, idx) =>
      idx === existingIdx ? { ...q, snippet: normalized.snippet } : q,
    );
  }
  const next: DiffQuote = {
    ...normalized,
    id: idFactory(),
    question: '',
  };
  const combined = [...quotes, next];
  return combined.length > MAX_DIFF_QUOTES
    ? combined.slice(combined.length - MAX_DIFF_QUOTES)
    : combined;
}

export function composeQuotedPrompt(
  quotes: readonly DiffQuote[],
  mainQuestion: string,
): string {
  const trimmedMain = mainQuestion.trim();
  if (quotes.length === 0) {
    return trimmedMain;
  }

  const blocks = quotes.map((q, idx) => {
    const label = `#${idx + 1} ${formatQuoteLocation(q)}`;
    const lines: string[] = [`### ${label}`];
    if (q.snippet.trim()) {
      lines.push('```diff', q.snippet.trimEnd(), '```');
    }
    if (q.draftBody?.trim()) {
      lines.push(`> Draft comment: ${q.draftBody.trim()}`);
    }
    if (q.question.trim()) {
      lines.push(`Question for #${idx + 1}: ${q.question.trim()}`);
    }
    return lines.join('\n');
  });

  const hasPerQuoteQuestion = quotes.some((q) => q.question.trim().length > 0);
  const parts = [blocks.join('\n\n')];
  if (trimmedMain) {
    parts.push(trimmedMain);
  } else if (!hasPerQuoteQuestion) {
    parts.push('Please inspect and explain the quoted diff context above.');
  }

  return parts.join('\n\n');
}
