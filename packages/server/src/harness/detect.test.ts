import { describe, expect, it } from 'vitest';
import {
  defaultFallbackCommands,
  extractVersionLine,
  probeCommandVersion,
  resolveExecutableCandidates,
} from './detect.js';

describe('harness detection helpers', () => {
  it('filters warning noise and prefers semver lines in extractVersionLine', () => {
    expect(
      extractVersionLine(
        'WARNING: proceeding, even though we could not create PATH aliases\ncodex-cli 0.169.0-alpha.11.1\n',
        '',
      ),
    ).toBe('codex-cli 0.169.0-alpha.11.1');

    expect(
      extractVersionLine(
        '',
        '(node:123) ExperimentalWarning: SQLite\n1.5.17\n',
      ),
    ).toBe('1.5.17');

    expect(
      extractVersionLine(
        'WARNING: proceeding, even though we could not create PATH aliases\n',
        'codex-cli 0.169.0-alpha.11.1\n',
      ),
    ).toBe('codex-cli 0.169.0-alpha.11.1');

    expect(extractVersionLine('   \n', '   ')).toBe('available');
  });

  it('builds deduplicated executable candidates and platform fallback lists', () => {
    expect(
      resolveExecutableCandidates('codex', ['codex', ' /opt/bin/codex ', '', '/opt/bin/codex']),
    ).toEqual(['codex', '/opt/bin/codex']);

    const macCodex = defaultFallbackCommands('codex', 'darwin', '/Users/test');
    expect(macCodex).toContain(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
    );
    expect(macCodex).toContain('/Users/test/.local/bin/codex');

    const macClaude = defaultFallbackCommands('claude', 'darwin', '/Users/test');
    expect(macClaude).toContain('/Users/test/.claude/local/claude');

    const macGemini = defaultFallbackCommands('gemini', 'darwin', '/Users/test');
    expect(macGemini).toContain('/Users/test/.local/bin/gemini');
    expect(macGemini).toContain('/opt/homebrew/bin/gemini');

    const macOpenCode = defaultFallbackCommands('opencode', 'darwin', '/Users/test');
    expect(macOpenCode).toContain('/Users/test/.opencode/bin/opencode');
    expect(macOpenCode).toContain('/Users/test/.local/bin/opencode');

    const linuxCopilot = defaultFallbackCommands('copilot', 'linux', '/home/test', {});
    expect(linuxCopilot).toContain('/home/test/.local/bin/copilot');
    expect(linuxCopilot).toContain('/home/test/.local/share/gh/copilot/copilot');
    expect(linuxCopilot).toContain('/usr/local/bin/copilot');

    const macCopilot = defaultFallbackCommands('copilot', 'darwin', '/Users/test', {
      XDG_DATA_HOME: '/custom/share',
    });
    expect(macCopilot).toContain('/custom/share/gh/copilot/copilot');
    expect(macCopilot).toContain('/Users/test/.local/share/gh/copilot/copilot');
    expect(macCopilot).toContain('/opt/homebrew/bin/copilot');

    const macDsh = defaultFallbackCommands('dsh', 'darwin', '/Users/test');
    expect(macDsh).toContain('/Users/test/.dsh/bin/dsh');
    expect(macDsh).toContain('/Users/test/.local/bin/dsh');
    expect(macDsh).toContain(
      '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    );
    expect(macDsh).toContain('/opt/homebrew/bin/dsh');
    expect(macDsh).toContain('/usr/local/bin/dsh');

    const linuxDsh = defaultFallbackCommands('dsh', 'linux', '/home/test');
    expect(linuxDsh).toContain('/home/test/.dsh/bin/dsh');
    expect(linuxDsh).toContain('/home/test/.local/bin/dsh');
    expect(linuxDsh).toContain('/usr/local/bin/dsh');

    const winDsh = defaultFallbackCommands('dsh', 'win32', 'C:\\Users\\test', {
      LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local',
    });
    expect(winDsh.some((p) => p.includes('DeepSeek Harness') && p.endsWith('dsh.exe'))).toBe(
      true,
    );
  });

  it('falls back on ENOENT but stops immediately on non-ENOENT errors', async () => {
    const okRes = await probeCommandVersion({
      candidates: ['missing-cli', '/fallback/cli'],
      args: ['--version'],
      env: {},
      execFileFn: async (cmd) => {
        if (cmd === 'missing-cli') {
          const err = new Error('ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return { stdout: '2.0.1\n', stderr: '' };
      },
    });
    expect(okRes).toEqual({
      ok: true,
      command: '/fallback/cli',
      version: '2.0.1',
    });

    const errRes = await probeCommandVersion({
      candidates: ['/broken/cli', '/fallback/cli'],
      args: ['--version'],
      env: {},
      execFileFn: async () => {
        const err = new Error('permission denied') as NodeJS.ErrnoException;
        err.code = 'EACCES';
        throw err;
      },
    });
    expect(errRes).toEqual({
      ok: false,
      reason: 'permission denied',
    });

    const missingPathRes = await probeCommandVersion({
      candidates: ['/bad/path/codex'],
      args: ['--version'],
      env: {},
      execFileFn: async () => {
        const err = new Error('ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      },
    });
    expect(missingPathRes).toEqual({
      ok: false,
      reason: "Command '/bad/path/codex' not found",
    });
  });
});
