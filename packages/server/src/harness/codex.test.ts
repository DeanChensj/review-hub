import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CodexHarnessDriver,
  parseCodexConfigModel,
  parseCodexModelsCache,
} from './codex.js';
import { HarnessEvent } from './driver.js';

describe('CodexHarnessDriver', () => {
  let tmpDir: string;
  let mockScript: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-codex-'));
    mockScript = path.join(tmpDir, 'mock-codex.mjs');
    await fs.writeFile(
      mockScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread-9' }));
  console.log(JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: 'rg foo src/' } }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Codex review done: ' + args[0] } }));
  console.log(JSON.stringify({ type: 'turn.completed' }));
});
`,
      'utf8',
    );
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('invokes codex in --sandbox read-only mode and supports exec resume', async () => {
    const recordedArgs: string[][] = [];
    const driver = new CodexHarnessDriver({
      spawnFn: (_cmd, args, opts) => {
        recordedArgs.push(args);
        return spawn(process.execPath, [mockScript, ...args], opts);
      },
      execFileFn: async () => ({ stdout: 'codex-cli 0.25.0\n', stderr: '' }),
    });

    expect(await driver.detect()).toEqual({
      available: true,
      version: 'codex-cli 0.25.0',
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review PR',
      readOnly: true,
      model: 'gpt-5-codex',
    })) {
      events.push(ev);
    }

    expect(recordedArgs[0]).toEqual([
      'exec',
      '--json',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '-m',
      'gpt-5-codex',
      '-',
    ]);
    expect(events.find((e) => e.type === 'session_id')).toEqual({
      type: 'session_id',
      sessionId: 'codex-thread-9',
    });
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({
      type: 'tool_call',
      toolName: 'command_execution',
    });
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Codex review done: exec',
      stopReason: 'end_turn',
    });

    for await (const _ of driver.sendFollowUp({
      sessionId: 'codex-thread-9',
      cwd: tmpDir,
      prompt: 'Follow-up',
    })) {
      // consume
    }
    expect(recordedArgs[1]).toEqual([
      'exec',
      '--sandbox',
      'read-only',
      'resume',
      '--json',
      '--skip-git-repo-check',
      'codex-thread-9',
      '-',
    ]);
  });

  it('falls back to configured fallbackCommands when codex is not in PATH', async () => {
    const spawnedCommands: string[] = [];
    const driver = new CodexHarnessDriver({
      fallbackCommands: ['/mock/chatgpt/codex'],
      env: { OPENAI_API_KEY: '' },
      spawnFn: (cmd, args, opts) => {
        spawnedCommands.push(cmd);
        return spawn(process.execPath, [mockScript, ...args], opts);
      },
      execFileFn: async (file, args) => {
        if (file === 'codex') {
          const err = new Error('spawn codex ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        if (file === '/mock/chatgpt/codex' && args[0] === '--version') {
          return {
            stdout: 'WARNING: alias exists\ncodex-cli 0.169.0\n',
            stderr: '',
          };
        }
        if (file === '/mock/chatgpt/codex' && args[0] === 'login') {
          return { stdout: 'Logged in using ChatGPT\n', stderr: '' };
        }
        throw new Error(`Unexpected command: ${file}`);
      },
    });

    expect(await driver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: 'codex-cli 0.169.0',
    });

    for await (const _ of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review PR',
      readOnly: true,
    })) {
      // consume
    }

    expect(spawnedCommands).toEqual(['/mock/chatgpt/codex']);
  });

  it('reports unavailable with authenticated=false when codex is not logged in', async () => {
    const driver = new CodexHarnessDriver({
      env: { OPENAI_API_KEY: '' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'codex-cli 0.169.0\n', stderr: '' };
        }
        const err = new Error('Not logged in') as NodeJS.ErrnoException & {
          stdout?: string;
          stderr?: string;
        };
        err.stdout = 'Not logged in\n';
        err.stderr = '';
        throw err;
      },
    });

    expect(await driver.detect()).toEqual({
      available: false,
      authenticated: false,
      version: 'codex-cli 0.169.0',
      reason:
        "Not signed in — sign in via ChatGPT / 'codex login' (or set OPENAI_API_KEY)",
    });
  });

  it('treats OPENAI_API_KEY as authenticated and fails open when login status is unrecognized', async () => {
    const apiKeyDriver = new CodexHarnessDriver({
      env: { OPENAI_API_KEY: 'sk-test-key' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'codex-cli 0.169.0\n', stderr: '' };
        }
        throw new Error('login status should not be called when OPENAI_API_KEY is set');
      },
    });
    expect(await apiKeyDriver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: 'codex-cli 0.169.0',
    });

    const olderCliDriver = new CodexHarnessDriver({
      env: { OPENAI_API_KEY: '' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'codex-cli 0.25.0\n', stderr: '' };
        }
        throw new Error('unknown subcommand: login');
      },
    });
    expect(await olderCliDriver.detect()).toEqual({
      available: true,
      version: 'codex-cli 0.25.0',
    });
  });

  it('parses codex models_cache.json filtering hidden models and sorting by priority', () => {
    const raw = JSON.stringify({
      models: [
        {
          slug: 'gpt-6-sol',
          display_name: 'GPT-6-Sol',
          description: 'Balanced model',
          visibility: 'list',
          priority: 8,
          supported_in_api: true,
        },
        {
          slug: 'hidden-model',
          display_name: 'Hidden',
          visibility: 'hide',
          priority: 1,
          supported_in_api: true,
        },
        {
          slug: 'unsupported-api',
          display_name: 'Unsupported',
          visibility: 'list',
          priority: 2,
          supported_in_api: false,
        },
        {
          slug: 'gpt-6.3-astra',
          display_name: 'GPT-6.3-Astra',
          description: 'Most capable',
          visibility: 'list',
          priority: 1,
          supported_in_api: true,
        },
      ],
    });

    expect(parseCodexModelsCache(raw)).toEqual([
      {
        id: 'gpt-6.3-astra',
        label: 'GPT-6.3-Astra',
        description: 'Most capable',
      },
      {
        id: 'gpt-6-sol',
        label: 'GPT-6-Sol',
        description: 'Balanced model',
      },
    ]);
  });

  it('reads codex models_cache.json from codexHome and returns [] when missing', async () => {
    const codexHome = path.join(tmpDir, 'codex-home');
    await fs.mkdir(codexHome, { recursive: true });
    await fs.writeFile(
      path.join(codexHome, 'models_cache.json'),
      JSON.stringify({
        models: [
          { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', priority: 1 },
        ],
      }),
      'utf8',
    );

    const driver = new CodexHarnessDriver({ codexHome });
    expect(await driver.listModels()).toEqual([
      { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    ]);

    const missingDriver = new CodexHarnessDriver({
      codexHome: path.join(tmpDir, 'nonexistent'),
    });
    expect(await missingDriver.listModels()).toEqual([]);
  });

  it('aborts hung process with idle timeout error', async () => {
    const driver = new CodexHarnessDriver({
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

  it('handles early stdin exit while writing a large prompt without throwing EPIPE', async () => {
    const driver = new CodexHarnessDriver({
      command: process.execPath,
      spawnFn: (_cmd, _args, opts) =>
        spawn(process.execPath, ['-e', 'process.exit(1)'], opts),
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'x'.repeat(200_000),
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });

  it('catches synchronous spawn errors and closes queue cleanly', async () => {
    const driver = new CodexHarnessDriver({
      command: 'codex',
      spawnFn: () => {
        throw new Error('spawn ENOENT sync');
      },
    });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Test',
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(events).toEqual([{ type: 'error', error: 'spawn ENOENT sync' }]);
  });

  it('treats ev.type="error" as non-terminal when turn.completed follows, and fails if exit lacks turn.completed', async () => {
    const reconnectScript = path.join(tmpDir, 'mock-codex-reconnect.mjs');
    await fs.writeFile(
      reconnectScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'error', message: 'Reconnecting... 1/5' }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Recovered answer' } }));
  console.log(JSON.stringify({ type: 'turn.completed' }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Ignored post-terminal' } }));
});
`,
      'utf8',
    );
    const recoverDriver = new CodexHarnessDriver({
      spawnFn: (_cmd, _args, opts) => spawn(process.execPath, [reconnectScript], opts),
    });
    const recoveredEvents: HarnessEvent[] = [];
    for await (const ev of recoverDriver.startSession({ cwd: tmpDir, prompt: 'Hi', readOnly: true })) {
      recoveredEvents.push(ev);
    }
    expect(recoveredEvents.some((e) => e.type === 'error')).toBe(false);
    expect(recoveredEvents.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Recovered answer',
      stopReason: 'end_turn',
    });

    const errorOnlyScript = path.join(tmpDir, 'mock-codex-error-only.mjs');
    await fs.writeFile(
      errorOnlyScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'error', message: 'Connection lost' }));
});
`,
      'utf8',
    );
    const errorOnlyDriver = new CodexHarnessDriver({
      spawnFn: (_cmd, _args, opts) => spawn(process.execPath, [errorOnlyScript], opts),
    });
    const errorOnlyEvents: HarnessEvent[] = [];
    for await (const ev of errorOnlyDriver.startSession({ cwd: tmpDir, prompt: 'Hi', readOnly: true })) {
      errorOnlyEvents.push(ev);
    }
    expect(errorOnlyEvents).toEqual([{ type: 'error', error: 'Connection lost' }]);
  });

  it('parses top-level codex config.toml model and emits model_resolved from config or thread.started', async () => {
    expect(
      parseCodexConfigModel(`
# comment
model = "gpt-5.4-codex" # inline comment
[profiles.fast]
model = "should-ignore"
`),
    ).toBe('gpt-5.4-codex');
    expect(
      parseCodexConfigModel(`
[profiles.fast]
model = "should-ignore"
`),
    ).toBeUndefined();

    const codexHome = path.join(tmpDir, 'codex-cfg-home');
    await fs.mkdir(codexHome, { recursive: true });
    await fs.writeFile(
      path.join(codexHome, 'config.toml'),
      "model = 'o4-mini-high'\n",
      'utf8',
    );
    const driverFromConfig = new CodexHarnessDriver({
      codexHome,
      spawnFn: (_cmd, args, opts) =>
        spawn(process.execPath, [mockScript, ...args], opts),
    });
    const cfgEvents: HarnessEvent[] = [];
    for await (const ev of driverFromConfig.startSession({
      cwd: tmpDir,
      prompt: 'Hi',
      readOnly: true,
    })) {
      cfgEvents.push(ev);
    }
    expect(cfgEvents.filter((e) => e.type === 'model_resolved')).toEqual([
      { type: 'model_resolved', model: 'o4-mini-high' },
    ]);

    const threadModelScript = path.join(tmpDir, 'mock-codex-thread-model.mjs');
    await fs.writeFile(
      threadModelScript,
      `
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 't-1', model: 'gpt-6-codex' }));
  console.log(JSON.stringify({ type: 'turn.completed' }));
});
`,
      'utf8',
    );
    const driverFromStream = new CodexHarnessDriver({
      codexHome: path.join(tmpDir, 'missing-codex-home'),
      spawnFn: (_cmd, _args, opts) =>
        spawn(process.execPath, [threadModelScript], opts),
    });
    const streamEvents: HarnessEvent[] = [];
    for await (const ev of driverFromStream.startSession({
      cwd: tmpDir,
      prompt: 'Hi',
      readOnly: true,
    })) {
      streamEvents.push(ev);
    }
    expect(streamEvents.filter((e) => e.type === 'model_resolved')).toEqual([
      { type: 'model_resolved', model: 'gpt-6-codex' },
    ]);

    const driverPrecedence = new CodexHarnessDriver({
      codexHome,
      spawnFn: (_cmd, _args, opts) =>
        spawn(process.execPath, [threadModelScript], opts),
    });
    const precedenceEvents: HarnessEvent[] = [];
    for await (const ev of driverPrecedence.startSession({
      cwd: tmpDir,
      prompt: 'Hi',
      readOnly: true,
    })) {
      precedenceEvents.push(ev);
    }
    expect(precedenceEvents.filter((e) => e.type === 'model_resolved')).toEqual([
      { type: 'model_resolved', model: 'gpt-6-codex' },
    ]);
  });
});
