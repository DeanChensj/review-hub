export interface MermaidThemeConfig {
  theme: 'base';
  themeVariables: Record<string, string | boolean>;
}

export function getMermaidThemeConfig(theme: 'light' | 'dark'): MermaidThemeConfig {
  const fontFamily =
    '"Geist Variable", -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';

  if (theme === 'dark') {
    return {
      theme: 'base',
      themeVariables: {
        darkMode: true,
        background: 'transparent',
        fontFamily,
        fontSize: '13px',
        primaryColor: '#1c2128',
        primaryTextColor: '#e6edf3',
        primaryBorderColor: '#3d444d',
        secondaryColor: '#21262d',
        secondaryTextColor: '#c9d1d9',
        secondaryBorderColor: '#30363d',
        tertiaryColor: '#161b22',
        tertiaryTextColor: '#e6edf3',
        tertiaryBorderColor: '#30363d',
        lineColor: '#8b949e',
        textColor: '#e6edf3',
        mainBkg: '#1c2128',
        nodeBorder: '#3d444d',
        clusterBkg: '#161b22',
        clusterBorder: '#30363d',
        titleColor: '#e6edf3',
        edgeLabelBackground: '#161b22',
      },
    };
  }

  return {
    theme: 'base',
    themeVariables: {
      darkMode: false,
      background: 'transparent',
      fontFamily,
      fontSize: '13px',
      primaryColor: '#ffffff',
      primaryTextColor: '#1f2328',
      primaryBorderColor: '#d0d7de',
      secondaryColor: '#f6f8fa',
      secondaryTextColor: '#3b434b',
      secondaryBorderColor: '#d0d7de',
      tertiaryColor: '#eff2f5',
      tertiaryTextColor: '#1f2328',
      tertiaryBorderColor: '#d0d7de',
      lineColor: '#656d76',
      textColor: '#1f2328',
      mainBkg: '#ffffff',
      nodeBorder: '#d0d7de',
      clusterBkg: '#f6f8fa',
      clusterBorder: '#d0d7de',
      titleColor: '#1f2328',
      edgeLabelBackground: '#ffffff',
    },
  };
}

const FLOWCHART_HEADER_RE = /^(\s*(?:flowchart|graph)\s+)(TD|TB|LR|RL)(\b.*)$/i;
const SUBGRAPH_HEADER_RE = /^(\s*)subgraph\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*\[(.*?)\])?\s*$/;
const BEFORE_RE = /(?:^|[\s_\-("'])(?:before|old|current|legacy)(?:$|[\s_\-)"'])|(?:原|修改前|改造前)/i;
const AFTER_RE = /(?:^|[\s_\-("'])(?:after|new|updated|proposed|pr)(?:$|[\s_\-)"'])|(?:新|修改后|改造后)/i;

interface MatchedSubgraph {
  id: string;
  label: string;
  headerLineIdx: number;
  endLineIdx: number;
  indent: string;
  hasDirection: boolean;
}

function findMatchedSubgraphs(lines: string[]): MatchedSubgraph[] {
  const result: MatchedSubgraph[] = [];
  const stack: Array<MatchedSubgraph | null> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;

    if (/^subgraph\b/i.test(trimmed)) {
      const m = SUBGRAPH_HEADER_RE.exec(line);
      if (m?.[1] !== undefined && m[2]) {
        const entry: MatchedSubgraph = {
          id: m[2],
          label: (m[3] ?? '').trim(),
          headerLineIdx: i,
          endLineIdx: lines.length - 1,
          indent: `${m[1]}  `,
          hasDirection: false,
        };
        stack.push(entry);
      } else {
        stack.push(null);
      }
      continue;
    }

    if (/^end$/i.test(trimmed)) {
      const popped = stack.pop();
      if (popped) {
        popped.endLineIdx = i;
        result.push(popped);
      }
      continue;
    }

    if (stack.length > 0 && /^direction\s+(?:TD|TB|BT|LR|RL)\b/i.test(trimmed)) {
      const top = stack[stack.length - 1];
      if (top) top.hasDirection = true;
    }
  }

  return result;
}

function matchesRole(sg: MatchedSubgraph, re: RegExp): boolean {
  const cleanLabel = sg.label.replace(/^["']|["']$/g, '');
  return re.test(sg.id) || (cleanLabel ? re.test(cleanLabel) : false);
}

function escapeStyleIdRegex(id: string): RegExp {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*style\\s+${escaped}\\s+`, 'm');
}

export function enhanceBeforeAfterMermaid(
  code: string,
  theme: 'light' | 'dark',
): { code: string; enhanced: boolean } {
  const lines = code.split('\n');
  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t || t.startsWith('%%')) continue;
    headerIdx = i;
    break;
  }
  if (headerIdx < 0) {
    return { code, enhanced: false };
  }

  const headerMatch = FLOWCHART_HEADER_RE.exec(lines[headerIdx]!);
  if (!headerMatch) {
    return { code, enhanced: false };
  }

  const subgraphs = findMatchedSubgraphs(lines);
  if (subgraphs.length < 2) {
    return { code, enhanced: false };
  }

  const beforeSg = subgraphs.find((sg) => matchesRole(sg, BEFORE_RE));
  const afterSg = subgraphs.find(
    (sg) => sg.id !== beforeSg?.id && matchesRole(sg, AFTER_RE),
  );
  if (!beforeSg || !afterSg) {
    return { code, enhanced: false };
  }

  const nextLines = [...lines];
  const dir = (headerMatch[2] ?? '').toUpperCase();
  const convertToLR = dir === 'TD' || dir === 'TB';

  if (convertToLR) {
    nextLines[headerIdx] = `${headerMatch[1]}LR${headerMatch[3] ?? ''}`;
  }

  const insertions: Array<{ lineIdx: number; text: string }> = [];
  if (convertToLR) {
    if (!beforeSg.hasDirection) {
      insertions.push({
        lineIdx: beforeSg.headerLineIdx + 1,
        text: `${beforeSg.indent}direction TB`,
      });
    }
    if (!afterSg.hasDirection) {
      insertions.push({
        lineIdx: afterSg.headerLineIdx + 1,
        text: `${afterSg.indent}direction TB`,
      });
    }
  }

  insertions.sort((a, b) => b.lineIdx - a.lineIdx);
  for (const ins of insertions) {
    nextLines.splice(ins.lineIdx, 0, ins.text);
  }

  const beforePalette =
    theme === 'dark'
      ? 'fill:#3b1d24,stroke:#f87171,stroke-width:1.5px,color:#fecdd3'
      : 'fill:#fff1f2,stroke:#e11d48,stroke-width:1.5px,color:#881337';
  const afterPalette =
    theme === 'dark'
      ? 'fill:#0e2e24,stroke:#34d399,stroke-width:1.5px,color:#a7f3d0'
      : 'fill:#ecfdf5,stroke:#059669,stroke-width:1.5px,color:#065f46';

  const esc = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existingLinkRe = new RegExp(
    `(?:\\b${esc(beforeSg.id)}\\b[^\\n]*(?:~~~|-->|---|-.->|==>)[^\\n]*\\b${esc(afterSg.id)}\\b)|(?:\\b${esc(afterSg.id)}\\b[^\\n]*(?:~~~|-->|---|-.->|==>)[^\\n]*\\b${esc(beforeSg.id)}\\b)`,
  );

  const trailingLines: string[] = [];
  if (!existingLinkRe.test(code)) {
    trailingLines.push(`  ${beforeSg.id} ~~~ ${afterSg.id}`);
  }
  if (!escapeStyleIdRegex(beforeSg.id).test(code)) {
    trailingLines.push(`  style ${beforeSg.id} ${beforePalette}`);
  }
  if (!escapeStyleIdRegex(afterSg.id).test(code)) {
    trailingLines.push(`  style ${afterSg.id} ${afterPalette}`);
  }

  const enhancedCode =
    trailingLines.length > 0
      ? `${nextLines.join('\n').trimEnd()}\n${trailingLines.join('\n')}`
      : nextLines.join('\n');

  return {
    code: enhancedCode,
    enhanced: enhancedCode !== code,
  };
}
