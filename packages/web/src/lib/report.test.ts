import { describe, expect, it } from 'vitest';
import { stripRedundantReportHeader } from './report.js';

describe('stripRedundantReportHeader', () => {
  it('removes duplicated numbered summary, verdict, and risk while keeping walkthrough', () => {
    const md = [
      '1. **Summary:** Adds TTL caching to the PR loader.',
      '2. **Verdict:** LGTM with Nits | **Risk:** Low',
      '',
      '### 3. Architecture Walkthrough',
      'Checked `src/loader.ts` and callers.',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    const cleaned = stripRedundantReportHeader(md, {
      summary: 'Adds TTL caching to the PR loader.',
      verdict: 'LGTM with Nits',
      risk: 'Low',
    });

    expect(cleaned).not.toContain('Summary:');
    expect(cleaned).not.toContain('Verdict:');
    expect(cleaned).toContain('### Architecture Walkthrough');
    expect(cleaned).toContain('Checked `src/loader.ts` and callers.');
    expect(cleaned).toContain('```mermaid');
  });

  it('removes heading-based Summary and Overall Verdict sections', () => {
    const md = [
      '## 1. Plain Summary',
      'Updates auth middleware to enforce bearer headers.',
      '',
      '## 2. Overall Verdict',
      '- Verdict: Needs Work',
      '- Risk: High',
      '',
      '## Architecture Walkthrough',
      'Reviewed `src/auth.ts:10-45` and found missing null check.',
    ].join('\n');

    const cleaned = stripRedundantReportHeader(md, {
      summary: 'Updates auth middleware to enforce bearer headers.',
      verdict: 'Needs Work',
      risk: 'High',
    });

    expect(cleaned).not.toContain('Plain Summary');
    expect(cleaned).not.toContain('Overall Verdict');
    expect(cleaned).toContain('## Architecture Walkthrough');
    expect(cleaned).toContain('Reviewed `src/auth.ts:10-45`');
  });
});
