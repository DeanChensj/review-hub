<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>One local app for all your GitHub PRs and local git diffs, powered by the AI CLIs you already use.</strong><br />
  No SaaS accounts, no extra API fees, no bot spam. Drafts stay in local SQLite until you publish or copy a Fix Prompt.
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
  <img src="./docs/assets/demo.gif" width="840" alt="Review Hub walkthrough: multi-repo PR inbox and + Sources menu, two-column report with flowchart and Action Plan, failed CI logs with Diagnose, diff with Suggested change block and agent comparison, Conversation tab, offline HTML export, and publish modal" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" colspan="2" width="100%">
        <strong>One Inbox for All Your PRs &amp; Local Branches</strong><br />
        <sub><code>All</code> / <code>To Review</code> / <code>My PRs</code> / <code>My Repos</code>, watched repos, local worktrees, per-repo skills, and <code>/</code> search</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" colspan="2" width="100%">
        <img src="./docs/assets/central-inbox.png" width="840" alt="Review Hub central inbox with All / To Review / My PRs / My Repos tabs, search bar, local workspace alongside four GitHub repos with skill badges, and the + Sources popover" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Report, Flowchart &amp; Action Plan</strong><br />
        <sub>Summary + before/after flow next to confidence-scored drafts</sub>
      </td>
      <td align="center" width="50%">
        <strong>Diff, Suggestions &amp; <code>#1/#2</code> Quotes</strong><br />
        <sub>Inline <code>Suggested change</code> blocks, model comparison &amp; line quotes</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="Two-column report view with multi-repo sidebar, 1 CI failed badge, linked issue #138, before/after Mermaid flowchart, and Action Plan Checklist" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Diff view with a Consensus draft (96%), red/green Suggested change block, codex vs agy wording comparison, and #1/#2 quote cards" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>Offline HTML Report</strong><br />
        <sub>Shareable single <code>.html</code> file with dark mode &amp; PDF print</sub>
      </td>
      <td align="center" width="50%">
        <strong>Verify Fixes &amp; Safe Publish</strong><br />
        <sub>Head SHA check, <code>Suggestion</code> badges &amp; keep unchecked drafts locally</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/html-report.png" width="420" alt="Exported standalone offline HTML report with dark mode, PDF print, summary stats, diff context, and suggestion blocks" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="Publish GitHub Review modal showing head SHA, Suggestion badge, Keep unchecked AI draft(s) locally checkbox, and AI-verified fixed thread" />
      </td>
    </tr>
  </tbody>
</table>

---

## Why Review Hub?

- **One inbox for all your PRs.** Stop bouncing between repo tabs. See `To Review` (including external PRs on your personal repos), `My PRs`, `My Repos`, watched repos, and local git worktrees in one list. Search with `/` (`#PR`, `author:`, `repo:`, `is:delta`, `-is:bot`), filter by status (`Needs Review`, `Waiting`, `Approved`, `★`), open failing CI logs with one-click **Diagnose**, set per-repo review skills in the sidebar, and batch-review when the queue piles up.
- **Private drafts, zero bot spam.** AI summaries, inline comments, `Suggested change` previews, and follow-up chats stay in local SQLite. Edit or drop anything first, and use **Keep unchecked AI draft(s) locally** when you only want to publish part of a review.
- **Use the local CLIs you already have.** Runs on your existing `claude`, `codex`, `agy`, `gemini`, `opencode`, `copilot`, `dsh`, or custom ACP agent plus your local `gh` login. Switch models per run or save a default, with no extra accounts or API markups.
- **Team PRs + pre-push local self-review.** Team PRs check out into detached read-only worktrees so your branch stays clean (and oversized `406` PRs fall back to local `git diff`). Run `review-hub local` to review your own branch or uncommitted edits with no `gh` login needed, then click **Copy Fix Prompt** (which can also bundle unresolved GitHub threads on **My PRs**) to send fixes back to your coding agent.
- **Multi-agent Cross-Check &amp; Delta Verify.** Run 2+ models on the same PR so overlapping bugs merge to the top as **Consensus** (with each model's original wording available to compare). When new commits land, **Verify Fixes** checks only the delta and pre-selects resolved threads in the publish modal.
- **Offline HTML reports.** Export any PR or local review to a standalone `.html` file from the toolbar or `--html`, with Mermaid diagrams, diff snippets, dark mode, and print/PDF support.

---

## How it works

Review Hub starts a local Node.js server on `127.0.0.1` and opens a React UI in your browser. For GitHub PRs, it uses your local `gh` CLI to load your inbox, diffs, CI checks, and threads, and checks out the PR into a detached read-only worktree. For local self-reviews (`review-hub local`), it reads your local git diff directly without needing `gh`. Your agent CLI runs read-only and streams drafts into local SQLite; nothing goes to GitHub until you confirm **Save Pending Review** or **Publish Review**.

---

## What Works Today

| Integration | How It Connects | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | Local CLI (`--permission-mode dontAsk`) | Read-only allowlist (`Read,Glob,Grep`), Q&amp;A, Cross-Check, Delta Verify | **Ready** |
| **OpenAI Codex** (`codex`) | Local CLI (`--sandbox read-only`) | Read-only inspection, Q&amp;A, Cross-Check, Delta Verify | **Ready** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0 (stdio) | Tool trace, session resume, Cross-Check, Delta Verify | **Ready** |
| **Gemini CLI** (`gemini --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, Q&amp;A | **Ready** |
| **OpenCode** (`opencode acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, Q&amp;A | **Ready** |
| **GitHub Copilot CLI** (`copilot --acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, Q&amp;A | **Ready** |
| **DeepSeek Harness** (`dsh --profile acp`) | Built-in ACP preset | Auto-detected read-only ACP review, Cross-Check, Q&amp;A | **Ready** |
| **Custom ACP CLIs** | `customAcpHarnesses` in config | Plug in any ACP-compatible CLI | **Ready** |
| **GitHub** | Local `gh` CLI + REST/GraphQL | Multi-repo inbox, CI failure logs, `suggestion` blocks, `PENDING` &amp; partial/full publish, thread resolve | **Ready** |
| **Local Git &amp; Worktrees** (`review-hub local`) | Local git diff (`branch` / `uncommitted` / `staged`) | No-`gh` self-review, dirty worktrees, Cross-Check, Delta Verify, **Copy Fix Prompt** | **Ready** |
| **GitLab / Bitbucket** | `ForgeProvider` interface | Core is forge-agnostic via `forge/provider.ts` | **Coming Soon** — Contributors Welcome |

---

## Quick Start

**Prerequisites:** Node.js `>= 22.0.0` (built-in `node:sqlite`, no native builds), `git`, at least one local agent CLI (`claude`, `codex`, `agy`, `gemini`, `opencode`, `copilot`, `dsh`, or custom ACP), and `gh auth login` (optional for local self-review).

```bash
# Try with built-in demo data (no gh login or agent CLI needed)
npx @review-hub/cli serve --demo

# Self-review your current branch or uncommitted changes (no gh login needed)
npx @review-hub/cli local

# Check gh auth, review skills, and detected agent CLIs
npx @review-hub/cli doctor

# Start the local app on http://127.0.0.1:4317
npx @review-hub/cli
```

Or open the **[▶ 10-Second Interactive Demo (deanchen.me/review-hub/)](https://deanchen.me/review-hub/)** in your browser with zero install.

<details>
<summary>Run from Source (git clone)</summary>

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub && npm ci && npm run build
node packages/server/dist/cli.js doctor
npm start
```

Optional: `npm link -w @review-hub/server` to run `review-hub` from any directory.

</details>

<details>
<summary>CLI Reference, Keyboard Shortcuts, Configuration &amp; Dev Commands</summary>

### CLI Reference

| Command | Description |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | Start local server &amp; UI (default port `4317`; auto-discovers the current git repo/worktrees; auto-opens browser on macOS/Linux unless `--no-open`; `--demo` uses simulated data) |
| `review-hub local [path] [--base <ref>] [--branch\|--uncommitted\|--staged] [--cli] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open] [--port <n>] [--no-open]` | Open Local Self-Review in the UI (or headless with `--cli`). Defaults to `Branch` when ahead of base, or `Uncommitted` on the default branch |
| `review-hub doctor` | Check `gh` auth, detected agent harnesses, and local review skills/agent MDs |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | List GitHub PRs in the terminal |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | Run a single-PR AI review (optionally export offline HTML) |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | Run incremental Delta Verify Fixes (optionally export offline HTML) |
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

State, bare repo caches, detached worktrees, SQLite DB, and config live under `~/.review-hub/` (override with `REVIEW_HUB_HOME`). To customize the built-in [default review skill](./docs/DEFAULT_REVIEW_SKILL.md), run `review-hub skill --init` to create `~/.review-hub/REVIEW.md`. You can also set `harnessCommands` (`REVIEW_HUB_<ID>_BIN`) and `REVIEW_HUB_IDLE_TIMEOUT_MS`.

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

1. **Triage in one place.** Switch `All` / `To Review` / `My PRs` / `My Repos`, add watched repos or local folders via `+`, pick per-repo skills in the sidebar, search with `/`, inspect failed CI logs (**Diagnose**), or batch-review a backlog.
2. **Read the report and Action Plan.** Optionally add a **Pre-Review Focus**, press `r` (or turn on **Compare** for 2+ models), and skim the summary, before/after flowchart, and confidence-scored checklist side by side.
3. **Edit drafts and ask follow-ups.** Open `Files` to check syntax-highlighted diffs and `Suggested change` blocks, quote lines into chat, compare wording on consensus items, or continue in **`Conversation`** (with one-click terminal resume).
4. **Export, fix locally, or publish.** Export an offline `.html` report, click **Copy Fix Prompt** for local changes (or **My PRs** with unresolved threads), or open **Publish Review** to double-check head SHA, `Suggestion` badges, partial-publish options, and resolved threads before posting to GitHub.

---

## Privacy &amp; Security

- **Localhost only.** Binds to `127.0.0.1` and requires a random per-session Bearer token plus origin checks on every `/api/*` route.
- **Read-only agents.** Runs CLIs read-only (in detached worktrees for GitHub PRs) with file writes and destructive shell commands blocked by default.
- **Injection &amp; shell safety.** Wraps untrusted PR text, CI logs, and diffs separately from instructions, and calls external CLIs with argument arrays (`shell: false`).
- **Publish guardrails.** Checks head SHA drift, warns before replacing an existing GitHub `PENDING` review, flags outdated reports, and downgrades ```` ```suggestion ```` blocks on `LEFT` or out-of-hunk lines into plain code fences.
- **Timeouts &amp; no telemetry.** Hung runs time out cleanly so you can retry or switch models. Precision stats (`review-hub stats`) stay in local SQLite.

---

## FAQ

### How does Review Hub pull PRs from multiple repos into one list?

It merges `To Review` (including external PRs on your personal repos), `My PRs`, `My Repos`, and any `watchedRepos` you add from the `+` menu into one paginated inbox, interleaved so busy repos don't bury direct review requests. Auto-discovered or pinned local repos show up right alongside them under **`LOCAL`**.

### Can I review my own local changes before opening a PR?

Yes. Run `review-hub local` inside any git repo to review your branch, linked worktrees, uncommitted edits, or `--staged` diff with no `gh` login. You still get Cross-Check, `#1/#2` quote chat, Delta Verify, and **Copy Fix Prompt**.

### Does my code go through a third-party server?

No. Everything runs on `127.0.0.1`. GitHub calls use your local `gh` login, and AI reviews run through the local agent CLI you pick.

### Do I need extra API keys if I already use Claude Code, Codex, or Antigravity?

No. If `claude`, `codex`, or `agy` works in your terminal, `review-hub doctor` detects it and reuses your existing login/subscription.

### Will reviewing someone else's PR touch my current branch?

Never. Review Hub creates a detached worktree at the PR's `headSha` (from a local clone or a bare cache under `~/.review-hub/repos/`). Your working tree stays untouched.

### What happens after new commits or a force-push?

Review Hub shows a `Delta` badge whenever `headSha` moves past `lastReviewedSha`. **Verify Fixes** checks only the new commits and open threads, and falls back to the full diff if history was rewritten.

### Does Cross-Check spam duplicate comments?

No. Overlapping findings from multiple models merge by file, nearby lines (`±3`), and text similarity into one **Consensus** draft, keeping each model's original wording so you can compare and pick one.

---

## Contributing

PRs are welcome — especially new `ForgeProvider` adapters (GitLab, Bitbucket), ACP presets, and UI polish. Read [ARCHITECTURE.md](./ARCHITECTURE.md) for system contracts and [AGENTS.md](./AGENTS.md) for the worktree &amp; PR workflow.

---

<p align="center">
  <strong>Finding Review Hub useful?</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ Star the repo</strong></a> to follow updates and releases.<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
