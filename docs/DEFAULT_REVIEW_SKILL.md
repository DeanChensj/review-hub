# Review Hub Default Review Skill

Review Hub ships with a built-in default review rubric inspired by:
- **Andrej Karpathy's LLM Coding Guidelines** (verify assumptions, simplicity first, surgical scope, goal-driven verification)
- **Anthropic's false-positive calibration** (explicit Report vs. Skip criteria + integer `0–100` confidence gate, default threshold `80`)
- **Google's `eng-practices`** (pragmatic code health standard, clearly labeled optional `nit:` comments, concise actionable feedback)

## Customizing Your Default Review Skill

1. **Print the built-in skill:**
   ```bash
   review-hub skill
   ```
2. **Initialize a customizable local override (`~/.review-hub/REVIEW.md`):**
   ```bash
   review-hub skill --init
   ```
   When `~/.review-hub/REVIEW.md` exists, Review Hub omits the built-in default rubric body and uses your file instead (while still enforcing read-only execution and the structured `json:review_action_plan` contract). Repository rules (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, etc.) and repo-local skills always take precedence.
3. **Adjust the confidence threshold in `~/.review-hub/config.json`:**
   ```json
   {
     "minConfidence": 80
   }
   ```
   Findings with an explicit `confidence` below `minConfidence` are filtered out before saving drafts and reported in warnings. Findings that omit `confidence` pass through for backward compatibility.

---

## Built-in Rubric Summary

### 1. Principles
- **Verify Assumptions, Don't Guess**: Inspect callers, types, tests, and surrounding code in the read-only worktree before raising an issue. Never invent symbols or unverified behavior.
- **Simplicity & Anti-Over-Engineering**: Flag speculative abstractions or convoluted control flow only when they introduce real bug or maintenance risk.
- **Surgical Scope**: Focus strictly on changed lines and their direct blast radius. Ignore untouched pre-existing debt and formatting.
- **Goal-Driven Verification**: Verify the change against the PR description, linked issues, failure paths, and test coverage for risky logic.

### 2. Report vs. Skip
- **Report**: Correctness/logic bugs, silent data loss, security/trust-boundary flaws, concurrency/race/leak bugs, contract/migration regressions, missing tests for risky new logic or bug fixes, and real complexity risk.
- **Skip**: Formatting/linter concerns, subjective naming tweaks, untouched pre-existing debt, speculative "what-if" claims without a reachable path, and praise-only/restatement comments.

### 3. Confidence Calibration (`0–100`)
- `90–100`: Provable bug, security exploit, crash, or broken invariant verified directly in code.
- `80–89`: Strong concrete defect, regression, edge case, or missing safeguard with a clear traced failure path.
- `< 80`: Do **not** emit in `draft_comments`; surface genuine open questions concisely under `## Open Questions & Assumptions` in the walkthrough.

### 4. Adaptive Walkthrough Format (Automatic by PR Size & Risk)
Review Hub automatically selects the right depth without manual toggles:
- **Compact** (≤ 3 files & ≤ 60 lines on non-sensitive paths, or docs/lockfile-only): 2–4 crisp lines only; no diagrams, tables, or long checklists.
- **Standard** (typical feature/bugfix): `## Mental Model & Change Map`, `## Verification & Edge Cases Checked`, and a conditional ```` ```mermaid ```` `Before` vs `After` diagram/table only when control-flow or multi-path semantics change.
- **Deep** (> 10 files, > 400 lines, or touches sensitive paths like auth/security/billing/migrations/locks): adds `## Suggested Reading Order`, `Before` vs `After` flowchart, compatibility table, blast-radius verification checklist, and conditional `## Open Questions & Assumptions`.
