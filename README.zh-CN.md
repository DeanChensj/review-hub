<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>集中管理所有 GitHub PR 与本地 git 自审的本地优先 AI 代码审查驾驶舱。</strong><br />
  在一个统一收件箱里管完跨仓库、跨团队的 PR 与本地分支（<code>All</code> · <code>To Review</code> · <code>My PRs</code> · <code>My Repos</code>），直接复用你本机的 Claude Code、OpenAI Codex、Antigravity、Gemini CLI、OpenCode、GitHub Copilot CLI 与 DeepSeek CLI——没有 SaaS 账号、没有 API 加价、不会在团队 PR 里刷屏，所有 AI 草稿先留在本地 SQLite，等你亲手确认后再发布或一键复制 Fix Prompt。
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
  <img src="./docs/assets/demo.gif" width="840" alt="Review Hub 演示动图：集中式多仓库 PR 收件箱与 + Sources 菜单、宽屏双栏报告（改动前后流程图与带置信度分数的 Action Plan Checklist）、CI 失败日志与一键 Diagnose、语法高亮 Diff 中的 Suggested change 代码建议块与多模型原话对比、#1/#2 引用追问、Conversation 对话页与 Turn Rail、导出离线单文件 HTML 报告，以及支持部分发布的确认弹窗" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" colspan="2" width="100%">
        <strong>集中管理所有 PR 与本地分支的统一工作台</strong><br />
        <sub>在同一个收件箱里切换 <code>All</code> / <code>To Review</code> / <code>My PRs</code> / <code>My Repos</code>，统一管理关注仓库与本地工作区，支持按仓库配置审查技能、<code>/</code> 结构化搜索、状态分流标签与批量初审</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" colspan="2" width="100%">
        <img src="./docs/assets/central-inbox.png" width="840" alt="Review Hub 集中式 PR 收件箱界面：精简顶栏范围标签（All、To Review、My PRs、My Repos）、单行分流栏与结构化搜索框、侧边栏同时分组展示本地 git 工作区与四个 GitHub 仓库及仓库级审查技能徽章，右上角展开 + Sources 弹窗管理关注仓库与本地工作区" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>宽屏双栏报告、流程图与清单</strong><br />
        <sub>左侧阅读报告与改动前后流程图，右侧对照按严重度排序、带置信度与代码建议的草稿清单</sub>
      </td>
      <td align="center" width="50%">
        <strong>语法高亮 Diff、代码建议与 <code>#1/#2</code> 引用追问</strong><br />
        <sub>行内可视化 <code>Suggested change</code> 块、展开对比多模型原话，引用代码直接挂到底部追问 AI</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="Review Hub 宽屏双栏报告界面：多仓库与本地侧边栏、1 CI failed 提醒、关联 Issue #138、Cross-Check 汇总、总结报告与改动前后 Mermaid 流程图、带 96%/92%/86% 置信度徽章与 Suggested change 预览的 Action Plan Checklist" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="语法高亮 Diff 视图：行内 Consensus 私人草稿（96%）内嵌红绿 Suggested change 代码建议块并展开对比 codex 与 agy 原话，底部统一 AI 对话栏上方挂载 #1/#2 编号引用卡片与追问问题" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>离线单文件 HTML 报告</strong><br />
        <sub>零依赖导出可分享的交互式 <code>.html</code>（UI 或 <code>--html</code>），内置深色模式、Diff 上下文与代码建议</sub>
      </td>
      <td align="center" width="50%">
        <strong>复核修复与确认后安全部分发布</strong><br />
        <sub>发布前核对 head SHA、<code>Suggestion</code> 徽章、可选本地保留未勾选草稿与 AI 已验证修复线程</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/html-report.png" width="420" alt="Review Hub 导出的离线单文件 HTML 报告：深色模式与打印/PDF 按钮、统计概览（2 阻塞、1 建议、平均置信度 91%）、执行摘要以及带行内 Diff 片段、suggestion 代码块与置信度分数的 Findings 列表" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="精简版发布 GitHub Review 确认弹窗：展示目标 head SHA、带 Suggestion 徽章的启用草稿、本地保留未勾选 AI 草稿选项，以及 AI 已验证修复的讨论线程" />
      </td>
    </tr>
  </tbody>
</table>

---

## 为什么做 Review Hub

- **一个入口集中管理所有 PR** — 不再在十几个浏览器仓库标签页之间来回切换。通过统一 `+` Sources 菜单，把 `All`、`To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos`、关注仓库与本地 git 工作区汇集到同一收件箱；单行分流栏提供状态标签（`Needs Review`、`Waiting`、`Approved`、`★`）、`/` 结构化搜索（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`）、按仓库/状态分组、按体量/优先级排序、批量初审、可点击展开的 **CI 失败日志与一键 AI `Diagnose`**，以及 `?pr=` 深链接。
- **草稿本地留存、可视化 `Suggested change` 与部分发布** — AI 总结、行内评论与追问记录全部先留在本地 SQLite。支持行内红绿预览 GitHub ```` ```suggestion ```` 代码建议块；发布时可勾选 **Keep unchecked AI draft(s) locally** 做部分发布（不会把延后处理的草稿误记为丢弃）；遇到 `LEFT` 或超出 hunk 的行也会自动降级为普通代码块防报错。
- **推送前本地自审（Local Self-Review）** — 无需 GitHub 登录，直接用 `review-hub local` 审阅本地分支、关联 worktree、未提交或暂存（staged）改动。同样支持 Cross-Check、`#1/#2` 引用追问、Delta 复核，并可一键 **Copy Fix Prompt**（在 **My PRs** 中也可把未解决的 GitHub 审阅线程一并打包）把筛选后的修复清单交回你的 Coding Agent。
- **复用本机 CLI 与模型** — 直接调用已安装的 Claude Code、Codex、Antigravity、Gemini CLI、OpenCode、GitHub Copilot CLI、DeepSeek Harness 或自定义 ACP CLI 与现有 `gh` 登录态，无需注册第三方账号，也没有额外的 API 或订阅费用。支持单次会话临时切换模型，也可在懒加载的模型菜单里显式点击 **Set as default** 设为默认。
- **可定制的仓库级与全局评审技能** — 内置[默认评审规范](./docs/DEFAULT_REVIEW_SKILL.md)，配合 `80%` 置信度门控（`minConfidence`）过滤低价值吹毛求疵，并按 PR 规模与风险自动切换 `Compact` / `Standard` / `Deep` 报告深度。可在左侧栏直接为单个仓库指定技能，通过 `~/.review-hub/REVIEW.md` 全局覆盖，或自动复用 `.claude/skills/`、`.agents/skills/`、`.cursor/rules/` 与 `extraSkillDirs`。
- **独立只读 worktree 与超大 PR 支持** — 后台为每个 PR 检出独立只读副本，不碰你当前分支，且拦截写文件与危险命令。遇到超大 PR（`HTTP 406`）会自动回退到本地 `git diff`，提示词中优先保留业务源码（把 lockfile / 生成文件放到末尾），前端自动折叠生成文件并提供可搜索的文件跳转菜单。
- **多引擎交叉验证** — 让两个以上模型同时审同一个 PR：共同指出的问题自动合并为 **Consensus** 草稿排在前面，并保留各自原话方便展开对比与切换。
- **增量复核新提交** — 作者推送新提交或 force-push 后自动显示 `Delta` 提醒，只聚焦新增改动与未关闭的讨论（历史被重写时平滑回退到完整 diff），并在发布弹窗中预选 AI 已验证修复的线程。
- **可分享的离线单文件 HTML 报告** — 可从工具栏 **HTML** 菜单或 CLI `--html` 把任意 PR 或本地自审导出为零依赖的独立 `.html` 文件，内嵌 Mermaid 流程图、行内 Diff 上下文、深色模式与打印/PDF 支持，无需启动服务即可打开。

---

## 工作原理

Review Hub 在你本机 `127.0.0.1` 上启动一个轻量的 Node.js 守护进程和 React 驾驶舱界面。打开 GitHub PR 时，它通过本机 `gh` CLI 拉取多仓库收件箱、diff、CI 检查与评论线程，把目标提交检出到一个隔离只读 worktree；使用 **Local Self-Review**（`review-hub local`，或在仓库内启动 `serve` 自动发现本地工作区）时，则无需 `gh` 登录，直接读取本地分支、关联 worktree 或未提交 diff。你选定的 Coding Agent CLI 以只读模式运行，分析结果通过 SSE 实时流回界面并落进本地 SQLite 草稿——在你点击 **Save Pending Review** 或 **Publish Review** 并二次确认前，GitHub 端完全无感知（本地与自审场景则提供 **Copy Fix Prompt**）。

---

## 目前支持什么

| 集成对象 | 连接方式 | 支持能力 | 状态 |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | 本地 CLI（`--permission-mode dontAsk`） | 只读工具白名单（`Read,Glob,Grep`）、追问对话、Cross-Check、Delta Verify | **已就绪** |
| **OpenAI Codex** (`codex`) | 本地 CLI（`--sandbox read-only`） | 全仓库只读检查、追问对话、Cross-Check、Delta Verify | **已就绪** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0（stdio） | 交互式只读工具轨迹、会话恢复、Cross-Check、Delta Verify | **已就绪** |
| **Gemini CLI** (`gemini --acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **OpenCode** (`opencode acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **GitHub Copilot CLI** (`copilot --acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **DeepSeek Harness** (`dsh --profile acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **自定义 ACP CLI** | 配置里的 `customAcpHarnesses` | 接入任意兼容 ACP 协议的编码 Agent CLI | **已就绪** |
| **GitHub** | 本机 `gh` 登录态 + REST / GraphQL | 多仓库收件箱（`All`/`To Review`/`My PRs`/`My Repos` + 关注仓库）、CI 失败日志、`suggestion` 代码建议块、`PENDING` 与部分/正式发布、线程 Resolve | **已就绪** |
| **本地 Git 与 Worktree**（`review-hub local`） | 本地 git diff（`branch` / `uncommitted` / `staged`） | 无需 `gh` 登录的自审、自动发现有改动的 worktree、Cross-Check、Delta Verify、**Copy Fix Prompt** | **已就绪** |
| **GitLab / Bitbucket** | `ForgeProvider` 抽象接口 | 核心流程已通过 `forge/provider.ts` 解耦 | **计划中** — 欢迎贡献 |

---

## 快速开始

**环境要求：** Node.js `>= 22.0.0`（使用内置 `node:sqlite`，零 C++ 原生编译）、`git`、至少一个本地 Agent CLI（`claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot`、`dsh` 或自定义 ACP），以及已完成 `gh auth login` 的 GitHub CLI（仅使用本地自审时可选）。

```bash
# 无需登录 gh 或安装 Agent，先用内置模拟数据秒起体验
npx @review-hub/cli serve --demo

# 直接自审当前本地分支或未提交改动（无需 gh 登录）
npx @review-hub/cli local

# 检查 gh 登录态、本地评审技能与本机自动检测到的 Agent 引擎
npx @review-hub/cli doctor

# 启动本地驾驶舱（默认 http://127.0.0.1:4317；macOS 与 Linux 自动打开浏览器）
npx @review-hub/cli
```

也可以直接打开 **[▶ 10 秒在线可点 Demo（deanchen.me/review-hub/）](https://deanchen.me/review-hub/)** 在浏览器里直接体验（零安装）。

<details>
<summary>从源码运行（git clone）</summary>

```bash
git clone https://github.com/DeanChensj/review-hub.git
cd review-hub && npm ci && npm run build
node packages/server/dist/cli.js doctor
npm start
```

可选：执行 `npm link -w @review-hub/server` 后，即可在任意目录直接运行 `review-hub`。

</details>

<details>
<summary>CLI 命令、快捷键、配置说明（config.json）与开发命令</summary>

### CLI 命令参考

| 命令 | 说明 |
| :--- | :--- |
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | 启动本地服务与 Web UI（默认端口 `4317`；在仓库内启动时自动发现当前 git 仓库与 worktree；macOS 与 Linux 默认自动打开浏览器，传入 `--no-open` 可关闭；`--demo` 使用内置模拟数据体验） |
| `review-hub local [path] [--base <ref>] [--branch\|--uncommitted\|--staged] [--cli] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open] [--port <n>] [--no-open]` | 对本地仓库 / worktree 打开本地自审界面（传入 `--cli` 可在终端无头运行）——在有领先提交的特性分支默认 `Branch` 模式，在默认分支默认 `Uncommitted` 模式 |
| `review-hub doctor` | 检查 `gh` 登录态、本机可用的编码 Agent 引擎与本地评审技能 / Agent MD |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | 在终端列出 GitHub PR 收件箱 |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 对指定 PR 运行一次单引擎 AI Review（可选导出离线 HTML 报告） |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]` | 运行增量 Delta Verify Fixes 修复核验（可选导出离线 HTML 报告） |
| `review-hub skill [--init] [--force]` | 打印内置默认评审规范，或初始化/覆盖 `~/.review-hub/REVIEW.md` |
| `review-hub stats` | 打印本地各引擎采纳精度统计 |
| `review-hub --version` / `-v` | 打印 CLI 版本号 |

### 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `j` / `k` | 在当前可见列表中切换上一个 / 下一个 PR |
| `/` | 聚焦收件箱搜索框（`#PR`、`author:`、`repo:`、`is:delta`、`-is:bot`） |
| `r` | 对当前 PR 运行 AI Review |
| `1` / `2` / `3` | 切换标签页（**Report** / **Files** / **Conversation**） |
| `c` | 聚焦底部常驻 AI 对话栏 |
| `s` | 收藏 / 标记深度审阅当前 PR |
| `d` | 切换 Diff 专注模式 |
| `Cmd / Ctrl + Enter` | 保存草稿编辑或发送对话 |
| `?` | 显示快捷键帮助面板 |
| `Esc` | 关闭当前弹窗或对话面板 |

### 配置说明（`~/.review-hub/config.json`）

本地状态、裸仓库缓存、游离 worktree、SQLite 数据库与配置默认都在 `~/.review-hub/`（可用 `REVIEW_HUB_HOME` 改目录）。如需全局覆盖内置[默认评审规范](./docs/DEFAULT_REVIEW_SKILL.md)，可运行 `review-hub skill --init` 生成 `~/.review-hub/REVIEW.md`。需要自定义引擎路径或超时时间时，也可配 `harnessCommands`（`REVIEW_HUB_<ID>_BIN`）和 `REVIEW_HUB_IDLE_TIMEOUT_MS`。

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

1. **在一个收件箱里理清所有 PR** — 在 `All`、`To Review`、`My PRs`、`My Repos` 间快速切换，通过 `+` Sources 菜单添加关注仓库或本地工作区，在侧边栏按仓库设置评审技能，按 `/` 搜索筛选，点开 CI 失败检查并一键 **Diagnose**，或在 PR 堆积时发起批量初审。
2. **看 AI 报告、流程图与清单** — 可按需填写 **Pre-Review Focus** 审前关注点，按 `r` 启动审阅（或开 **Compare** 让多引擎互查），在双栏视图里对照总结、改动前后流程图和带置信度的 **Action Plan Checklist**。
3. **在代码里预览建议、改草稿与追问** — 切到 `Files` 看语法高亮 Diff 与红绿 `Suggested change` 代码建议块，悬停代码行就能引用给 AI 或写条私人草稿；共识草稿可展开对比不同模型的原话，想深挖就在 **`Conversation`** 标签页继续聊（支持一键复制终端续聊命令）。
4. **导出报告、复制修复指令或安全部分发布** — 可导出离线单文件 `.html` 报告分享归档；审自己本地代码时点 **Copy Fix Prompt** 交给 Coding Agent 改（**My PRs** 中也可合并未解决 GitHub 线程）；审团队 PR 时打开 **Publish Review** 核对 head SHA、`Suggestion` 标记、可选 **Keep unchecked AI draft(s) locally** 以及已修复讨论后再正式发往 GitHub。

---

## 隐私与安全

Review Hub 从架构层确保你的代码与审阅草稿只留在自己的机器上：

- **只在本机运行** — 服务严格监听 `127.0.0.1`，所有接口都要求每次启动随机生成的 Bearer Token，并校验请求来源。
- **Agent 全程只读** — 所有模型都以只读模式运行（GitHub PR 在隔离的游离 worktree 里跑），默认拦截写文件和危险命令。
- **隔离外部输入，不拼 Shell 命令** — PR 里的外部文本、CI 日志与 Diff 会和提示词指令隔离开，防 Prompt 注入；所有 `git`、`gh` 和 Agent 调用都用参数数组执行。
- **发布防呆保护** — 发布前校验 PR head SHA 是否漂移，若 GitHub 上已存在 `PENDING` Review 会弹窗要求明确确认覆盖，标出过期报告，并自动把 `LEFT` 或超出 hunk 的 ```` ```suggestion ```` 块降级为普通代码块以防发布破损建议。
- **防卡死，零外部遥测** — 如果 Agent 长时间没响应会自动超时，可一键重试或换个引擎；采纳率统计只存在本机 SQLite（`review-hub stats`），绝不外发。

---

## 常见问题

### Review Hub 是怎么把多个仓库的 PR 和本地工作区集中到一起的？

Review Hub 会把 `To Review`（含个人仓库上的外部 PR）、`My PRs`、`My Repos` 以及你在 `+` Sources 菜单添加的 `watchedRepos` 拉进同一个支持游标分页的收件箱，并通过公平合并算法避免高流量仓库淹没直接指派给你的审阅请求。本机自动发现或固定的 git 仓库与关联 worktree 会并排展示在 **`LOCAL`** 分组下，所有 PR 和未提交改动都能在同一个搜索队列里管理。

### 还没提 GitHub PR，可以先自审自己本地的代码改动吗？

可以。在任意 git 仓库内运行 `review-hub local`（或直接运行 `review-hub serve`）即可自审当前特性分支、关联 worktree、未提交改动或 `--staged` 暂存区 diff——无需 `gh` 登录。Agent 依然严格只读运行，你同样可以用 Cross-Check、`#1/#2` 引用追问和 Delta Verify 持续迭代，并在底部栏点击 **Copy Fix Prompt** 把筛选后的修复指令直接粘贴回 Claude Code、Codex 或 Antigravity。

### Review Hub 会把我的私有代码发给第三方中转服务器吗？

不会。Review Hub 完全运行在你本机的 `127.0.0.1` 上：GitHub 读写直接走你本机的 `gh` CLI 凭据，AI 审阅直接调用你本机安装的 Agent CLI，中间没有任何 Review Hub 云端服务。

### 我已经有 Claude Code、Codex 或 Antigravity 了，还需要配额外 API Key 吗？

不需要。只要 `claude`、`codex` 或 `agy` 在你终端里本身能跑通，Review Hub 就能通过 `review-hub doctor` 自动识别并直接复用你现有的登录态或订阅。

### 审别人的 PR 会把我本地没提交的分支切乱吗？

绝对不会。Review Hub 要么基于本地仓库另外拉出一个游离 worktree（精准停在 PR 的 `headSha`），要么在 `~/.review-hub/repos/` 维护独立裸仓库缓存。你当前工作的目录和未提交改动丝毫不受影响。

### PR 作者又推了新 commit 甚至 force-push 怎么办？

Review Hub 会持续比对 `lastReviewedSha` 和最新的 `headSha`，一旦变化就在列表和报告页显示 `Delta` 提醒。点击 **Verify Fixes** 只会聚焦新提交区间与未解决线程；即使遇到 force-push 重写历史，也会平滑回退到完整 diff 复核。

### 同时跑两个引擎 Cross-Check 会不会刷出一堆重复评论？

不会。多引擎跑完后，Review Hub 会按文件、相近行号（`±3` 行）和内容相似度自动合并重复问题，合成一条 **Consensus** 草稿，同时保留各模型原本的说法，方便你展开对比和切换。

---

## 参与贡献

欢迎各种 PR —— 尤其是新的 `ForgeProvider` 适配（GitLab、Bitbucket）、更多 ACP 引擎预设以及交互体验打磨。提交前请先阅读 [ARCHITECTURE.md](./ARCHITECTURE.md) 了解架构契约，并遵循 [AGENTS.md](./AGENTS.md) 中的 Git Worktree 与 PR 工作流规范。

---

<p align="center">
  <strong>觉得 Review Hub 好用？</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ 点个 Star 支持一下</strong></a>，不错过后续更新。<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
