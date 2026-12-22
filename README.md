<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>One central, local-first AI cockpit for all your GitHub PRs and local git self-reviews.</strong><br />
  Manage every PR across multiple repos, teams, and local worktrees in one inbox (<code>All</code> · <code>To Review</code> · <code>My PRs</code> · <code>My Repos</code>), and reuse your local Claude Code, OpenAI Codex, Antigravity, Gemini CLI, OpenCode, GitHub Copilot CLI, and DeepSeek CLIs — no SaaS accounts, no API markups, no bot spam, and every AI draft stays in local SQLite until you publish or copy a Fix Prompt.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@review-hub/cli"><img src="https://img.shields.io/npm/v/@review-hub/cli?logo=npm&logoColor=white&color=CB3837" alt="npm version" /></a>
  <a href="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml"><img src="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="Apache-2.0 License" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933?logo=nodedotjs&logoColor=white" alt="Node.js >= 22.0.0" />
  <img src="https://img.shields.io/badge/storage-100%25%20local%20SQLite-0969DA" alt="100% local SQLite" />
  <img src="https://img.shields.io/badge/harnesses-Claude%20%C2%B7%20Codex%20%C2%B7%20Agy%20%C2%B7%20Gemini%20%C2%B7%20OpenCode%20%C2%B7%20Copilot%20%C2%B7%20DeepSeek-1F6FEB" alt="Harnesses: Claude, Codex, Agy, Gemini, OpenCode, Copilot, DeepSeek" />
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Linux-lightgrey" alt="Platforms: macOS, Linux" />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg" alt="GitHub stars" /></a>
  <a href="./AGENTS.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://deanchen.me/review-hub/"><strong>▶ Try 10-Second Interactive Demo</strong></a> ·
  <a href="#why-review-hub">Why</a> ·
  <a href="#what-works-today">Harnesses</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#workflow">Workflow</a> ·
  <a href="#privacy--security">Security</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <img src="./docs/assets/demo.gif" width="840" alt="Animated walkthrough of Review Hub: central multi-repo PR inbox with local workspaces and the + Sources menu, two-column report with before/after flow diagram and confidence-scored Action Plan Checklist, progressive CI failure log inspection with Diagnose, syntax-highlighted diff with Suggested change blocks, agent wording comparison and #1/#2 quote cards, Conversation tab with Turn Rail, standalone offline HTML report export, and safe partial-publish confirmation modal" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" colspan="2" width="100%">
        <strong>One Central Hub for All Your PRs &amp; Local Branches</strong><br />
        <sub>Unified <code>All</code> / <code>To Review</code> / <code>My PRs</code> / <code>My Repos</code> inbox across watched repos &amp; local workspaces, per-repo review skills, structured <code>/</code> search, turn-taking triage pills, and batch review</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" colspan="2" width="100%">
        <img src="./docs/assets/central-inbox.png" width="840" alt="Review Hub central PR inbox showing streamlined scope tabs (All, To Review, My PRs, My Repos), single-line triage bar with turn-taking status pills and structured search, sidebar grouping a local git workspace alongside four GitHub repos with per-repo review skill badges, and the + Sources popover listing watched repos and local workspaces" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Two-Column Report, Flowchart &amp; Action Plan</strong><br />
        <sub>Widescreen walkthrough + before/after flow next to severity-sorted, confidence-scored drafts &amp; failed CI badge</sub>
      </td>
      <td align="center" width="50%">
        <strong>Rich Diff, Suggestions, Consensus &amp; <code>#1/#2</code> Quotes</strong><br />
        <sub>Syntax-highlighted diffs, visual red/green <code>Suggested change</code> blocks, agent comparison &amp; numbered quotes</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="Review Hub widescreen two-column report with multi-repo and local sidebar, 1 CI failed badge, linked issue #138, Cross-Check summary, walkthrough, before/after Mermaid flow diagram, and Action Plan Checklist with confidence badges (96%, 92%, 86%) and a Suggested change preview" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Syntax-highlighted diff showing an inline Consensus private draft (96%) with a visual red/green Suggested change block, expanded comparison of codex and agy original wordings, #1/#2 numbered quote cards, and a follow-up question typed into the bottom AI chat dock" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Standalone Offline HTML Report</strong><br />
        <sub>Zero-dependency shareable <code>.html</code> export (UI or <code>--html</code>) with dark mode, diff context &amp; suggestions</sub>
      </td>
      <td align="center" width="50%">
        <strong>Verify Fixes &amp; Safe Partial Publish</strong><br />
        <sub>Check head SHA, <code>Suggestion</code> badges, keep unchecked drafts locally &amp; inspect AI-verified resolved threads</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/html-report.png" width="420" alt="Standalone offline HTML review report exported from Review Hub with dark mode and PDF buttons, snapshot metrics (2 blocking, 1 nit, 91% avg confidence), executive summary, and confidence-scored findings with inline diff snippets and suggestion blocks" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="Minimalist Publish GitHub Review confirmation modal displaying target head SHA, enabled inline drafts with a Suggestion badge, the Keep unchecked AI draft(s) locally checkbox, and an AI-verified fixed thread" />
      </td>
    </tr>
  </tbody>
</table>

---

## Why Review Hub?

- **One central place for all your PRs** — Stop juggling browser tabs across repositories. Triage `All`, `To Review` (including external PRs on your personal repos), `My PRs`, `My Repos`, watched repos, and local git workspaces side-by-side from one unified `+` Sources menu. Filter with turn-taking pills (`Needs Review`, `Waiting`, `Approved`, `★`), `/` structured search (`#PR`, `author:`, `repo:`, `is:delta`, `-is:bot`), repo/status grouping, size/priority sorting, batch review, clickable **failed CI check logs with one-click AI `Diagnose`**, and `?pr=` deep links.
- **Private drafts, visual GitHub `Suggested change` blocks &amp; partial publish** — AI summaries, inline comments, and follow-up chats stay strictly in local SQLite until you publish. Preview red/green GitHub ```` ```suggestion ```` blocks inline, choose **Keep unchecked AI draft(s) locally** for partial publishes without marking deferred drafts as dropped, and rely on automatic code-block downgrade safety on `LEFT` or out-of-hunk lines.
- **Local self-review before you push** — Review your own local git branches, linked worktrees, and uncommitted or staged changes (`review-hub local`) with zero GitHub auth required. Run Cross-Check, quote lines, verify fixes as you iterate, and click **Copy Fix Prompt** (which can also bundle unresolved GitHub reviewer threads on **My PRs**) to hand curated fixes straight back to your coding agent.
- **Bring your own local CLIs &amp; models** — Runs directly on the local CLIs you already use (`claude`, `codex`, `agy`, `gemini`, `opencode`, `copilot`, `dsh`, or custom ACP agents) alongside your existing `gh` login. Switch engines/models per session or click **Set as default** in the lazy-loaded model picker — no third-party cloud accounts or extra API markups.
- **Customizable per-repo &amp; global review skills** — Ships with a built-in [default review skill](./docs/DEFAULT_REVIEW_SKILL.md), an `80%` confidence gate (`minConfidence`), and automatic `Compact` / `Standard` / `Deep` walkthrough depth based on PR size and risk. Pick per-repo review skills right from the sidebar, customize `~/.review-hub/REVIEW.md`, or reuse existing `.claude/skills/`, `.agents/skills/`, `.cursor/rules/`, and `extraSkillDirs`.
- **Isolated read-only worktrees &amp; oversized PR support** — Checks out each PR into a detached read-only worktree so your active branch stays untouched, with file writes and destructive commands blocked. Handles oversized PRs (`HTTP 406`) via local `git diff` fallback, prioritizes source files ahead of lockfiles/generated diffs in prompts, auto-collapses generated diffs, and provides a searchable file jump menu.
- **Multi-agent cross-check** — Run two or more engines on the same PR at once. Issues they agree on merge to the top as **Consensus** drafts while preserving each engine's original wording so you can compare and switch inline.
- **Incremental fix verification** — When an author pushes follow-up commits or force-pushes, Review Hub flags the update with a `Delta` badge, scopes verification to new commits and open discussions (falling back cleanly to the full diff after history rewrites), and pre-selects AI-verified resolved threads in the publish modal.
- **Shareable offline HTML reports** — Export any PR or local self-review as a single zero-dependency interactive `.html` file (from the toolbar **HTML** menu or CLI `--html`) with embedded Mermaid diagrams, inline diff context, dark mode, and print/PDF support — no running server required.

---

## How it works

Review Hub runs a lightweight Node.js daemon strictly on `127.0.0.1` paired with a fast React cockpit UI. For GitHub PRs, it fetches your multi-repo inbox, diff, CI checks, and threads through your local `gh` CLI and checks out the PR commit into an isolated read-only worktree. For **Local Self-Review** (`review-hub local` or auto-discovered git workspaces when starting `serve`), it reads your local branch, linked worktrees, or uncommitted diff directly with no `gh` login required. Your chosen coding agent CLI runs strictly read-only, streaming structured findings over SSE into local SQLite drafts — nothing touches GitHub until you click **Save Pending Review** or **Publish Review** (or **Copy Fix Prompt** for local/self-reviews).

---

## What Works Today

| Integration | How It Connects | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | Local CLI (`--permission-mode dontAsk`) | Full repo read-only allowlist (`Read,Glob,Grep`), follow-up Q&amp;A, Cross-Check, Delta Verify | **Ready** |
| **OpenAI Codex** (`codex`) | Local CLI (`--sandbox read-only`) | Full repo read-only inspection, follow-up Q&amp;A, Cross-Check, Delta Verify | **Ready** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0 over stdio | Interactive read-only tool trace, session resume, Cross-Check, Delta Verify | **Ready** |
| **Gemini CLI** (`gemini --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&amp;A | **Ready** |
| **OpenCode** (`opencode acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&amp;A | **Ready** |
| **GitHub Copilot CLI** (`copilot --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&amp;A | **Ready** |
| **DeepSeek Harness** (`dsh --profile acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&amp;A | **Ready** |
| **Custom ACP CLIs** | `customAcpHarnesses` in config | Plug in any ACP-compatible coding agent CLI | **Ready** |
| **GitHub** | Local `gh` CLI auth + REST/GraphQL | Multi-repo inbox (`All`/`To Review`/`My PRs`/`My Repos` + watched repos), CI failure logs, `suggestion` blocks, `PENDING` &amp; partial/published reviews, thread resolution | **Ready** |
| **Local Git &amp; Worktrees** (`review-hub local`) | Direct local git diff (`branch` / `uncommitted` / `staged`) | Zero-`gh` self-review, auto-discovered dirty worktrees, Cross-Check, Delta Verify, **Copy Fix Prompt** | **Ready** |
| **GitLab / Bitbucket** | `ForgeProvider` abstraction | Core engine is forge-agnostic via `forge/provider.ts` | **Coming Soon** — Contributors Welcome |

---

## Quick Start

**Prerequisites:** Node.js `>= 22.0.0` (uses built-in `node:sqlite`, zero native builds), `git`, at least one local agent CLI (`claude`, `codex`, `agy`, `gemini`, `opencode`, `copilot`, `dsh`, or custom ACP), and `gh` signed in via `gh auth login` (optional for Local Self-Review).

```bash
# Try immediately with simulated demo data (no gh login or agent CLI required)
npx @review-hub/cli serve --demo

# Self-review your current local branch or uncommitted changes (no gh login required)
npx @review-hub/cli local

# Check gh authentication, local review skills, and auto-detected agent harnesses
npx @review-hub/cli doctor

# Start the localhost cockpit on http://127.0.0.1:4317 (auto-opens browser on macOS and Linux)
npx @review-hub/cli
```

Or click **[▶ Try the 10-Second Interactive Demo (deanchen.me/review-hub/)](https://deanchen.me/review-hub/)** right in your browser (zero install).

<details>
<summary>Run from Source (git clone)</summary>

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub && npm ci && npm run build
node packages/server/dist/cli.js doctor
npm start
```

Optional: link `review-hub` globally so you can run it from any repository: `npm link -w @review-hub/server`.

</details>

<details>
<summary>CLI Reference, Keyboard Shortcuts, Configuration &amp; Dev Commands</summary>

### CLI Reference

| Command | Description |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | Start localhost daemon &amp; UI (default port: `4317`; auto-discovers the current git repo/worktrees when run inside a repository; auto-opens browser on macOS and Linux unless `--no-open`; `--demo` launches with simulated PRs &amp; streams) |
| `review-hub local [path] [--base <ref>] [--branch\|--uncommitted\|--staged] [--cli] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open] [--port <n>] [--no-open]` | Open Local Self-Review in the cockpit (or run headless in terminal with `--cli`) for a local repo/worktree — defaults to `Branch` on feature branches with commits ahead, or `Uncommitted` on the default branch |
| `review-hub doctor` | Check `gh` auth, detected coding agent harnesses, and local review skills/agent MDs |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | List GitHub PRs in the terminal |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | Run a single-PR AI review (optionally export a standalone offline HTML report) |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | Run incremental Delta Verify Fixes (optionally export a standalone offline HTML report) |
| `review-hub skill [--init] [--force]` | Print the built-in default review skill, or write/overwrite `~/.review-hub/REVIEW.md` |
| `review-hub stats` | Print local per-harness precision stats |
| `review-hub --version` / `-v` | Print CLI version |

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `j` / `k` | Next / Previous PR in visible inbox groups |
| `/` | Focus Inbox Search (`#PR`, `author:`, `repo:`, `is:delta`, `-is:bot`) |
| `r` | Run AI review on current PR |
| `1` / `2` / `3` | Switch tabs (**Report** / **Files** / **Conversation**) |
| `c` | Focus the bottom AI chat bar |
| `s` | Star / Deep Dive current PR |
| `d` | Toggle Diff Focus Mode |
| `Cmd / Ctrl + Enter` | Save draft edit or send chat message |
| `?` | Show keyboard shortcuts help |
| `Esc` | Close active modal or chat panel |

### Configuration (`~/.review-hub/config.json`)

State, bare repo caches, detached worktrees, SQLite storage, and config live under `~/.review-hub/` by default (override with `REVIEW_HUB_HOME`). To customize the built-in [default review skill](./docs/DEFAULT_REVIEW_SKILL.md) globally, run `review-hub skill --init` to create `~/.review-hub/REVIEW.md`. You can also override agent paths with `harnessCommands` (`REVIEW_HUB_<ID>_BIN`) or adjust idle timeouts via `REVIEW_HUB_IDLE_TIMEOUT_MS`.

```json
{
  "defaultHarness": "claude",
  "defaultModels": {
    "claude": "sonnet"
  },
  "linkedRepos": {
    "owner/repo": "/path/to/local/clone"
  },
  "watchedRepos": [
    "owner/repo"
  ],
  "localRepos": [
    "/path/to/local/repo"
  ],
  "rubricGlobs": [
    "AGENTS.md",
    "CLAUDE.md",
    ".github/review*.md"
  ],
  "defaultReviewSkill": {
    "mode": "auto"
  },
  "repoReviewSkills": {
    "owner/repo": {
      "mode": "skill",
      "source": "repo",
      "path": ".claude/skills/review/SKILL.md"
    }
  },
  "extraSkillDirs": [
    "~/team-review-skills"
  ],
  "minConfidence": 80,
  "customAcpHarnesses": [
    {
      "id": "my-agent",
      "label": "My Custom ACP Agent",
      "command": "my-agent-cli",
      "args": ["acp"]
    }
  ]
}
```

### Development Commands

```bash
npm run build       # Build shared, server, web, and cli workspaces
npm run typecheck   # Build shared types and typecheck server + web
npm test            # Run Vitest test suite once
npm run test:watch  # Run Vitest in watch mode
```

</details>

---

## Workflow

1. **Triage all PRs from one inbox** — Switch between `All`, `To Review`, `My PRs`, and `My Repos`, add watched repos or local workspaces via the `+` Sources menu, pick per-repo review skills from the sidebar, search with `/`, inspect failing CI logs with one-click **Diagnose**, or kick off a batch review when PRs pile up.
2. **Scan the walkthrough, diagram &amp; checklist** — Optionally add a **Pre-Review Focus**, press `r` to review (or enable **Compare** for a second opinion), and read the summary, before/after flow diagram, and confidence-scored **Action Plan Checklist** side by side.
3. **Tweak drafts, preview suggestions &amp; ask follow-ups** — Jump to `Files` for syntax-highlighted diffs with visual red/green `Suggested change` blocks, hover any line to quote it or jot down a private draft, compare wording on consensus findings, and keep multi-turn questions in the **`Conversation`** tab (with one-click CLI resume).
4. **Export, copy a Fix Prompt, or partially publish safely** — Export a standalone offline `.html` report, use **Copy Fix Prompt** for local self-reviews (or bundle unresolved GitHub threads on **My PRs**), or open **Publish Review** to verify head SHA, `Suggestion` placements, optional **Keep unchecked AI draft(s) locally**, and AI-verified resolved threads before posting to GitHub.

---

## Privacy &amp; Security

Review Hub is designed to keep your code and review drafts on your own machine:

- **Localhost only + per-session auth** — Binds strictly to `127.0.0.1` and guards every `/api/*` route with a random per-session Bearer token plus origin checks.
- **Read-only agent execution** — Harnesses run read-only (in detached worktrees for GitHub PRs, or directly on your repo for local self-reviews), blocking file writes and destructive shell calls by default.
- **Prompt &amp; shell isolation** — External PR text, CI metadata/logs, and diffs are isolated from instructions to guard against prompt injection, and external CLIs run with argument arrays (`shell: false`) instead of shell interpolation.
- **Publish safety guardrails** — Checks for PR head SHA drift before posting, warns before replacing an existing GitHub `PENDING` review, flags outdated reports, and automatically downgrades ```` ```suggestion ```` blocks on `LEFT` or out-of-hunk lines into plain code fences so you never post broken suggestions.
- **Safe timeouts &amp; zero telemetry** — Hung runs time out cleanly so you can retry or switch engines with one click, and local precision stats (`review-hub stats`) never leave your SQLite database.

---

## FAQ

### How does Review Hub unify PRs across multiple repos and local workspaces?

Review Hub pulls `To Review` (including external PRs opened on your personal repos), `My PRs`, `My Repos`, and any `watchedRepos` you add via the `+` Sources menu into one cursor-paginated inbox — with fair merging so high-volume repos never starve direct review requests. Auto-discovered or pinned local git repos and linked worktrees appear right beside them under **`LOCAL`**, so every PR and in-progress branch lives in a single searchable queue.

### Can I review my own local changes before opening a GitHub PR?

Yes. Run `review-hub local` inside any git repository (or start `review-hub serve` there) to self-review your feature branch, linked worktrees, uncommitted edits, or `--staged` diff — no `gh` login needed. Agents still run strictly read-only, you get the full Cross-Check, `#1/#2` quote chat, and Delta Verify workflow as you iterate, and the bottom bar provides **Copy Fix Prompt** so you can paste curated fixes back into Claude Code, Codex, or Antigravity.

### Does Review Hub send my private code through a third-party server?

No. Review Hub runs completely on your machine (`127.0.0.1`). GitHub reads and writes go directly through your own local `gh` CLI credentials, and AI reviews run directly through the local coding agent CLI you choose.

### I already have Claude Code, Codex, or Antigravity — do I need extra API keys?

No. If `claude`, `codex`, or `agy` already works in your terminal, Review Hub detects it automatically (`review-hub doctor`) and uses your existing login/subscription as-is.

### Will reviewing someone else's PR mess up my current local git branch?

Never. Review Hub either creates a detached worktree from an existing local clone (pointing at the exact PR `headSha`) or maintains a separate bare cache under `~/.review-hub/repos/`. Your active working directory and uncommitted changes stay untouched.

### What happens when the PR author pushes new commits or force-pushes?

Review Hub compares `lastReviewedSha` with the new `headSha` and flags the PR with a `Delta` badge. Clicking **Verify Fixes** inspects only the incremental commit range alongside unresolved GitHub threads — and if a force-push rewrote history, it falls back gracefully to the full PR diff.

### How does Multi-Harness Cross-Check avoid duplicate noise?

When you run two or more harnesses together, Review Hub groups overlapping findings by file, nearby lines (`±3`), and content similarity into a single **Consensus** draft — while keeping each engine's original wording so you can compare and switch inline.

---

## Contributing

Contributions are welcome — especially new `ForgeProvider` implementations (GitLab, Bitbucket), custom ACP presets, and cockpit UX polish. Please read [ARCHITECTURE.md](./ARCHITECTURE.md) for system contracts and [AGENTS.md](./AGENTS.md) for our mandatory worktree &amp; PR workflow before opening a pull request.

---

<p align="center">
  <strong>Finding Review Hub useful?</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ Star the repo</strong></a> to follow updates and releases.<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
