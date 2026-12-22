<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>一个本地界面管理所有 GitHub PR 和本地改动，使用本机已有的 AI CLI 进行审查。</strong><br />
  无需注册 SaaS、无额外 API 费用、不在团队 PR 中刷屏。所有草稿先保存在本地 SQLite，确认后再发布到 GitHub 或复制 Fix Prompt。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@review-hub/cli"><img src="https://img.shields.io/npm/v/@review-hub/cli?logo=npm&logoColor=white&color=CB3837" alt="npm version" /></a>
  <a href="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml"><img src="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="Apache-2.0 License" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933?logo=nodedotjs&logoColor=white" alt="Node.js >= 22.0.0" />
  <img src="https://img.shields.io/badge/存储-100%25%20本地%20SQLite-0969DA" alt="100% 本地 SQLite" />
  <img src="https://img.shields.io/badge/支持引擎-Claude%20%C2%B7%20Codex%20%C2%B7%20Agy%20%C2%B7%20Gemini%20%C2%B7%20OpenCode%20%C2%B7%20Copilot%20%C2%B7%20DeepSeek-1F6FEB" alt="支持引擎：Claude, Codex, Agy, Gemini, OpenCode, Copilot, DeepSeek" />
  <img src="https://img.shields.io/badge/平台-macOS%20%7C%20Linux-lightgrey" alt="平台：macOS, Linux" />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg" alt="GitHub stars" /></a>
  <a href="./AGENTS.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://deanchen.me/review-hub/"><strong>▶ 10 秒在线可点 Demo</strong></a> ·
  <a href="#为什么做-review-hub">为什么用</a> ·
  <a href="#目前支持什么">支持引擎</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#日常审阅流程">审阅流程</a> ·
  <a href="#隐私与安全">隐私安全</a> ·
  <a href="#常见问题">FAQ</a>
</p>

<p align="center">
  <img src="./docs/assets/demo.gif" width="840" alt="Review Hub 演示：多仓库 PR 列表与 + Sources 菜单、双栏报告与流程图、CI 失败日志与 Diagnose、Diff 代码建议块与多模型对比、Conversation 对话、离线 HTML 报告和发布弹窗" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" colspan="2" width="100%">
        <strong>一个列表管理所有 PR 和本地分支</strong><br />
        <sub><code>All</code> / <code>To Review</code> / <code>My PRs</code> / <code>My Repos</code>、关注仓库、本地 worktree、仓库级 Skill 和 <code>/</code> 搜索</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" colspan="2" width="100%">
        <img src="./docs/assets/central-inbox.png" width="840" alt="Review Hub 统一 PR 列表：All / To Review / My PRs / My Repos 标签、搜索框、本地工作区和四个 GitHub 仓库并排显示，右上角展开 + Sources 菜单" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>报告、流程图与清单</strong><br />
        <sub>总结与改动前后流程图，右侧为带置信度的草稿清单</sub>
      </td>
      <td align="center" width="50%">
        <strong>Diff、代码建议与 <code>#1/#2</code> 引用</strong><br />
        <sub>行内 <code>Suggested change</code> 块、对比模型原话、引用代码追问</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="双栏报告视图：左侧多仓库侧边栏、1 CI failed 提醒、关联 Issue #138、改动前后 Mermaid 流程图，右侧 Action Plan Checklist" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Diff 视图：Consensus 草稿（96%）、红绿 Suggested change 块、codex 与 agy 原话对比，底部挂载 #1/#2 引用卡片" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>离线 HTML 报告</strong><br />
        <sub>导出单个 <code>.html</code> 文件分享，支持深色模式和打印 PDF</sub>
      </td>
      <td align="center" width="50%">
        <strong>核对修复与安全发布</strong><br />
        <sub>校验 head SHA、<code>Suggestion</code> 标记，未勾选草稿可保留在本地</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/html-report.png" width="420" alt="导出的离线单文件 HTML 报告：深色模式、PDF 打印、统计数字、Diff 上下文与 suggestion 代码块" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="发布 GitHub Review 弹窗：显示 head SHA、Suggestion 徽章、Keep unchecked AI draft(s) locally 勾选项和 AI 已验证修复的线程" />
      </td>
    </tr>
  </tbody>
</table>

---

## 为什么做 Review Hub

- **一个界面管理所有 PR。** 告别在多个 GitHub 标签页之间来回切换。`To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos`、关注仓库和本地 git worktree 集中在同一列表中；支持 `/` 搜索（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`）、按状态筛选（`Needs Review`、`Waiting`、`Approved`、`★`）、展开失败的 CI 日志并一键 **Diagnose**、在侧边栏为单个仓库配置 Review Skill，PR 堆积时也支持批量初审。
- **草稿先留本地，不刷屏。** AI 总结、行内评论、`Suggested change` 预览和追问记录都保存在本地 SQLite。你可以自由删改，发布时也可勾选 **Keep unchecked AI draft(s) locally**，将暂不发布的草稿保留在本地待后续处理。
- **使用本机已有的 CLI。** 自动识别 `claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot`、`dsh` 或自定义 ACP Agent，直接复用本机 `gh` 登录态。单次审查可临时切换模型，也可保存为默认，无需注册额外账号或支付 API 加价。
- **兼顾团队 PR 与推送前自审。** 审查他人 PR 时在独立的只读 worktree 中运行，不影响当前分支（超大 PR 返回 `406` 时自动回退本地 `git diff`）。运行 `review-hub local` 无需登录 `gh`，可直接审查本地分支或未提交改动，完成后点击 **Copy Fix Prompt** 粘贴回你的 Agent 修复（**My PRs** 中也可一并包含未解决的 GitHub 线程）。
- **多模型互查与增量复核。** 两个以上模型同时审查同一个 PR，重叠问题会自动合并为一条 **Consensus** 草稿置顶，并保留各自原话方便对比。作者推送新 commit 后，**Verify Fixes** 只聚焦新增改动，并在发布弹窗中预选已修复的讨论线程。
- **离线单文件 HTML 报告。** 点击工具栏 **HTML** 或传入 `--html` 导出单个 `.html` 文件，包含 Mermaid 图、Diff 片段、深色模式与 PDF 打印，分享后可直接打开。

---

## 工作原理

Review Hub 在本机 `127.0.0.1` 启动一个本地 Node.js 服务和 React 页面。审查 GitHub PR 时，它通过本机 `gh` CLI 拉取列表、diff、CI 和评论线程，并将代码检出到独立只读 worktree；本地自审（`review-hub local`）则直接读取本地 git diff，无需 `gh`。Agent 全程只读运行，结果实时写入本地 SQLite 草稿；在你点击 **Save Pending Review** 或 **Publish Review** 确认之前，不会向 GitHub 写入任何内容。

---

## 目前支持什么

| 集成对象 | 连接方式 | 支持能力 | 状态 |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | 本地 CLI（`--permission-mode dontAsk`） | 只读白名单（`Read,Glob,Grep`）、追问、Cross-Check、Delta Verify | **已就绪** |
| **OpenAI Codex** (`codex`) | 本地 CLI（`--sandbox read-only`） | 只读检查、追问、Cross-Check、Delta Verify | **已就绪** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0（stdio） | 工具轨迹、会话恢复、Cross-Check、Delta Verify | **已就绪** |
| **Gemini CLI** (`gemini --acp`) | 内置 ACP 预设 | 自动探测、只读审查、Cross-Check、追问 | **已就绪** |
| **OpenCode** (`opencode acp`) | 内置 ACP 预设 | 自动探测、只读审查、Cross-Check、追问 | **已就绪** |
| **GitHub Copilot CLI** (`copilot --acp`) | 内置 ACP 预设 | 自动探测、只读审查、Cross-Check、追问 | **已就绪** |
| **DeepSeek Harness** (`dsh --profile acp`) | 内置 ACP 预设 | 自动探测、只读审查、Cross-Check、追问 | **已就绪** |
| **自定义 ACP CLI** | 配置中的 `customAcpHarnesses` | 接入任意兼容 ACP 协议的 CLI | **已就绪** |
| **GitHub** | 本机 `gh` 登录态 + REST / GraphQL | 多仓库列表、CI 失败日志、`suggestion` 块、`PENDING` 与部分/正式发布、线程 Resolve | **已就绪** |
| **本地 Git 与 Worktree**（`review-hub local`） | 本地 git diff（`branch` / `uncommitted` / `staged`） | 免 `gh` 自审、自动发现有改动的 worktree、Cross-Check、Delta Verify、**Copy Fix Prompt** | **已就绪** |
| **GitLab / Bitbucket** | `ForgeProvider` 接口 | 核心已通过 `forge/provider.ts` 解耦 | **计划中** — 欢迎贡献 |

---

## 快速开始

**环境要求：** Node.js `>= 22.0.0`（内置 `node:sqlite`，无需编译原生依赖）、`git`、至少一个本地 Agent CLI（`claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot`、`dsh` 或自定义 ACP），以及 `gh auth login`（仅做本地自审时可选）。

```bash
# 使用内置模拟数据快速体验（无需登录 gh 或安装 Agent）
npx @review-hub/cli serve --demo

# 自审当前本地分支或未提交改动（无需登录 gh）
npx @review-hub/cli local

# 检查 gh 登录态、本地 Skill 和检测到的 Agent CLI
npx @review-hub/cli doctor

# 启动本地页面（默认 http://127.0.0.1:4317）
npx @review-hub/cli
```

也可以直接打开 **[▶ 10 秒在线 Demo（deanchen.me/review-hub/）](https://deanchen.me/review-hub/)**，免安装直接体验。

<details>
<summary>从源码运行（git clone）</summary>

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub && npm ci && npm run build
node packages/server/dist/cli.js doctor
npm start
```

如需在任意目录直接使用 `review-hub` 命令，可运行 `npm link -w @review-hub/server`。

</details>

<details>
<summary>CLI 命令、快捷键、配置说明（config.json）与开发命令</summary>

### CLI 命令参考

| 命令 | 说明 |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | 启动本地服务与 Web UI（默认端口 `4317`；在仓库内启动自动发现当前 git 仓库与 worktree；macOS 和 Linux 默认打开浏览器，`--no-open` 可关闭；`--demo` 使用模拟数据） |
| `review-hub local [path] [--base <ref>] [--branch\|--uncommitted\|--staged] [--cli] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open] [--port <n>] [--no-open]` | 打开本地自审界面（`--cli` 在终端无头运行）。特性分支有领先提交时默认 `Branch`，默认分支上默认 `Uncommitted` |
| `review-hub doctor` | 检查 `gh` 登录态、可用 Agent 引擎与本地 Skill / Agent MD |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | 在终端列出 GitHub PR 收件箱 |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 对指定 PR 运行一次 AI Review（可选导出离线 HTML） |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 运行一次增量 Delta Verify Fixes（可选导出离线 HTML） |
| `review-hub skill [--init] [--force]` | 打印内置默认评审规范，或初始化/覆盖 `~/.review-hub/REVIEW.md` |
| `review-hub stats` | 打印本地各引擎采纳精度统计 |
| `review-hub --version` / `-v` | 打印 CLI 版本号 |

### 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `j` / `k` | 切换上一个 / 下一个可见 PR |
| `/` | 聚焦搜索框（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`） |
| `r` | 对当前 PR 运行 AI Review |
| `1` / `2` / `3` | 切换标签页（**Report** / **Files** / **Conversation**） |
| `c` | 聚焦底部 AI 对话框 |
| `s` | 收藏 / 标记深度审阅 |
| `d` | 切换 Diff 专注模式 |
| `Cmd / Ctrl + Enter` | 保存草稿编辑或发送对话 |
| `?` | 打开快捷键提示 |
| `Esc` | 关闭当前弹窗或面板 |

### 配置说明（`~/.review-hub/config.json`）

状态、裸仓库缓存、游离 worktree、SQLite 和配置默认都在 `~/.review-hub/`（可用 `REVIEW_HUB_HOME` 改路径）。如需自定义内置[默认评审规范](./docs/DEFAULT_REVIEW_SKILL.md)，运行 `review-hub skill --init` 会生成 `~/.review-hub/REVIEW.md`。自定义引擎路径和超时时间通过 `harnessCommands`（`REVIEW_HUB_<ID>_BIN`）和 `REVIEW_HUB_IDLE_TIMEOUT_MS` 配置。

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

### 常用开发命令

```bash
npm run build       # 构建 shared、server、web 与 cli 工作区
npm run typecheck   # 构建 shared 类型并对 server + web 进行类型检查
npm test            # 运行 Vitest 全量测试
npm run test:watch  # 以监听模式运行 Vitest
```

</details>

---

## 日常审阅流程

1. **在一个列表中筛选 PR。** 切换 `All` / `To Review` / `My PRs` / `My Repos`，通过右上角 `+` 添加关注仓库或本地目录，在侧边栏按仓库选择 Skill，使用 `/` 搜索筛选，失败的 CI 可直接展开日志并 **Diagnose**；PR 堆积时也支持批量初审。
2. **查看报告与清单。** 按需填写 **Pre-Review Focus**，按 `r` 开始审查（或开启 **Compare** 进行多模型互查）。左侧查看总结与改动前后流程图，右侧查看按严重度排序、带置信度的草稿清单。
3. **在 Diff 中编辑草稿并追问。** 切换到 `Files` 查看语法高亮 Diff 和红绿 `Suggested change` 块，悬停代码行即可引用给 AI 或编写私人草稿；共识项可展开对比不同模型的原话，如需继续讨论可进入 **`Conversation`** 标签页（支持一键复制终端续聊命令）。
4. **导出、本地修复或发布到 GitHub。** 导出离线 `.html` 报告分享；审查自己的代码时点击 **Copy Fix Prompt** 粘贴回 Agent（**My PRs** 中也可一并包含未解决线程）；审查团队 PR 时在 **Publish Review** 中核对 head SHA、`Suggestion` 标记、未勾选草稿是否本地保留以及已修复线程，确认后发布。

---

## 隐私与安全

- **仅监听本机。** 服务绑定 `127.0.0.1`，所有 `/api/*` 请求均需携带随机生成的 Bearer Token，并校验来源。
- **Agent 全程只读。** GitHub PR 在隔离的游离 worktree 中运行，默认拦截写文件和危险命令。
- **输入隔离与参数安全。** 外部 PR 文本、CI 日志和 Diff 与提示词指令隔离；调用 `git`、`gh` 和 Agent CLI 全部使用参数数组（`shell: false`）。
- **发布前校验。** 检查 head SHA 是否漂移，已有 `PENDING` Review 会先提示再覆盖，标出过期报告，并将 `LEFT` 或超出 hunk 的 ```` ```suggestion ```` 块自动降级为普通代码块。
- **超时保护，零外部遥测。** 无响应的审查会自动超时，支持一键重试或切换模型；采纳率统计（`review-hub stats`）仅保存在本地 SQLite。

---

## 常见问题

### 如何将多个仓库的 PR 集中管理？

Review Hub 会将 `To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos` 和你在 `+` 菜单中添加的 `watchedRepos` 汇总到同一个分页列表中，并通过轮询合并避免高流量仓库淹没直接指派给你的 PR。本机发现或固定的 git 仓库会并排显示在 **`LOCAL`** 分组下。

### 未提 PR 前，可以先自审本地改动吗？

可以。在仓库目录运行 `review-hub local` 即可，无需登录 `gh`。分支、worktree、未提交或 `--staged` 改动都支持审查，同样具备 Cross-Check、`#1/#2` 引用追问、Delta Verify 和 **Copy Fix Prompt**。

### 代码会发送到 Review Hub 的服务器吗？

不会，没有云端服务。所有流程都在 `127.0.0.1` 上运行，GitHub 读写走本机 `gh`，AI 审查走你选择的本地 Agent CLI。

### 已有 Claude Code、Codex 或 Antigravity，还需要配置 API Key 吗？

无需配置。只要终端中可以正常使用，`review-hub doctor` 就能自动识别并复用现有的登录态或订阅。

### 审查他人 PR 会影响当前分支吗？

不会。Review Hub 会在 `~/.review-hub/worktrees/` 创建游离 worktree（复用本地 clone 或独立裸仓库缓存），停留在 PR 的 `headSha` 上，不会改动当前工作目录。

### 作者推送新 commit 或 force-push 怎么办？

`headSha` 变化后，列表和报告页会显示 `Delta` 提醒。点击 **Verify Fixes** 仅审查新增提交和未解决线程；遇到 force-push 重写历史时会自动回退到完整 diff。

### 多模型 Cross-Check 会产生大量重复评论吗？

不会。重叠问题会按文件、相近行号（`±3`）和内容相似度合并为一条 **Consensus** 草稿，并保留各模型原话，方便展开对比与挑选。

---

## 参与贡献

欢迎提交 PR，尤其是新的 `ForgeProvider` 适配（GitLab、Bitbucket）、ACP 预设和体验优化。提交前请阅读 [ARCHITECTURE.md](./ARCHITECTURE.md) 和 [AGENTS.md](./AGENTS.md)。

---

<p align="center">
  <strong>觉得好用？</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ 点个 Star 支持一下</strong></a>，方便跟进后续更新。<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
