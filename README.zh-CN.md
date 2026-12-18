# Review Hub

[English](./README.md) | 简体中文

**Review Hub** 是一个本地优先（Local-first）、不绑定特定 Agent（Harness-agnostic）的 GitHub AI Pull Request Review 驾驶舱。它将高密度 React Web 界面与本地 Node.js 守护进程结合，直接复用你本机的 GitHub CLI（`gh`）登录态以及本地编码 Agent CLI（`agy`、`claude`、`codex` 或任意自定义 ACP JSON-RPC CLI）。

---

## 核心特性

- **默认私密（零 GitHub 刷屏）**：AI 总结、行内草稿评论、结构化行动计划以及追问对话全部保存在本地 SQLite（`~/.review-hub/`）。除非你主动审阅、编辑、勾选并确认 **Save GitHub Pending Review** 或 **Publish Review / Approve**，否则不会向 GitHub 写入任何内容。
- **自带 Agent 引擎（BYO-Agent）**：自动检测本机已安装的编码 Agent CLI（`agy acp`、`claude --permission-mode plan`、`codex --sandbox read-only`），并支持在配置中添加自定义 ACP 命令——无需额外 SaaS 账号或 API 加价。
- **只读 Worktree 隔离与仓库规则注入**：将 PR 精确的 `headSha` 检出到 `~/.review-hub/worktrees/` 下的游离只读 git worktree 中，不污染你当前的工作区；同时自动注入仓库内的审阅规范（`AGENTS.md`、`CLAUDE.md`、`.github/review*.md`）。
- **高密度审阅驾驶舱**：
  - **多仓库 Inbox**：支持按范围筛选（`all`、`requested`、`my_repos`、`authored`）、关注仓库（Watched Repos）、排序过滤以及按仓库折叠分组。
  - **双栏 + 双标签工作台**：在 **AI Review Report** 与 **Files & Diff** 之间快速切换，支持行内草稿实时编辑、Diff 专注模式以及可折叠的 **Ask AI** 抽屉对话。
  - **多引擎交叉验证（Cross-Check）**：在同一 PR worktree 上并发运行 2 个及以上引擎，将多引擎共识问题（**Consensus Findings**）与单引擎独立发现（**Single-Harness Findings**）清晰区分展示。
  - **增量验证修复（Delta Verify Fixes）**：针对新增提交范围（`lastReviewedSha..headSha`）和未解决的评审线程进行增量复核，并在发布弹窗中给出 AI 建议关闭的线程。
- **本地安全与零外部遥测**：服务端严格绑定在 `127.0.0.1`，通过每会话随机 Bearer Token 与 `Origin` / `Sec-Fetch-Site` 校验保护接口；子进程统一采用 `shell: false` 参数数组调用；所有采纳率统计（`kept_verbatim`、`edited`、`dropped`）100% 留存在本地 SQLite 中。

---

## 环境要求

- **Node.js** `>= 22.0.0`（使用 Node 内置 `node:sqlite`，无需 C++ 原生编译）
- **Git** 与已通过 `gh auth login` 完成登录的 **GitHub CLI（`gh`）**
- 至少安装一个本地编码 Agent CLI（`agy`、`claude`、`codex` 或自定义 ACP 兼容 CLI）

---

## 快速开始

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub
npm ci
npm run build

# 检查 GitHub CLI 认证状态及检测到的本地 Agent 引擎
node packages/server/dist/cli.js doctor

# 启动本地服务（默认 http://127.0.0.1:4317；macOS 会自动打开浏览器，其余平台请手动访问终端输出的地址）
npm start
```

可选：全局链接 CLI，之后可在任意目录直接使用 `review-hub` 命令：

```bash
npm link -w @review-hub/server
```

---

## CLI 命令参考

| 命令 | 说明 |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open]` | 启动本地服务与 Web UI（默认端口 `4317`；macOS 默认自动打开浏览器，传入 `--no-open` 可关闭） |
| `review-hub doctor` | 检查 `gh` 登录态与本机可用的编码 Agent 引擎 |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | 在终端列出 GitHub PR 收件箱 |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>]` | 对指定 PR 运行一次单引擎 AI Review |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>]` | 运行增量 Delta Verify Fixes 修复核验 |
| `review-hub stats` | 打印本地各引擎采纳精度统计 |

---

## 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `j` / `k` | 切换到上一个 / 下一个 PR |
| `1` / `2` | 切换标签页（**AI Review Report** / **Files & Diff**） |
| `c` | 打开 / 收起 **Ask AI** 对话抽屉 |
| `s` | 收藏 / 标记深度审阅当前 PR |
| `d` | 切换 Diff 专注模式 |
| `Cmd / Ctrl + Enter` | 保存草稿编辑或发送对话 |
| `?` | 显示快捷键帮助面板 |
| `Esc` | 关闭当前弹窗或抽屉 |

---

## 配置说明（`~/.review-hub/config.json`）

本地状态、裸仓库缓存、游离 worktree、SQLite 数据库与配置文件默认存放在 `~/.review-hub/`（可通过环境变量 `REVIEW_HUB_HOME` 覆盖）。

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

## 架构与开发

Review Hub 是一个包含三个子包的 TypeScript Monorepo：

- `packages/shared`：Zod Schema 与共享 TypeScript 契约（`PullRequest`、`ReviewSession`、`ReviewActionPlan`、`DraftComment`、`StreamEvent`、`CrossCheckResult`、`HarnessPrecisionStats`）。
- `packages/server`：本地 HTTP/SSE 服务、CLI、SQLite 存储（`node:sqlite`）、GitHub Provider、Agent 引擎驱动（`acp`、`claude`、`codex`）、游离 worktree 池、规则加载器、Action Plan 解析器及 Delta 核验器。
- `packages/web`：React + Vite + Tailwind CSS 驾驶舱前端。

更多系统架构图与工程契约请参阅 [ARCHITECTURE.md](./ARCHITECTURE.md)，仓库协作与 Git Worktree / PR 工作流规范请参阅 [AGENTS.md](./AGENTS.md)。

### 常用开发命令

```bash
npm run build       # 构建 shared、server 与 web 三个包
npm run typecheck   # 构建 shared 类型并对 server + web 进行类型检查
npm test            # 运行 Vitest 全量测试
npm run test:watch  # 以监听模式运行 Vitest
```
