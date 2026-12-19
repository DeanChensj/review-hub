<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>Turn your local Claude Code, Codex, and Antigravity CLIs into a private GitHub PR &amp; local self-review cockpit.</strong><br />
  Review team PRs or self-review your own local branches and uncommitted changes before pushing — no SaaS accounts, no API markups, no bot spam, and every AI draft stays in local SQLite until you publish or copy a Fix Prompt.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@review-hub/cli"><img src="https://img.shields.io/npm/v/@review-hub/cli?logo=npm&logoColor=white&color=CB3837" alt="npm version" /></a>
  <a href="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml"><img src="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="Apache-2.0 License" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933?logo=nodedotjs&logoColor=white" alt="Node.js >= 22.0.0" />
  <img src="https://img.shields.io/badge/storage-100%25%20local%20SQLite-0969DA" alt="100% local SQLite" />
  <img src="https://img.shields.io/badge/harnesses-Claude%20%C2%B7%20Codex%20%C2%B7%20Agy%20%C2%B7%20Gemini%20%C2%B7%20OpenCode%20%C2%B7%20Copilot-1F6FEB" alt="Harnesses: Claude, Codex, Agy, Gemini, OpenCode, Copilot" />
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Linux-lightgrey" alt="Platforms: macOS, Linux" />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg" alt="GitHub stars" /></a>
  <a href="./AGENTS.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://deanchen.me/review-hub"><strong>▶ Try 10-Second Interactive Demo</strong></a> ·
  <a href="#why-review-hub">Why</a> ·
  <a href="#what-works-today">Harnesses</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#workflow">Workflow</a> ·
  <a href="#privacy--security">Security</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <img src="./docs/assets/demo.gif" width="840" alt="Animated walkthrough of Review Hub: triaged multi-repo inbox, AI walkthrough and Action Plan, multi-harness Cross-Check consensus, Split Diff with #1/#2 numbered Diff Quote Tray above the persistent bottom AI chat bar, and safe GitHub review publishing with AI-verified thread resolution" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Triaged Inbox &amp; AI Report</strong><br />
        <sub>Multi-repo queue, Delta alerts &amp; persistent bottom AI bar</sub>
      </td>
      <td align="center" width="50%">
        <strong>Inline Diff &amp; <code>#1/#2</code> Quote to AI</strong><br />
        <sub>Click line numbers or Draft <code>Quote</code> to pin numbered cards above chat</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="Review Hub Light Theme showing the multi-repo Review Inbox, Delta Verify banner, AI Walkthrough, Action Plan Checklist, and persistent bottom AI chat bar" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Split Diff view with inline Consensus private draft strip, unresolved GitHub thread, and #1/#2 numbered Diff Quote Tray pinned above the persistent bottom AI chat bar" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Multi-Harness Cross-Check</strong><br />
        <sub>Run Codex + Agy (or Claude) concurrently to surface consensus bugs</sub>
      </td>
      <td align="center" width="50%">
        <strong>Delta Verify &amp; Safe Publish</strong><br />
        <sub>AI-verified thread resolutions &amp; explicit GitHub confirmation</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/crosscheck.png" width="420" alt="Multi-harness Cross-Check comparing OpenAI Codex and Antigravity findings with consensus and single-agent breakdown above the persistent bottom AI chat bar" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="Publish GitHub Review modal showing enabled private drafts and an AI verified fixed review thread" />
      </td>
    </tr>
  </tbody>
</table>

---

## Why Review Hub?

- **Private drafts by default** — AI summaries, inline comments, and follow-up chats stay strictly on your machine. Edit, trim, or rewrite them in your own voice—nothing reaches GitHub until you explicitly publish, keeping bot noise out of team PRs.
- **Local self-review before you push** — Review your own local git branches, linked worktrees, and uncommitted or staged changes (`review-hub local`) with zero GitHub auth required. Run Cross-Check, quote lines, verify fixes as you iterate, and click **Copy Fix Prompt** to hand curated fixes straight back to your coding agent.
- **Bring your own tools** — Runs directly on the local CLIs you already use (`claude`, `codex`, `agy`, and other ACP agents) alongside your existing `gh` login. No third-party cloud accounts or extra API markups.
- **Isolated read-only workspace** — Checks out each PR into a separate read-only copy in the background and loads your repo's review guidelines automatically. Your active branch and uncommitted work stay untouched, with file writes and destructive commands blocked.
- **Multi-agent cross-check** — Run two or more engines concurrently on the same PR. Issues they agree on are merged and surfaced first, while single-engine notes remain clearly attributed so real bugs stand out from hallucinations.
- **Incremental fix verification** — When an author pushes follow-up commits, Review Hub highlights the update, scopes the check to new changes and open discussions, and verifies whether earlier feedback was actually resolved.

---

## How it works

Review Hub runs a lightweight Node.js daemon strictly on `127.0.0.1` paired with a fast React cockpit UI. For GitHub PRs, it fetches the diff and threads through your local `gh` CLI and checks out the PR commit into an isolated read-only worktree. For **Local Self-Review** (`review-hub local` or auto-discovered git workspaces when starting `serve`), it reads your local branch, linked worktrees, or uncommitted diff directly with no `gh` login required. Your chosen coding agent CLI runs strictly read-only, streaming structured findings over SSE into local SQLite drafts — nothing touches GitHub until you click **Save Pending Review** or **Publish Review** (or **Copy Fix Prompt** for local/self-reviews).

---

## What Works Today

| Integration | How It Connects | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | Local CLI (`--permission-mode plan`) | Full repo read-only inspection, follow-up Q&A, Cross-Check, Delta Verify | **Ready** |
| **OpenAI Codex** (`codex`) | Local CLI (`--sandbox read-only`) | Full repo read-only inspection, follow-up Q&A, Cross-Check, Delta Verify | **Ready** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0 over stdio | Interactive read-only tool trace, session resume, Cross-Check, Delta Verify | **Ready** |
| **Gemini CLI** (`gemini --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&A | **Ready** |
| **OpenCode** (`opencode acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&A | **Ready** |
| **GitHub Copilot CLI** (`copilot --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, follow-up Q&A | **Ready** |
| **Custom ACP CLIs** | `customAcpHarnesses` in config | Plug in any ACP-compatible coding agent CLI | **Ready** |
| **GitHub** | Local `gh` CLI auth + REST/GraphQL | Multi-repo inbox, diff hunks, `PENDING` & published reviews, thread resolution | **Ready** |
| **Local Git & Worktrees** (`review-hub local`) | Direct local git diff (`branch` / `uncommitted` / `staged`) | Zero-`gh` self-review, auto-discovered dirty worktrees, Cross-Check, Delta Verify, **Copy Fix Prompt** | **Ready** |
| **GitLab / Bitbucket** | `ForgeProvider` abstraction | Core engine is forge-agnostic via `forge/provider.ts` | **Coming Soon** — Contributors Welcome |

---

## Quick Start

**Prerequisites:** Node.js `>= 22.0.0` (uses built-in `node:sqlite`, zero native builds), `git`, at least one local agent CLI (`claude`, `codex`, `agy`, `gemini`, `opencode`, `copilot`, or custom ACP), and `gh` signed in via `gh auth login` (optional for Local Self-Review).

```bash
# Try immediately with simulated demo data (no gh login or agent CLI required)
npx @review-hub/cli serve --demo

# Self-review your current local branch or uncommitted changes (no gh login required)
npx @review-hub/cli local

# Check gh authentication and auto-detected local agent harnesses
npx @review-hub/cli doctor

# Start the localhost cockpit on http://127.0.0.1:4317 (auto-opens browser on macOS and Linux)
npx @review-hub/cli
```

Or click **[▶ Try the 10-Second Interactive Demo (deanchen.me/review-hub)](https://deanchen.me/review-hub)** right in your browser (zero install).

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
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | Start localhost daemon & UI (default port: `4317`; auto-discovers the current git repo/worktrees when run inside a repository; auto-opens browser on macOS and Linux unless `--no-open`; `--demo` launches with simulated PRs & streams) |
| `review-hub local [path] [--base <ref>] [--branch\|--uncommitted\|--staged] [--cli] [--harness <id>] [--model <id>] [--port <n>] [--no-open]` | Open Local Self-Review in the cockpit (or run headless in terminal with `--cli`) for a local repo/worktree — defaults to `Branch` on feature branches with commits ahead, or `Uncommitted` on the default branch |
| `review-hub doctor` | Check `gh` auth and detected coding agent harnesses |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | List GitHub PRs in the terminal |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>]` | Run a single-PR AI review |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>]` | Run incremental Delta Verify Fixes |
| `review-hub stats` | Print local per-harness precision stats |
| `review-hub --version` / `-v` | Print CLI version |

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `j` / `k` | Next / Previous PR in inbox |
| `1` / `2` | Switch tabs (**Report** / **Files**) |
| `c` | Focus the bottom AI chat bar |
| `s` | Star / Deep Dive current PR |
| `d` | Toggle Diff Focus Mode |
| `Cmd / Ctrl + Enter` | Save draft edit or send chat message |
| `?` | Show keyboard shortcuts help |
| `Esc` | Close active modal or chat panel |

### Configuration (`~/.review-hub/config.json`)

State, bare repo caches, detached worktrees, SQLite storage, and config live under `~/.review-hub/` by default (override with `REVIEW_HUB_HOME`).

```json
{
  "defaultHarness": "claude",
  "linkedRepos": {
    "owner/repo": "/path/to/local/clone"
  },
  "watchedRepos": [
    "owner/repo"
  ],
  "rubricGlobs": [
    "AGENTS.md",
    "CLAUDE.md",
    ".github/review*.md"
  ],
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

1. **Triage your multi-repo inbox & local workspaces** — Filter GitHub PRs by `All`, `Requested`, `My Repos`, or `Authored`, add watched repositories, inspect auto-discovered local git workspaces, and spot `Delta` badges on PRs with new commits.
2. **Run a single agent or Cross-Check** — Review the structured Walkthrough, Risk/Verdict pills, collapsible read-only tool trace, and **Action Plan Checklist**.
3. **Edit inline in Split Diff, quote lines (`#1/#2`) & chat anytime** — Jump straight to any finding in `Files`, click any line number (including `-` deleted lines or `Shift+Click` ranges) or a draft's **Quote** button to pin numbered `#1/#2` cards above the bottom AI bar with optional per-quote questions, toggle comments on/off, flip tone with `nit:`, or press `c` to ask anything against the real checked-out codebase.
4. **Copy Fix Prompt or Publish cleanly** — Click **Copy Fix Prompt** for local self-reviews (and your own PRs), or review every enabled comment and any **AI verified fixed** threads in one confirmation modal before saving pending or publishing to GitHub.

---

## Privacy & Security

Review Hub is designed to keep your code and review drafts on your own machine:

- **Loopback only + per-session auth** — The HTTP/SSE server binds strictly to `127.0.0.1` and guards every `/api/*` route with a cryptographically random per-session Bearer token plus `Origin` and `Sec-Fetch-Site` validation.
- **Read-only agent sandboxing** — Harnesses execute with read-only flags/permissions enabled (inside detached worktrees for GitHub PRs, or directly on your local workspace for Local Self-Review); file-write and destructive shell requests are rejected by default.
- **No shell interpolation** — External tools (`git`, `gh`, agent CLIs) run via `execFile` / `spawn` with argument arrays (`shell: false`), and input slugs/SHAs are strictly validated.
- **Zero external telemetry** — Local per-harness acceptance counts (`kept_verbatim`, `edited`, `dropped`) live solely in your local SQLite database (`review-hub stats`) and are never transmitted off-machine.

---

## FAQ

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

When you run two or more harnesses concurrently, Review Hub matches findings across engines by file path, overlapping line window (`±3` lines), and token similarity. Overlapping issues merge into a single **Consensus** draft while preserving engine attribution.

---

## Contributing

Contributions are welcome — especially new `ForgeProvider` implementations (GitLab, Bitbucket), custom ACP presets, and cockpit UX polish. Please read [ARCHITECTURE.md](./ARCHITECTURE.md) for system contracts and [AGENTS.md](./AGENTS.md) for our mandatory worktree & PR workflow before opening a pull request.

---

<p align="center">
  <strong>Finding Review Hub useful?</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ Star the repo</strong></a> to follow updates and releases.<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
