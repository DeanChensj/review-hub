<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>一个本地界面管完所有 GitHub PR 和本地改动，直接用你本机已有的 AI CLI 做审查。</strong><br />
  不用注册 SaaS、不加收 API 费用、不在团队 PR 里刷屏。所有草稿先存在本地 SQLite，确认后再发到 GitHub 或复制 Fix Prompt。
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
        <strong>一个列表管完所有 PR 和本地分支</strong><br />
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
        <sub>总结 + 改动前后流程图，旁边是带置信度的草稿清单</sub>
      </td>
      <td align="center" width="50%">
        <strong>Diff、代码建议与 <code>#1/#2</code> 引用</strong><br />
        <sub>行内 <code>Suggested change</code> 块、对比模型原话、引用代码直接追问</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="双栏报告视图：左侧多仓库侧边栏、1 CI failed 提醒、关联 Issue #138、改动前后 Mermaid 流程图，右侧 Action Plan Checklist" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Diff 视图：Consensus 草稿（96%）、红绿 Suggested change 块、codex 与 agy 原话对比，底部挂着 #1/#2 引用卡片" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>离线 HTML 报告</strong><br />
        <sub>导出单个 <code>.html</code> 文件分享，支持深色模式和打印 PDF</sub>
      </td>
      <td align="center" width="50%">
        <strong>核对修复与安全发布</strong><br />
        <sub>校验 head SHA、<code>Suggestion</code> 标记，未勾选草稿可继续留在本地</sub>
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

- **一个界面管完所有 PR。** 不用再在十几个 GitHub 标签页之间切来切去。`To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos`、关注仓库和本地 git worktree 都在同一个列表里；支持 `/` 搜索（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`）、按状态筛选（`Needs Review`、`Waiting`、`Approved`、`★`）、点开失败的 CI 日志一键 **Diagnose**、在侧边栏给单个仓库配 Review Skill，堆积时也能批量跑一轮初审。
- **草稿先留本地，不刷屏。** AI 总结、行内评论、`Suggested change` 预览和追问记录都先留在本地 SQLite。想改想删随你，发布时还可以勾选 **Keep unchecked AI draft(s) locally**，把暂时不发的草稿留到下次处理。
- **直接用本机已有的 CLI。** 自动识别 `claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot`、`dsh` 或自定义 ACP Agent，直接走你本机的 `gh` 登录态。单次审查可以临时换模型，也可以保存默认，不用多开账号或多花 API 钱。
- **审团队 PR，也能推代码前自审。** 审别人 PR 时会在独立的只读 worktree 里跑，不碰你当前分支（遇到超大 PR 返回 `406` 也会自动回退本地 `git diff`）。运行 `review-hub local` 则不用登录 `gh`，直接审本地分支或未提交改动，完了点 **Copy Fix Prompt** 粘回你的 Agent 改就行（**My PRs** 里还能顺便带上未解决的 GitHub 线程）。
- **多模型互查 + 增量复核。** 两个以上模型一起审同一个 PR，重叠问题会自动合成一条 **Consensus** 草稿置顶，并保留各自原话方便对比。作者推了新 commit 后，**Verify Fixes** 只看新增改动，并把已修复的旧讨论在发布弹窗里预选好。
- **离线单文件 HTML 报告。** 点工具栏 **HTML** 或加 `--html` 导出单个 `.html` 文件，带 Mermaid 图、Diff 片段、深色模式和 PDF 打印，发给别人直接打开。

---

## 工作原理

Review Hub 在本机 `127.0.0.1` 起一个本地 Node.js 服务和 React 页面。审 GitHub PR 时，它用本机 `gh` CLI 拉取列表、diff、CI 和评论线程，把代码检出到独立只读 worktree；本地自审（`review-hub local`）则直接读本地 git diff，不需要 `gh`。Agent 全程只读运行，结果实时落到本地 SQLite 草稿里，你不点 **Save Pending Review** 或 **Publish Review** 确认，GitHub 上什么都不会出现。

---

## 目前支持什么

| 集成对象 | 连接方式 | 支持能力 | 状态 |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | 本地 CLI（`--permission-mode dontAsk`） | 只读白名单（`Read,Glob,Grep`）、追问、Cross-Check、Delta Verify | **已就绪** |
| **OpenAI Codex** (`codex`) | 本地 CLI（`--sandbox read-only`） | 只读检查、追问、Cross-Check、Delta Verify | **已就绪** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0（stdio） | 工具轨迹、会话恢复、Cross-Check、Delta Verify | **已就绪** |
| **Gemini CLI** (`gemini --acp`) | 内置 ACP 预设 | 自动探测、只读审阅、Cross-Check、追问 | **已就绪** |
| **OpenCode** (`opencode acp`) | 内置 ACP 预设 | 自动探测、只读审阅、Cross-Check、追问 | **已就绪** |
| **GitHub Copilot CLI** (`copilot --acp`) | 内置 ACP 预设 | 自动探测、只读审阅、Cross-Check、追问 | **已就绪** |
| **DeepSeek Harness** (`dsh --profile acp`) | 内置 ACP 预设 | 自动探测、只读审阅、Cross-Check、追问 | **已就绪** |
| **自定义 ACP CLI** | 配置里的 `customAcpHarnesses` | 接入任意兼容 ACP 协议的 CLI | **已就绪** |
| **GitHub** | 本机 `gh` 登录态 + REST / GraphQL | 多仓库列表、CI 失败日志、`suggestion` 块、`PENDING` 与部分/正式发布、线程 Resolve | **已就绪** |
| **本地 Git 与 Worktree**（`review-hub local`） | 本地 git diff（`branch` / `uncommitted` / `staged`） | 免 `gh` 自审、脏 worktree 自动发现、Cross-Check、Delta Verify、**Copy Fix Prompt** | **已就绪** |
| **GitLab / Bitbucket** | `ForgeProvider` 接口 | 核心已通过 `forge/provider.ts` 解耦 | **计划中** — 欢迎贡献 |

---

## 快速开始

**环境要求：** Node.js `>= 22.0.0`（内置 `node:sqlite`，不用编译原生依赖）、`git`、至少一个本地 Agent CLI（`claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot`、`dsh` 或自定义 ACP），以及 `gh auth login`（只做本地自审的话可选）。

```bash
# 先用内置模拟数据看看效果（不用登录 gh 或装 Agent）
npx @review-hub/cli serve --demo

# 自审当前本地分支或未提交改动（不用登录 gh）
npx @review-hub/cli local

# 检查 gh 登录态、本地 Skill 和检测到的 Agent CLI
npx @review-hub/cli doctor

# 启动本地页面（默认 http://127.0.0.1:4317）
npx @review-hub/cli
```

也可以直接打开 **[▶ 10 秒在线 Demo（deanchen.me/review-hub/）](https://deanchen.me/review-hub/)**，免安装点点看。

<details>
<summary>从源码运行（git clone）</summary>

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub && npm ci && npm run build
node packages/server/dist/cli.js doctor
npm start
```

想在任意目录直接用 `review-hub` 命令的话，可以再跑一下 `npm link -w @review-hub/server`。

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
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 对指定 PR 跑一次 AI Review（可选导出离线 HTML） |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 跑一次增量 Delta Verify Fixes（可选导出离线 HTML） |
| `review-hub skill [--init] [--force]` | 打印内置默认评审规范，或初始化/覆盖 `~/.review-hub/REVIEW.md` |
| `review-hub stats` | 打印本地各引擎采纳精度统计 |
| `review-hub --version` / `-v` | 打印 CLI 版本号 |

### 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `j` / `k` | 切换上一个 / 下一个可见 PR |
| `/` | 聚焦搜索框（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`） |
| `r` | 对当前 PR 跑 AI Review |
| `1` / `2` / `3` | 切换标签页（**Report** / **Files** / **Conversation**） |
| `c` | 聚焦底部 AI 对话框 |
| `s` | 收藏 / 标记深度审阅 |
| `d` | 切换 Diff 专注模式 |
| `Cmd / Ctrl + Enter` | 保存草稿编辑或发送对话 |
| `?` | 打开快捷键提示 |
| `Esc` | 关闭当前弹窗或面板 |

### 配置说明（`~/.review-hub/config.json`）

状态、裸仓库缓存、游离 worktree、SQLite 和配置默认都在 `~/.review-hub/`（可用 `REVIEW_HUB_HOME` 改路径）。想改内置[默认评审规范](./docs/DEFAULT_REVIEW_SKILL.md)，跑 `review-hub skill --init` 会生成 `~/.review-hub/REVIEW.md`。自定义引擎路径和超时时间用 `harnessCommands`（`REVIEW_HUB_<ID>_BIN`）和 `REVIEW_HUB_IDLE_TIMEOUT_MS`。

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

1. **先在一个列表里挑 PR。** 切换 `All` / `To Review` / `My PRs` / `My Repos`，点右上角 `+` 加关注仓库或本地目录，侧边栏按仓库选 Skill，用 `/` 搜索筛选，失败的 CI 可以直接点开看日志并 **Diagnose**。PR 多的时候也能批量跑初审。
2. **看报告和清单。** 按需写点 **Pre-Review Focus**，按 `r` 开跑（或者开 **Compare** 让多模型互查）。左边看总结和改动前后流程图，右边看按严重度排好、带置信度分数的草稿清单。
3. **在 Diff 里改草稿、随时问。** 切到 `Files` 看语法高亮 Diff 和红绿 `Suggested change` 块，悬停代码行就能引用给 AI 或写条私人草稿；共识项可以展开对比不同模型的原话，想深聊就在 **`Conversation`** 标签页继续（支持一键复制终端续聊命令）。
4. **导出、本地改或发到 GitHub。** 导出离线 `.html` 报告分享；审自己代码就点 **Copy Fix Prompt** 粘回 Agent（**My PRs** 里也能顺带打包未解决线程）；审团队 PR 就进 **Publish Review** 核对 head SHA、`Suggestion` 标记、未勾选草稿是否本地保留以及已修复线程，确认再发。

---

## 隐私与安全

- **只听本机。** 服务只绑 `127.0.0.1`，所有 `/api/*` 请求都要带随机生成的 Bearer Token，并校验来源。
- **Agent 全程只读。** GitHub PR 在隔离的游离 worktree 里跑，默认拦掉写文件和危险命令。
- **防注入、不拼 Shell。** 外部 PR 文本、CI 日志和 Diff 会和指令隔开；调用 `git`、`gh` 和 Agent CLI 全用参数数组（`shell: false`）。
- **发布前兜底。** 检查 head SHA 有没有变，已有 `PENDING` Review 会先提醒再覆盖，标出过期报告，并把 `LEFT` 或越界的 ```` ```suggestion ```` 块自动降级成普通代码块。
- **超时保护，零外部遥测。** 卡住会自动超时，能一键重试或换模型；采纳率统计（`review-hub stats`）只存本地 SQLite。

---

## 常见问题

### Review Hub 是怎么把多个仓库的 PR 放到一起的？

它会把 `To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos` 和你在 `+` 菜单加的 `watchedRepos` 拉进同一个分页列表，并做了轮询合并，避免大仓库把直接指派给你的 PR 挤下去。本机发现或固定的 git 仓库会在 **`LOCAL`** 分组下并排显示。

### 还没提 PR，可以先自审本地改动吗？

可以。在仓库里跑 `review-hub local` 就行，不用登录 `gh`。分支、worktree、未提交或 `--staged` 改动都能审，同样支持 Cross-Check、`#1/#2` 引用追问、Delta Verify 和 **Copy Fix Prompt**。

### 代码会发给 Review Hub 的服务器吗？

不会，没有云端服务。一切都在 `127.0.0.1` 跑，GitHub 读写走你本机 `gh`，AI 审查走你选的本地 Agent CLI。

### 已经有 Claude Code、Codex 或 Antigravity，还要配 API Key 吗？

不用。只要终端里本来就能用，`review-hub doctor` 就能识别出来，直接复用现有登录态或订阅。

### 审别人的 PR 会弄乱我当前分支吗？

不会。它会在 `~/.review-hub/worktrees/` 拉一个游离 worktree（复用本地 clone 或独立裸仓库缓存），停在 PR 的 `headSha` 上，你当前目录完全不动。

### 作者推了新 commit 甚至 force-push 怎么办？

`headSha` 一变，列表和报告页就会亮 `Delta` 提醒。点 **Verify Fixes** 只审新增提交和未解决线程；遇到 force-push 重写历史会自动回退到完整 diff。

### 跑两个模型 Cross-Check 会不会出很多重复评论？

不会。重叠问题会按文件、相近行号（`±3`）和内容相似度合成一条 **Consensus** 草稿，各模型原话都留着，方便你展开对比挑选。

---

## 参与贡献

欢迎 PR，尤其是新的 `ForgeProvider` 适配（GitLab、Bitbucket）、ACP 预设和体验打磨。提 PR 前请先看 [ARCHITECTURE.md](./ARCHITECTURE.md) 和 [AGENTS.md](./AGENTS.md)。

---

<p align="center">
  <strong>觉得好用？</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ 点个 Star 支持一下</strong></a>，方便跟进后续更新。<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
