# Review Hub Architecture Guide

**Review Hub** is a local-first, harness-agnostic AI Pull Request Review Cockpit for GitHub. It pairs a high-density React web UI with a localhost Node.js daemon that reuses your existing local GitHub CLI (`gh`) authentication and local coding agents (`agy acp`, `claude`, `codex`, or any custom ACP JSON-RPC CLI).

---

## 1. Core Product Philosophy

1. **Private by Default (Zero Bot Spam)**
   - AI walkthroughs, inline draft comments, action plans, and follow-up Q&A stay strictly on your machine in local SQLite storage.
   - Nothing is written to GitHub until you explicitly inspect, toggle, edit, and confirm **Save GitHub Pending Review** or **Publish Review / Approve**.
2. **Bring Your Own Harness (BYO-Agent)**
   - Zero extra API key markups or SaaS accounts. Review Hub auto-detects installed agent CLIs (`agy`, `claude`, `codex`, plus user-defined ACP commands) and dispatches reviews concurrently or interactively.
3. **High-Density Cockpit**
   - Built to replace slow multi-page GitHub PR tabs with a 2-column, 3-tab workspace (`Report`, `Files`, and a contextual `Conversation` tab shown only when a PR has conversation messages or an active chat) with inline editable draft strips, a single persistent bottom AI composer bar (opens the `Conversation` tab on send, works anytime with or without a prior full review), dual-harness Cross-Check, Delta Verify Fixes, and keyboard shortcuts (`j`/`k` aligned with visible filtered/expanded groups, `r` to run review, `1`/`2`/`3`, `c`, `s`, `d`, `?`, `Esc`, with modal guard and post-publish auto-advance to the next `Needs Review` PR).

---

## 2. Monorepo Structure

```text
packages/
├── cli/
│   ├── package.json            # Publishable `@review-hub/cli` (`npx @review-hub/cli`)
│   └── build.mjs               # Bundles server CLI via esbuild + copies `web-dist`, README, LICENSE
├── shared/src/
│   ├── index.ts                # Re-exports types, demo fixtures, report utils & HTML report renderer
│   ├── types.ts                # Zod schemas & TS types (PRs, Diffs, Drafts incl. optional confidence, ActionPlan, DEFAULT_MIN_CONFIDENCE, StreamEvent, CrossCheck, PrecisionStats)
│   ├── report-utils.ts         # Walkthrough header deduplication, follow-up appending, & shared generated/lockfile path detector (`isGeneratedOrLockfilePath`)
│   ├── suggestion.ts           # Pure GitHub `suggestion` block parser, range formatter & code-fence downgrader
│   ├── html-report.ts          # Zero-dependency, offline, XSS-safe single-file interactive HTML report renderer
│   └── demo-fixtures.ts        # Shared multi-repo demo dataset & `#1/#2` quote-aware reply generator
├── server/src/
│   ├── cli.ts                  # CLI entrypoint (`serve [--demo]`, `local`, `doctor`, `inbox`, `pr`, `verify`, `stats`, `--version`)
│   ├── cli-utils.ts            # Cross-platform browser launcher (`open` on macOS, `xdg-open` on Linux)
│   ├── version.ts              # Package version reader
│   ├── config.ts               # `~/.review-hub/config.json` loader & defaults
│   ├── server.ts               # Localhost HTTP + SSE API + auth/origin middleware + static web bundle server
│   ├── routes/
│   │   ├── context.ts          # Shared RouteContext, HttpError, JSON helpers, tracked job runner
│   │   ├── health.ts           # `/api/health` (incl. `activeJobs`), `/api/jobs`, `/api/config/defaults`, `/api/stats/precision`, `/api/harnesses/:id/models`
│   │   ├── inbox.ts            # `/api/inbox`, watched-repos, resolve-pr, batch-review
│   │   ├── prs.ts              # `/api/prs/:owner/:repo/:number` (incl. `worktreePath`), `/checks/:checkId/log`, `/report.html` + capabilities/star/review/chat/crosscheck/verify-fixes/publish
│   │   ├── skills.ts           # `GET /api/skills` (optional PR/workspace repo scan), `PUT /api/skills` (default skill & `extraSkillDirs`)
│   │   ├── local.ts            # `/api/local/targets`, `/api/local/repos`, `/report.html`, local review/chat/crosscheck/verify-fixes
│   │   ├── sessions.ts         # `/api/sessions/:id/followup` (`409` if harness mismatched), `/cancel`, `/api/jobs/:id/cancel`
│   │   └── drafts.ts           # Draft comment CRUD (`/api/prs/.../drafts`, `/api/drafts/:id`)
│   ├── local/
│   │   └── git.ts              # LocalGitSource (`git worktree list`, `branch`/`uncommitted`/`staged` diff + untracked patches)
│   ├── demo/
│   │   └── demo-runtime.ts     # Offline DemoForgeProvider, DemoWorktreeManager, simulated HarnessRegistry, seeded temp SQLite
│   ├── forge/
│   │   ├── provider.ts         # ForgeProvider abstraction (allows future forges without touching core)
│   │   ├── github.ts           # `gh auth` + GitHub GraphQL/REST client + PENDING review handling
│   │   └── diff-parser.ts      # Unified diff parser + comment line/hunk validator
│   ├── harness/
│   │   ├── driver.ts           # Unified HarnessDriver interface & HarnessRegistry
│   │   ├── detect.ts           # Fallback path probing, warning-safe version parsing
│   │   ├── errors.ts           # Idle timeout config (`DEFAULT_HARNESS_IDLE_TIMEOUT_MS`), kill grace, & `QUOTA`/`TRANSIENT`/`PERMANENT` error classifier
│   │   ├── acp.ts              # Generic ACP JSON-RPC 2.0 over stdio (`agy`, `gemini`, `opencode`, `copilot`, `dsh` + custom)
│   │   ├── claude.ts           # Claude Code CLI driver (`--permission-mode plan`)
│   │   ├── codex.ts            # OpenAI Codex CLI driver (`--sandbox read-only` + auth check)
│   │   └── registry.ts         # Built-in, override (`harnessCommands` / `REVIEW_HUB_*_BIN`), & custom ACP registration
│   ├── core/
│   │   ├── worktree.ts         # Detached read-only git worktree pool (`~/.review-hub/worktrees`), bare repo cache, & HTTP 406 local `git diff` fallback (`getPrDiffFromWorktree`)
│   │   ├── rules.ts            # Smart repo + user-local review skill, scoped rule, & agent MD discovery (UTF-8 BOM stripping & isolated Tier-1 / `~/.review-hub/REVIEW.md` budget headroom)
│   │   ├── default-review-skill.ts # Built-in Karpathy/high-signal rubric, 3-tier PR profile classifier (`compact`/`standard`/`deep`), & override check (`~/.review-hub/REVIEW.md`)
│   │   ├── action-plan.ts      # Prompt diff prioritization (`prioritizeDiffForPrompt`), state-machine `json:review_action_plan` extractor, confidence normalization/gate (`>= minConfidence`), Before/After Mermaid prompt guidance
│   │   ├── prompt-security.ts  # `<untrusted_input>` boundary wrapping & Markdown fence escaping for external PR text
│   │   ├── crosscheck.ts       # Token-similarity clustering (`±3` lines + Jaccard/overlap) for multi-harness Cross-Check
│   │   ├── review-runner.ts    # PR review orchestration, follow-up Q&A (updates report walkthrough), & multi-harness Cross-Check
│   │   └── delta.ts            # `lastReviewedSha..headSha` incremental Verify Fixes & thread verification
│   └── store/
│       └── db.ts               # Zero-native-build SQLite persistence (`node:sqlite`)
└── web/src/
    ├── App.tsx                 # Slim cockpit layout shell (< 330 lines)
    ├── hooks/
    │   ├── useReviewHub.ts     # Centralized cockpit state, SSE stream handler, keyboard shortcuts, & actions
    │   └── useInboxTriage.ts   # Global inbox perspective, search, status/size/repo filtering, grouping, & ref submission
    ├── lib/
    │   ├── api.ts              # Authenticated HTTP + SSE client (auto-delegates to `demo-api.ts` in demo mode)
    │   ├── demo-api.ts         # Stateful in-memory API + SSE bus for GitHub Pages interactive demo
    │   ├── conversation.ts     # Conversation turn grouping, numbering, & pending deduplication helper
    │   ├── diff.ts             # Unified/split intraline word-diff helpers & file tree builder
    │   ├── diff-quotes.ts      # `#1/#2` numbered diff quote helpers & prompt composer
    │   ├── empty-guard.ts      # Empty inbox state classifier & active filter guidance helper
    │   ├── fix-prompt.ts       # High-signal Markdown Fix Prompt generator (incl. optional unresolved GitHub review threads for `My PRs`)
    │   ├── format-meta.ts      # T-shirt size tiers, relative timestamps, & stacked-base detection
    │   ├── inbox-view.ts       # Structured search query parser (`author:`, `ai:`, `size:`, `is:`), stack map, filter/sort/group
    │   ├── job-state.ts        # Per-`prId` concurrent job state, active-job hydration, & `batch_progress` reducers
    │   ├── markdown.ts         # Safe Markdown renderer helpers (XSS-guarded URLs)
    │   ├── mermaid-style.ts    # Theme-aware Mermaid config & Before/After side-by-side subgraph styling
    │   ├── publish-guardrails.ts # APPROVE empty-body default & CJK language check helpers
    │   ├── confidence.ts       # Confidence badge color mapping (`>=90`, `80–89`, `<80`)
    │   ├── export-html.ts      # Web HTML report exporter (pre-renders Mermaid SVGs, opens tab / downloads `.html`)
    │   ├── report.ts           # Re-exports shared walkthrough header normalization
    │   ├── review-skill.ts     # Pure helpers for review skill selection, encoding, and labels
    │   ├── seo.ts              # Build-time SEO/GEO metadata, JSON-LD, sitemap, robots, llms.txt & manifest generators
    │   ├── syntax.ts           # Zero-dependency line tokenizer & word-diff/syntax merger
    │   └── tool-trace.ts       # Collapsible 1-line tool/permission trace formatter
    └── components/
        ├── ReviewInbox.tsx     # Pure collapsible PR & Local workspace queue sidebar (incl. truncation banner, Load more & per-repo skill picker triggers)
        ├── inbox/              # Slim single-line `InboxTriageBar` (toggleable turn-taking pills `Needs Review`/`Waiting`/`Approved`/`★`, `/` structured search, lightweight `Group by` & `Sort by` triggers with merged `Size ↑/↓`, pure `Filter` popover with secondary-filter chips, batch review preview confirmation, refresh), `EmptyResultGuard`, `InboxLocalCard`, `InboxPrCard` (size, age, stack badge, `Approved` & `AI:` badges), `RepoSkillPopover` (minimal per-repo review skill selector)
        ├── SourcesMenu.tsx     # Unified Global Bar `+` popover for opening PRs and managing watched repos & pinned local workspaces
        ├── TargetDetailHeader.tsx # Calm 2-row PR/Local triage header (size, `Conflict` & clickable failed CI checks, metadata strip, session copy, Star)
        ├── HarnessToolbar.tsx  # Report/Files/Conversation tabs, `Files`-scoped `Focus Diff` toggle, HTML export menu, Copy report, Local context pill, single Engine/Model/Review Skill/Pre-Review Focus/Compare popover, Run Review / Verify Fixes
        ├── ModelSelector.tsx   # Lazy-loaded native model select with L2 Custom model fallback
        ├── ReviewSkillSelector.tsx # Single Run Config per-PR review skill selector (Auto summary, folded other skills, Reset to repo/global default, custom path & built-in rubric toggle)
        ├── ReviewSkillsModal.tsx   # Global Review Skills settings modal (global default cards, per-repo overrides, extraSkillDirs, discovered local skills)
        ├── ReviewReportView.tsx# Persistent failure recovery banner (`Retry` / `Switch Engine`), verdict/risk/Delta cards, Cross-Check consensus, merged context/tool-trace inline strip, Action Plan w/ severity-first sorting & filters
        ├── ConversationTurnRail.tsx # Floating right-edge conversation turn progress tick rail (`N/M`) with hover mini-TOC popover
        ├── RichMarkdown.tsx    # Safe Markdown + themed Mermaid diagram cards (Before/After side-by-side palette) with Expand zoom/pan lightbox, Source & Copy toolbar
        ├── SplitView.tsx       # Diff viewport container
        ├── DiffViewer.tsx      # Unified & Split diff orchestrator (persisted view mode via `rh-diff-view-mode`), `#1/#2` line quoting & out-of-hunk snap
        ├── diff/               # `DiffToolbar`, `DiffHunkTable` (Unified/Split intraline word-diff, lightweight syntax highlighting, hover dual-icon `Ask AI` quote + private draft comment), `DiffThreadBox`, `InlineDraftComposer`
        ├── InlineDraftStrip.tsx# Live checkbox toggle, inline edit (`+ Suggestion`), collapsible multi-agent original compare/switch (`harnessMessages`), `Quote`, `nit:` toggle, delete
        ├── DraftBodyView.tsx   # Visual GitHub-style red/green preview for ```suggestion``` blocks with copy & degrade warning
        ├── ConversationView.tsx# Full-height contextual PR conversation tab grouped by Turn, `ConversationTurnRail`, Compact Split resume copy, & harness lock
        ├── ChatPane.tsx        # Single persistent bottom AI composer bar with thread-locked harness badge & `#1/#2` Quote Tray
        ├── PrivateStickyBar.tsx# Capability-driven bar (`Copy Fix Prompt` + optional unresolved GH threads toggle for self-review PRs, Pending/Publish for PRs)
        ├── PublishModal.tsx    # Confirm Pending or Publish/Approve + AI-suggested thread resolution
        ├── PrecisionStatsPanel.tsx # 100% local per-harness acceptance telemetry modal
        ├── ShortcutsModal.tsx  # Keyboard shortcuts overlay (incl. `/` to focus inbox search)
        └── SettingsMenu.tsx    # Theme (`Light`/`Dark`/`System`), health, detected harnesses, attention dot when auth/engines need action, shortcuts, stats
```

---

## 3. System Architecture & Data Flow

```mermaid
flowchart LR
    User["Human Reviewer (Browser / CLI)"] --> Web["packages/web (React + Vite)"]
    User --> CLI["packages/server/cli.ts"]
    Web <-->|"127.0.0.1 HTTP + Bearer + SSE"| Server["ReviewHubServer (server.ts)"]
    CLI --> Runner["ReviewRunner / DeltaVerifier"]
    Server --> Runner
    Server --> Store["SQLite (node:sqlite)"]
    Server --> GitHub["GitHubProvider (gh / REST / GraphQL)"]
    Runner --> Store
    Runner --> GitHub
    Runner --> Worktrees["Detached Worktree Pool"]
    Runner --> Harnesses["HarnessRegistry (acp / claude / codex)"]
    Harnesses -->|"Read-only cwd = worktree"| Worktrees
```

### End-to-End Review Lifecycle
1. **Inbox Triage (`GET /api/inbox`, `POST /api/inbox/watched-repos`, `POST /api/inbox/resolve-pr`)**: Calls `GitHubForgeProvider.listReviewRequestsPage()` using cursor-paginated GraphQL queries (also paginating PR detail reviews, status checks, and review threads/comments), fair two-tier merging in `all` scope (reserving Tier-1 `review-requested:@me` + `author:@me` PRs before round-robin interleaving across `my_repos`/watched repos so high-volume repos cannot starve direct review requests) and `requested` (`To Review`) scope (reserving Tier-1 `review-requested:@me` before round-robin interleaving external PRs in personal repositories via `user:@me -author:@me`, excluding `watchedRepos`), and `my_repos` parity with `watchedRepos`. Merges local SQLite `pr_state` + batched active draft counts (`getActiveDraftCountsByPrIds`), returns `limit` (capped at `250`, backing the sidebar `Load more` button) and accurate `truncated` (`page.hasMore`, falling back to `enriched.length >= limit` for mocks without `listReviewRequestsPage`), and computes `hasNewCommits` when `lastReviewedSha !== headSha` (falling back to `hasExternalReviewDelta()` using `viewerReviewedSha` / `viewerReviewedAt` vs head commit timestamps when reviewed on GitHub Web). `POST /api/inbox/watched-repos` short-circuits already-watched slugs and verifies new repositories via `ForgeProvider.verifyRepository()` outside `withConfigMutationLock` before persisting `canonicalSlug` (returning `404` when missing or inaccessible). `POST /api/inbox/resolve-pr` hydrates the same `{ localState, activeDraftCount, hasNewCommits }` fields alongside `pr`. Returning focus to the browser tab triggers a silent background refresh (30s cooldown, disabled in demo mode) without flashing spinners. PR detail (`GET /api/prs/...`) also surfaces `mergeable === 'CONFLICTING'` and expandable failed CI checks with progressive L1/L2 inspection: L1 piggybacks `title`, `summary`/`description`, and up to 5 `annotations` on the existing PR detail GraphQL query (zero extra API calls; Inbox search stays lightweight), while L2 lazily fetches a bounded ANSI-stripped failure log tail via `GET /api/prs/:owner/:repo/:number/checks/:checkId/log` (following pre-signed redirects without leaking the GitHub Bearer token) with one-click `Diagnose` handoff into AI Chat.
   - **Concurrent Jobs & Recovery (`GET /api/jobs`, `health.activeJobs`)**: Active jobs (`review`, `verify`, `chat`, `crosscheck`, `batch`) are exposed by the server with `kind`, `harnessId`, optional `model`, and `startedAt`. Startup calls `recoverStaleRunningSessions()` after port bind succeeds (so an `EADDRINUSE` second process cannot fail a live server's active sessions). `POST /api/inbox/batch-review` emits `batch_progress` with `status: 'skipped'` when a PR already has an active job. The frontend tracks running/streaming/crosscheck/chat/failure state per `prId` (`job-state.ts`), displays the active engine/model while running and on completed reports (`ReviewSession.model`), treats toolbar engine/model switching as ephemeral to the current session while providing an explicit **"Set as default"** action in the Engine/Model popover to persist `defaultHarness` / `defaultModels` to `~/.review-hub/config.json` via `PATCH /api/config/defaults`, consumes live `batch_progress` events, hydrates active jobs on reload, and shows `Running`/`Failed` indicators on inbox cards without dropping state when switching PRs.
2. **Worktree Isolation (`WorktreeManager`)**:
   - Resolves local git clones via `resolveLocalRepoPathForPr()` — checking explicit `linkedRepos` first, then automatically matching configured `localRepos` by inspecting each repo's `origin` GitHub remote (`parseGitHubRemoteSlug`, cached per path) to reuse local git objects without cold-cloning a bare repo — or falls back to a bare clone cache under `~/.review-hub/repos/`.
   - Checks out the exact PR `headSha` into a detached worktree at `~/.review-hub/worktrees/<owner>-<repo>/pr-<number>`. Never mutates your active working copy.
   - **Oversized PR Diff Fallback (`406`)**: When GitHub's REST diff API rejects oversized PRs with HTTP `406` / `too_large` (`isGitHubDiffTooLargeError`), PR routes (`/api/prs/:owner/:repo/:number`, `/report.html`, `/pending-review`, `/publish-review`), `ReviewRunner.preparePrContext`, and `DeltaVerifier.verifyFixes` automatically fall back to `WorktreeManager.getPrDiffFromWorktree()` (`git diff --no-color --unified=3 <baseSha>...<headSha>`, with two-dot fallback for unrelated histories), while keeping prompt diffs high-signal via `prioritizeDiffForPrompt()` (normal source/docs first, generated/lockfile sections moved to the end before the 60k char cap) and the web cockpit responsive via `?pr=` URL deep-linking, default auto-collapse of generated/lockfile diffs, and a searchable file jump menu filter.
3. **Linked Issues & Smart Context Discovery (`github.ts`, `rules.ts`)**:
   - `GitHubForgeProvider.getPullRequest()` fetches `closingIssuesReferences` and performs best-effort GraphQL resolution for non-closing issue references in the PR title/body, injecting linked issue descriptions and recent comments into initial review, ad-hoc chat, and Delta Verify prompts.
   - `discoverRepoRules()` runs a multi-tier discovery pipeline across the checked-out PR worktree (configured `rubricGlobs`, root & nested agent MDs such as `AGENTS.md`/`AGENTS.override.md`/`CLAUDE.md`/`GEMINI.md`/`.github/copilot-instructions.md`, frontmatter glob-scoped rules under `.cursor/rules`, `.claude/rules`, `.github/instructions`, etc., and review-relevant repo skills/commands) plus user-local review context (`~/.review-hub/REVIEW.md|AGENTS.md|rules|skills`, configured `extraSkillDirs`, ecosystem review skills/commands/rules under `~/.agents`, `~/.claude`, `~/.codex`, `~/.gemini/antigravity`, etc., and capped global agent MDs), with UTF-8 BOM stripping before frontmatter parsing, isolated budget caps (combining Tier-1 root docs under 50% of total budget and reserving dedicated headroom for `~/.review-hub/REVIEW.md` so large root docs never evict nested/scoped rules or user rubric overrides), realpath/content-hash deduplication, and symlink-escape protection. In `chat` and `delta` flows, a genuinely missing `defaultReviewSkill` falls back to `{ mode: 'auto' }` and emits a `session_warning` SSE event (surfaced as an ephemeral toast), while path-traversal, disallowed-extension, or symlink-escape errors still fail fast. Loaded sources are persisted on each `ReviewSession.contextSources`.
4. **Read-Only Agent Execution (`HarnessDriver`)**:
   - Spawns the chosen harness (`acp`, `claude`, `codex`, or custom ACP command) inside the detached worktree.
   - Streams `text_delta`, `tool_call`, `permission_request`, `session_id`, `session_warning`, `done`, and `error` events over SSE (`/api/events`).
   - Persists compact `toolTrace` entries alongside the session for collapsible post-review inspection.
5. **Structured Output Parsing & Confidence Gate (`action-plan.ts`, `default-review-skill.ts`)**:
   - Every initial review injects the built-in Karpathy-inspired high-signal rubric (`DEFAULT_REVIEW_RUBRIC_PROMPT`, automatically deferred when `~/.review-hub/REVIEW.md` is present or when an explicit `reviewSkill` is selected without `includeBuiltinRubric`), automatically adapts walkthrough depth via `classifyReviewProfile()` (`compact` for small/docs-only diffs, `standard` for typical PRs, `deep` with `Suggested Reading Order` for large or sensitive-path PRs), and ends with a fenced ```` ```json:review_action_plan ```` block containing `verdict`, `risk`, `summary`, `draft_comments` (with optional integer `confidence` `0–100`), and optional `resolve_thread_ids`. Initial review and Cross-Check endpoints (`/review`, `/crosscheck`) also accept an optional `focus` string (≤ 2000 chars) injected as trusted `## Reviewer Focus Instructions` and an optional `reviewSkill` (`auto` | `builtin` | `{ mode: 'skill', source: 'local' | 'repo', path, includeBuiltinRubric? }`), backed by `defaultReviewSkill` and per-repo `repoReviewSkills` (`owner/repo` or `local:<workspaceId>`, updated via `PUT /api/skills` with `repoReviewSkill: { repoKey, skill | null }`) in `~/.review-hub/config.json`, resolved with precedence `request.reviewSkill > repoReviewSkills[repo] > defaultReviewSkill > auto`.
   - `parseReviewActionPlan()` normalizes confidence values (`0–1` decimals or numeric strings), filters out findings explicitly scored below `minConfidence` (default `DEFAULT_MIN_CONFIDENCE = 80`, configurable in `~/.review-hub/config.json`), and preserves comments that omit `confidence`. Completed sessions persist diagnostic metadata (`warnings`, `filteredLowConfidenceCount`, and delta `fallbackToFullDiff`) on `ReviewSession` in SQLite so they survive reloads and surface calmly in the report view.
   - Follow-up and direct PR chat (`POST /api/prs/:owner/:repo/:number/chat`, `mode: 'chat'`, resuming via `POST /api/sessions/:id/followup`) ask the agent to emit `json:review_action_plan` **only** when findings, verdict, or risk actually change; plain-prose answers preserve the existing action plan, drafts, and `lastReviewedSha` / PR state.
   - Uses a string/escape-aware character state machine rather than a naive regex so embedded triple-backtick code fences inside a comment's JSON string never terminate extraction early.
   - Reconciles `draft_comments` against existing active drafts in two passes — exact `(file, line, side)` matching followed by ±5-line token-similarity fuzzy matching on rebase/re-review — shifting matched `line` coordinates while preserving manual edits and keeping disabled drafts off without creating duplicates.
6. **Self-Contained Interactive HTML Reports (`shared/src/html-report.ts`, `web/src/lib/export-html.ts`)**:
   - Generates 100% offline, zero-telemetry, XSS-safe single-file HTML reports featuring theme toggle, print/PDF styles, adaptive layout (clean single-column brief for compact PRs; 2-column TOC + snapshot metrics for larger PRs), inline diff snippets, progressive severity/confidence/status filter chips (shown when `>= 4` findings), and Mermaid diagram cards (pre-rendered SVG with zoom/pan modal & source toggle from the Web UI; styled source fallback cards from CLI/API).
   - Available via the Web UI (`HTML ▾` menu on the Report tab), authenticated server endpoints (`GET /api/prs/:owner/:repo/:number/report.html` and `GET /api/local/targets/:workspaceId/report.html`, supporting `?download=1&theme=dark|light`), and CLI flags (`--html [path]`, `--html-out <path>`, `--open`).

---

## 4. Key Engineering Contracts & Guardrails

### Unified `HarnessDriver` & Read-Only Enforcement
All agent integrations implement `HarnessDriver` (`startSession` + optional `sendFollowUp`):
- **Discovery & Overrides (`detect.ts`, `registry.ts`)**: Built-in drivers (`agy`, `claude`, `codex`, `gemini`, `opencode`, `copilot`, `dsh`) probe `PATH` plus common OS install locations (such as ChatGPT Desktop's bundled `codex`, `~/.claude/local/claude`, `~/.opencode/bin/opencode`, `~/.local/share/gh/copilot/copilot` / `$XDG_DATA_HOME/gh/copilot/copilot` for `gh copilot`, `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` / `~/.dsh/bin/dsh` for DeepSeek Harness, and `~/.local/bin/*`), strip noisy warning lines from `--version` output, and accept explicit binary overrides via `harnessCommands` in `~/.review-hub/config.json` or `REVIEW_HUB_<ID>_BIN` (`AGY`, `CLAUDE`, `CODEX`, `GEMINI`, `OPENCODE`, `COPILOT`, `DSH`).
- **Model Discovery & Caching (`GET /api/harnesses/:id/models`)**: `HarnessDriver.listModels()` lazily discovers available models per engine when the user opens the Engine/Model popover (`agy models` for Antigravity, ACP `session/new` probe for GitHub Copilot CLI filtering out `copilotEnablement: "required" | "disabled"` and for DeepSeek Harness `dsh` parsing `configOptions` including grouped `SessionConfigSelectGroup` options, closing the probe via `session/close`, best-effort `~/.codex/models_cache.json` read for Codex, standard aliases + `~/.claude/settings.json` / `ANTHROPIC_MODEL` for Claude, and empty list by default for other ACP harnesses — zero hardcoded versioned fallbacks). `HarnessRegistry` caches non-empty results in memory (5-minute TTL, `?refresh=1` to bypass) and deduplicates concurrent fetches without caching failures.
- **`acp` (`acp.ts`)**: JSON-RPC 2.0 over stdio (`initialize`, `session/new`, `session/load`, `session/prompt`, `session/request_permission`). Built-in presets include Antigravity (`agy acp`), Gemini CLI (`gemini --acp`), OpenCode (`opencode acp`), GitHub Copilot CLI (`copilot --acp --disable-client-telemetry --deny-tool write`), and DeepSeek Harness (`dsh --profile acp`, enforcing `DSH_PERMISSION_MODE=read-only` and `DSH_TELEMETRY_MODE=DISABLED`), and custom ACP commands can be added via `~/.review-hub/config.json`. File-write and destructive shell permission requests are automatically rejected by default. The `copilot` preset checks auth via `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN` / `COPILOT_PROVIDER_BASE_URL` or `copilot sessions list --remote --json --limit 1` (fail-open offline) so unauthenticated installs surface in `review-hub doctor` and `SettingsMenu`.
- **`claude` (`claude.ts`)**: Invokes Claude Code CLI with `--include-partial-messages --permission-mode dontAsk --tools Read,Glob,Grep --allowedTools Read,Glob,Grep`, strips `CLAUDECODE` from child `env` for nested sessions, guards `proc.stdin` against `EPIPE`, and checks `ANTHROPIC_API_KEY` or `claude auth status` during detection so unauthenticated installs surface clearly in `review-hub doctor` and `SettingsMenu`.
- **`codex` (`codex.ts`)**: Invokes Codex CLI with `--sandbox read-only` (and `exec --sandbox read-only resume` for follow-ups), and checks `OPENAI_API_KEY` or `codex login status` during detection so unauthenticated installs surface clearly in `review-hub doctor` and `SettingsMenu`.
- **Idle Timeout & Error Classification (`errors.ts`)**: Subprocess drivers (`claude`, `codex`, `acp`) enforce a resettable idle timeout (`DEFAULT_HARNESS_IDLE_TIMEOUT_MS = 180_000`, overrideable via `REVIEW_HUB_IDLE_TIMEOUT_MS`) with `SIGTERM` → `SIGKILL` grace fallback (`HARNESS_KILL_GRACE_MS = 3_000`). Failures are classified as `QUOTA`, `TRANSIENT`, or `PERMANENT` and persisted on `review_sessions.error_message` and `review_sessions.error_kind`, driving the persistent Report failure recovery banner with one-click `Retry` and `Switch Engine`.

### Harness Protocol Comparison & Real-World Gotchas

| Driver | Transport & Flags | Session Resume | Read-Only Enforcement | Notable Gotchas Discovered in Practice |
| :--- | :--- | :--- | :--- | :--- |
| **`claude`** | `-p --output-format stream-json --verbose --include-partial-messages --permission-mode dontAsk --tools Read,Glob,Grep --allowedTools Read,Glob,Grep` (prompt on `stdin`) | `--resume <session_id>` | `dontAsk` mode + explicit `--tools` / `--allowedTools` (`Read,Glob,Grep`) | Streams both `stream_event` deltas (enabled via `--include-partial-messages`) and per-turn `assistant` blocks; driver keeps `sawStreamEventText` sticky across cumulative `assistant` frames, deduplicates `tool_use` by `block.id`, and ignores synthetic `is_api_error_message` frames. Strips `CLAUDECODE` from child `env` and checks `claude auth status` JSON (exits `1` when logged out) in `detect()`. |
| **`codex`** | `exec --json --sandbox read-only --skip-git-repo-check -` (prompt on `stdin`) | `exec --sandbox read-only resume --json --skip-git-repo-check <thread_id> -` | OS-level `--sandbox read-only` | `--sandbox read-only` **must** precede the `resume` subcommand or CLI rejects flags. Desktop-bundled installs live under `/Applications/ChatGPT.app/.../codex`, and auth checks must parse `codex login status` in addition to `OPENAI_API_KEY`. |
| **`agy` / ACP** | JSON-RPC 2.0 NDJSON over stdio (`initialize`, `session/new`, `session/prompt`) | `session/resume` or `session/load` per `agentCapabilities` | `clientCapabilities` disables `fs`/`terminal`; `session/request_permission` denies non-read kinds (except `execute` with `_meta["github.com/copilot"].readOnly === true`); `dsh` forces `DSH_PERMISSION_MODE=read-only` & `DSH_TELEMETRY_MODE=DISABLED` | History replay emits old `session/update` chunks during `session/load` — guarded with `suppressHistoryReplay`. Permission checks inspect structured tool `name` before display `title` so filenames like `create_user.ts` do not trigger false-positive write denials, and correlate minimal `{ toolCall: { toolCallId } }` permission payloads with prior `session/update` metadata (remaining fail-closed when unknown). Model discovery parses both `models.availableModels` and flat/grouped `configOptions` (`SessionConfigSelectGroup`), and model selection tries `session/set_model` and falls back to `session/set_config_option` (`configId: 'model'`). Copilot CLI stays in default `agent` mode (`clientCapabilities._meta["github.com/copilot"].interactive: true`) rather than `plan` mode, which writes `plan.md` artifacts instead of reviewing directly. |

### Multi-Harness Cross-Check
`ReviewRunner.crossCheckPullRequest` launches 2+ harnesses concurrently on the same isolated worktree:
- Matches findings across harnesses by file, side, overlapping line window (`±3` lines), and token similarity (`core/crosscheck.ts`: Jaccard/overlap with stopword filtering, choosing the highest-scoring cluster) to surface high-confidence **Consensus Findings** alongside attributed **Single-Harness Findings**.
- Persists each engine's original wording in `draft_comments.harness_messages_json` so `InlineDraftStrip` lets reviewers expand and switch between agent originals even after reload, and persists the aggregated `CrossCheckResult` on `pr_state.cross_check_json` (`localState.crossCheckResult`, cleared when a subsequent single-harness full review completes) so consensus findings survive reloads.
- Aggregates overall severity (`Needs Work` > `LGTM with Nits` > `LGTM`; `High` > `Medium` > `Low`) while preserving per-harness draft tags and independent sessions.

### Delta Verify Fixes (`core/delta.ts`)
- Stores `last_reviewed_sha` per PR in SQLite `pr_state`.
- When new commits land (`computeDeltaStatus` detects `lastReviewedSha !== headSha`), both the inbox (`Delta` pill) and toolbar/report UI expose **Verify Fixes** (or `review-hub verify` via CLI).
- `DeltaVerifier.verifyFixes` resolves per-repo `repoReviewSkills` / `defaultReviewSkill` with the same precedence and missing-skill fallback as `review-runner.ts`, fetches `getCommitRangeDiff(fromSha, headSha)` (falling back gracefully to full `getPullRequestDiff` if a rebase or force-push rewrote history and persisting `fallbackToFullDiff: true` on the delta `ReviewSession`), injects all unresolved GitHub review threads, and resumes the prior `externalSessionId` via `sendFollowUp` when supported (or starts a fresh session with delta context).
- Returns `resolve_thread_ids` verified fixed by the agent, pre-selecting matching threads with an **AI verified fixed** badge inside `PublishModal`.

### GitHub `PENDING` Review Quirk & Diff Line Validation
- GitHub permits at most one `PENDING` review per reviewer per PR, and direct REST mutations on individual pending comments are fragile.
- Review Hub keeps all rapid triage (inline editing, enable/disable toggles, `nit:` prefixing, follow-up refreshes) in local SQLite until publish time.
- **Partial publish (`keepUnpublishedDrafts`)**: `POST /api/prs/:owner/:repo/:number/publish-review` accepts an optional `keepUnpublishedDrafts: boolean` (default `false`; surfaced as a checkbox in `PublishModal` when unchecked AI drafts exist). When `true`, only the selected drafts are marked `published` while remaining unchecked drafts stay active in SQLite without recording `'dropped'` precision events; when omitted or `false`, unchecked drafts are dropped and counted toward local precision telemetry as before (`pending-review` never mutates draft publish/drop state).
- **Version-drift & overwrite protection**: Both `/pending-review` and `/publish-review` accept `expectedHeadSha` and return `409 HEAD_SHA_MISMATCH` if the PR head moved since loading. Existing viewer `PENDING` reviews are surfaced on PR detail (`viewerPendingReview`) and block silent deletion with `409 PENDING_REVIEW_EXISTS` (`PendingReviewExistsError`) until the user explicitly confirms replacement (`replaceExistingPending: true`) inside `PublishModal`. `ReviewReportView` also renders an amber outdated-review banner whenever displayed conclusions come from an earlier commit/snapshot.
- `WorktreeManager.gcWorktrees()` runs on server startup and periodically (default: 7-day max age / 30 max count / 6-hour interval), protecting any worktrees owned by active jobs.
- Prior to publishing, `diff-parser.ts` partitions draft `(file, line, startLine, side)` coordinates against the live PR diff hunks (`partitionThreadsAgainstDiff`), enforcing same-hunk contiguity for multi-line ranges, auto-downgrading ```` ```suggestion ```` blocks into plain language-tagged code fences on `LEFT` lines, invalid cross-hunk ranges, or out-of-hunk comments merged into the review summary body (`degradedCommentCount`), instead of publishing broken GitHub suggestions or failing the entire submission. `PublishModal` pre-checks placements with one-click snap (`±5` lines), shows `Suggestion` / `Suggestion → code block` badges, clears default AI summary prose on `APPROVE`, requires explicit confirmation when approving with enabled `blocking` drafts, and displays a dismissible CJK notice.

### Localhost Security & Injection Hygiene
- **Loopback Binding**: `ReviewHubServer` binds strictly to `127.0.0.1` on an ephemeral or configured local port (`0` in tests, `4317` default).
- **Authentication**: Every `/api/*` call (and SSE `/api/events` via header or `?token=` fallback) requires a cryptographically random per-session Bearer token generated at server startup.
- **Browser Origin Checks**: Rejects cross-origin API requests using strict `Origin` matching (against the server's own localhost origin) and `Sec-Fetch-Site` validation (`same-origin` / `same-site` / `none`).
- **No Shell Interpolation**: External tools (`git`, `gh`, harness CLIs) are invoked via `execFile` / `spawn` with argument arrays (`shell: false`), preventing command injection from untrusted PR titles, branch names, or file paths.
- **Prompt Injection Isolation (`core/prompt-security.ts`)**: External PR metadata (title, body, linked issues, review threads, and diffs) in initial review, ad-hoc chat, and Delta Verify prompts are sanitized (escaping 3+ backtick fences and closing `</untrusted_input>` tags) and wrapped in labeled `<untrusted_input source="...">` boundaries with an explicit data-only security policy.
- **Input & Link Validation**: Owner/repo/PR parameters reject path traversal or invalid characters (`400`), and frontend Markdown/link rendering sanitizes dangerous protocols.

### 100% Local Precision Telemetry
- **Zero External Telemetry**: All draft outcomes are stored exclusively in local SQLite (`precision_events`).
- Tracks `kept_verbatim`, `edited`, and `dropped` counts per `harnessId` when drafts are modified, disabled, deleted, or published, loaded on demand via `GET /api/stats/precision`, `review-hub stats`, and the in-app **Precision Stats** modal in `SettingsMenu`.

### Local Self-Review (`local/git.ts`, `routes/local.ts`)
- Treats local git repos and linked worktrees (`git worktree list --porcelain`) as peer review targets driven by `ReviewCapabilities` (`canPublishToForge`, `canResolveThreads`, `canRefreshDiff`, `canApprove`, `defaultPerspective`).
- Uses 3-tier progressive loading: **L1** (`GET /api/local/targets` runs concurrent lightweight `git status -z` + `git diff --numstat` + bounded mtime/commit `updatedAt` resolution without reading untracked file bodies or generating full patches, keeping `snapshotId: ''`, filtering out clean working trees with `changedFiles === 0` from the inbox list while keeping discovered workspace paths registered for direct inspection/refresh, and comparing `updatedAt > lastReviewedAt` for `hasNewChanges`), **L2** (`GET /api/local/targets/:workspaceId` computes the full unified diff, synthetic untracked patches, and deterministic `snapshotId`), and **L3** (`GET /api/local/targets/:workspaceId/refs` lazily lists base ref candidates when the Toolbar context popover opens).
- Defaults to `Branch` (`mergeBase...WORKTREE` combining commits + staged + unstaged + untracked files) on feature branches with commits ahead, or `Uncommitted` (`HEAD -> WORKTREE`) on the default branch (`staged` available via CLI `--staged`).
- Computes deterministic `snapshotId = sha256(mode + baseSha + headSha + rawDiff)` so existing SQLite `pr_state`, Cross-Check, `#1/#2` diff quotes, follow-up Q&A (`review_sessions.workspace_path`), Delta `Verify Fixes`, and precision stats all work identically without GitHub auth.
- Runs agents strictly read-only on the local workspace directory and replaces publish actions with **`Copy Fix Prompt`** (also shown on your own GitHub PRs, where self-`APPROVE` is disabled and unresolved GitHub review threads can be included via toggle).

---

## 5. CLI Reference

```bash
review-hub serve [--port 4317] [--no-open]   # Start localhost daemon + cockpit UI (auto-discovers git cwd)
review-hub local [path] [--branch|--uncommitted|--staged] [--base <ref>] [--cli] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]
review-hub doctor                            # Verify gh auth, node:sqlite, harnesses, and local review skills/agent MDs
review-hub inbox [--limit <n>]               # List open GitHub PR review requests in terminal
review-hub pr <url|owner/repo#num> [opts]    # Run single-PR review (--harness, --model, --html [path], --html-out <path>, --open)
review-hub verify <url|owner/repo#num>       # Run Delta Verify Fixes (--base <sha>, --harness, --model, --html [path], --html-out <path>, --open)
review-hub skill [--init] [--force]          # Print or initialize default ~/.review-hub/REVIEW.md rubric
review-hub stats                             # Print local per-harness acceptance precision table
review-hub --version | -v                    # Print CLI version
```
