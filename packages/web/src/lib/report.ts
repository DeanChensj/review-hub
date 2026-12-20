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
 * walkthrough markdown so the UI renders Verdict, Risk, and Summary exactly once
 * in the top summary card while preserving the actual walkthrough and Mermaid blocks.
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

    // Stop stripping once we hit a non-header markdown block (e.g. code fence or walkthrough heading)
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

      // First non-redundant heading ends the header zone; clean leading numbering like "### 3. Architecture Walkthrough"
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
      // Remain inside redundant section until the next heading or horizontal rule,
      // unless a long prose section has a blank line followed by something clearly unrelated.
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

      // Strip numbered walkthrough title bullet like "3. **Architecture Walkthrough**" -> "## Architecture Walkthrough"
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

      // A genuine walkthrough paragraph starts here
      inHeaderZone = false;
    }

    out.push(line);
  }

  return out.join('\n').trim();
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
