import { describe, expect, it } from 'vitest';
import { createSafeMarkdownHtml, splitMermaidSegments } from './markdown.js';

describe('safe markdown renderer', () => {
  it('escapes raw HTML tags and strips unsafe javascript/data links', () => {
    const unsafe = [
      '<script>alert(1)</script>',
      '[Click XSS](javascript:alert(document.cookie))',
      '![bad img](data:text/html,<script>alert(1)</script>)',
      '[Safe Link](https://github.com/acme/repo/pull/1)',
    ].join('\n\n');

    const html = createSafeMarkdownHtml(unsafe);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).toContain(
      '<a href="https://github.com/acme/repo/pull/1" target="_blank" rel="noopener noreferrer">Safe Link</a>',
    );
  });

  it('splits mermaid fenced blocks cleanly from prose markdown', () => {
    const md = [
      'Intro text',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      'Outro text',
    ].join('\n');

    const segments = splitMermaidSegments(md);
    expect(segments).toHaveLength(3);
    expect(segments[1]).toEqual({
      type: 'mermaid',
      content: 'flowchart LR\n  A --> B',
    });
  });
});
