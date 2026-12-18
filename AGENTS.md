# Repository Guidelines for Coding Agents (`AGENTS.md`)

Read [ARCHITECTURE.md](./ARCHITECTURE.md) before making non-trivial architectural changes. This repository is a TypeScript monorepo (`packages/shared`, `packages/server`, `packages/web`) for **Review Hub**, a local-first AI PR Review Cockpit for GitHub.

---

## 1. Mandatory Git Worktree & PR Workflow

**Never edit code directly inside the main repository checkout, and never commit or push directly to `main`.** Every feature, bugfix, refactor, or documentation change MUST happen on an isolated branch in a git worktree and land via a GitHub Pull Request:

1. Create a dedicated branch & worktree from `origin/main` under `.worktrees/`:
   ```bash
   git fetch origin main
   git worktree add -b <type>/<short-name> .worktrees/<short-name> origin/main
   ```
   Use descriptive branch names such as `feat/multi-repo-inbox`, `fix/delta-fallback`, or `docs/agents-md`.
2. Perform all file edits, builds, tests, and commits inside `.worktrees/<short-name>`. Keep the main checkout clean.
3. **PR-Only Delivery**: When ready to publish (and only after user confirmation to push), push the feature/fix/docs branch and open a Pull Request against `main`:
   ```bash
   git -C .worktrees/<short-name> push -u origin <type>/<short-name>
   gh pr create --base main --head <type>/<short-name>
   ```
   **Never run `git push origin main`** or force-push to `main`.
4. After the PR is merged into `main`, remove the worktree and delete the merged local branch:
   ```bash
   git worktree remove .worktrees/<short-name>
   git branch -d <type>/<short-name>
   ```
5. Never push, force-push, rewrite git history, or run destructive git commands unless explicitly requested by the user.

---

## 2. Architecture & Product Guardrails

- **Monorepo Boundaries**:
  - `packages/shared`: Zod schemas and TypeScript contracts (`PullRequest`, `ReviewSession`, `ReviewActionPlan`, `DraftComment`, `StreamEvent`, `CrossCheckResult`, `HarnessPrecisionStats`). Build shared types before typechecking downstream workspaces.
  - `packages/server`: Localhost HTTP/SSE API (`server.ts`), CLI (`cli.ts`), SQLite store (`store/db.ts` via Node 22 built-in `node:sqlite`), GitHub provider (`forge/github.ts` + `forge/diff-parser.ts`), harness drivers (`harness/acp.ts`, `claude.ts`, `codex.ts`), detached worktree pool (`core/worktree.ts`), repo rules (`core/rules.ts`), structured action-plan parser (`core/action-plan.ts`), review runner (`core/review-runner.ts`), and delta verifier (`core/delta.ts`).
  - `packages/web`: React + Vite + Tailwind CSS cockpit UI (`App.tsx`, `lib/api.ts`, and `components/`).
- **Private by Default (Zero GitHub Spam)**: AI reviews, draft comments, action plans, and follow-up Q&A stay strictly in local SQLite (`~/.review-hub/`). Never write to GitHub unless triggered via explicit user-confirmed `pending-review` or `publish-review` flows.
- **Read-Only Agent Execution**: Coding agent harnesses (`acp`, `claude`, `codex`) always run in detached worktrees (`~/.review-hub/worktrees/`) with read-only permissions enabled and file writes / destructive shell calls rejected by default.
- **Zero External Telemetry**: Precision telemetry (`kept_verbatim`, `edited`, `dropped` in `precision_events`) is 100% local SQLite only. Never transmit analytics or telemetry off-machine.
- **Localhost Security & Injection Hygiene**:
  - Bind HTTP server strictly to `127.0.0.1` (default CLI server port: `4317`, tests use ephemeral `0`).
  - Protect all `/api/*` and `/api/events` routes with per-session Bearer tokens plus `Origin` and `Sec-Fetch-Site` checks.
  - Validate user/PR inputs (`owner`/`repo` slugs, positive PR numbers, `/^[0-9a-fA-F]{7,64}$/` hex SHAs) at API & CLI boundaries (`400` / exit `1`).
  - Never interpolate untrusted PR titles, branches, paths, or SHAs into shell commands; always use `execFile` / `spawn` with argument arrays (`shell: false`).

---

## 3. Development & Verification Commands

- **Runtime**: Node.js `>= 22.0.0` (`node:sqlite` built-in, no native C++ build steps).
- **Worktree Dependencies**: A fresh worktree does not include `node_modules/`. Run `npm ci` inside the worktree before running build/typecheck/test scripts there if `node_modules/` is absent.
- **Build & Typecheck** (run from worktree root after changes):
  ```bash
  npm run build && npm run typecheck
  ```
- **Test Suite** (Vitest across `packages/*/src/**/*.test.ts`):
  ```bash
  npm test
  ```
  Note: `packages/server/src/server.test.ts` starts an HTTP/SSE server bound to `127.0.0.1` and connects over loopback TCP; sandboxed environments that block loopback `connect()` will need unsandboxed execution for that integration suite.
- **CLI Smoke Test**:
  ```bash
  node packages/server/dist/cli.js --help
  HOME=/tmp/rh-smoke node packages/server/dist/cli.js stats
  ```

---

## 4. Contract & Documentation Hygiene

- Keep `ForgeProvider` (`forge/provider.ts`) and `HarnessDriver` (`harness/driver.ts`) interfaces clean—avoid leaking GitHub-specific quirks into `core/` or harness drivers.
- Keep `packages/server/src/server.ts` HTTP/SSE payloads strictly aligned with `packages/web/src/lib/api.ts` and covered by `packages/server/src/server.test.ts`.
- Keep [ARCHITECTURE.md](./ARCHITECTURE.md) updated whenever modules, API routes, security guardrails, or CLI flags/ports change.
