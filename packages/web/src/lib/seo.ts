export const SITE_URL = 'https://deanchen.me/review-hub/';
export const REPO_URL = 'https://github.com/DeanChensj/review-hub';
export const NPM_URL = 'https://www.npmjs.com/package/@review-hub/cli';
export const OG_IMAGE_URL = 'https://deanchen.me/review-hub/og-card.png';

export const SEO_TITLE =
  'Review Hub — Local-First AI GitHub PR & Self-Review Cockpit';
export const SEO_DESCRIPTION =
  'Local-first AI code review cockpit for GitHub PRs and local git diffs. Reuse Claude Code, Codex, Copilot, Gemini & DeepSeek CLIs with zero bot spam.';
export const SOCIAL_DESCRIPTION =
  'Reuse your local Claude Code, Codex, Antigravity, Copilot, Gemini, OpenCode & DeepSeek CLIs for private GitHub PR and local self-review. 100% local SQLite, zero bot spam.';
export const OG_IMAGE_ALT =
  'Review Hub local-first AI PR and self-review cockpit showing a syntax-highlighted diff, confidence-scored multi-agent Cross-Check consensus drafts, and private publish controls';

export interface SeoFaqItem {
  question: string;
  answer: string;
}

export const SEO_FAQS: SeoFaqItem[] = [
  {
    question: 'Can I review my own local changes before opening a GitHub PR?',
    answer:
      'Yes. Run review-hub local inside any git repository (or start review-hub serve there) to self-review your feature branch, linked worktrees, uncommitted edits, or --staged diff with no gh login needed. Agents still run strictly read-only, you get Cross-Check, #1/#2 quote chat, and Delta Verify as you iterate, and Copy Fix Prompt lets you paste curated fixes back into Claude Code, Codex, or Antigravity.',
  },
  {
    question:
      'Does Review Hub send my private code through a third-party server?',
    answer:
      'No. Review Hub runs completely on your machine (127.0.0.1). GitHub reads and writes go directly through your own local gh CLI credentials, and AI reviews run directly through the local coding agent CLI you choose.',
  },
  {
    question:
      'I already have Claude Code, Codex, or Antigravity — do I need extra API keys?',
    answer:
      'No. If claude, codex, or agy already works in your terminal, Review Hub detects it automatically via review-hub doctor and uses your existing login or subscription as-is.',
  },
  {
    question:
      "Will reviewing someone else's PR mess up my current local git branch?",
    answer:
      'Never. Review Hub either creates a detached worktree from an existing local clone pointing at the exact PR headSha or maintains a separate bare cache under ~/.review-hub/repos/. Your active working directory and uncommitted changes stay untouched.',
  },
  {
    question:
      'What happens when the PR author pushes new commits or force-pushes?',
    answer:
      'Review Hub compares lastReviewedSha with the new headSha and flags the PR with a Delta badge. Clicking Verify Fixes inspects only the incremental commit range alongside unresolved GitHub threads, and falls back gracefully to the full PR diff if a force-push rewrote history.',
  },
  {
    question: 'How does Multi-Harness Cross-Check avoid duplicate noise?',
    answer:
      'When you run two or more harnesses together, Review Hub groups overlapping findings by file, nearby lines (±3), and content similarity into a single Consensus draft while keeping each engine’s original wording so you can compare and switch inline.',
  },
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeBasePath(basePath: string): string {
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function buildJsonLd(opts: {
  appVersion: string;
}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        '@id': `${SITE_URL}#software`,
        name: 'Review Hub',
        alternateName: '@review-hub/cli',
        url: SITE_URL,
        description: SEO_DESCRIPTION,
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'Code Review Tool',
        operatingSystem: 'macOS, Linux',
        softwareRequirements: 'Node.js >= 22.0.0, git',
        softwareVersion: opts.appVersion,
        license: 'https://www.apache.org/licenses/LICENSE-2.0',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        downloadUrl: NPM_URL,
        installUrl: NPM_URL,
        screenshot: OG_IMAGE_URL,
        image: OG_IMAGE_URL,
        author: {
          '@type': 'Person',
          name: 'Dean Chen',
          url: 'https://github.com/DeanChensj',
        },
        sameAs: [REPO_URL, NPM_URL],
        featureList: [
          'Private local SQLite review drafts with zero GitHub bot spam',
          'Local self-review for git branches, linked worktrees, uncommitted and staged diffs',
          'Multi-agent Cross-Check consensus across Claude Code, Codex, Antigravity, Gemini CLI, OpenCode, GitHub Copilot CLI, and DeepSeek Harness',
          'Incremental Delta Verify Fixes for follow-up commits and unresolved threads',
          'Isolated detached read-only git worktrees leaving active branches untouched',
          'Standalone zero-dependency offline HTML review report export with Mermaid diagrams',
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}#website`,
        name: 'Review Hub',
        url: SITE_URL,
        inLanguage: 'en',
      },
    ],
  };
}

export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildSeoHeadTags(opts: {
  demoMode: boolean;
  basePath: string;
  appVersion: string;
}): string {
  const lines: string[] = [
    `<meta name="description" content="${escapeHtml(SEO_DESCRIPTION)}" />`,
    '<meta name="application-name" content="Review Hub" />',
    '<meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)" />',
    '<meta name="theme-color" content="#0D1117" media="(prefers-color-scheme: dark)" />',
  ];

  if (!opts.demoMode) {
    lines.push('<meta name="robots" content="noindex, nofollow" />');
    return lines.map((line) => `    ${line}`).join('\n');
  }

  const normalizedBase = normalizeBasePath(opts.basePath);
  const jsonLd = serializeJsonLd(
    buildJsonLd({ appVersion: opts.appVersion }),
  );

  lines.push(
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />',
    '<meta name="author" content="Dean Chen" />',
    '<meta name="keywords" content="AI code review, GitHub PR review, Claude Code PR review, Codex code review, local-first code review, self-review git diff, multi-agent cross-check, ACP coding agents, GitHub Copilot CLI, DeepSeek Harness, Gemini CLI, OpenCode, developer tools" />',
    `<link rel="canonical" href="${SITE_URL}" />`,
    `<link rel="sitemap" type="application/xml" title="Sitemap" href="${SITE_URL}sitemap.xml" />`,
    `<link rel="alternate" type="text/plain" title="LLMs.txt" href="${SITE_URL}llms.txt" />`,
    `<link rel="manifest" href="${escapeHtml(`${normalizedBase}site.webmanifest`)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:locale" content="en_US" />',
    '<meta property="og:site_name" content="Review Hub" />',
    `<meta property="og:title" content="${escapeHtml(SEO_TITLE)}" />`,
    `<meta property="og:description" content="${escapeHtml(SOCIAL_DESCRIPTION)}" />`,
    `<meta property="og:url" content="${SITE_URL}" />`,
    `<meta property="og:image" content="${OG_IMAGE_URL}" />`,
    '<meta property="og:image:type" content="image/png" />',
    '<meta property="og:image:width" content="2560" />',
    '<meta property="og:image:height" content="1280" />',
    `<meta property="og:image:alt" content="${escapeHtml(OG_IMAGE_ALT)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    '<meta name="twitter:creator" content="@deanchensj" />',
    `<meta name="twitter:title" content="${escapeHtml(SEO_TITLE)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(SOCIAL_DESCRIPTION)}" />`,
    `<meta name="twitter:image" content="${OG_IMAGE_URL}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtml(OG_IMAGE_ALT)}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  );

  return lines.map((line) => `    ${line}`).join('\n');
}

export function buildNoscriptFallback(opts: { demoMode: boolean }): string {
  if (!opts.demoMode) {
    return '    <noscript><p>Review Hub requires JavaScript to run the local cockpit UI.</p></noscript>';
  }

  const faqHtml = SEO_FAQS.map(
    (item) =>
      `        <h3>${escapeHtml(item.question)}</h3>\n        <p>${escapeHtml(item.answer)}</p>`,
  ).join('\n');

  return `    <noscript>
      <main>
        <h1>${escapeHtml(SEO_TITLE)}</h1>
        <p>${escapeHtml(SEO_DESCRIPTION)} Review Hub runs strictly on 127.0.0.1 using your existing local coding agent CLIs and gh login, keeping all AI drafts in local SQLite until you publish or copy a Fix Prompt.</p>
        <h2>Core Capabilities</h2>
        <ul>
          <li>Private local SQLite drafts — edit, trim, or delete AI findings before anything touches GitHub.</li>
          <li>Local Self-Review — review local branches, linked worktrees, uncommitted changes, or staged diffs with zero GitHub auth required.</li>
          <li>Multi-Agent Cross-Check — run two or more CLIs concurrently and merge consensus findings with original wording comparison.</li>
          <li>Delta Verify Fixes — scope follow-up checks to new commits and unresolved GitHub review threads.</li>
          <li>Isolated Read-Only Worktrees — check out PRs into detached copies with file writes and destructive commands blocked.</li>
          <li>Offline HTML Reports — export standalone zero-dependency .html reports with Mermaid diagrams and dark mode.</li>
        </ul>
        <h2>Supported AI Coding Agent CLIs</h2>
        <ul>
          <li>Claude Code (claude)</li>
          <li>OpenAI Codex (codex)</li>
          <li>Antigravity (agy acp)</li>
          <li>Gemini CLI (gemini --acp)</li>
          <li>OpenCode (opencode acp)</li>
          <li>GitHub Copilot CLI (copilot --acp)</li>
          <li>DeepSeek Harness (dsh --profile acp)</li>
          <li>Custom ACP-compatible coding agent CLIs</li>
        </ul>
        <h2>Quick Start</h2>
        <pre><code>npx @review-hub/cli serve --demo
npx @review-hub/cli local
npx @review-hub/cli doctor
npx @review-hub/cli</code></pre>
        <section>
          <h2>Frequently Asked Questions</h2>
${faqHtml}
        </section>
        <h2>Links</h2>
        <ul>
          <li><a href="${REPO_URL}">GitHub Repository</a></li>
          <li><a href="${NPM_URL}">npm Package (@review-hub/cli)</a></li>
          <li><a href="${REPO_URL}/blob/main/README.zh-CN.md">简体中文文档 (Chinese README)</a></li>
          <li><a href="${REPO_URL}/blob/main/ARCHITECTURE.md">Architecture Guide</a></li>
        </ul>
      </main>
    </noscript>`;
}

export function transformIndexHtmlForSeo(
  html: string,
  opts: { demoMode: boolean; basePath: string; appVersion: string },
): string {
  const headTags = buildSeoHeadTags(opts);
  const noscript = buildNoscriptFallback({ demoMode: opts.demoMode });

  const withHead = /[ \t]*<\/head>/i.test(html)
    ? html.replace(/[ \t]*<\/head>/i, () => `${headTags}\n  </head>`)
    : `${headTags}\n${html}`;

  return /[ \t]*<\/body>/i.test(withHead)
    ? withHead.replace(/[ \t]*<\/body>/i, () => `${noscript}\n  </body>`)
    : `${withHead}\n${noscript}`;
}

export function buildSitemapXml(lastmod?: string): string {
  const resolvedLastmod = lastmod ?? new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_URL}</loc>
    <lastmod>${escapeHtml(resolvedLastmod)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;
}

export function buildRobotsTxt(): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`;
}

export function buildLlmsTxt(appVersion: string): string {
  return `# Review Hub

> Local-first AI code review cockpit for GitHub PRs and local git self-review. Reuse Claude Code, OpenAI Codex, Antigravity, Gemini CLI, OpenCode, GitHub Copilot CLI, DeepSeek Harness, and custom ACP CLIs with zero bot spam, multi-engine Cross-Check consensus, and offline HTML reports.

Current version: ${appVersion} | License: Apache-2.0 | Platforms: macOS, Linux | Runtime: Node.js >= 22.0.0

## Core Capabilities

- **Private drafts by default**: AI walkthroughs, inline draft comments, and follow-up chats stay strictly in local SQLite until you explicitly save a pending review or publish to GitHub.
- **Local Self-Review (\`review-hub local\`)**: Review local git branches, linked worktrees, uncommitted changes, or \`--staged\` diffs with zero GitHub authentication required, and copy curated fixes via **Copy Fix Prompt**.
- **Multi-Agent Cross-Check**: Run two or more coding agent CLIs concurrently on the same PR or local diff; overlapping findings merge into Consensus drafts while keeping each engine's original wording.
- **Delta Verify Fixes**: Automatically detects follow-up commits (\`lastReviewedSha..headSha\`), focuses verification on new changes and unresolved threads, and falls back to full diffs after force-pushes.
- **Isolated Read-Only Worktrees**: Checks out GitHub PRs into detached read-only worktrees under \`~/.review-hub/worktrees/\` with file writes and destructive shell calls blocked.
- **Standalone Offline HTML Reports**: Export any PR or local self-review to a zero-dependency interactive \`.html\` file with embedded Mermaid diagrams, inline diff context, dark mode, and print/PDF support.

## Supported Agent CLIs

- **Claude Code** (\`claude\`) — \`--permission-mode dontAsk\` read-only tool allowlist
- **OpenAI Codex** (\`codex\`) — \`--sandbox read-only\`
- **Antigravity** (\`agy acp\`) — ACP JSON-RPC 2.0 over stdio
- **Gemini CLI** (\`gemini --acp\`) — built-in ACP preset
- **OpenCode** (\`opencode acp\`) — built-in ACP preset
- **GitHub Copilot CLI** (\`copilot --acp\`) — built-in ACP preset
- **DeepSeek Harness** (\`dsh --profile acp\`) — built-in ACP preset (\`DSH_PERMISSION_MODE=read-only\`)
- **Custom ACP CLIs** — configurable via \`customAcpHarnesses\` in \`~/.review-hub/config.json\`

## Quick Start

\`\`\`bash
# Try immediately with simulated demo data (no gh login or agent CLI required)
npx @review-hub/cli serve --demo

# Self-review your current local branch or uncommitted changes
npx @review-hub/cli local

# Check gh authentication and auto-detected local agent CLIs
npx @review-hub/cli doctor

# Start the localhost cockpit on http://127.0.0.1:4317
npx @review-hub/cli
\`\`\`

## Privacy & Security

- Binds strictly to \`127.0.0.1\` with a per-session Bearer token plus strict \`Origin\` / \`Sec-Fetch-Site\` validation.
- Zero external telemetry; local precision stats (\`review-hub stats\`) stay in SQLite under \`~/.review-hub/\`.
- Read-only agent execution, \`shell: false\` subprocess invocation, and \`<untrusted_input>\` prompt isolation boundaries.
- Publish safety guardrails detect PR head SHA drift and existing GitHub \`PENDING\` reviews before posting.

## Links

- [Interactive Demo](${SITE_URL}): Zero-install 10-second interactive demo running in the browser
- [GitHub Repository](${REPO_URL}): Source code, issues, and releases
- [npm Package (@review-hub/cli)](${NPM_URL}): CLI distribution via \`npx @review-hub/cli\`
- [Architecture Guide](${REPO_URL}/blob/main/ARCHITECTURE.md): System design, routes, and security contracts
- [Default Review Skill](${REPO_URL}/blob/main/docs/DEFAULT_REVIEW_SKILL.md): Built-in high-signal review rubric
- [Chinese README (简体中文)](${REPO_URL}/blob/main/README.zh-CN.md): Full Chinese documentation
`;
}

export function buildWebManifest(basePath: string): string {
  const normalizedBase = normalizeBasePath(basePath);
  const manifest = {
    name: 'Review Hub',
    short_name: 'Review Hub',
    description: SEO_DESCRIPTION,
    start_url: normalizedBase,
    scope: normalizedBase,
    display: 'standalone',
    background_color: '#0D1117',
    theme_color: '#0D1117',
    icons: [
      {
        src: `${normalizedBase}favicon.svg`,
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
