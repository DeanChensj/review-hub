import { describe, expect, it } from 'vitest';
import {
  buildHtmlReportFilename,
  extractDiffSnippet,
  normalizeMermaidSource,
  renderHtmlReviewReport,
  REVIEW_HUB_REPO_URL,
} from './html-report.js';
import type { DiffFile, DraftComment } from './types.js';

const sampleDiffFiles: DiffFile[] = [
  {
    path: 'src/webhooks/stripe.ts',
    status: 'modified',
    additions: 3,
    deletions: 1,
    isBinary: false,
    patch: [
      '@@ -36,6 +36,8 @@ export async function handleWebhook(req: Request) {',
      '   const existing = await store.findByEventId(event.id);',
      '   if (existing?.status === "processed") return new Response("ok");',
      '-  const ok = await redis.set(lockKey, "1");',
      '+  const ok = await redis.set(lockKey, "1", { ex: 60 });',
      '+  if (!ok) return new Response("locked", { status: 409 });',
      '   await ledger.apply(event);',
      ' }',
    ].join('\n'),
  },
];

const sampleDrafts: DraftComment[] = [
  {
    id: 'd1',
    prId: 'github:acme/pay#42',
    sessionId: 's1',
    file: 'src/webhooks/stripe.ts',
    line: 38,
    side: 'RIGHT',
    severity: 'blocking',
    confidence: 95,
    body: 'Pass `nx: true` so concurrent retries cannot overwrite the lock.',
    originalBody: 'Pass `nx: true` so concurrent retries cannot overwrite the lock.',
    isNit: false,
    enabled: true,
    source: 'consensus',
    harnessIds: ['codex', 'agy'],
    status: 'active',
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
  },
  {
    id: 'd2',
    prId: 'github:acme/pay#42',
    sessionId: 's1',
    file: 'src/webhooks/stripe.ts',
    line: 40,
    side: 'RIGHT',
    severity: 'nit',
    confidence: 82,
    body: 'nit: Add a comment explaining the 60s lock TTL.',
    originalBody: 'nit: Add a comment explaining the 60s lock TTL.',
    isNit: true,
    enabled: false,
    source: 'ai',
    harnessIds: ['agy'],
    status: 'disabled',
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
  },
];

describe('html-report', () => {
  it('builds safe filenames for PR and local targets', () => {
    expect(
      buildHtmlReportFilename({
        targetKind: 'pr',
        owner: 'Acme Org',
        repo: 'pay_api',
        number: 42,
        headSha: 'abcdef1234567',
      }),
    ).toBe('review-acme-org-pay-api-42-abcdef1.html');

    expect(
      buildHtmlReportFilename({
        targetKind: 'local',
        repoName: 'my-repo',
        branch: 'feat/html-report',
        headSha: '9876543210',
      }),
    ).toBe('review-my-repo-feat-html-report-9876543.html');
  });

  it('extracts diff context snippet with highlighted target line', () => {
    const snippet = extractDiffSnippet(
      sampleDiffFiles,
      'src/webhooks/stripe.ts',
      38,
      'RIGHT',
      2,
    );
    expect(snippet.length).toBeGreaterThan(0);
    const target = snippet.find((l) => l.isTarget);
    expect(target).toMatchObject({
      type: 'add',
      newLine: 38,
      text: '  const ok = await redis.set(lockKey, "1", { ex: 60 });',
    });
  });

  it('renders self-contained HTML with confidence badges, deduplicated header, Mermaid SVG, and CLI fallback', () => {
    const diagramCode = 'flowchart LR\n  A["Before"] --> B["After"]';
    const secondDiagram = 'sequenceDiagram\n  A->>B: ping';
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'acme/pay#42 — Harden Stripe webhook locks',
      url: 'https://github.com/acme/pay/pull/42',
      author: 'alice',
      baseRef: 'main',
      headRef: 'feat/locks',
      headSha: 'abcdef1234567',
      additions: 3,
      deletions: 1,
      changedFiles: 1,
      verdict: 'Needs Work',
      risk: 'High',
      summary: 'Redis lock omits NX flag.',
      walkthroughMarkdown: [
        '## Verdict',
        'Needs Work',
        '',
        '## Mental Model & Change Map',
        '- Tightens webhook locking in `src/webhooks/stripe.ts`.',
        '',
        '```mermaid',
        diagramCode,
        '```',
        '',
        '```mermaid',
        secondDiagram,
        '```',
        '',
        '| Scenario | Before | After |',
        '| --- | --- | --- |',
        '| Retry | Double apply | Locked |',
      ].join('\n'),
      drafts: sampleDrafts,
      diffFiles: sampleDiffFiles,
      contextSources: [{ path: 'AGENTS.md', source: 'repo', kind: 'agent-md' }],
      mermaidSvgs: {
        [normalizeMermaidSource(diagramCode)]: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      },
      generatedAt: '2026-12-20T12:00:00Z',
    });

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Needs Work');
    expect(html).toContain('Risk: High');
    expect(html).toContain('Redis lock omits NX flag.');
    expect(html).toContain('95%');
    expect(html).toContain('82%');
    expect(html).toContain('class="rh-layout rh-layout-compact"');
    expect(html).toContain('class="rh-footer rh-footer-compact"');
    expect(html).not.toContain('class="rh-sidebar"');
    expect(html).not.toContain('class="rh-filter-bar"');
    expect(html).toContain('Consensus · codex+agy');
    expect(html).toContain('rh-diff-target');
    expect(html).toContain('id="sec-mental-model-change-map"');
    expect(html).not.toContain('id="sec-verdict"');
    expect(html).toContain('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    expect(html).toContain('Mermaid source');
    expect(html).toContain('Sequence Diagram');
    expect(html).toContain('<td style="text-align:left">Double apply</td>');
    // Inline brand logo and favicon, zero external CDN references
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,');
    expect(html).toContain('id="rh-brand-bg"');
    expect(html).toContain(
      `<a class="rh-logo" href="${REVIEW_HUB_REPO_URL}" target="_blank" rel="noopener noreferrer" title="Review Hub on GitHub" aria-label="Review Hub on GitHub">`,
    );
    expect(html).toContain(
      `Reviewed locally with <a href="${REVIEW_HUB_REPO_URL}" target="_blank" rel="noopener noreferrer">Review Hub</a> — 100% offline, zero external telemetry.`,
    );
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=(["'])(?!data:image\/svg\+xml,)[^"']*\1/i);
  });

  it('escapes XSS payloads and strips unsafe URLs and malicious SVGs', () => {
    const diagramCode = 'flowchart LR\n  A["X"] --> B["Y"]';
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Bad <script>alert(1)</script> PR',
      url: 'javascript:alert(1)',
      baseRef: 'main',
      headRef: 'feat/xss',
      headSha: '1234567',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      verdict: 'LGTM',
      risk: 'Low',
      summary: '<img src=x onerror=alert(2)>',
      walkthroughMarkdown: [
        'Click [evil](javascript:alert(3)) or <script>alert(4)</script>.',
        '',
        '```mermaid',
        diagramCode,
        '```',
      ].join('\n'),
      drafts: [
        {
          ...sampleDrafts[0]!,
          body: 'Watch out for <script>alert(5)</script>',
        },
      ],
      mermaidSvgs: {
        [normalizeMermaidSource(diagramCode)]: '<svg><script>alert(6)</script></svg>',
      },
    });

    expect(html).not.toContain('<script>alert(');
    expect(html).not.toContain('javascript:alert(');
    expect(html).not.toContain('<img src=x onerror=alert(2)>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;script&gt;alert(4)&lt;/script&gt;');
    expect(html).toContain('&lt;script&gt;alert(5)&lt;/script&gt;');
    // Malicious SVG falls back to escaped source card
    expect(html).toContain('rh-mermaid-fallback');
  });

  it('keeps DOM IDs unique, preserves link URLs with __ / * / ~~, rejects trailing SVG markup, and stamps svg theme', () => {
    const diagramCode = 'flowchart LR\n  A["Dark"] --> B["Node"]';
    const trailingSvg = 'flowchart LR\n  X["1"] --> Y["2"]';
    const dataUriSvg = 'flowchart LR\n  M["1"] --> N["2"]';
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Edge case PR',
      baseRef: 'main',
      headRef: 'feat/edge',
      headSha: 'abc1234',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      verdict: 'LGTM with Nits',
      risk: 'Low',
      summary: 'Updates `MAX__RETRY__COUNT` safely.',
      theme: 'dark',
      walkthroughMarkdown: [
        '## Summary',
        'Ignored duplicate',
        '',
        '## Details',
        'See [docs](https://example.com/foo__bar__baz*x*~~y~~) and `MAX__RETRY__COUNT` (also MAX__RETRY__COUNT).',
        '',
        '```ts',
        'const a = 1;',
        '```',
        '',
        '```mermaid',
        diagramCode,
        '```',
        '',
        '```mermaid',
        trailingSvg,
        '```',
        '',
        '```mermaid',
        dataUriSvg,
        '```',
      ].join('\n'),
      drafts: [
        {
          ...sampleDrafts[0]!,
          id: 'd-code-1',
          body: 'Try:\n```ts\nconst b = 2;\n```',
        },
        {
          ...sampleDrafts[1]!,
          id: 'd-code-2',
          body: 'Or:\n```ts\nconst c = 3;\n```',
        },
      ],
      mermaidSvgs: {
        [normalizeMermaidSource(diagramCode)]: '<svg viewBox="0 0 10 10"></svg>',
        [normalizeMermaidSource(trailingSvg)]: '<svg></svg><img src=x onerror=alert(1)>',
        [normalizeMermaidSource(dataUriSvg)]: '<svg><a href="data:text/html,<script>1</script>">x</a></svg>',
      },
    });

    // Unique code block IDs across walkthrough + multiple drafts
    const codeIds = Array.from(html.matchAll(/id="(rh-code-\d+)"/g)).map((m) => m[1]);
    expect(codeIds).toHaveLength(3);
    expect(new Set(codeIds).size).toBe(3);

    // URL and snake_case identifier remain intact
    expect(html).toContain('href="https://example.com/foo__bar__baz*x*~~y~~"');
    expect(html).toContain('MAX__RETRY__COUNT');
    expect(html).not.toContain('MAX<strong>RETRY</strong>COUNT');
    // Inline code in summary renders as <code>
    expect(html).toContain('<code class="rh-inline-code">MAX__RETRY__COUNT</code>');

    // Valid dark SVG gets data-svg-theme="dark"; unsafe SVGs fall back
    expect(html).toContain('data-svg-theme="dark"');
    expect(html).not.toContain('onerror=alert(1)');
    expect(html).not.toContain('data:text/html');
    const fallbackMatches = html.match(/rh-mermaid-fallback/g) ?? [];
    expect(fallbackMatches).toHaveLength(2);
  });

  it('uses full 2-column layout and progressive filter bar (without redundant ≥80%) for larger reviews', () => {
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Large refactor PR',
      baseRef: 'main',
      headRef: 'feat/large',
      headSha: 'abc1234',
      additions: 240,
      deletions: 80,
      changedFiles: 5,
      verdict: 'Needs Work',
      risk: 'High',
      summary: 'Refactors lock acquisition and error handling.',
      walkthroughMarkdown: '## Mental Model\n- Details\n\n## Reading Order\n- File 1\n\n## Verification\n- Checked',
      drafts: [
        sampleDrafts[0]!,
        sampleDrafts[1]!,
        { ...sampleDrafts[0]!, id: 'd3', line: 45, severity: 'blocking', confidence: 91 },
        { ...sampleDrafts[1]!, id: 'd4', line: 50, severity: 'style', confidence: 84, enabled: true },
      ],
      diffFiles: sampleDiffFiles,
    });

    expect(html).not.toContain('class="rh-layout rh-layout-compact"');
    expect(html).toContain('class="rh-sidebar"');
    expect(html).toContain('class="rh-filter-bar"');
    expect(html).toContain('data-filter="confidence" data-value="90"');
    expect(html).not.toContain('data-value="80"');
    expect(html).not.toContain('≥80%');
  });

  it('handles empty diffFiles with many changedFiles and omits useless filter controls', () => {
    const emptyDiffManyFiles = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Metadata-only large PR',
      baseRef: 'main',
      headRef: 'feat/big',
      headSha: 'abc1234',
      additions: 300,
      deletions: 50,
      changedFiles: 12,
      verdict: 'LGTM',
      risk: 'Medium',
      summary: 'Large PR where patch list was omitted.',
      walkthroughMarkdown: '## Overview\n- Summary',
      drafts: [sampleDrafts[0]!],
      diffFiles: [],
    });
    expect(emptyDiffManyFiles).not.toContain('class="rh-layout rh-layout-compact"');
    expect(emptyDiffManyFiles).toContain('class="rh-sidebar"');

    const uniformDrafts = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Uniform severity PR',
      baseRef: 'main',
      headRef: 'feat/uniform',
      headSha: 'abc1234',
      additions: 120,
      deletions: 20,
      changedFiles: 4,
      verdict: 'Needs Work',
      risk: 'High',
      summary: 'Four blocking findings with identical confidence.',
      walkthroughMarkdown: '## Overview\n- Summary',
      drafts: [
        { ...sampleDrafts[0]!, id: 'u1', line: 10, severity: 'blocking', confidence: 95, enabled: true },
        { ...sampleDrafts[0]!, id: 'u2', line: 20, severity: 'blocking', confidence: 95, enabled: true },
        { ...sampleDrafts[0]!, id: 'u3', line: 30, severity: 'blocking', confidence: 95, enabled: true },
        { ...sampleDrafts[0]!, id: 'u4', line: 40, severity: 'blocking', confidence: 95, enabled: true },
      ],
    });
    expect(uniformDrafts).not.toContain('class="rh-filter-bar"');

    const twoSeverityDrafts = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Blocking and nit PR',
      baseRef: 'main',
      headRef: 'feat/two-sev',
      headSha: 'abc1234',
      additions: 120,
      deletions: 20,
      changedFiles: 4,
      verdict: 'Needs Work',
      risk: 'Medium',
      summary: 'Blocking and nit findings, no style findings.',
      walkthroughMarkdown: '## Overview\n- Summary',
      drafts: [
        { ...sampleDrafts[0]!, id: 't1', line: 10, severity: 'blocking', confidence: 95, enabled: true },
        { ...sampleDrafts[0]!, id: 't2', line: 20, severity: 'blocking', confidence: 92, enabled: true },
        { ...sampleDrafts[0]!, id: 't3', line: 30, severity: 'nit', confidence: 90, enabled: true },
        { ...sampleDrafts[0]!, id: 't4', line: 40, severity: 'nit', confidence: 91, enabled: true },
      ],
    });
    expect(twoSeverityDrafts).toContain('class="rh-filter-bar"');
    expect(twoSeverityDrafts).toContain('data-filter="severity" data-value="blocking"');
    expect(twoSeverityDrafts).toContain('data-filter="severity" data-value="nit"');
    expect(twoSeverityDrafts).not.toContain('data-filter="severity" data-value="style"');
  });

  it('deduplicates leading Walkthrough heading in TOC and keeps Mermaid foreignObject overflow visible', () => {
    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Dedup TOC test',
      baseRef: 'main',
      headRef: 'feat/toc',
      headSha: 'abc1234',
      additions: 100,
      deletions: 20,
      changedFiles: 5,
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Checks TOC deduplication.',
      walkthroughMarkdown: [
        '## Walkthrough',
        'High level summary.',
        '## Architecture & Flow',
        'Details here.',
      ].join('\n\n'),
      drafts: [sampleDrafts[0]!],
    });
    const tocMatch = html.match(/<nav class="rh-toc"[\s\S]*?<\/nav>/);
    expect(tocMatch).not.toBeNull();
    const toc = tocMatch![0];
    const walkthroughLinks = toc.match(/>Walkthrough<\/a>/g) ?? [];
    expect(walkthroughLinks).toHaveLength(1);
    expect(toc).toContain('>Architecture &amp; Flow</a>');
    expect(html).toContain(
      '.rh-mermaid-canvas svg foreignObject,\n.rh-modal-body svg foreignObject { overflow: visible; }',
    );
  });

  it('sanitizes SVG tags/attributes/URIs strictly without false positives on text nodes', () => {
    const safeTextSvg = 'flowchart LR\n  A["onClick = handler"] --> B["ok"]';
    const entityJsSvg = 'flowchart LR\n  E["1"] --> F["2"]';
    const extUseSvg = 'flowchart LR\n  U["1"] --> V["2"]';
    const styleImportSvg = 'flowchart LR\n  S["1"] --> T["2"]';
    const multiRootSvg = 'flowchart LR\n  M["1"] --> N["2"]';
    const safeUseSvg = 'flowchart LR\n  L["1"] --> R["2"]';

    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'SVG sanitizer test',
      baseRef: 'main',
      headRef: 'feat/svg',
      headSha: 'abc1234',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Checks SVG sanitization.',
      walkthroughMarkdown: [
        safeTextSvg,
        entityJsSvg,
        extUseSvg,
        styleImportSvg,
        multiRootSvg,
        safeUseSvg,
      ]
        .map((c) => `\`\`\`mermaid\n${c}\n\`\`\``)
        .join('\n\n'),
      drafts: [],
      mermaidSvgs: {
        [normalizeMermaidSource(safeTextSvg)]:
          '<svg viewBox="0 0 100 30"><text x="5" y="15">onClick = submitForm</text></svg>',
        [normalizeMermaidSource(entityJsSvg)]:
          '<svg><a href="&#106;avascript:alert(1)">click</a></svg>',
        [normalizeMermaidSource(extUseSvg)]:
          '<svg><use href="https://evil.example/sprite.svg#icon"/></svg>',
        [normalizeMermaidSource(styleImportSvg)]:
          '<svg><style>@import url("https://evil.example/x.css");</style></svg>',
        [normalizeMermaidSource(multiRootSvg)]:
          '<svg viewBox="0 0 1 1"></svg><svg viewBox="0 0 1 1"></svg>',
        [normalizeMermaidSource(safeUseSvg)]:
          '<svg viewBox="0 0 10 10"><defs><rect id="r" width="5" height="5"/></defs><use href="#r"/></svg>',
      },
    });

    expect(html).toContain('<text x="5" y="15">onClick = submitForm</text>');
    expect(html).toContain('<use href="#r"/>');
    expect(html).not.toContain('&#106;avascript:');
    expect(html).not.toContain('evil.example/sprite.svg');
    expect(html).not.toContain('evil.example/x.css');
    const fallbacks = html.match(/rh-mermaid-fallback/g) ?? [];
    expect(fallbacks).toHaveLength(4);
  });

  it('rejects parser-differential, RAWTEXT, CDATA, CSS bypass, feImage, and blocked SVG element payloads while keeping legitimate Mermaid SVGs', () => {
    const blockedCases: Array<[string, string]> = [
      [
        'flowchart LR\n  A1["unquoted-quote"] --> B1["x"]',
        '<svg><g title=x"><svg/onload=alert(4)><b/x="></g></svg>',
      ],
      [
        'flowchart LR\n  A2["fo-style-comment"] --> B2["x"]',
        '<svg><foreignObject><div><style><!-- </style><img src=x onerror=alert(1)> --></style></div></foreignObject></svg>',
      ],
      [
        'flowchart LR\n  A3["fo-style-nested-attr"] --> B3["x"]',
        '<svg><foreignObject><style><a title="</style><img src=x onerror=alert(3)>"></a></style></foreignObject></svg>',
      ],
      [
        'flowchart LR\n  A4["fo-cdata"] --> B4["x"]',
        '<svg><foreignObject><![CDATA[><img src=x onerror=alert(2)>]]></foreignObject></svg>',
      ],
      [
        'flowchart LR\n  A5["style-comment-import"] --> B5["x"]',
        '<svg><style><!-- @import url("https://evil.example/x.css"); --></style></svg>',
      ],
      [
        'flowchart LR\n  A6["style-backslash-escape"] --> B6["x"]',
        '<svg><style>@\\69mport \\75rl("https://evil.example/x.css");</style></svg>',
      ],
      [
        'flowchart LR\n  A7["style-image-set"] --> B7["x"]',
        '<svg><style>.a { background: image-set(url("https://evil.example/x.png") 1x); }</style></svg>',
      ],
      [
        'flowchart LR\n  A8["feimage-external-href"] --> B8["x"]',
        '<svg><filter id="f"><feImage href="https://evil.example/track.png"/></filter></svg>',
      ],
      [
        'flowchart LR\n  A9["animate-href"] --> B9["x"]',
        '<svg><animate attributeName="href" to="javascript:alert(1)"/></svg>',
      ],
      [
        'flowchart LR\n  A10["fo-title"] --> B10["x"]',
        '<svg><foreignObject><title>bad</title></foreignObject></svg>',
      ],
      [
        'flowchart LR\n  A11["title-html"] --> B11["x"]',
        '<svg><title><img src=x onerror=alert(5)></title></svg>',
      ],
      [
        'flowchart LR\n  A12["blocked-xmp"] --> B12["x"]',
        '<svg><xmp>bad</xmp></svg>',
      ],
      [
        'flowchart LR\n  A13["blocked-template"] --> B13["x"]',
        '<svg><template><script>alert(6)</script></template></svg>',
      ],
      [
        'flowchart LR\n  A14["blocked-animate-transform"] --> B14["x"]',
        '<svg><animateTransform attributeName="transform"/></svg>',
      ],
    ];

    const validCases: Array<[string, string]> = [
      [
        'flowchart LR\n  V1["text"] --> W1["ok"]',
        '<svg viewBox="0 0 100 30"><text x="5" y="15">onClick = foo</text></svg>',
      ],
      [
        'flowchart LR\n  V2["fo"] --> W2["ok"]',
        '<svg viewBox="0 0 100 30"><foreignObject width="100" height="30"><div>onClick = foo</div></foreignObject></svg>',
      ],
      [
        'flowchart LR\n  V3["style"] --> W3["ok"]',
        '<svg viewBox="0 0 10 10"><style>.node { fill: #fff; }</style><rect class="node" width="10" height="10"/></svg>',
      ],
    ];

    const allCases = [...blockedCases, ...validCases];
    const mermaidSvgs: Record<string, string> = {};
    for (const [src, svg] of allCases) {
      mermaidSvgs[normalizeMermaidSource(src)] = svg;
    }

    const html = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Strict SVG tokenizer test',
      baseRef: 'main',
      headRef: 'feat/svg-strict',
      headSha: 'abc1234',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'Checks strict SVG sanitization.',
      walkthroughMarkdown: allCases
        .map(([src]) => `\`\`\`mermaid\n${src}\n\`\`\``)
        .join('\n\n'),
      drafts: [],
      mermaidSvgs,
    });

    const fallbacks = html.match(/rh-mermaid-fallback/g) ?? [];
    expect(fallbacks).toHaveLength(blockedCases.length);
    expect(html).not.toContain('onload=alert(4)');
    expect(html).not.toContain('onerror=alert(1)');
    expect(html).not.toContain('onerror=alert(2)');
    expect(html).not.toContain('onerror=alert(3)');
    expect(html).not.toContain('onerror=alert(5)');
    expect(html).not.toContain('evil.example/x.css');
    expect(html).not.toContain('evil.example/x.png');
    expect(html).not.toContain('evil.example/track.png');
    expect(html).not.toContain('javascript:alert(1)');

    for (const [, svg] of validCases) {
      expect(html).toContain(svg);
    }
  });

  it('preserves hunk boundaries, ignores trailing newline empty lines, and matches oldPath in extractDiffSnippet', () => {
    const files: DiffFile[] = [
      {
        path: 'src/new-name.ts',
        oldPath: 'src/old-name.ts',
        status: 'renamed',
        additions: 2,
        deletions: 1,
        isBinary: false,
        patch: [
          '@@ -10,2 +10,2 @@',
          ' line10',
          '-line11-old',
          '+line11-new',
          '@@ -100,2 +100,2 @@',
          ' line100',
          '+line101',
          '',
        ].join('\n'),
      },
    ];

    const snippet = extractDiffSnippet(files, 'src/old-name.ts', 11, 'RIGHT', 3);
    expect(snippet.map((l) => l.text)).toEqual([
      'line10',
      'line11-old',
      'line11-new',
    ]);
    expect(snippet.some((l) => l.text === 'line100')).toBe(false);

    const endSnippet = extractDiffSnippet(files, 'src/new-name.ts', 101, 'RIGHT', 3);
    expect(endSnippet.map((l) => l.text)).toEqual(['line100', 'line101']);
  });

  it('rejects HTML5 comment/PI XSS differentials and unclosed CSS url() while allowing standard XML/comments', () => {
    const diagramCode = 'flowchart LR\n  A --> B';
    const key = normalizeMermaidSource(diagramCode);
    const maliciousSvgs = [
      '<svg><!--><script>alert(1)</script><!-- --></svg>',
      '<svg><!---><script>alert(1)</script><!-- --></svg>',
      '<svg><!-- --!><script>alert(1)</script><!-- --></svg>',
      '<?xml ><script>alert(1)</script> ?><svg></svg>',
      '<svg><style>a { background: url(https://evil.com</style></svg>',
    ];

    for (const bad of maliciousSvgs) {
      const html = renderHtmlReviewReport({
        targetKind: 'pr',
        title: 'Security',
        author: 'alice',
        baseRef: 'main',
        headRef: 'feat/sec',
        headSha: 'abcdef1234567',
        additions: 1,
        deletions: 0,
        changedFiles: 1,
        verdict: 'LGTM',
        risk: 'Low',
        summary: 'ok',
        walkthroughMarkdown: `\`\`\`mermaid\n${diagramCode}\n\`\`\``,
        drafts: [],
        diffFiles: [],
        mermaidSvgs: { [key]: bad },
      });
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('https://evil.com');
    }

    const validSvg = '<?xml version="1.0" encoding="UTF-8"?><svg><!-- safe comment --><text>ok</text></svg>';
    const validHtml = renderHtmlReviewReport({
      targetKind: 'pr',
      title: 'Security',
      author: 'alice',
      baseRef: 'main',
      headRef: 'feat/sec',
      headSha: 'abcdef1234567',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      verdict: 'LGTM',
      risk: 'Low',
      summary: 'ok',
      walkthroughMarkdown: `\`\`\`mermaid\n${diagramCode}\n\`\`\``,
      drafts: [],
      diffFiles: [],
      mermaidSvgs: { [key]: validSvg },
    });
    expect(validHtml).toContain('<!-- safe comment -->');
    expect(validHtml).toContain('<text>ok</text>');
  });
});
