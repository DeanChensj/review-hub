import {
  ActionPlanDraftCommentSchema,
  DEFAULT_MIN_CONFIDENCE,
  DraftComment,
  isGeneratedOrLockfilePath,
  LinkedIssue,
  LocalDiffMode,
  LocalWorkspaceTarget,
  PullRequestDetail,
  PullRequestDiff,
  ReviewActionPlan,
  ReviewActionPlanSchema,
  ReviewPerspective,
  ReviewThread,
} from '@review-hub/shared';
import {
  buildDefaultReviewRubricPrompt,
  buildWalkthroughStructureInstructions,
  classifyReviewProfile,
  hasUserDefaultSkillOverride,
  type ReviewProfile,
} from './default-review-skill.js';
import {
  sanitizeUntrustedText,
  UNTRUSTED_INPUT_POLICY,
  wrapUntrustedInput,
} from './prompt-security.js';
import { DiscoverRepoRulesResult } from './rules.js';

export interface ReviewPromptTarget {
  kind: 'pr' | 'local';
  id: string;
  title: string;
  headSha: string;
  baseRef: string;
  headRef: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  owner?: string;
  repo?: string;
  number?: number;
  authorLogin?: string;
  body?: string;
  linkedIssues?: LinkedIssue[];
  repoName?: string;
  diffMode?: LocalDiffMode;
  aheadCount?: number;
  dirtyFileCount?: number;
  untrackedFileCount?: number;
}

export function prToPromptTarget(pr: PullRequestDetail): ReviewPromptTarget {
  return {
    kind: 'pr',
    id: pr.id,
    title: pr.title,
    headSha: pr.headSha,
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    owner: pr.owner,
    repo: pr.repo,
    number: pr.number,
    authorLogin: pr.author.login,
    body: pr.body,
    linkedIssues: pr.linkedIssues,
  };
}

export function localToPromptTarget(
  target: LocalWorkspaceTarget,
): ReviewPromptTarget {
  return {
    kind: 'local',
    id: target.id,
    title: `${target.repoName} (${target.branch})`,
    headSha: target.snapshotId,
    baseRef: target.baseRef,
    headRef: target.branch,
    additions: target.additions,
    deletions: target.deletions,
    changedFiles: target.changedFiles,
    repoName: target.repoName,
    diffMode: target.diffMode,
    aheadCount: target.aheadCount,
    dirtyFileCount: target.dirtyFileCount,
    untrackedFileCount: target.untrackedFileCount,
  };
}

export interface BuildInitialReviewPromptInput {
  pr?: PullRequestDetail;
  target?: ReviewPromptTarget;
  perspective?: ReviewPerspective;
  focus?: string;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  rules: DiscoverRepoRulesResult;
  maxDiffChars?: number;
  minConfidence?: number;
}

export interface BuildFollowUpPromptInput {
  question: string;
  currentDrafts: DraftComment[];
  minConfidence?: number;
}

export interface BuildAdHocChatPromptInput {
  pr?: PullRequestDetail;
  target?: ReviewPromptTarget;
  perspective?: ReviewPerspective;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  rules: DiscoverRepoRulesResult;
  currentDrafts: DraftComment[];
  question: string;
  maxDiffChars?: number;
  minConfidence?: number;
}

export interface ParsedActionPlanResult {
  actionPlan: ReviewActionPlan | null;
  walkthroughMarkdown: string;
  rawJson: string | null;
  warnings: string[];
  filteredLowConfidenceCount?: number;
}

export interface ParseReviewActionPlanOptions {
  minConfidence?: number;
}

const DEFAULT_MAX_DIFF_CHARS = 60_000;

export interface PrioritizeDiffResult {
  diff: string;
  truncated: boolean;
  deprioritizedCount: number;
}

function unquoteSimpleGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return trimmed;
}

function extractDiffSectionPath(section: string): string {
  const lines = section.slice(0, 4096).split(/\r?\n/, 16);
  const header = lines[0] ?? '';
  let oldPath = '';
  let newPath = '';
  let isRemoved = false;

  if (header.startsWith('diff --git ')) {
    const rest = header.slice('diff --git '.length).trim();
    const qq = /^"a\/((?:[^"\\]|\\.)*)"\s+"b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
    if (qq?.[1] !== undefined && qq[2] !== undefined) {
      oldPath = unquoteSimpleGitPath(`"${qq[1]}"`);
      newPath = unquoteSimpleGitPath(`"${qq[2]}"`);
    } else {
      const qu = /^"a\/((?:[^"\\]|\\.)*)"\s+b\/(.+)$/.exec(rest);
      if (qu?.[1] !== undefined && qu[2] !== undefined) {
        oldPath = unquoteSimpleGitPath(`"${qu[1]}"`);
        newPath = unquoteSimpleGitPath(qu[2]);
      } else {
        const uq = /^a\/(.+?)\s+"b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
        if (uq?.[1] !== undefined && uq[2] !== undefined) {
          oldPath = unquoteSimpleGitPath(uq[1]);
          newPath = unquoteSimpleGitPath(`"${uq[2]}"`);
        } else {
          const splitIdx = rest.indexOf(' b/');
          if (rest.startsWith('a/') && splitIdx > 2) {
            oldPath = unquoteSimpleGitPath(rest.slice(2, splitIdx));
            newPath = unquoteSimpleGitPath(rest.slice(splitIdx + 3));
          }
        }
      }
    }
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.startsWith('@@ ')) {
      break;
    }
    if (line.startsWith('deleted file mode ')) {
      isRemoved = true;
    } else if (line.startsWith('rename to ')) {
      newPath = unquoteSimpleGitPath(line.slice('rename to '.length));
    } else if (line.startsWith('rename from ')) {
      oldPath = unquoteSimpleGitPath(line.slice('rename from '.length));
    } else if (line.startsWith('+++ ')) {
      const rawTarget = line.slice(4).trim();
      if (rawTarget === '/dev/null') {
        isRemoved = true;
      } else {
        const unquoted = unquoteSimpleGitPath(rawTarget);
        if (unquoted.startsWith('b/')) {
          newPath = unquoted.slice(2);
        }
      }
    } else if (line.startsWith('--- ')) {
      const rawTarget = line.slice(4).trim();
      if (rawTarget !== '/dev/null') {
        const unquoted = unquoteSimpleGitPath(rawTarget);
        if (unquoted.startsWith('a/')) {
          oldPath = unquoted.slice(2);
        }
      }
    }
  }

  return isRemoved ? oldPath || newPath : newPath || oldPath;
}

/**
 * Reorders unified diff sections so hand-authored source/doc files come first
 * and generated/lockfile/vendored sections are moved to the end before enforcing
 * `maxChars` truncation. Preserves exact prefix slicing for diffs without
 * `diff --git ` file headers.
 */
export function prioritizeDiffForPrompt(
  rawDiff: string,
  maxChars: number,
): PrioritizeDiffResult {
  const limit = Math.max(0, maxChars);
  const headerStarts: number[] = [];
  const headerRe = /^diff --git /gm;
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(rawDiff)) !== null) {
    headerStarts.push(match.index);
  }

  if (headerStarts.length === 0) {
    if (rawDiff.length > limit) {
      return {
        diff: rawDiff.slice(0, limit),
        truncated: true,
        deprioritizedCount: 0,
      };
    }
    return {
      diff: rawDiff,
      truncated: false,
      deprioritizedCount: 0,
    };
  }

  const preamble = headerStarts[0]! > 0 ? rawDiff.slice(0, headerStarts[0]!) : '';
  const primary: string[] = [];
  const deprioritized: string[] = [];

  for (let i = 0; i < headerStarts.length; i++) {
    const start = headerStarts[i]!;
    const end = i + 1 < headerStarts.length ? headerStarts[i + 1]! : rawDiff.length;
    const section = rawDiff.slice(start, end);
    const filePath = extractDiffSectionPath(section);
    if (isGeneratedOrLockfilePath(filePath)) {
      deprioritized.push(section);
    } else {
      primary.push(section);
    }
  }

  let ordered: string;
  if (deprioritized.length === 0) {
    ordered = rawDiff;
  } else {
    const chunks = [...(preamble ? [preamble] : []), ...primary, ...deprioritized];
    let joined = '';
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      if (i > 0 && joined.length > 0 && !joined.endsWith('\n')) {
        joined += '\n';
      }
      joined += chunk;
    }
    ordered = joined;
  }

  if (ordered.length > limit) {
    return {
      diff: ordered.slice(0, limit),
      truncated: true,
      deprioritizedCount: deprioritized.length,
    };
  }

  return {
    diff: ordered,
    truncated: false,
    deprioritizedCount: deprioritized.length,
  };
}

export interface FormatLinkedIssuesOptions {
  maxTotalChars?: number;
  maxBodyChars?: number;
  maxCommentChars?: number;
  maxCommentsPerIssue?: number;
}

export function formatLinkedIssuesSection(
  linkedIssues?: LinkedIssue[],
  opts: FormatLinkedIssuesOptions = {},
): string {
  if (!linkedIssues || linkedIssues.length === 0) {
    return '';
  }

  const maxTotalChars = opts.maxTotalChars ?? 12_000;
  const maxBodyChars = opts.maxBodyChars ?? 3_000;
  const maxCommentChars = opts.maxCommentChars ?? 400;
  const maxCommentsPerIssue = opts.maxCommentsPerIssue ?? 5;

  const header =
    '## Linked Issues\nVerify that the pull request addresses the requirements, edge cases, and acceptance criteria described in these linked issues:';
  const blocks: string[] = [];
  let usedChars = header.length;

  for (const issue of linkedIssues) {
    if (usedChars >= maxTotalChars) {
      break;
    }

    const refLabel = `${issue.owner}/${issue.repo}#${issue.number}`;
    const metaParts = [
      issue.relation === 'closing' ? 'closes' : 'referenced',
      issue.state,
      ...(issue.labels.length > 0 ? [`labels: ${issue.labels.join(', ')}`] : []),
    ];
    const safeTitle = sanitizeUntrustedText(issue.title.replace(/\r?\n+/g, ' ').trim());
    const lines: string[] = [`### ${refLabel}: ${safeTitle} (${metaParts.join(' · ')})`];

    const bodyTrimmed = issue.body.trim();
    if (bodyTrimmed) {
      const bodyText =
        bodyTrimmed.length > maxBodyChars
          ? `${bodyTrimmed.slice(0, maxBodyChars)}... [truncated]`
          : bodyTrimmed;
      lines.push(sanitizeUntrustedText(bodyText));
    }

    const recentComments = issue.comments.slice(-maxCommentsPerIssue);
    if (recentComments.length > 0) {
      lines.push('Recent discussion:');
      for (const c of recentComments) {
        const compact = c.body.replace(/\s+/g, ' ').trim();
        const snippet =
          compact.length > maxCommentChars
            ? `${compact.slice(0, maxCommentChars)}...`
            : compact;
        lines.push(`- @${c.author}: ${sanitizeUntrustedText(snippet)}`);
      }
    }

    const block = lines.join('\n');
    const remaining = maxTotalChars - usedChars;
    if (remaining <= 0) {
      break;
    }
    if (block.length > remaining) {
      blocks.push(`${block.slice(0, Math.max(0, remaining - 20))}\n... [truncated]`);
      usedChars = maxTotalChars;
      break;
    }
    blocks.push(block);
    usedChars += block.length + 2;
  }

  if (blocks.length === 0) {
    return '';
  }

  return `${header}\n\n${wrapUntrustedInput('linked_issues', blocks.join('\n\n'))}`;
}

function normalizeMinConfidenceThreshold(minConfidence?: number): number {
  const value = minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  if (!Number.isFinite(value)) {
    return DEFAULT_MIN_CONFIDENCE;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

function buildOutputContractInstructions(
  profile: ReviewProfile,
  minConfidence = DEFAULT_MIN_CONFIDENCE,
): string {
  const threshold = normalizeMinConfidenceThreshold(minConfidence);
  const exampleConfidence = Math.max(threshold, 90);
  return `
## Required Response Structure
Please provide:
${buildWalkthroughStructureInstructions(profile, threshold)}
2. At the VERY END of your response, emit a fenced \`\`\`json:review_action_plan block matching this exact schema:

\`\`\`json:review_action_plan
{
  "verdict": "LGTM | LGTM with Nits | Needs Work",
  "risk": "Low | Medium | High",
  "summary": "One plain sentence describing what this PR changes.",
  "draft_comments": [
    {
      "file": "path/to/file.ts",
      "line": 42,
      "side": "RIGHT",
      "severity": "blocking | nit | style",
      "confidence": ${exampleConfidence},
      "message": "Clear, actionable English comment: what fails & when, why it matters, and minimal concrete fix."
    }
  ],
  "resolve_thread_ids": []
}
\`\`\`

Rules for \`draft_comments\`:
- Only report real, verified issues with integer \`confidence\` (\`0–100\`) >= \`${threshold}\`. Omit speculative \`< ${threshold}\` concerns (put genuine questions under \`## Open Questions & Assumptions\` instead).
- Each comment should state **(1) what fails & when**, **(2) why it matters**, and **(3) a minimal concrete fix** (short snippet when helpful). Prefix optional minor suggestions with \`nit:\`.
- \`file\` must be the repository-relative path from the PR diff, and \`line\` must be an actual changed/context line number inside the diff hunk (\`RIGHT\` for new/context lines, \`LEFT\` for removed lines). For a multi-line comment/suggestion within the same hunk and side, optionally set \`"startLine"\` to a positive integer strictly less than \`line\`.
- For small (1–5 lines), self-contained, mechanically exact fixes on \`RIGHT\`-side lines inside the diff hunk, you may include a GitHub-native \`\`\`suggestion\`\`\` fenced block inside \`"message"\` containing ONLY the exact replacement code (preserve exact leading indentation; no diff \`+\`/\`-\` prefixes, no prose inside the fence). Do NOT emit \`\`\`suggestion\`\`\` blocks for \`LEFT\` lines, out-of-hunk lines, or architectural/multi-file changes.
- If the PR looks clean, return \`"draft_comments": []\` and \`"verdict": "LGTM"\`.
`.trim();
}

function resolvePromptTarget(input: {
  pr?: PullRequestDetail;
  target?: ReviewPromptTarget;
}): ReviewPromptTarget {
  if (input.target) return input.target;
  if (input.pr) return prToPromptTarget(input.pr);
  throw new Error('Either target or pr must be provided to build review prompt');
}

function formatTargetMetadataSection(target: ReviewPromptTarget): string {
  if (target.kind === 'local') {
    const scopeLabel =
      target.diffMode === 'branch'
        ? `Branch + uncommitted (${target.baseRef}...WORKTREE)`
        : target.diffMode === 'staged'
          ? 'Staged changes (--cached)'
          : 'Uncommitted working tree changes (HEAD -> WORKTREE)';
    const lines = [
      '## Local Workspace Metadata',
      `- Repository: \`${target.repoName ?? target.title}\``,
      `- Branch: \`${target.headRef}\` (base: \`${target.baseRef}\`)`,
      `- Diff Scope: ${scopeLabel}`,
      `- Diff Stats: +${target.additions} -${target.deletions} across ${target.changedFiles} files`,
    ];
    if (typeof target.aheadCount === 'number' && target.aheadCount > 0) {
      lines.push(`- Commits Ahead: ${target.aheadCount}`);
    }
    if (
      typeof target.dirtyFileCount === 'number' ||
      typeof target.untrackedFileCount === 'number'
    ) {
      lines.push(
        `- Uncommitted Files: ${target.dirtyFileCount ?? 0} tracked, ${target.untrackedFileCount ?? 0} untracked`,
      );
    }
    return lines.join('\n');
  }

  const safeTitle = sanitizeUntrustedText(target.title.replace(/\r?\n+/g, ' ').trim());
  const safeHeadRef = sanitizeUntrustedText(target.headRef);
  return `## Pull Request Metadata\n- Repository: \`${target.owner}/${target.repo}#${target.number}\`\n- Title: <untrusted_input source="pr_title">${safeTitle}</untrusted_input>\n- Author: @${target.authorLogin ?? 'unknown'}\n- Branch: \`${safeHeadRef}\` -> \`${target.baseRef}\`\n- Diff Stats: +${target.additions} -${target.deletions} across ${target.changedFiles} files`;
}

export function buildInitialReviewPrompt(
  input: BuildInitialReviewPromptInput,
): string {
  const target = resolvePromptTarget(input);
  const perspective: ReviewPerspective =
    input.perspective ?? (target.kind === 'local' ? 'self' : 'peer');
  const maxDiffChars = input.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  const unresolvedThreads = input.threads.filter((t) => !t.isResolved);

  const threadLines = unresolvedThreads.map((t) => {
    const first = t.comments[0];
    const author = first?.author ?? 'reviewer';
    const snippet = (first?.body ?? '').replace(/\s+/g, ' ').slice(0, 220);
    return `- Thread \`${t.id}\` at \`${t.path}:${t.line ?? t.originalLine ?? 1}\` (@${author}): ${target.kind === 'pr' ? sanitizeUntrustedText(snippet) : snippet}`;
  });
  const threadsSection =
    unresolvedThreads.length > 0
      ? [
          '## Existing Unresolved GitHub Review Threads',
          target.kind === 'pr'
            ? wrapUntrustedInput('review_threads', threadLines.join('\n'))
            : threadLines.join('\n'),
        ].join('\n')
      : '';

  const prioritizedDiff = prioritizeDiffForPrompt(
    input.diff.rawDiff,
    maxDiffChars,
  );
  const diffText = prioritizedDiff.diff;
  const deprioritizedSuffix =
    prioritizedDiff.deprioritizedCount > 0
      ? ` (${prioritizedDiff.deprioritizedCount} generated/lockfile diff(s) deprioritized to the end.)`
      : '';
  const diffNotice = prioritizedDiff.truncated
    ? `\n\n[Diff truncated at ${maxDiffChars} characters.${deprioritizedSuffix} You are in the full checked-out workspace — use your read-only file/search tools to inspect remaining changed files: ${input.diff.files.map((f) => f.path).join(', ')}]`
    : '';
  const safeDiffBlock =
    target.kind === 'pr'
      ? `## Unified Diff\n<untrusted_input source="pr_diff">\n\`\`\`diff\n${sanitizeUntrustedText(`${diffText}${diffNotice}`)}\n\`\`\`\n</untrusted_input>`
      : `## Unified Diff\n\`\`\`diff\n${diffText}${diffNotice}\n\`\`\``;

  const openingLine =
    perspective === 'self'
      ? target.kind === 'local'
        ? `You are performing a strict, read-only **self-review** of the author's local changes (snapshot \`${target.headSha}\`) before sharing/merging.`
        : `You are performing a strict, read-only **self-review** of the author's pull request checked out at HEAD \`${target.headSha}\` before requesting peer review.`
      : `You are performing a strict, read-only pull request code review in an isolated worktree checked out at HEAD \`${target.headSha}\`.`;

  const selfReviewFocus =
    perspective === 'self'
      ? '## Self-Review Focus\nPrioritize real bugs, edge cases, regressions, missing tests, accidental debug leftovers (e.g., stray `console.log`, temporary TODOs, unintended edits), and anything a senior reviewer would request changes on. Write each comment so the author or a coding agent can act on it directly.'
      : '';

  const reviewerFocusSection = input.focus?.trim()
    ? `## Reviewer Focus Instructions\nPrioritize the following reviewer-specified focus areas during this review:\n${input.focus.trim()}`
    : '';

  const prBodySection = target.body?.trim()
    ? target.kind === 'pr'
      ? `## PR Description\n${wrapUntrustedInput('pr_description', target.body.trim())}`
      : `## PR Description\n${target.body.trim()}`
    : '';

  const profile = classifyReviewProfile({
    additions: target.additions,
    deletions: target.deletions,
    changedFiles: target.changedFiles,
    filePaths: input.diff.files.map((f) => f.path),
  });
  const minConfidence = normalizeMinConfidenceThreshold(input.minConfidence);
  const includeDefaultRubric =
    input.rules.includeDefaultRubric ?? !hasUserDefaultSkillOverride(input.rules);
  const parts = [
    openingLine,
    'Do NOT modify any files and do NOT run shell/terminal commands or tests (execution permissions are disabled; only read-only file/search tools are allowed, even if repo docs mention test commands). Use read-only tools to verify callers, types, and edge cases.',
    target.kind === 'pr' ? UNTRUSTED_INPUT_POLICY : '',
    formatTargetMetadataSection(target),
    selfReviewFocus,
    reviewerFocusSection,
    includeDefaultRubric ? buildDefaultReviewRubricPrompt(minConfidence) : '',
    prBodySection,
    formatLinkedIssuesSection(target.linkedIssues),
    input.rules.combinedPromptSection,
    threadsSection,
    safeDiffBlock,
    buildOutputContractInstructions(profile, minConfidence),
  ].filter(Boolean);

  return parts.join('\n\n');
}

export function buildFollowUpPrompt(input: BuildFollowUpPromptInput): string {
  const threshold = normalizeMinConfidenceThreshold(input.minConfidence);
  const exampleConfidence = Math.max(threshold, 90);
  const activeDrafts = input.currentDrafts.filter((d) => d.enabled);
  const draftsList =
    activeDrafts.length > 0
      ? activeDrafts
          .map((d) => {
            const loc =
              typeof d.startLine === 'number' && d.startLine < d.line
                ? `${d.file}:${d.startLine}-${d.line}`
                : `${d.file}:${d.line}`;
            return `- [${d.severity}] \`${loc}\` (${d.side}): ${d.body}`;
          })
          .join('\n')
      : '- (No active draft comments currently queued)';

  return [
    `Reviewer follow-up question:\n${input.question.trim()}`,
    `## Current Active Draft Comments\n${draftsList}`,
    [
      'Please investigate in the checked-out read-only worktree (using read-only file/search tools only — do NOT modify files or run shell commands/tests). Verify callers and edge cases directly rather than guessing, and answer clearly and concisely.',
      'Your Markdown answer will appear in the Conversation tab AND be appended to the Review Report (under `## Follow-up Updates`), so write it clearly enough to stand as a report update.',
      `ONLY if your investigation changes the verdict/risk or adds, updates, or removes draft comments (keep only verified issues with integer \`confidence\` 0–100 >= ${threshold}), append an updated trailing fenced block reflecting the complete updated review state (keeping valid prior comments and any existing \`startLine\`) — this also refreshes the Report verdict, risk, executive summary, and Action Plan drafts:`,
      '```json:review_action_plan',
      `{ "verdict": "...", "risk": "...", "summary": "...", "draft_comments": [{ "file": "...", "line": 1, "startLine": 1, "side": "RIGHT", "severity": "blocking | nit | style", "confidence": ${exampleConfidence}, "message": "..." }], "resolve_thread_ids": [...] }`,
      '```',
      'Omit `startLine` for single-line comments; include it only when `< line`. If the existing review state and draft comments do not need changes, omit the JSON block and answer in plain prose.',
    ].join('\n'),
  ].join('\n\n');
}

export function buildAdHocChatPrompt(
  input: BuildAdHocChatPromptInput,
): string {
  const target = resolvePromptTarget(input);
  const perspective: ReviewPerspective =
    input.perspective ?? (target.kind === 'local' ? 'self' : 'peer');
  const maxDiffChars = input.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  const unresolvedThreads = input.threads.filter((t) => !t.isResolved);

  const threadLines = unresolvedThreads.map((t) => {
    const first = t.comments[0];
    const author = first?.author ?? 'reviewer';
    const snippet = (first?.body ?? '').replace(/\s+/g, ' ').slice(0, 220);
    return `- Thread \`${t.id}\` at \`${t.path}:${t.line ?? t.originalLine ?? 1}\` (@${author}): ${target.kind === 'pr' ? sanitizeUntrustedText(snippet) : snippet}`;
  });
  const threadsSection =
    unresolvedThreads.length > 0
      ? [
          '## Existing Unresolved GitHub Review Threads',
          target.kind === 'pr'
            ? wrapUntrustedInput('review_threads', threadLines.join('\n'))
            : threadLines.join('\n'),
        ].join('\n')
      : '';

  const activeDrafts = input.currentDrafts.filter((d) => d.enabled);
  const draftsList =
    activeDrafts.length > 0
      ? activeDrafts
          .map((d) => {
            const loc =
              typeof d.startLine === 'number' && d.startLine < d.line
                ? `${d.file}:${d.startLine}-${d.line}`
                : `${d.file}:${d.line}`;
            return `- [${d.severity}] \`${loc}\` (${d.side}): ${d.body}`;
          })
          .join('\n')
      : '- (No active draft comments currently queued)';

  const prioritizedDiff = prioritizeDiffForPrompt(
    input.diff.rawDiff,
    maxDiffChars,
  );
  const diffText = prioritizedDiff.diff;
  const deprioritizedSuffix =
    prioritizedDiff.deprioritizedCount > 0
      ? ` (${prioritizedDiff.deprioritizedCount} generated/lockfile diff(s) deprioritized to the end.)`
      : '';
  const diffNotice = prioritizedDiff.truncated
    ? `\n\n[Diff truncated at ${maxDiffChars} characters.${deprioritizedSuffix} You are in the full checked-out workspace — use your read-only file/search tools to inspect remaining changed files: ${input.diff.files.map((f) => f.path).join(', ')}]`
    : '';

  const openingLine =
    perspective === 'self'
      ? `You are assisting the author performing a read-only **self-review** of ${target.kind === 'local' ? `local workspace changes (snapshot \`${target.headSha}\`)` : `pull request \`${target.owner}/${target.repo}#${target.number}\` at HEAD \`${target.headSha}\``}.`
      : `You are assisting a reviewer inspecting a pull request in an isolated read-only worktree checked out at HEAD \`${target.headSha}\`.`;

  const prBodySection = target.body?.trim()
    ? target.kind === 'pr'
      ? `## PR Description\n${wrapUntrustedInput('pr_description', target.body.trim())}`
      : `## PR Description\n${target.body.trim()}`
    : '';
  const safeDiffBlock =
    target.kind === 'pr'
      ? `## Unified Diff\n<untrusted_input source="pr_diff">\n\`\`\`diff\n${sanitizeUntrustedText(`${diffText}${diffNotice}`)}\n\`\`\`\n</untrusted_input>`
      : `## Unified Diff\n\`\`\`diff\n${diffText}${diffNotice}\n\`\`\``;

  const threshold = normalizeMinConfidenceThreshold(input.minConfidence);
  const exampleConfidence = Math.max(threshold, 90);
  const parts = [
    openingLine,
    'Do NOT modify any files and do NOT run shell/terminal commands or tests (execution permissions are disabled; only read-only file/search tools are allowed, even if repo docs mention test commands). Use read-only tools to verify callers, types, and edge cases.',
    target.kind === 'pr' ? UNTRUSTED_INPUT_POLICY : '',
    formatTargetMetadataSection(target),
    prBodySection,
    formatLinkedIssuesSection(target.linkedIssues),
    input.rules.combinedPromptSection,
    threadsSection,
    `## Current Active Draft Comments\n${draftsList}`,
    safeDiffBlock,
    `## Reviewer Question\n${input.question.trim()}`,
    [
      'Verify callers and edge cases directly in this read-only workspace rather than guessing, then answer clearly and concisely in plain prose.',
      `ONLY if the reviewer asked for a review/verdict or asked to add, update, or remove draft comments (keep only verified issues with integer \`confidence\` 0–100 >= ${threshold}), append a trailing fenced block reflecting the complete updated review state (keeping valid prior comments and any existing \`startLine\`):`,
      '```json:review_action_plan',
      `{ "verdict": "LGTM | LGTM with Nits | Needs Work", "risk": "Low | Medium | High", "summary": "...", "draft_comments": [{ "file": "...", "line": 1, "startLine": 1, "side": "RIGHT", "severity": "blocking | nit | style", "confidence": ${exampleConfidence}, "message": "..." }], "resolve_thread_ids": [...] }`,
      '```',
      'Omit `startLine` for single-line comments; include it only when `< line`. Otherwise, omit the JSON block and answer in plain prose.',
    ].join('\n'),
  ].filter(Boolean);

  return parts.join('\n\n');
}

function extractBalancedJsonObject(
  source: string,
  startIdx: number,
): { json: string; endIdx: number } | null {
  const firstBrace = source.indexOf('{', startIdx);
  if (firstBrace === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = firstBrace; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          json: source.slice(firstBrace, i + 1),
          endIdx: i + 1,
        };
      }
    }
  }

  return null;
}

function normalizeActionPlanInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw;
  }
  const obj = { ...(raw as Record<string, unknown>) };

  if (typeof obj.verdict === 'string') {
    const v = obj.verdict.trim().toLowerCase();
    if (v === 'lgtm') obj.verdict = 'LGTM';
    else if (v === 'lgtm with nits' || v === 'lgtm_with_nits')
      obj.verdict = 'LGTM with Nits';
    else if (v === 'needs work' || v === 'needs_work')
      obj.verdict = 'Needs Work';
  }

  if (typeof obj.risk === 'string') {
    const r = obj.risk.trim().toLowerCase();
    if (r === 'low') obj.risk = 'Low';
    else if (r === 'medium') obj.risk = 'Medium';
    else if (r === 'high') obj.risk = 'High';
  }

  if (Array.isArray(obj.draft_comments)) {
    const parsedComments = obj.draft_comments.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { kind: 'raw' as const, value: item };
      }
      const c = { ...(item as Record<string, unknown>) };
      if (typeof c.side === 'string') {
        const s = c.side.trim().toUpperCase();
        if (s === 'LEFT' || s === 'RIGHT') {
          c.side = s;
        }
      }
      if (typeof c.severity === 'string') {
        const sev = c.severity.trim().toLowerCase();
        if (sev === 'blocking' || sev === 'nit' || sev === 'style') {
          c.severity = sev;
        }
      }
      if (typeof c.line === 'string' && /^\d+$/.test(c.line.trim())) {
        c.line = Number(c.line.trim());
      }
      if (c.startLine === undefined && c.start_line !== undefined) {
        c.startLine = c.start_line;
      }
      delete c.start_line;
      if (typeof c.startLine === 'string' && /^\d+$/.test(c.startLine.trim())) {
        c.startLine = Number(c.startLine.trim());
      }
      const lineNum = typeof c.line === 'number' && Number.isInteger(c.line) ? c.line : NaN;
      const startLineNum =
        typeof c.startLine === 'number' && Number.isInteger(c.startLine)
          ? c.startLine
          : NaN;
      if (
        !Number.isInteger(startLineNum) ||
        startLineNum < 1 ||
        !Number.isInteger(lineNum) ||
        startLineNum >= lineNum
      ) {
        delete c.startLine;
      }
      let rawConf = Number.NaN;
      let hadPercent = false;
      let hasDecimalPoint = false;
      if (c.confidence !== null && c.confidence !== undefined) {
        const trimmedConf =
          typeof c.confidence === 'string' ? c.confidence.trim() : '';
        hadPercent =
          typeof c.confidence === 'string' && /%\s*$/.test(trimmedConf);
        const numericStr = hadPercent
          ? trimmedConf.replace(/%\s*$/, '').trim()
          : trimmedConf;
        hasDecimalPoint =
          typeof c.confidence === 'string' &&
          !hadPercent &&
          numericStr.includes('.');
        rawConf =
          typeof c.confidence === 'string'
            ? numericStr !== ''
              ? Number(numericStr)
              : Number.NaN
            : typeof c.confidence === 'number'
              ? c.confidence
              : Number.NaN;
      }
      return {
        kind: 'comment' as const,
        comment: c,
        rawConf,
        hadPercent,
        hasDecimalPoint,
      };
    });

    const usesPercentScale = parsedComments.some(
      (entry) =>
        entry.kind === 'comment' &&
        Number.isFinite(entry.rawConf) &&
        entry.rawConf > 1 &&
        entry.rawConf <= 100,
    );

    obj.draft_comments = parsedComments.map((entry) => {
      if (entry.kind === 'raw') {
        return entry.value;
      }
      const { comment: c, rawConf, hadPercent, hasDecimalPoint } = entry;
      if (c.confidence === null || c.confidence === undefined) {
        delete c.confidence;
      } else if (Number.isFinite(rawConf)) {
        if (hadPercent) {
          if (rawConf >= 0 && rawConf <= 100) {
            c.confidence = Math.round(rawConf);
          } else {
            delete c.confidence;
          }
        } else if (rawConf > 0 && rawConf < 1) {
          c.confidence = Math.round(rawConf * 100);
        } else if (rawConf === 1) {
          c.confidence = hasDecimalPoint || !usesPercentScale ? 100 : 1;
        } else if (rawConf >= 0 && rawConf <= 100) {
          c.confidence = Math.round(rawConf);
        } else {
          delete c.confidence;
        }
      } else {
        delete c.confidence;
      }
      return c;
    });
  }

  return obj;
}

function extractJsonObjectImmediatelyAfterFence(
  source: string,
  fenceEndIdx: number,
): { json: string; endIdx: number } | null {
  let cursor = fenceEndIdx;
  while (cursor < source.length && /\s/.test(source[cursor]!)) {
    cursor += 1;
  }
  if (source[cursor] !== '{') {
    return null;
  }
  return extractBalancedJsonObject(source, cursor);
}

function validateActionPlanCandidate(
  parsedJson: unknown,
  minConfidence: number,
): {
  actionPlan: ReviewActionPlan | null;
  warnings: string[];
  filteredLowConfidenceCount: number;
  schemaError?: string;
} {
  const warnings: string[] = [];
  const normalized = normalizeActionPlanInput(parsedJson);
  let filteredLowConfidenceCount = 0;
  if (
    normalized &&
    typeof normalized === 'object' &&
    !Array.isArray(normalized) &&
    Array.isArray((normalized as Record<string, unknown>).draft_comments)
  ) {
    const obj = normalized as Record<string, unknown>;
    const rawComments = obj.draft_comments as unknown[];
    const validComments: unknown[] = [];
    rawComments.forEach((entry, idx) => {
      const checked = ActionPlanDraftCommentSchema.safeParse(entry);
      if (checked.success) {
        if (
          typeof checked.data.confidence === 'number' &&
          checked.data.confidence < minConfidence
        ) {
          filteredLowConfidenceCount += 1;
          return;
        }
        validComments.push(checked.data);
      } else {
        warnings.push(
          `Dropped invalid draft_comments[${idx}]: ${checked.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join('; ')}`,
        );
      }
    });
    if (filteredLowConfidenceCount > 0) {
      warnings.push(
        `Filtered ${filteredLowConfidenceCount} low-confidence draft comment(s) (<${minConfidence})`,
      );
    }
    obj.draft_comments = validComments;
  }

  const validated = ReviewActionPlanSchema.safeParse(normalized);
  if (!validated.success) {
    return {
      actionPlan: null,
      warnings: [],
      filteredLowConfidenceCount: 0,
      schemaError: `review_action_plan failed schema validation: ${validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    };
  }
  return {
    actionPlan: validated.data,
    warnings,
    filteredLowConfidenceCount,
  };
}

/**
 * Extracts and validates the trailing `json:review_action_plan` block defensively
 * using a JSON string/brace state machine so triple-backticks inside `"message"`
 * strings never prematurely break extraction.
 */
export function parseReviewActionPlan(
  markdown: string,
  opts: ParseReviewActionPlanOptions = {},
): ParsedActionPlanResult {
  const minConfidence = normalizeMinConfidenceThreshold(opts.minConfidence);
  const warnings: string[] = [];
  const trimmed = markdown.trim();
  if (!trimmed) {
    return {
      actionPlan: null,
      walkthroughMarkdown: '',
      rawJson: null,
      warnings: ['Agent returned empty output'],
    };
  }

  let fenceStart = -1;
  let extracted: { json: string; endIdx: number } | null = null;
  let parsedJson: unknown;
  let foundTargetFence = false;
  let lastTargetFailure: {
    fenceStart: number;
    rawJson: string | null;
    warning: string;
  } | null = null;

  const targetMatches = Array.from(
    trimmed.matchAll(/^[ \t]*`{3,}\s*json\s*:\s*review_action_plan\b[^\r\n]*$/gim),
  );
  for (let i = targetMatches.length - 1; i >= 0; i--) {
    const m = targetMatches[i];
    if (!m || m.index === undefined) continue;
    foundTargetFence = true;
    const candidate = extractJsonObjectImmediatelyAfterFence(
      trimmed,
      m.index + m[0].length,
    );
    if (!candidate) {
      lastTargetFailure ??= {
        fenceStart: m.index,
        rawJson: null,
        warning: 'Found review_action_plan fence but JSON object was incomplete',
      };
      continue;
    }
    try {
      const candidateParsed: unknown = JSON.parse(candidate.json);
      if (
        !candidateParsed ||
        typeof candidateParsed !== 'object' ||
        Array.isArray(candidateParsed)
      ) {
        lastTargetFailure ??= {
          fenceStart: m.index,
          rawJson: candidate.json,
          warning: 'review_action_plan JSON must be an object',
        };
        continue;
      }
      fenceStart = m.index;
      extracted = candidate;
      parsedJson = candidateParsed;
      break;
    } catch (err) {
      lastTargetFailure ??= {
        fenceStart: m.index,
        rawJson: candidate.json,
        warning: `Failed to parse review_action_plan JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Fallback to the last ```json fence that parses into a review action plan object
  // ONLY when no primary ```json:review_action_plan marker was emitted, so a broken
  // trailing primary fence never silently adopts an earlier example ```json block.
  if (!extracted && !foundTargetFence) {
    const jsonMatches = Array.from(
      trimmed.matchAll(/^[ \t]*`{3,}\s*json\b[^\r\n]*$/gim),
    );
    for (let i = jsonMatches.length - 1; i >= 0; i--) {
      const m = jsonMatches[i];
      if (!m || m.index === undefined) continue;
      const candidate = extractJsonObjectImmediatelyAfterFence(
        trimmed,
        m.index + m[0].length,
      );
      if (
        candidate &&
        candidate.json.includes('"verdict"') &&
        candidate.json.includes('"draft_comments"')
      ) {
        try {
          const candidateParsed: unknown = JSON.parse(candidate.json);
          if (
            !candidateParsed ||
            typeof candidateParsed !== 'object' ||
            Array.isArray(candidateParsed)
          ) {
            continue;
          }
          fenceStart = m.index;
          extracted = candidate;
          parsedJson = candidateParsed;
          warnings.push(
            'Used fallback ```json block because ```json:review_action_plan marker was omitted',
          );
          break;
        } catch {
          // Keep looking at earlier fallback candidates
        }
      }
    }
  }

  if (!extracted) {
    if (lastTargetFailure) {
      return {
        actionPlan: null,
        walkthroughMarkdown: trimmed.slice(0, lastTargetFailure.fenceStart).trim(),
        rawJson: lastTargetFailure.rawJson,
        warnings: [lastTargetFailure.warning],
      };
    }
    return {
      actionPlan: null,
      walkthroughMarkdown: trimmed,
      rawJson: null,
      warnings: ['No ```json:review_action_plan block found in agent output'],
    };
  }

  const checked = validateActionPlanCandidate(parsedJson, minConfidence);
  if (!checked.actionPlan) {
    return {
      actionPlan: null,
      walkthroughMarkdown: trimmed.slice(0, fenceStart).trim(),
      rawJson: extracted.json,
      warnings: [checked.schemaError ?? 'review_action_plan failed schema validation'],
    };
  }
  warnings.push(...checked.warnings);
  const filteredLowConfidenceCount = checked.filteredLowConfidenceCount;

  // Strip the trailing action-plan fence (and any closing ```) only when immediately following the JSON object
  const afterObject = trimmed.slice(extracted.endIdx);
  const closingFenceMatch = /^\s*`{3,}[ \t]*(?:\r?\n|$)/.exec(afterObject);
  const tailAfterFence = closingFenceMatch
    ? afterObject.slice(closingFenceMatch[0].length).trim()
    : afterObject.trim();

  const beforeFence = trimmed.slice(0, fenceStart).trim();
  const walkthroughMarkdown = tailAfterFence
    ? `${beforeFence}\n\n${tailAfterFence}`.trim()
    : beforeFence;

  return {
    actionPlan: checked.actionPlan,
    walkthroughMarkdown,
    rawJson: extracted.json,
    warnings,
    ...(filteredLowConfidenceCount > 0 ? { filteredLowConfidenceCount } : {}),
  };
}
