<p align="center">
  <img src="./docs/assets/logo.svg" width="88" height="88" alt="Review Hub logo" />
</p>

<h1 align="center">Review Hub</h1>

<p align="center">
  <strong>把你本机的 Claude Code、Codex 和 Antigravity 变成一个私人 GitHub PR 审阅驾驶舱。</strong><br />
  没有 SaaS 账号、没有 API 加价、不会在团队 PR 里刷屏、也不碰你改到一半的本地分支——所有 AI 草稿先留在本地 SQLite，等你亲手改好、点确认再发给 GitHub。
</p>

<p align="center">
  <a href="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml"><img src="https://github.com/DeanChensj/review-hub/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="Apache-2.0 License" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933?logo=nodedotjs&logoColor=white" alt="Node.js >= 22.0.0" />
  <img src="https://img.shields.io/badge/存储-100%25%20本地%20SQLite-0969DA" alt="100% 本地 SQLite" />
  <img src="https://img.shields.io/badge/支持引擎-Claude%20%C2%B7%20Codex%20%C2%B7%20Agy%20%C2%B7%20Gemini%20%C2%B7%20OpenCode%20%C2%B7%20Copilot-1F6FEB" alt="支持引擎：Claude, Codex, Agy, Gemini, OpenCode, Copilot" />
  <img src="https://img.shields.io/badge/平台-macOS%20%7C%20Linux-lightgrey" alt="平台：macOS, Linux" />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg" alt="GitHub stars" /></a>
  <a href="./AGENTS.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://deanchensj.github.io/review-hub/"><strong>▶ 10 秒在线可点 Demo</strong></a> ·
  <a href="#为什么做-review-hub">为什么用</a> ·
  <a href="#真实开源-pr-实测案例">真实 PR 实测</a> ·
  <a href="#目前支持什么">支持引擎</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#日常审阅流程">审阅流程</a> ·
  <a href="#隐私与安全">隐私安全</a> ·
  <a href="#常见问题">FAQ</a>
</p>

<p align="center">
  <img src="./docs/assets/demo.gif" width="840" alt="Review Hub 实操演示动图：多仓库收件箱分诊、AI 总结与行动清单、多引擎 Cross-Check 共识合并、Split Diff 中 #1/#2 编号引用卡片与底部常驻 AI 对话栏，以及带 AI 验证修复标记的安全发布确认" />
</p>

<table>
  <tbody>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>多仓库收件箱 &amp; AI 报告</strong><br />
        <sub>PR 分诊、Delta 变更提醒与底部常驻 AI 栏</sub>
      </td>
      <td align="center" width="50%">
        <strong>代码 Diff &amp; <code>#1/#2</code> 引用直问 AI</strong><br />
        <sub>点击任意行号或草稿 <code>Quote</code> 挂起编号引用卡片</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/inbox-report.png" width="420" alt="Review Hub 浅色主题界面：左侧多仓库 Inbox、顶部 Delta Verify 提示、AI Walkthrough、Action Plan 清单与底部常驻 AI 对话栏" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/diff-drafts.png" width="420" alt="Split Diff 视图：行内 Consensus 私人草稿条、未解决 GitHub 线程与底部 AI 栏上方的 #1/#2 编号引用卡片" />
      </td>
    </tr>
    <tr valign="top">
      <td align="center" width="50%">
        <strong>多引擎交叉验证（Cross-Check）</strong><br />
        <sub>Codex + Agy（或 Claude）并发审同一 PR，共识 Bug 一眼高亮</sub>
      </td>
      <td align="center" width="50%">
        <strong>增量复核 &amp; 安全发布把关</strong><br />
        <sub>自动标出 AI 已验证修复的线程，确认后再发往 GitHub</sub>
      </td>
    </tr>
    <tr valign="middle">
      <td align="center" width="50%">
        <img src="./docs/assets/crosscheck.png" width="420" alt="多引擎 Cross-Check 对比视图，展示 OpenAI Codex 与 Antigravity 的共识问题和单引擎发现拆分" />
      </td>
      <td align="center" width="50%">
        <img src="./docs/assets/delta-publish.png" width="420" alt="Publish GitHub Review 确认弹窗，展示待发布草稿清单与 AI verified fixed 已修复线程标记" />
      </td>
    </tr>
  </tbody>
</table>

---

## 为什么做 Review Hub

- **不再让 AI Bot 在团队 PR 里刷屏** — AI 写的 Walkthrough、行内草稿和追问对话全部只存在本机 SQLite。删掉废话、改成你自己的语气、顺手点一下 `nit:`，在你按下确认前，GitHub 上不会多一个字。
- **直接用你已经买过的 Agent，不交二次税** — 自动复用本机 `gh` CLI 登录态以及已经装好的 `claude`、`codex`、`agy`（或自定义 ACP CLI），零额外 API 加价、零第三方云账号。
- **绝不弄脏你当前写代码的目录** — 自动把 PR 精确的 `headSha` 检出到 `~/.review-hub/worktrees/` 下的游离只读 git worktree，同时读入仓库里的 `AGENTS.md`、`CLAUDE.md`、`.github/review*.md` 规则，严格禁止文件写入和危险命令。
- **两个脑子交叉验毒（Cross-Check）** — 一键让 2 个及以上引擎同时审同一个 PR worktree。两边都抓到的真问题直接合并成 **Consensus（共识）** 草稿，单边脑补也能按引擎一眼分辨。
- **作者补提交后，只验“到底修没修好”（Delta Verify Fixes）** — 新 commit 一推送进来，收件箱立即亮起 `Delta` 标记；只看 `lastReviewedSha..headSha` 的增量改动和未解决线程，并在发布弹窗里帮你把已修好的线程标上 **AI verified fixed**。

### 与主流方案对比

| 核心维度 | **Review Hub** | CodeRabbit / Greptile | Graphite | Cerber |
| :--- | :--- | :--- | :--- | :--- |
| **零公屏噪音** | ✅ 本地 SQLite 草稿 + 显式确认后发布 GitHub | ❌ Bot 直接评论在团队 PR | ⚠️ 堆叠 PR 工作流、云端评论 | ❌ 单次 Bot 评论 |
| **零二次订阅** | ✅ 复用本机 `claude` / `codex` / `agy` / ACP CLI | ❌ 按席位 SaaS 付费 | ❌ 按席位 SaaS 付费 | ⚠️ 需自有 API Key / 单模型 |
| **多引擎 Cross-Check** | ✅ 多引擎并发审查 + 共识去重降噪 | ❌ 单厂商流水线 | ❌ 单厂商流水线 | ❌ 单引擎 |
| **隔离 Worktree + Delta 复核** | ✅ 游离只读 Worktree + 增量线程核验 | ⚠️ 云端克隆，重审偏吵 | ❌ 无本地 Agent Worktree | ❌ 仅看 Diff |
| **本地隐私与遥测** | ✅ 仅监听 `127.0.0.1`，零外部遥测 | ❌ 云端代码索引 | ❌ 云端托管 | ⚠️ 部分本地 CLI |

---

## 真实开源 PR 实测案例

我们直接在 Review Hub 里对 **[`honojs/hono#5509`](https://github.com/honojs/hono/pull/5509)**（*fix(proxy): process headers inherited from Request inputs*，commit `09c1cae`，2 个文件 `+122/−10`）并发运行了两个本机只读引擎：**OpenAI Codex CLI（`codex`）** 与 **Antigravity CLI（`agy acp`）**。

| 引擎 | 结论 | 风险 | 实际发现 |
| :--- | :--- | :--- | :--- |
| **OpenAI Codex** (`codex`) | `LGTM` | Low | 确认继承自 `Request` 的 hop-by-hop 头过滤与严格模式 `Connection` 校验逻辑正确，且保留了显式覆盖与 `raw` 优先级。 |
| **Antigravity** (`agy acp`) | `LGTM with Nits` | Low | **`src/helper/proxy/index.ts:175`（nit）：** 当调用方同时传入 `raw` 和 `{ headers: undefined }` 时，`preprocessRequestInit(requestInit)` 会把 `raw` 已处理过的 `headers` 覆盖成 `undefined`，导致 `new Request(input, ...)` 重新继承未处理的 `input.headers`，同时 `!raw` 又跳过了 `processRequestHeaders`。 |
| **Cross-Check 合并结果** | **`LGTM with Nits`** | Low | **0 共识 · 1 单引擎发现** — 在第一个引擎判定 `LGTM` 的情况下，第二个引擎精准抓出一个真实的边界绕过，且零重复噪音。 |

*（全程未向 `honojs/hono` 发送任何评论，所有结果均在临时隔离 SQLite 与只读游离 worktree 中生成。）*

---

## 工作原理

Review Hub 在你本机 `127.0.0.1` 上启动一个轻量的 Node.js 守护进程和 React 驾驶舱界面。点开任意 PR 时，它通过本机 `gh` CLI 拉取 diff 与评论线程，把目标提交检出到一个隔离只读 worktree，再在其中拉起你选定的 Coding Agent CLI。分析结果通过 SSE 实时流回界面并落进本地 SQLite 草稿——在你点击 **Save Pending Review** 或 **Publish Review** 并二次确认前，GitHub 端完全无感知。

---

## 目前支持什么

| 集成对象 | 连接方式 | 支持能力 | 状态 |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | 本地 CLI（`--permission-mode plan`） | 全仓库只读检查、追问对话、Cross-Check、Delta Verify | **已就绪** |
| **OpenAI Codex** (`codex`) | 本地 CLI（`--sandbox read-only`） | 全仓库只读检查、追问对话、Cross-Check、Delta Verify | **已就绪** |
| **Antigravity** (`agy acp`) | ACP JSON-RPC 2.0（stdio） | 交互式只读工具轨迹、会话恢复、Cross-Check、Delta Verify | **已就绪** |
| **Gemini CLI** (`gemini --acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **OpenCode** (`opencode acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **GitHub Copilot CLI** (`copilot --acp`) | 内置 ACP 预设 | 自动探测只读 ACP 审阅、Cross-Check、追问对话 | **已就绪** |
| **自定义 ACP CLI** | 配置里的 `customAcpHarnesses` | 接入任意兼容 ACP 协议的编码 Agent CLI | **已就绪** |
| **GitHub** | 本机 `gh` 登录态 + REST / GraphQL | 多仓库收件箱、Diff 行号校验、`PENDING` 与正式发布、线程 Resolve | **已就绪** |
| **GitLab / Bitbucket** | `ForgeProvider` 抽象接口 | 核心流程已通过 `forge/provider.ts` 解耦 | **计划中** — 欢迎贡献 |

---

## 快速开始

**环境要求：** Node.js `>= 22.0.0`（使用内置 `node:sqlite`，零 C++ 原生编译）、`git`、已完成 `gh auth login` 的 GitHub CLI，以及至少一个本地 Agent CLI（`claude`、`codex`、`agy`、`gemini`、`opencode`、`copilot` 或自定义 ACP）。

```bash
# 无需登录 gh 或安装 Agent，先用内置模拟数据秒起体验
npx @deanchensj/review-hub serve --demo

# 检查 gh 登录态与本机自动检测到的 Agent 引擎
npx @deanchensj/review-hub doctor

# 启动本地驾驶舱（默认 http://127.0.0.1:4317；macOS 与 Linux 自动打开浏览器）
npx @deanchensj/review-hub
```

也可以直接点击 **[▶ 10 秒在线可点 Demo](https://deanchensj.github.io/review-hub/)** 在浏览器里体验（GitHub Pages 静态构建，零安装）。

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
| `review-hub [serve] [--port <n>] [--no-open] [--demo]` | 启动本地服务与 Web UI（默认端口 `4317`；macOS 与 Linux 默认自动打开浏览器，传入 `--no-open` 可关闭；`--demo` 使用内置模拟数据体验） |
| `review-hub doctor` | 检查 `gh` 登录态与本机可用的编码 Agent 引擎 |
| `review-hub inbox [--limit <n>] [--scope <all\|requested\|my_repos\|authored>]` | 在终端列出 GitHub PR 收件箱 |
| `review-hub pr <url\|owner/repo#num> [--harness <id>] [--model <id>]` | 对指定 PR 运行一次单引擎 AI Review |
| `review-hub verify <url\|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>]` | 运行增量 Delta Verify Fixes 修复核验 |
| `review-hub stats` | 打印本地各引擎采纳精度统计 |
| `review-hub --version` / `-v` | 打印 CLI 版本号 |

### 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `j` / `k` | 切换到上一个 / 下一个 PR |
| `1` / `2` | 切换标签页（**Report** / **Files**） |
| `c` | 聚焦底部常驻 AI 对话栏 |
| `s` | 收藏 / 标记深度审阅当前 PR |
| `d` | 切换 Diff 专注模式 |
| `Cmd / Ctrl + Enter` | 保存草稿编辑或发送对话 |
| `?` | 显示快捷键帮助面板 |
| `Esc` | 关闭当前弹窗或对话面板 |

### 配置说明（`~/.review-hub/config.json`）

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

1. **分诊多仓库收件箱** — 在 `All`、`Requested`、`My Repos`、`Authored` 间切换，添加自己关注的仓库，并一眼锁定带 `Delta` 标记的新增提交 PR。
2. **单引擎速审或双引擎 Cross-Check** — 查看 AI 给出的整体 Verdict / Risk、Walkthrough、可折叠的只读工具调用轨迹，以及 **Action Plan Checklist**。
3. **在 Split Diff 里改草稿、用 `#1/#2` 引用行号直问 AI** — 点进 `Files` 对照源码，点击任意行号（含 `-` 删除行、`Shift+Click` 多行范围）或草稿上的 **Quote** 按钮，即可把带 `#1/#2` 编号和独立输入框的引用卡片挂在底部 AI 栏上方；也能随手开关评论、切 `nit:` 语气，或按 `c` 直接对着只读 worktree 追问逻辑漏洞。
4. **先存 Pending 或确认后直接发布** — 在底部私密栏点发布，统一核对所有启用的评论与 **AI verified fixed** 线程后再真正提交到 GitHub。

---

## 隐私与安全

Review Hub 从架构层确保你的代码与审阅草稿只留在自己的机器上：

- **严格回环绑定 + 每会话鉴权** — HTTP/SSE 服务仅监听 `127.0.0.1`，所有 `/api/*` 请求均强制校验每次启动随机生成的 Bearer Token，以及 `Origin` 和 `Sec-Fetch-Site` 来源头。
- **只读沙箱执行** — 所有 Agent 均在游离 worktree 中以只读权限启动，默认拒绝文件修改和危险 Shell 请求。
- **零 Shell 字符串拼接** — `git`、`gh` 与各 Agent CLI 均通过 `execFile` / `spawn`（`shell: false`）以参数数组调用，并对仓库名、PR 号和 SHA 做严格格式校验。
- **零外部遥测** — 本机各引擎的采纳率统计（`kept_verbatim`、`edited`、`dropped`）只保存在本地 SQLite 中（可通过 `review-hub stats` 查看），绝不向外发送任何数据。

---

## 常见问题

### Review Hub 会把我的私有代码发给第三方中转服务器吗？

不会。Review Hub 完全运行在你本机的 `127.0.0.1` 上：GitHub 读写直接走你本机的 `gh` CLI 凭据，AI 审阅直接调用你本机安装的 Agent CLI，中间没有任何 Review Hub 云端服务。

### 我已经有 Claude Code、Codex 或 Antigravity 了，还需要配额外 API Key 吗？

不需要。只要 `claude`、`codex` 或 `agy` 在你终端里本身能跑通，Review Hub 就能通过 `review-hub doctor` 自动识别并直接复用你现有的登录态或订阅。

### 审别人的 PR 会把我本地没提交的分支切乱吗？

绝对不会。Review Hub 要么基于本地仓库另外拉出一个游离 worktree（精准停在 PR 的 `headSha`），要么在 `~/.review-hub/repos/` 维护独立裸仓库缓存。你当前工作的目录和未提交改动丝毫不受影响。

### PR 作者又推了新 commit 甚至 force-push 怎么办？

Review Hub 会持续比对 `lastReviewedSha` 和最新的 `headSha`，一旦变化就在列表和报告页显示 `Delta` 提醒。点击 **Verify Fixes** 只会聚焦新提交区间与未解决线程；即使遇到 force-push 重写历史，也会平滑回退到完整 diff 复核。

### 同时跑两个引擎 Cross-Check 会不会刷出一堆重复评论？

不会。多引擎并发跑完后，Review Hub 会按文件路径、相近行号窗口（`±3` 行）和语义词法重合度自动归并去重，把两边都认定的问题合并成一条 **Consensus** 草稿，同时保留来源引擎标注。

---

## 参与贡献

欢迎各种 PR —— 尤其是新的 `ForgeProvider` 适配（GitLab、Bitbucket）、更多 ACP 引擎预设以及交互体验打磨。提交前请先阅读 [ARCHITECTURE.md](./ARCHITECTURE.md) 了解架构契约，并遵循 [AGENTS.md](./AGENTS.md) 中的 Git Worktree 与 PR 工作流规范。

---

<p align="center">
  <strong>觉得 Review Hub 好用？</strong><br />
  <a href="https://github.com/DeanChensj/review-hub"><strong>★ 点个 Star 支持一下</strong></a>，不错过后续更新。<br /><br />
  <a href="https://github.com/DeanChensj/review-hub/stargazers"><img src="https://img.shields.io/github/stars/DeanChensj/review-hub.svg?style=social" alt="Star DeanChensj/review-hub on GitHub" /></a>
</p>
