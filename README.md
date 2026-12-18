# Review Hub

English | [简体中文](./README.zh-CN.md)

**Review Hub** is a local-first, harness-agnostic AI Pull Request Review Cockpit for GitHub. It pairs a high-density React web UI with a localhost Node.js daemon that reuses your local GitHub CLI (`gh`) authentication and your existing local coding agent CLIs (`agy`, `claude`, `codex`, or any custom ACP JSON-RPC CLI).

---

## Core Features

- **Private by Default (Zero Bot Spam)**: AI walkthroughs, inline draft comments, structured action plans, and follow-up Q&A stay strictly in local SQLite storage (`~/.review-hub/`). Nothing is posted to GitHub until you explicitly inspect, edit, toggle, and confirm **Save GitHub Pending Review** or **Publish Review / Approve**.
- **Bring Your Own Harness (BYO-Agent)**: Auto-detects installed local coding agent CLIs (`agy acp`, `claude --permission-mode plan`, `codex --sandbox read-only`) and supports custom ACP commands in config—no SaaS accounts or extra API key markups.
- **Read-Only Worktree Isolation & Repo Rules**: Checks out the exact PR `headSha` into detached read-only git worktrees under `~/.review-hub/worktrees/` without touching your active working copy, and automatically injects repository review rubrics (`AGENTS.md`, `CLAUDE.md`, `.github/review*.md`).
- **High-Density Cockpit**:
  - **Multi-Repo Inbox**: Scoped views (`all`, `requested`, `my_repos`, `authored`), watched repositories, sorting/filtering, and collapsible repo grouping.
  - **2-Tab Review Stage**: Switch between **AI Review Report** and **Files & Diff** with inline editable draft strips, diff focus mode, and a collapsible **Ask AI** drawer.
  - **Multi-Harness Cross-Check**: Run 2+ harnesses concurrently on the same PR worktree to surface **Consensus Findings** alongside attributed **Single-Harness Findings**.
  - **Delta Verify Fixes**: Incrementally verify new commits (`lastReviewedSha..headSha`) and unresolved review threads with AI-suggested thread resolutions.
- **Localhost Security & Zero External Telemetry**: Binds strictly to `127.0.0.1`, enforces per-session Bearer tokens plus `Origin` and `Sec-Fetch-Site` checks, invokes subprocesses with `shell: false`, and keeps all precision telemetry (`kept_verbatim`, `edited`, `dropped`) 100% local in SQLite.

---

## Prerequisites

- **Node.js** `>= 22.0.0` (uses Node's built-in `node:sqlite`, no native C++ build steps)
- **Git** and **GitHub CLI (`gh`)** authenticated via `gh auth login`
- At least one local coding agent CLI (`agy`, `claude`, `codex`, or a custom ACP-compatible CLI)

---

## Quick Start

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub
npm ci
npm run build

# Verify GitHub CLI auth and detected local agent harnesses
node packages/server/dist/cli.js doctor

# Start the localhost daemon on http://127.0.0.1:4317 (auto-opens browser on macOS)
npm start
```

Optional: link the CLI globally to invoke `review-hub` directly from anywhere:

```bash
npm link -w @review-hub/server
```

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open]` | Start localhost daemon & UI (default port: `4317`; auto-opens browser on macOS unless `--no-open`) |
| `review-hub doctor` | Check `gh` auth and detected coding agent harnesses |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | List GitHub PRs in the terminal |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>]` | Run a single-PR AI review |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>]` | Run incremental Delta Verify Fixes |
| `review-hub stats` | Print local per-harness precision stats |

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `j` / `k` | Next / Previous PR in inbox |
| `1` / `2` | Switch tabs (**AI Review Report** / **Files & Diff**) |
| `c` | Toggle **Ask AI** drawer |
| `s` | Star / Deep Dive current PR |
| `d` | Toggle Diff Focus Mode |
| `Cmd / Ctrl + Enter` | Save draft edit or send chat message |
| `?` | Show keyboard shortcuts help |
| `Esc` | Close active modal or drawer |

---

## Configuration (`~/.review-hub/config.json`)

State, bare repo caches, detached worktrees, SQLite data, and configuration live under `~/.review-hub/` by default (override with `REVIEW_HUB_HOME`).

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

---

## Architecture & Development

Review Hub is a TypeScript monorepo organized into three workspaces:

- `packages/shared`: Zod schemas and shared TypeScript contracts (`PullRequest`, `ReviewSession`, `ReviewActionPlan`, `DraftComment`, `StreamEvent`, `CrossCheckResult`, `HarnessPrecisionStats`).
- `packages/server`: Localhost HTTP/SSE API, CLI, SQLite store (`node:sqlite`), GitHub provider, harness drivers (`acp`, `claude`, `codex`), detached worktree pool, rules loader, action-plan parser, and delta verifier.
- `packages/web`: React + Vite + Tailwind CSS cockpit UI.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams and engineering contracts, and [AGENTS.md](./AGENTS.md) for contributor/agent worktree and PR guidelines.

### Development Commands

```bash
npm run build       # Build shared, server, and web packages
npm run typecheck   # Build shared types and typecheck server + web
npm test            # Run Vitest test suite once
npm run test:watch  # Run Vitest in watch mode
```
