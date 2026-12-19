import { describe, expect, it } from 'vitest';
import {
  enhanceBeforeAfterMermaid,
  getMermaidThemeConfig,
} from './mermaid-style.js';

describe('mermaid-style', () => {
  it('returns Review Hub theme configs for light and dark modes', () => {
    const light = getMermaidThemeConfig('light');
    const dark = getMermaidThemeConfig('dark');
    expect(light.theme).toBe('base');
    expect(dark.theme).toBe('base');
    expect(light.themeVariables.darkMode).toBe(false);
    expect(dark.themeVariables.darkMode).toBe(true);
  });

  it('converts Before/After flowcharts to LR with vertical subgraphs and palette styles', () => {
    const input = [
      'flowchart TD',
      '  subgraph Before["Before"]',
      '    A[Request] --> B[Wait]',
      '  end',
      '  subgraph After["After"]',
      '    C[Request] --> D[Queue]',
      '  end',
    ].join('\n');

    const light = enhanceBeforeAfterMermaid(input, 'light');
    expect(light.enhanced).toBe(true);
    expect(light.code).toContain('flowchart LR');
    expect(light.code.match(/direction TB/g)).toHaveLength(2);
    expect(light.code).toContain('Before ~~~ After');
    expect(light.code).toContain('style Before fill:#fff1f2');
    expect(light.code).toContain('style After fill:#ecfdf5');

    const dark = enhanceBeforeAfterMermaid(input, 'dark');
    expect(dark.enhanced).toBe(true);
    expect(dark.code).toContain('style Before fill:#3b1d24');
    expect(dark.code).toContain('style After fill:#0e2e24');
  });

  it('does not duplicate existing direction lines or overwrite existing style directives', () => {
    const input = [
      'flowchart LR',
      '  subgraph Before["Before"]',
      '    direction TB',
      '    A --> B',
      '  end',
      '  subgraph After["After"]',
      '    C --> D',
      '  end',
      '  Before ~~~ After',
      '  style Before fill:#eeeeee,stroke:#333333',
    ].join('\n');

    const res = enhanceBeforeAfterMermaid(input, 'light');
    expect(res.enhanced).toBe(true);
    expect(res.code.match(/direction TB/g)).toHaveLength(1);
    expect(res.code.match(/Before ~~~ After/g)).toHaveLength(1);
    expect(res.code).toContain('style Before fill:#eeeeee,stroke:#333333');
    expect(res.code).not.toContain('style Before fill:#fff1f2');
    expect(res.code).toContain('style After fill:#ecfdf5');
  });

  it('leaves non-Before/After diagrams and sequence diagrams untouched', () => {
    const plainFlow = [
      'flowchart TD',
      '  subgraph Auth["Authentication"]',
      '    A --> B',
      '  end',
      '  subgraph Api["API Layer"]',
      '    C --> D',
      '  end',
    ].join('\n');
    expect(enhanceBeforeAfterMermaid(plainFlow, 'light')).toEqual({
      code: plainFlow,
      enhanced: false,
    });

    const seq = 'sequenceDiagram\n  Alice->>Bob: Hello';
    expect(enhanceBeforeAfterMermaid(seq, 'dark')).toEqual({
      code: seq,
      enhanced: false,
    });
  });

  it('safely skips subgraphs without explicit identifiers', () => {
    const input = [
      'flowchart TD',
      '  subgraph "Before"',
      '    A --> B',
      '  end',
      '  subgraph "After"',
      '    C --> D',
      '  end',
    ].join('\n');
    expect(enhanceBeforeAfterMermaid(input, 'light')).toEqual({
      code: input,
      enhanced: false,
    });
  });
});
