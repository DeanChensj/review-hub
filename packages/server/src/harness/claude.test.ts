import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_DEFAULT_MODELS,
  ClaudeHarnessDriver,
  parseClaudeAuthStatus,
} from './claude.js';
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

  it('invokes claude in strict read-only dontAsk mode with partial streaming and parses stream-json events', async () => {
    const recordedArgs: string[][] = [];
    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) => {
        recordedArgs.push(args);
        return spawn(process.execPath, [mockScript, ...args], opts);
      },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '2.1.353 (Claude Code)\n', stderr: '' };
        }
        return { stdout: JSON.stringify({ loggedIn: true }), stderr: '' };
      },
    });

    expect(await driver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: '2.1.353 (Claude Code)',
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

    expect(recordedArgs[0]).toContain('--include-partial-messages');
    expect(recordedArgs[0]).toContain('--setting-sources');
    expect(recordedArgs[0]).toContain('user');
    expect(recordedArgs[0]).toContain('--strict-mcp-config');
    expect(recordedArgs[0]).toContain('--permission-mode');
    expect(recordedArgs[0]).toContain('dontAsk');
    expect(recordedArgs[0]).toContain('--tools');
    expect(recordedArgs[0]).toContain('--allowedTools');
    expect(recordedArgs[0]).toContain('Read,Glob,Grep');
    expect(recordedArgs[0]).not.toContain('Read,Glob,Grep,LS');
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
    expect(recordedArgs[1]).toContain('--setting-sources');
    expect(recordedArgs[1]).toContain('--strict-mcp-config');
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

  it('parses claude auth status JSON (including trailing noise) and text fallbacks', () => {
    expect(
      parseClaudeAuthStatus('{"loggedIn":false,"authMethod":"none"}\nB ', ''),
    ).toBe(false);
    expect(
      parseClaudeAuthStatus('{"loggedIn":true,"authMethod":"claude.ai"}\n', ''),
    ).toBe(true);
    expect(parseClaudeAuthStatus('', 'You are not logged in')).toBe(false);
    expect(parseClaudeAuthStatus('Logged in as dev@example.com', '')).toBe(true);
    expect(parseClaudeAuthStatus('unknown output', '')).toBeUndefined();
  });

  it('detects signed-out state, ANTHROPIC_API_KEY, and fails open on unrecognized auth output', async () => {
    const loggedOutDriver = new ClaudeHarnessDriver({
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '2.1.353 (Claude Code)\n', stderr: '' };
        }
        const err = new Error('exit 1') as Error & {
          stdout?: string;
          stderr?: string;
        };
        err.stdout = JSON.stringify({ loggedIn: false, authMethod: 'none' });
        err.stderr = '';
        throw err;
      },
    });
    expect(await loggedOutDriver.detect()).toEqual({
      available: false,
      authenticated: false,
      version: '2.1.353 (Claude Code)',
      reason: "Not signed in — run 'claude auth login' (or set ANTHROPIC_API_KEY)",
    });

    const apiKeyDriver = new ClaudeHarnessDriver({
      env: { ANTHROPIC_API_KEY: 'sk-ant-test' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '2.1.353 (Claude Code)\n', stderr: '' };
        }
        throw new Error('auth status should not be called when API key is set');
      },
    });
    expect(await apiKeyDriver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: '2.1.353 (Claude Code)',
    });

    const failOpenDriver = new ClaudeHarnessDriver({
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '2.1.353 (Claude Code)\n', stderr: '' };
        }
        return { stdout: 'mystery format\n', stderr: '' };
      },
    });
    expect(await failOpenDriver.detect()).toEqual({
      available: true,
      version: '2.1.353 (Claude Code)',
    });
  });

  it('streams multi-turn stream_event text deltas without double-emitting cumulative assistant blocks or tool_use IDs', async () => {
    const streamScript = path.join(tmpDir, 'mock-claude-stream.mjs');
    await fs.writeFile(
      streamScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-stream-1' }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Checking ' } } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'files.' } } }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Checking files.' }] }
  }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use' } } }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Checking files.' }, { type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'a.ts' } }] }
  }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'a.ts' } }] }
  }));
  console.log(JSON.stringify({ type: 'user', message: { content: [] } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'All good.' } } }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'All good.' }] }
  }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'claude-stream-1' }));
});
`,
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [streamScript, ...args], opts),
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      events.push(ev);
    }

    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(1);
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Checking files.\n\nAll good.',
      stopReason: 'success',
    });
  });

  it('ignores synthetic is_api_error_message assistant frames before error result', async () => {
    const authErrScript = path.join(tmpDir, 'mock-claude-auth-err.mjs');
    await fs.writeFile(
      authErrScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-err-1' }));
  console.log(JSON.stringify({
    type: 'assistant',
    is_api_error_message: true,
    error: 'authentication_failed',
    message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] }
  }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: 'claude-err-1' }));
});
`,
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [authErrScript, ...args], opts),
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      events.push(ev);
    }

    expect(events.filter((e) => e.type === 'text_delta')).toHaveLength(0);
    expect(events.find((e) => e.type === 'error')).toEqual({
      type: 'error',
      error: 'Not logged in · Please run /login',
    });
  });

  it('strips CLAUDECODE from child env and handles early stdin exit without throwing EPIPE', async () => {
    let seenClaudeCode: string | undefined = 'sentinel';
    const envScript = path.join(tmpDir, 'mock-claude-env.mjs');
    await fs.writeFile(
      envScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'env=' + (process.env.CLAUDECODE ?? 'UNSET') }));
});
`,
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      env: { CLAUDECODE: '1' },
      spawnFn: (_cmd, args, opts) => {
        seenClaudeCode = opts.env?.CLAUDECODE;
        return spawn(process.execPath, [envScript, ...args], opts);
      },
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Check env',
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(seenClaudeCode).toBeUndefined();
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'env=UNSET',
      stopReason: 'success',
    });

    const earlyExitDriver = new ClaudeHarnessDriver({
      command: process.execPath,
      spawnFn: (_cmd, _args, opts) =>
        spawn(process.execPath, ['-e', 'process.exit(1)'], opts),
    });

    const errEvents: HarnessEvent[] = [];
    for await (const ev of earlyExitDriver.startSession({
      cwd: tmpDir,
      prompt: 'x'.repeat(200_000),
      readOnly: true,
    })) {
      errEvents.push(ev);
    }
    expect(errEvents.some((e) => e.type === 'error')).toBe(true);
  });

  it('handles synchronous spawnFn throws, ev.errors fallback, and resets sawStreamEventText between turns', async () => {
    const syncThrowDriver = new ClaudeHarnessDriver({
      spawnFn: () => {
        throw new Error('sync spawn boom');
      },
    });
    const throwEvents: HarnessEvent[] = [];
    for await (const ev of syncThrowDriver.startSession({
      cwd: tmpDir,
      prompt: 'Fail immediately',
      readOnly: true,
    })) {
      throwEvents.push(ev);
    }
    expect(throwEvents).toEqual([{ type: 'error', error: 'sync spawn boom' }]);

    const errorsArrayScript = path.join(tmpDir, 'mock-claude-errors-arr.mjs');
    await fs.writeFile(
      errorsArrayScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'result', is_error: true, result: '', errors: ['rate limited', 'retry later'] }));
});
`,
      'utf8',
    );
    const errArrDriver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [errorsArrayScript, ...args], opts),
    });
    const errArrEvents: HarnessEvent[] = [];
    for await (const ev of errArrDriver.startSession({
      cwd: tmpDir,
      prompt: 'Trigger errors array',
      readOnly: true,
    })) {
      errArrEvents.push(ev);
    }
    expect(errArrEvents.find((e) => e.type === 'error')).toEqual({
      type: 'error',
      error: 'rate limited; retry later',
    });

    const mixedStreamScript = path.join(tmpDir, 'mock-claude-mixed-stream.mjs');
    await fs.writeFile(
      mixedStreamScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Turn 1 streamed.' } } }));
  console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Turn 1 streamed.' }] } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
  console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Turn 2 assistant only.' }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
});
`,
      'utf8',
    );
    const mixedDriver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [mixedStreamScript, ...args], opts),
    });
    const mixedEvents: HarnessEvent[] = [];
    for await (const ev of mixedDriver.startSession({
      cwd: tmpDir,
      prompt: 'Mixed turns',
      readOnly: true,
    })) {
      mixedEvents.push(ev);
    }
    expect(mixedEvents.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Turn 1 streamed.\n\nTurn 2 assistant only.',
      stopReason: 'success',
    });
  });

  it('catches negated logged-in output and avoids authenticated: true regex fallback on non-zero auth status exit', async () => {
    expect(parseClaudeAuthStatus('', 'You are not currently logged in')).toBe(false);
    expect(parseClaudeAuthStatus('logged in', '', { allowRegexPositive: false })).toBeUndefined();

    const nonZeroLoggedInDriver = new ClaudeHarnessDriver({
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '2.1.353 (Claude Code)\n', stderr: '' };
        }
        const err = new Error('exit 1') as Error & { stderr?: string };
        err.stderr = 'previously logged in session expired';
        throw err;
      },
    });
    expect(await nonZeroLoggedInDriver.detect()).toEqual({
      available: true,
      version: '2.1.353 (Claude Code)',
    });
  });

  it('kills spawned process in finally if an error occurs before exit', async () => {
    const killedSignals: string[] = [];
    const fakeProc = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new PassThrough(), {
        write: () => {
          throw new Error('stdin write exploded');
        },
      }),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: (sig?: string) => {
        killedSignals.push(String(sig));
        return true;
      },
    });

    const driver = new ClaudeHarnessDriver({
      spawnFn: () => fakeProc as unknown as ReturnType<typeof spawn>,
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Boom',
      readOnly: true,
    })) {
      events.push(ev);
    }

    expect(events).toEqual([{ type: 'error', error: 'stdin write exploded' }]);
    expect(killedSignals).toContain('SIGTERM');
    fakeProc.emit('close', 0);
  });

  it('archives streamedBlockText on any new content_block_start so consecutive text blocks are not duplicated', async () => {
    const multiBlockScript = path.join(tmpDir, 'mock-claude-multi-block.mjs');
    await fs.writeFile(
      multiBlockScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'First block.' } } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Second block.' } } }));
  console.log(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'First block.' }, { type: 'text', text: 'Second block.' }] }
  }));
  console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'First block.' }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
});
`,
      'utf8',
    );

    const driver = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [multiBlockScript, ...args], opts),
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Multi text blocks',
      readOnly: true,
    })) {
      events.push(ev);
    }

    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'First block.\n\nSecond block.',
      stopReason: 'success',
    });
  });

  it('emits model_resolved from system/init and falls back to assistant message.model', async () => {
    const initModelScript = path.join(tmpDir, 'mock-claude-init-model.mjs');
    await fs.writeFile(
      initModelScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c-1', model: 'claude-sonnet-4-6' }));
  console.log(JSON.stringify({ type: 'assistant', message: { model: 'should-not-override', content: [{ type: 'text', text: 'ok' }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
});
`,
      'utf8',
    );
    const driver1 = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [initModelScript, ...args], opts),
    });
    const events1: HarnessEvent[] = [];
    for await (const ev of driver1.startSession({ cwd: tmpDir, prompt: 'Hi', readOnly: true })) {
      events1.push(ev);
    }
    expect(events1.filter((e) => e.type === 'model_resolved')).toEqual([
      { type: 'model_resolved', model: 'claude-sonnet-4-6' },
    ]);

    const assistantModelScript = path.join(tmpDir, 'mock-claude-asst-model.mjs');
    await fs.writeFile(
      assistantModelScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c-2' }));
  console.log(JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-4-6', content: [{ type: 'text', text: 'ok' }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
});
`,
      'utf8',
    );
    const driver2 = new ClaudeHarnessDriver({
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [assistantModelScript, ...args], opts),
    });
    const events2: HarnessEvent[] = [];
    for await (const ev of driver2.startSession({ cwd: tmpDir, prompt: 'Hi', readOnly: true })) {
      events2.push(ev);
    }
    expect(events2.filter((e) => e.type === 'model_resolved')).toEqual([
      { type: 'model_resolved', model: 'claude-opus-4-6' },
    ]);
  });
});
