import { describe, expect, it } from 'vitest';
import {
  detectSyntaxLang,
  mergeWordDiffAndSyntax,
  tokenizeCodeLine,
} from './syntax.js';

describe('syntax highlighter', () => {
  it('detects languages for common extensions and special filenames', () => {
    expect(detectSyntaxLang('src/app.tsx')).toBe('ts');
    expect(detectSyntaxLang('scripts/build.mjs')).toBe('ts');
    expect(detectSyntaxLang('worker/main.py')).toBe('py');
    expect(detectSyntaxLang('cmd/server.go')).toBe('go');
    expect(detectSyntaxLang('src/lib.rs')).toBe('rust');
    expect(detectSyntaxLang('package.json')).toBe('json');
    expect(detectSyntaxLang('.github/workflows/ci.yml')).toBe('yaml');
    expect(detectSyntaxLang('scripts/deploy.sh')).toBe('bash');
    expect(detectSyntaxLang('Dockerfile')).toBe('bash');
    expect(detectSyntaxLang('Makefile')).toBe('bash');
    expect(detectSyntaxLang('src/index.css')).toBe('css');
    expect(detectSyntaxLang('db/schema.sql')).toBe('sql');
    expect(detectSyntaxLang('public/index.html')).toBe('html');
    expect(detectSyntaxLang('README.md')).toBe('md');
    expect(detectSyntaxLang('src/Main.java')).toBe('clike');
    expect(detectSyntaxLang('assets/logo.bin')).toBeNull();
  });

  it('tokenizes TypeScript, Python, JSON, YAML, Bash, SQL, and HTML while preserving text', () => {
    const samples: Array<[string, Parameters<typeof tokenizeCodeLine>[1]]> = [
      ['const name: UserProfile = "alice"; // greeting 42', 'ts'],
      ['def load_user(id): # fetch\n', 'py'],
      ['  "retryCount": 3,', 'json'],
      ['  timeout-ms: 1500 # default', 'yaml'],
      ['export PATH="/usr/local/bin" # setup', 'bash'],
      ['SELECT id, name FROM users WHERE active = true; -- active', 'sql'],
      ['<button class="primary" disabled>Save</button>', 'html'],
    ];

    for (const [line, lang] of samples) {
      const tokens = tokenizeCodeLine(line, lang);
      expect(tokens.map((t) => t.text).join('')).toBe(line);
      expect(tokens.length).toBeGreaterThan(1);
    }

    const tsTokens = tokenizeCodeLine('const x: MyType = "hi"; // cmt', 'ts');
    expect(tsTokens.some((t) => t.kind === 'keyword' && t.text === 'const')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'type' && t.text === 'MyType')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'string' && t.text === '"hi"')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'comment' && t.text === '// cmt')).toBe(true);

    const jsonTokens = tokenizeCodeLine('  "host": "localhost",', 'json');
    expect(jsonTokens.some((t) => t.kind === 'property' && t.text === '"host"')).toBe(true);
    expect(jsonTokens.some((t) => t.kind === 'string' && t.text === '"localhost"')).toBe(true);
  });

  it('skips highlighting for lines longer than 500 characters or unknown language', () => {
    const longLine = `const x = "${'a'.repeat(520)}";`;
    expect(tokenizeCodeLine(longLine, 'ts')).toEqual([
      { text: longLine, kind: 'plain' },
    ]);
    expect(tokenizeCodeLine('const x = 1;', null)).toEqual([
      { text: 'const x = 1;', kind: 'plain' },
    ]);
  });

  it('merges intraline word diffs with syntax tokens across string boundaries', () => {
    const content = 'const msg = "hello world";';
    const words = [
      { text: 'const msg = "hello ', changed: false },
      { text: 'world', changed: true },
      { text: '";', changed: false },
    ];
    const runs = mergeWordDiffAndSyntax(content, words, 'ts');
    expect(runs.map((r) => r.text).join('')).toBe(content);

    const changedRun = runs.find((r) => r.changed);
    expect(changedRun).toEqual({
      text: 'world',
      changed: true,
      token: 'string',
    });

    expect(runs.some((r) => r.text === 'const' && r.token === 'keyword' && !r.changed)).toBe(true);
  });

  it('handles Rust lifetimes, JS/TS regex literals, and JSDoc continuation lines', () => {
    const rustLine = "fn foo<'a>(x: &'a str) -> char { 'x' }";
    const rustTokens = tokenizeCodeLine(rustLine, 'rust');
    expect(rustTokens.map((t) => t.text).join('')).toBe(rustLine);
    expect(rustTokens.filter((t) => t.kind === 'type' && t.text === "'a")).toHaveLength(2);
    expect(rustTokens.some((t) => t.kind === 'string' && t.text === "'x'")).toBe(true);
    expect(rustTokens.some((t) => t.kind === 'keyword' && t.text === 'char')).toBe(false);
    expect(rustTokens.some((t) => t.kind === 'plain' && t.text.includes('->'))).toBe(true);

    const regexLine = 'const re = /^https?:\\/\\/["\']/gi; // tail';
    const regexTokens = tokenizeCodeLine(regexLine, 'ts');
    expect(regexTokens.map((t) => t.text).join('')).toBe(regexLine);
    expect(
      regexTokens.some((t) => t.kind === 'string' && t.text === '/^https?:\\/\\/["\']/gi'),
    ).toBe(true);
    expect(regexTokens.some((t) => t.kind === 'comment' && t.text === '// tail')).toBe(true);

    const jsdocLine = ' * @returns user profile';
    expect(tokenizeCodeLine(jsdocLine, 'ts')).toEqual([
      { text: jsdocLine, kind: 'comment' },
    ]);
    expect(tokenizeCodeLine(' */', 'ts')).toEqual([
      { text: ' */', kind: 'comment' },
    ]);
  });
});
