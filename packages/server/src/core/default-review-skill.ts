import { DEFAULT_MIN_CONFIDENCE } from '@review-hub/shared';
import type { DiscoverRepoRulesResult } from './rules.js';

function normalizeMinConfidenceThreshold(minConfidence?: number): number {
  const value = minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  if (!Number.isFinite(value)) {
    return DEFAULT_MIN_CONFIDENCE;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

export const DEFAULT_REVIEW_SKILL_NAME = 'review-hub-default';

export const DEFAULT_REVIEW_SKILL_MARKDOWN = `---
name: review-hub-default
description: High-signal default PR & diff review rubric inspired by Andrej Karpathy's LLM coding guidelines, Anthropic's false-positive calibration, and Google's eng-practices.
tags:
  - code-review
  - pr-review
  - default-rubric
---

# Review Hub Default Review Skill

Use this playbook to deliver **high-signal, verified, readable** reviews with zero nitpick noise. Repository rules (\`AGENTS.md\`, \`CLAUDE.md\`, \`.cursor/rules\`, etc.) and repo-local skills take precedence over any conflicting guidance here.

---

## 1. Karpathy-Inspired Review Principles

1. **Verify Assumptions, Don't Guess**
   - Inspect callers, types, tests, and surrounding code in the checked-out read-only worktree before raising any issue.
   - Never invent symbols, line numbers, runtime behavior, or API contracts that you did not verify directly.
   - When ambiguity cannot be resolved from the repo, state the assumption explicitly under **Open Questions & Assumptions** instead of filing a speculative comment.

2. **Simplicity & Anti-Over-Engineering**
   - Favor the smallest, clearest change that solves the actual problem.
   - Flag speculative abstractions, redundant indirection, premature configurability, or convoluted control flow *only* when the added complexity introduces real bug risk or maintenance drag — not personal taste.

3. **Surgical Scope**
   - Focus strictly on the changed lines and their direct blast radius (callers, state invariants, contracts, migrations).
   - Do NOT flag pre-existing debt on untouched lines or unrelated formatting.
   - Call out if the diff mixes unrelated drive-by refactors or accidental debug leftovers.

4. **Goal-Driven Verification**
   - Check the diff against the PR description and linked issues' acceptance criteria.
   - Trace failure modes, edge cases, error paths, and whether risky new behavior or bug fixes have matching test coverage.

---

## 2. Explicit Report vs. Skip Criteria

### Report (high signal)
- **Correctness & logic bugs**: broken invariants, off-by-one, null/undefined dereferences, missing error propagation, silent data loss, stale state.
- **Security & trust boundaries**: injection (SQL/shell/prompt), authz/authn bypass, path traversal, XSS, unsafe URLs, secret leaks.
- **Concurrency & lifecycle**: race conditions, missing locks/atomicity, resource/listener leaks, unhandled cancellations/timeouts.
- **Contracts & regressions**: breaking API/schema/type changes, mismatched callers, unsafe migrations, missing backward compatibility.
- **Verification gaps**: missing tests for non-trivial branching, edge cases, or bug fixes.
- **Real complexity risk**: over-engineered code paths that clearly hurt correctness or readability.

### Skip (noise — do NOT report)
- Formatting, whitespace, import order, semicolons, or anything a linter/formatter handles.
- Subjective naming or stylistic preferences unless semantically misleading or bug-inducing.
- Pre-existing issues on untouched lines outside this PR's blast radius.
- Speculative "what-if" scenarios without a concrete reachable code path.
- Praise-only comments or restating what a line obviously does.

---

## 3. Confidence Calibration (0–100) & Evidence Gate

Assign every candidate finding an honest integer \`confidence\` score (\`0–100\`):

- **90–100**: Provable bug, security exploit, guaranteed crash, or broken contract verified directly in the diff and inspected callers/types.
- **80–89**: Strong concrete defect, regression, edge case, or missing safeguard with a clear traced failure path.
- **< 80**: Uncertain or speculative. **Do NOT emit these in \`draft_comments\`.** Instead, list genuine open questions concisely under \`## Open Questions & Assumptions\` in the walkthrough.

### Writing Each Inline Comment
Keep every comment crisp, respectful, and immediately actionable:
1. **What fails & when** — name the exact condition or input.
2. **Why it matters** — state the user/system impact in one line.
3. **Minimal concrete fix** — provide a short snippet when helpful. For small, exact 1–5 line replacements on \`RIGHT\`-side hunk lines, prefer a GitHub \`\`\`suggestion\`\`\` block preserving exact leading indentation.

Prefix optional minor improvements with \`nit:\` (and set \`"severity": "nit"\`). Remember Google's pragmatism: code health should improve; the diff does not need to be perfect to approve.

---

## 4. Adaptive Walkthrough Structure (Automatic by PR Size & Risk)

Review Hub automatically classifies each PR into one of three tiers:
- **Compact** (small/low-risk or docs/lockfile-only): 2–4 crisp lines only — no diagrams, tables, or long checklists.
- **Standard** (typical feature/bugfix): \`## Mental Model & Change Map\` (2–4 bullets), \`## Verification & Edge Cases Checked\`, and a conditional \`\`\`mermaid\`\`\` \`Before\` vs \`After\` diagram or comparison table only when control-flow/semantics change.
- **Deep** (large diff or touches sensitive paths like auth/security/billing/migrations/locks): adds \`## Suggested Reading Order\` (3–6 key files in best human review order), \`Before\` vs \`After\` flowchart, compatibility table, blast-radius verification checklist, and conditional \`## Open Questions & Assumptions\`.
`;

export function buildDefaultReviewRubricPrompt(
  minConfidence = DEFAULT_MIN_CONFIDENCE,
): string {
  const threshold = normalizeMinConfidenceThreshold(minConfidence);
  const confidenceBullets =
    threshold === 100
      ? [
          '- **100**: Provable bug, security flaw, crash, or broken invariant verified directly in code.',
          '- **< 100**: Do NOT emit in `draft_comments`. Put genuine uncertainties concisely under `## Open Questions & Assumptions` in the walkthrough.',
        ]
      : threshold >= 90
        ? [
            `- **${threshold}–100**: Provable bug, security flaw, crash, or broken invariant verified directly in code.`,
            `- **< ${threshold}**: Do NOT emit in \`draft_comments\`. Put genuine uncertainties concisely under \`## Open Questions & Assumptions\` in the walkthrough.`,
          ]
        : [
            '- **90–100**: Provable bug, security flaw, crash, or broken invariant verified directly in code.',
            `- **${threshold}–89**: Concrete defect, regression, edge case, or missing safeguard with a clear traced failure path.`,
            threshold > 0
              ? `- **< ${threshold}**: Do NOT emit in \`draft_comments\`. Put genuine uncertainties concisely under \`## Open Questions & Assumptions\` in the walkthrough.`
              : '- **0+**: Only emit grounded, verified findings; put genuine uncertainties concisely under `## Open Questions & Assumptions` in the walkthrough.',
          ];

  return `## Default Review Rubric (Karpathy Principles & Evidence Gate)
Repository rules, discovered skills, and \`~/.review-hub/REVIEW.md\` override any conflicting guidance below.

### Principles
- **Verify Assumptions, Don't Guess**: Inspect callers, types, and tests in the read-only worktree before raising an issue. Never invent symbols or unverified behavior.
- **Simplicity First**: Flag speculative abstractions or over-engineering only when they create real bug or maintenance risk, not taste.
- **Surgical Scope**: Focus on changed lines and their direct blast radius. Flag unrelated drive-by changes or debug leftovers; ignore untouched pre-existing debt.
- **Goal-Driven Verification**: Verify requirements from the PR description and linked issues, failure paths, and missing tests for risky logic.

### Report vs. Skip
- **Report**: correctness/logic bugs, silent data loss, security/trust-boundary flaws, concurrency/race/leak bugs, contract/migration regressions, missing tests for risky new logic or bug fixes, and real complexity hazards.
- **Skip**: formatting/linter concerns, subjective naming tweaks, untouched pre-existing code, speculative "what-if" claims without a reachable path, and praise/restatement noise.

### Confidence Gate (0–100)
${confidenceBullets.join('\n')}`;
}

export const DEFAULT_REVIEW_RUBRIC_PROMPT = buildDefaultReviewRubricPrompt();

export function buildDefaultDeltaRubricPrompt(
  minConfidence = DEFAULT_MIN_CONFIDENCE,
): string {
  const threshold = normalizeMinConfidenceThreshold(minConfidence);
  return `## Delta Verification Rubric (Surgical Scope & Evidence Gate)
- Verify each prior finding/thread directly in the checked-out files — never assume a fix works from commit messages alone.
- Keep scope surgical: check the new commits and their direct callers/edge cases; ignore unrelated untouched code and style nits.
- Assign integer \`confidence\` (\`0–100\`) to every remaining or newly introduced issue in \`draft_comments\`, and emit ONLY findings with \`confidence >= ${threshold}\`.
- Report status per prior thread/finding concisely as \`Verified Fixed\`, \`Partially Fixed\`, or \`Still Unresolved\`.`;
}

export const DEFAULT_DELTA_RUBRIC_PROMPT = buildDefaultDeltaRubricPrompt();

export type ReviewProfileTier = 'compact' | 'standard' | 'deep';

export interface ReviewProfile {
  tier: ReviewProfileTier;
  reasons: string[];
}

const HIGH_RISK_PATH_RE =
  /(?:^|[/_.-])(?:auth(?:n|z|entication|orization)?|oauth2?|security|crypto|jwt|sessions?|rbac|acl|permissions?|payments?|billing|ledger|stripe|webhooks?|migrations?|schema|sql(?:ite)?|mutex|concurren[a-z]*|locks?)(?=$|[._/-])/;
const HIGH_RISK_DIR_RE =
  /(?:^|\/)(?:auth|security|crypto|payments?|billing|migrations?|db|database)\//i;
const NON_CODE_FILE_RE =
  /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|go\.sum|uv\.lock|poetry\.lock)$|\.(?:md|mdx|txt|rst|snap|pb\.go|min\.js|min\.css)$|\.generated\.[^/]+$/i;

function normalizePathForRiskMatch(p: string): string {
  return p.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function classifyReviewProfile(input: {
  additions: number;
  deletions: number;
  changedFiles: number;
  filePaths: string[];
}): ReviewProfile {
  const totalLines = Math.max(0, input.additions) + Math.max(0, input.deletions);
  const fileCount = Math.max(input.changedFiles, input.filePaths.length);
  const normalizedPaths = input.filePaths.map((p) => p.replace(/\\/g, '/'));
  const codePaths = normalizedPaths.filter((p) => !NON_CODE_FILE_RE.test(p));
  const allNonCode = normalizedPaths.length > 0 && codePaths.length === 0;

  if (allNonCode) {
    return { tier: 'compact', reasons: ['docs/lockfile-only change'] };
  }

  const highRiskFiles = codePaths.filter(
    (p) =>
      HIGH_RISK_PATH_RE.test(normalizePathForRiskMatch(p)) ||
      HIGH_RISK_DIR_RE.test(p),
  );

  const deepReasons: string[] = [];
  if (fileCount > 10 || totalLines > 400) {
    deepReasons.push(
      `large diff (+${input.additions} -${input.deletions} across ${fileCount} files)`,
    );
  }
  if (highRiskFiles.length > 0 && totalLines > 20) {
    const sample = highRiskFiles.slice(0, 3).join(', ');
    deepReasons.push(
      `touches sensitive path${highRiskFiles.length === 1 ? '' : 's'}: ${sample}`,
    );
  }
  if (deepReasons.length > 0) {
    return { tier: 'deep', reasons: deepReasons };
  }

  if (fileCount <= 3 && totalLines <= 60 && highRiskFiles.length === 0) {
    return {
      tier: 'compact',
      reasons: [`small low-risk diff (${totalLines} lines across ${fileCount} file${fileCount === 1 ? '' : 's'})`],
    };
  }

  if (highRiskFiles.length > 0) {
    const sample = highRiskFiles.slice(0, 3).join(', ');
    return {
      tier: 'standard',
      reasons: [
        `touches sensitive path${highRiskFiles.length === 1 ? '' : 's'}: ${sample}`,
      ],
    };
  }

  return { tier: 'standard', reasons: ['standard code change'] };
}

export function buildWalkthroughStructureInstructions(
  profile: ReviewProfile,
  minConfidence = DEFAULT_MIN_CONFIDENCE,
): string {
  const threshold = normalizeMinConfidenceThreshold(minConfidence);
  if (profile.tier === 'compact') {
    const reason = profile.reasons[0] ?? 'small low-risk diff';
    return [
      `1. Review Profile: **Compact** (${reason}). Keep the walkthrough to 2–4 crisp lines explaining what changed and whether anything is broken (do NOT repeat the Verdict, Risk, or 1-sentence Summary header in prose — those belong strictly in the trailing JSON block below).`,
      '   - Do NOT include ```mermaid Before/After diagrams, comparison tables, or long checklists for this small/low-risk diff.',
      '   - Include `## Open Questions & Assumptions` ONLY if a real unverified question blocks sign-off.',
    ].join('\n');
  }

  if (profile.tier === 'deep') {
    const reason = profile.reasons.join('; ');
    return [
      `1. Review Profile: **Deep** (${reason}). Provide a scannable, thorough walkthrough referencing the exact files/symbols verified (do NOT repeat the Verdict, Risk, or 1-sentence Summary header in prose — those belong strictly in the trailing JSON block below):`,
      '   - `## Mental Model & Change Map`: 2–4 concise bullets on what changed, why, and key symbols.',
      '   - `## Suggested Reading Order`: list 3–6 key files/symbols in the best order for a human reviewer to read, with a 1-line rationale each.',
      '   - Include a fenced ```mermaid flowchart comparing `Before` vs `After` subgraphs (always quote node labels, e.g. `A["Label (info)"]`, to avoid syntax errors).',
      '   - Include a compact Markdown **Before vs. After** comparison table (`Scenario | Before | After | Compatibility / Risk`).',
      '   - `## Verification & Edge Cases Checked`: compact checklist (`- [x] ...`) covering callers, blast radius, error/concurrency/security paths, and tests.',
      `   - \`## Open Questions & Assumptions\`: include ONLY if genuine assumptions or confidence \`< ${threshold}\` questions remain.`,
    ].join('\n');
  }

  return [
    '1. Review Profile: **Standard**. Provide a concise, scannable walkthrough referencing the key files/symbols verified (do NOT repeat the Verdict, Risk, or 1-sentence Summary header in prose — those belong strictly in the trailing JSON block below):',
    '   - `## Mental Model & Change Map`: 2–4 concise bullets on what changed, why, and key symbols.',
    '   - `## Verification & Edge Cases Checked`: short checklist (`- [x] ...`) citing actual files/symbols verified.',
    '   - Include a fenced ```mermaid flowchart comparing `Before` vs `After` subgraphs (always quote node labels, e.g. `A["Label (info)"]`) or a compact **Before vs. After** comparison table ONLY if control-flow or multi-path semantics actually changed.',
    `   - \`## Open Questions & Assumptions\`: include ONLY if genuine assumptions or confidence \`< ${threshold}\` questions remain.`,
  ].join('\n');
}

export function hasUserDefaultSkillOverride(
  rules: DiscoverRepoRulesResult,
): boolean {
  return rules.files.some((f) => {
    if (f.source !== 'user') return false;
    const norm = f.relativePath.replace(/\\/g, '/').toLowerCase();
    if (norm.endsWith('/.review-hub/review.md') || norm === 'review.md') {
      return true;
    }
    return (
      f.reason === 'review-hub local instructions' && norm.endsWith('/review.md')
    );
  });
}
