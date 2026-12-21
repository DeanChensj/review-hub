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

function normalizeLineForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_#>-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SUMMARY_HEADING_RE =
  /^#{1,6}\s*(?:\d+\s*[.)]\s*)?(?:plain\s+)?(?:pr\s+)?summary\b/i;
const VERDICT_HEADING_RE =
  /^#{1,6}\s*(?:\d+\s*[.)]\s*)?(?:overall\s+)?verdict(?:\s*(?:&|and|\/)\s*risk)?\b/i;
const RISK_HEADING_RE =
  /^#{1,6}\s*(?:\d+\s*[.)]\s*)?risk(?:\s+level)?\b/i;
const WALKTHROUGH_HEADING_RE =
  /^(#{1,6})\s*\d+\s*[.)]\s*(.+)$/;
const ANY_HEADING_RE = /^#{1,6}\s+/;

const KV_SUMMARY_RE =
  /^(?:\d+\s*[.)]\s*|[-*]\s*)?(?:\*\*)?(?:1\.\s*)?(?:plain\s+)?summary(?:\*\*)?\s*:\s*(.*)$/i;
const KV_VERDICT_RE =
  /^(?:\d+\s*[.)]\s*|[-*]\s*)?(?:\*\*)?(?:overall\s+)?verdict(?:\*\*)?\s*:\s*(.*)$/i;
const KV_RISK_RE =
  /^(?:\d+\s*[.)]\s*|[-*]\s*)?(?:\*\*)?risk(?:\s+level)?(?:\*\*)?\s*:\s*(.*)$/i;
const COMBINED_VERDICT_RISK_RE =
  /^(?:\d+\s*[.)]\s*|[-*]\s*)?(?:\*\*)?(?:overall\s+)?verdict(?:\*\*)?\s*:\s*[^|\n]+\|\s*(?:\*\*)?risk(?:\*\*)?\s*:/i;

function isRedundantKeyLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    KV_SUMMARY_RE.test(trimmed) ||
    KV_VERDICT_RE.test(trimmed) ||
    KV_RISK_RE.test(trimmed) ||
    COMBINED_VERDICT_RISK_RE.test(trimmed)
  );
}

/**
 * Strips duplicated leading Summary / Verdict / Risk sections from the AI
 * walkthrough markdown so report renderers show Verdict, Risk, and Summary
 * exactly once in the summary card while preserving the walkthrough and Mermaid blocks.
 */
export function stripRedundantReportHeader(
  markdown: string,
  opts?: {
    summary?: string | null;
    verdict?: string | null;
    risk?: string | null;
  },
): string {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return '';
  }

  const lines = trimmed.split(/\r?\n/);
  const out: string[] = [];
  let inHeaderZone = true;
  let skippingSection: 'summary' | 'verdict' | 'risk' | null = null;
  const normalizedSummary = opts?.summary
    ? normalizeLineForCompare(opts.summary)
    : '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmedLine = line.trim();

    if (trimmedLine.startsWith('```')) {
      inHeaderZone = false;
      skippingSection = null;
      out.push(line);
      continue;
    }

    if (ANY_HEADING_RE.test(trimmedLine)) {
      if (
        inHeaderZone &&
        (SUMMARY_HEADING_RE.test(trimmedLine) ||
          VERDICT_HEADING_RE.test(trimmedLine) ||
          RISK_HEADING_RE.test(trimmedLine))
      ) {
        skippingSection = SUMMARY_HEADING_RE.test(trimmedLine)
          ? 'summary'
          : VERDICT_HEADING_RE.test(trimmedLine)
            ? 'verdict'
            : 'risk';
        continue;
      }

      skippingSection = null;
      inHeaderZone = false;
      const numberedMatch = WALKTHROUGH_HEADING_RE.exec(trimmedLine);
      if (numberedMatch?.[1] && numberedMatch[2]) {
        out.push(`${numberedMatch[1]} ${numberedMatch[2].trim()}`);
      } else {
        out.push(line);
      }
      continue;
    }

    if (skippingSection) {
      if (trimmedLine === '---' || trimmedLine === '***') {
        skippingSection = null;
      }
      continue;
    }

    if (inHeaderZone) {
      if (!trimmedLine || trimmedLine === '---' || trimmedLine === '***') {
        continue;
      }

      if (isRedundantKeyLine(trimmedLine)) {
        continue;
      }

      if (
        normalizedSummary &&
        normalizeLineForCompare(trimmedLine) === normalizedSummary
      ) {
        continue;
      }

      const numberedBoldSection = /^\d+\s*[.)]\s*\*\*(.+?)\*\*\s*:?\s*(.*)$/.exec(
        trimmedLine,
      );
      if (numberedBoldSection?.[1]) {
        inHeaderZone = false;
        out.push(`### ${numberedBoldSection[1].trim()}`);
        if (numberedBoldSection[2]?.trim()) {
          out.push(numberedBoldSection[2].trim());
        }
        continue;
      }

      inHeaderZone = false;
    }

    out.push(line);
  }

  return out.join('\n').trim();
}

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'go.sum',
  'uv.lock',
  'poetry.lock',
  'composer.lock',
  'gemfile.lock',
  'podfile.lock',
  'bun.lock',
  'bun.lockb',
  'flake.lock',
  'pipfile.lock',
]);

const GENERATED_DIR_SEGMENTS = new Set(['dist', 'web-dist', 'vendor']);

const GENERATED_BASENAME_RE =
  /(?:\.(?:pb\.go|pb\.ts|min\.js|min\.css|gen\.go|gen\.ts|snap|d\.ts\.map|js\.map|css\.map)|_pb2\.py|\.generated\.[^/]+)$/i;

/**
 * Returns true when `filePath` points to a package lockfile, vendored tree,
 * or generated build artifact that should be deprioritized in prompts and
 * auto-collapsed by default in diff viewers.
 *
 * Intentionally does NOT match normal documentation (`README.md`, `docs/*.md`)
 * or regular hand-authored source code.
 */
export function isGeneratedOrLockfilePath(filePath: string): boolean {
  const normalized = filePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  if (!normalized) {
    return false;
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    return false;
  }

  const baseLower = segments[segments.length - 1]!.toLowerCase();
  if (LOCKFILE_BASENAMES.has(baseLower)) {
    return true;
  }

  for (let i = 0; i < segments.length - 1; i++) {
    if (GENERATED_DIR_SEGMENTS.has(segments[i]!.toLowerCase())) {
      return true;
    }
  }

  return GENERATED_BASENAME_RE.test(baseLower);
}
