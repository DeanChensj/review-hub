import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_DEFAULT_MODELS, ClaudeHarnessDriver } from './claude.js';
import { HarnessEvent } from './driver.js';

describe('ClaudeHarnessDriver', () => {
  let tmpDir: string;
  let mockScript: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-claude-'));
    mockScript = path.join(tmpDir, 'mock-claude.mjs');
    await fs.writeFile(
      mockScript,
      `
let stdinData = '';
process.stdin.on('data', (d) => { stdinData += d.toString(); });
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-sess-77', args }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        { type: 'tool_use', name: 'Read', input: { file_path: 'src/a.ts' } },
        { type: 'text', text: 'Reviewed with flags: ' + args.join(' ') }
      ]
    }
  }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'claude-sess-77' }));
});
`,
      'utf8',
    );
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('invokes claude in read-only plan mode and parses stream-json events', async () => {
    const recordedArgs: string[][] = [];
    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) => {
        recordedArgs.push(args);
        return spawn(process.execPath, [mockScript, ...args], opts);
      },
      execFileFn: async () => ({ stdout: '2.1.0 (Claude Code)\n', stderr: '' }),
    });

    expect(await driver.detect()).toEqual({
      available: true,
      version: '2.1.0 (Claude Code)',
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Check this PR',
      readOnly: true,
      model: 'claude-sonnet',
    })) {
      events.push(ev);
    }

    expect(recordedArgs[0]).toContain('--permission-mode');
    expect(recordedArgs[0]).toContain('plan');
    expect(recordedArgs[0]).toContain('--allowedTools');
    expect(recordedArgs[0]).toContain('Read,Glob,Grep,LS');
    expect(recordedArgs[0]).toContain('--model');

    expect(events.find((e) => e.type === 'session_id')).toEqual({
      type: 'session_id',
      sessionId: 'claude-sess-77',
    });
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({
      type: 'tool_call',
      toolName: 'Read',
    });
    expect(events.find((e) => e.type === 'done')).toMatchObject({
      type: 'done',
      stopReason: 'success',
    });

    // Follow-up passes --resume
    for await (const _ of driver.sendFollowUp({
      sessionId: 'claude-sess-77',
      cwd: tmpDir,
      prompt: 'Follow-up',
    })) {
      // consume
    }
    expect(recordedArgs[1]).toContain('--resume');
    expect(recordedArgs[1]).toContain('claude-sess-77');
  });

  it('preserves multi-turn assistant text emitted after tool_use blocks', async () => {
    const multiTurnScript = path.join(tmpDir, 'mock-claude-multi.mjs');
    await fs.writeFile(
      multiTurnScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-multi-1' }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Checking callers first.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] }
  }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Final verdict: LGTM.' }] }
  }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'claude-multi-1' }));
});
`,
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [multiTurnScript, ...args], opts),
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      events.push(ev);
    }

    const done = events.find((e) => e.type === 'done');
    expect(done).toEqual({
      type: 'done',
      fullText: 'Checking callers first.\n\nFinal verdict: LGTM.',
      stopReason: 'success',
    });
  });

  it('falls back to configured fallbackCommands when claude is not in PATH', async () => {
    const spawnedCommands: string[] = [];
    const driver = new ClaudeHarnessDriver({
      fallbackCommands: ['/Users/dev/.claude/local/claude'],
      spawnFn: (cmd, args, opts) => {
        spawnedCommands.push(cmd);
        return spawn(process.execPath, [mockScript, ...args], opts);
      },
      execFileFn: async (file) => {
        if (file === 'claude') {
          const err = new Error('ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        if (file === '/Users/dev/.claude/local/claude') {
          return { stdout: '2.1.0 (Claude Code)\n', stderr: '' };
        }
        throw new Error(`Unexpected command: ${file}`);
      },
    });

    expect(await driver.detect()).toEqual({
      available: true,
      version: '2.1.0 (Claude Code)',
    });

    for await (const _ of driver.startSession({
      cwd: tmpDir,
      prompt: 'Check',
      readOnly: true,
    })) {
      // consume
    }

    expect(spawnedCommands).toEqual(['/Users/dev/.claude/local/claude']);
  });

  it('returns default Claude aliases and prepends configured ANTHROPIC_MODEL and settings.json model', async () => {
    const claudeHome = path.join(tmpDir, 'claude-home');
    await fs.mkdir(claudeHome, { recursive: true });
    await fs.writeFile(
      path.join(claudeHome, 'settings.json'),
      JSON.stringify({ model: 'claude-sonnet-4-5' }),
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      claudeHome,
      env: { ANTHROPIC_MODEL: 'claude-opus-4-5' },
    });

    expect(await driver.listModels()).toEqual([
      { id: 'claude-opus-4-5', label: 'claude-opus-4-5 (configured)' },
      { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5 (configured)' },
      ...CLAUDE_DEFAULT_MODELS,
    ]);

    const dedupDriver = new ClaudeHarnessDriver({
      claudeHome,
      env: { ANTHROPIC_MODEL: 'sonnet' },
    });
    expect(await dedupDriver.listModels()).toEqual([
      { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5 (configured)' },
      ...CLAUDE_DEFAULT_MODELS,
    ]);
  });

  it('aborts hung process with idle timeout error', async () => {
    const driver = new ClaudeHarnessDriver({
      command: process.execPath,
      idleTimeoutMs: 60,
      spawnFn: (_cmd, _args, opts) =>
        spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], opts),
    });

    const events = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Hang',
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error' });
    expect((events[0] as { error: string }).error).toMatch(/idle timeout/i);
  });
});
