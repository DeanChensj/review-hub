import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AcpHarnessDriver,
  createCopilotHarnessDriver,
  createDeepSeekHarnessDriver,
  isReadOnlyToolCall,
  parseAcpCurrentModel,
  parseAcpSessionModels,
  parseAgyModelsOutput,
  parseCopilotAuthProbe,
  summarizeToolInput,
} from './acp.js';
import { HarnessEvent } from './driver.js';

describe('AcpHarnessDriver', () => {
  let tmpDir: string;
  let mockServerPath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-acp-'));
    mockServerPath = path.join(tmpDir, 'mock-acp-server.mjs');
    await fs.writeFile(
      mockServerPath,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
let permResults = [];

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      },
    });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'acp-sess-1' } });
  } else if (msg.method === 'session/resume') {
    // Emit a history replay update that client must suppress during resume
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'STALE_HISTORY' } },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    const text = msg.params.prompt?.[0]?.text ?? '';
    if (text.includes('WAIT_ABORT')) {
      return;
    }
    if (text.includes('FOLLOW_UP')) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Follow-up verified.' } },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: 'read_file', kind: 'read', rawInput: { path: 'a.ts' } },
      },
    });
    // Ask permission for read_file (should be granted) and write_file (should be denied)
    send({
      jsonrpc: '2.0',
      id: 'perm-1',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { title: 'read_file', kind: 'read' },
        options: [{ optionId: 'allow_1', kind: 'allow_once' }, { optionId: 'reject_1', kind: 'reject_once' }],
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'perm-2',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { title: 'write_file', kind: 'edit' },
        options: [{ optionId: 'allow_2', kind: 'allow_once' }, { optionId: 'reject_2', kind: 'reject_once' }],
      },
    });
    setTimeout(() => {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Review OK: ' + permResults.join(',') } },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }, 30);
  } else if (msg.id === 'perm-1' || msg.id === 'perm-2') {
    permResults.push(msg.id + '=' + msg.result?.outcome?.optionId);
  }
});
`,
      'utf8',
    );
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('classifies read-only vs mutating ACP tool calls strictly', () => {
    expect(isReadOnlyToolCall({ kind: 'read', title: 'read_file' }).allowed).toBe(true);
    expect(isReadOnlyToolCall({ kind: 'read', name: 'read_file', title: 'File src/create_user.ts' }).allowed).toBe(true);
    expect(isReadOnlyToolCall({ kind: 'search', title: 'grep_search' }).allowed).toBe(true);
    expect(isReadOnlyToolCall({ kind: 'edit', title: 'replace_file_content' }).allowed).toBe(false);
    expect(isReadOnlyToolCall({ kind: 'execute', title: 'run_command' }).allowed).toBe(false);
    expect(
      isReadOnlyToolCall(
        { kind: 'execute', title: 'rg write src/' },
        { 'github.com/copilot': { readOnly: true } },
      ).allowed,
    ).toBe(false);
    expect(
      isReadOnlyToolCall(
        { kind: 'execute', title: 'rg write src/' },
        { 'github.com/copilot': { readOnly: true } },
        { trustCopilotReadOnlyMeta: true },
      ).allowed,
    ).toBe(true);
    expect(
      isReadOnlyToolCall(
        {
          kind: 'execute',
          title: 'git status',
          _meta: { 'github.com/copilot': { readOnly: true } },
        },
        undefined,
        { trustCopilotReadOnlyMeta: true },
      ).allowed,
    ).toBe(true);
    expect(
      isReadOnlyToolCall(
        { kind: 'execute', title: 'rm -rf dist' },
        { 'github.com/copilot': { readOnly: false } },
        { trustCopilotReadOnlyMeta: true },
      ).allowed,
    ).toBe(false);
    expect(
      isReadOnlyToolCall(
        { kind: 'edit', title: 'replace_file_content' },
        { 'github.com/copilot': { readOnly: true } },
        { trustCopilotReadOnlyMeta: true },
      ).allowed,
    ).toBe(false);
    expect(isReadOnlyToolCall({ kind: 'read', title: 'write_file' }).allowed).toBe(false);
    expect(isReadOnlyToolCall({ kind: 'read', name: 'write_file', title: 'File src/app.ts' }).allowed).toBe(false);
    // camelCase / PascalCase mutating tool names are blocked
    for (const mutating of [
      'writeFile',
      'editFile',
      'deleteFile',
      'createFile',
      'runCommand',
      'applyPatch',
      'execShell',
      'fs:write',
      'mcp:exec',
      'file:delete',
      'shell:run',
    ]) {
      expect(isReadOnlyToolCall({ kind: 'read', name: mutating }).allowed).toBe(false);
    }
    expect(isReadOnlyToolCall({ kind: 'read', name: 'readFile' }).allowed).toBe(true);
  });

  it('parses ACP session models from availableModels and configOptions fallback', () => {
    expect(
      parseAcpSessionModels({
        models: {
          availableModels: [
            { modelId: 'auto', name: 'Auto', description: 'Let Copilot pick' },
            {
              modelId: 'claude-sonnet-5.5',
              name: 'Claude Sonnet 5.5',
              description: 'Versatile · Medium cost',
              _meta: { copilotEnablement: 'enabled' },
            },
            {
              modelId: 'mai-code-2.1',
              name: 'MAI Code 2.1 (Early Access)',
              _meta: { copilotEnablement: 'required' },
            },
            {
              modelId: 'disabled-model',
              name: 'Disabled',
              _meta: { copilotEnablement: 'disabled' },
            },
            {
              modelId: 'claude-sonnet-5.5',
              name: 'Duplicate',
            },
          ],
        },
      }),
    ).toEqual([
      { id: 'auto', label: 'Auto', description: 'Let Copilot pick' },
      {
        id: 'claude-sonnet-5.5',
        label: 'Claude Sonnet 5.5',
        description: 'Versatile · Medium cost',
      },
    ]);

    expect(
      parseAcpSessionModels({
        configOptions: [
          { id: 'mode', category: 'mode', options: [{ value: 'agent', name: 'Agent' }] },
          {
            id: 'model',
            category: 'model',
            options: [
              { value: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', description: 'Fast' },
              {
                value: 'gated-model',
                name: 'Gated',
                _meta: { copilotEnablement: 'required' },
              },
            ],
          },
        ],
      }),
    ).toEqual([
      { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5', description: 'Fast' },
    ]);
  });

  it('formats tool input objects into clean repo-relative paths and line ranges without raw JSON', () => {
    const wt = '/Users/dev/.review-hub/worktrees/acme_app/pr-7';
    expect(
      summarizeToolInput(
        {
          Path: `${wt}/src/google/adk/events/event.py`,
          StartLine: 1,
          EndLine: 150,
        },
        wt,
      ),
    ).toBe('src/google/adk/events/event.py:1-150');

    expect(
      summarizeToolInput(
        {
          Query: 'EventActions',
          SearchPath: `${wt}/src/google/adk`,
        },
        wt,
      ),
    ).toBe('"EventActions" in src/google/adk');

    const fallback = summarizeToolInput({ foo: 'bar', limit: 10 }, wt);
    expect(fallback).toBe('foo=bar · limit=10');
    expect(fallback).not.toContain('{');
  });

  it('runs initialize -> session/new -> permissions -> stream -> session/resume cleanly', async () => {
    const driver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [mockServerPath],
      detectArgs: ['-e', 'console.log("1.0.0")'],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });

    const detected = await driver.detect();
    expect(detected).toEqual({ available: true, version: '1.0.0' });

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review PR',
      readOnly: true,
      model: 'gemini-4-neon',
    })) {
      events.push(ev);
    }

    expect(events.find((e) => e.type === 'session_id')).toEqual({
      type: 'session_id',
      sessionId: 'acp-sess-1',
    });
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({
      type: 'tool_call',
      toolName: 'read_file',
    });
    const perms = events.filter((e) => e.type === 'permission_request');
    expect(perms).toHaveLength(2);
    expect(perms[0]).toMatchObject({ toolName: 'read_file', granted: true });
    expect(perms[1]).toMatchObject({ toolName: 'write_file', granted: false });

    const done = events.find((e) => e.type === 'done');
    expect(done).toEqual({
      type: 'done',
      fullText: 'Review OK: perm-1=allow_1,perm-2=reject_2',
      stopReason: 'end_turn',
    });

    // Follow-up resumes session and suppresses stale history replay
    const followUpEvents: HarnessEvent[] = [];
    for await (const ev of driver.sendFollowUp({
      sessionId: 'acp-sess-1',
      cwd: tmpDir,
      prompt: 'FOLLOW_UP question',
    })) {
      followUpEvents.push(ev);
    }
    const followDone = followUpEvents.find((e) => e.type === 'done');
    expect(followDone).toEqual({
      type: 'done',
      fullText: 'Follow-up verified.',
      stopReason: 'end_turn',
    });
  });

  it('aborts an in-flight ACP session via AbortSignal', async () => {
    const driver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [mockServerPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'WAIT_ABORT',
      readOnly: true,
      signal: ac.signal,
    })) {
      events.push(ev);
    }

    const errEv = events.find((e) => e.type === 'error');
    expect(errEv).toBeDefined();
  });

  it('does not spawn process when AbortSignal is already aborted', async () => {
    let spawned = false;
    const driver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [mockServerPath],
      spawnFn: (cmd, args, opts) => {
        spawned = true;
        return spawn(cmd, args, opts);
      },
    });

    const ac = new AbortController();
    ac.abort();

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
      signal: ac.signal,
    })) {
      events.push(ev);
    }

    expect(spawned).toBe(false);
    expect(events[0]?.type).toBe('error');
  });

  it('parses agy models output with ANSI codes, spinner frames, warnings, and deduplication', () => {
    const raw = [
      '\x1b[2K\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high\tGemini Neon (High)',
      'gemini-4-neon-medium    Gemini Neon (Medium)',
      'WARNING: something noisy',
      'gemini-4-neon-high\tDuplicate Neon',
      'invalid line with no separator',
      'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
      'solo-model-id',
      '',
    ].join('\n');

    expect(parseAgyModelsOutput(raw)).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
      { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
      { id: 'solo-model-id', label: 'solo-model-id' },
    ]);
  });

  it('discovers models via listModelsArgs and returns [] on error', async () => {
    const driver = new AcpHarnessDriver({
      id: 'agy',
      label: 'Agy',
      command: 'agy',
      args: ['acp'],
      listModelsArgs: ['models'],
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '1.5.17\n', stderr: '' };
        }
        return {
          stdout: 'gemini-4-neon-high\tGemini Neon (High)\n',
          stderr: '',
        };
      },
    });

    expect(await driver.listModels()).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    ]);

    const failingDriver = new AcpHarnessDriver({
      id: 'agy',
      label: 'Agy',
      command: 'agy',
      args: ['acp'],
      listModelsArgs: ['models'],
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: '1.5.17\n', stderr: '' };
        }
        throw new Error('network error');
      },
    });

    expect(await failingDriver.listModels()).toEqual([]);
  });

  it('aborts hung ACP process with idle timeout error', async () => {
    const driver = new AcpHarnessDriver({
      id: 'agy',
      label: 'Agy',
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      idleTimeoutMs: 60,
    });

    const events = [];
    for await (const ev of driver.startSession({
      cwd: process.cwd(),
      prompt: 'Hang',
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error' });
    expect((events[0] as { error: string }).error).toMatch(/idle timeout/i);
  });

  it('discovers models via ACP session/new, sends clientCapabilities._meta, and calls session/close', async () => {
    const stateFile = path.join(tmpDir, 'probe-state.json');
    const probeServerPath = path.join(tmpDir, 'mock-copilot-server.mjs');
    await fs.writeFile(
      probeServerPath,
      `
import fs from 'node:fs';
import readline from 'node:readline';
const stateFile = ${JSON.stringify(stateFile)};
const state = { initMeta: null, closedSessionId: null, configModel: null, perms: [] };
let pendingPromptId = null;
let pendingPromptSid = null;
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin });

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    state.initMeta = msg.params?.clientCapabilities?._meta ?? null;
    save();
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {} } },
      },
    });
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'cop-sess-1',
        models: {
          availableModels: [
            { modelId: 'auto', name: 'Auto' },
            { modelId: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', _meta: { copilotEnablement: 'enabled' } },
            { modelId: 'mai-code-2.1', name: 'MAI Code 2.1', _meta: { copilotEnablement: 'required' } },
          ],
        },
      },
    });
  } else if (msg.method === 'session/close') {
    state.closedSessionId = msg.params?.sessionId ?? null;
    save();
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  } else if (msg.method === 'session/set_config_option') {
    state.configModel = msg.params?.value ?? null;
    save();
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    pendingPromptId = msg.id;
    pendingPromptSid = sid;
    send({
      jsonrpc: '2.0',
      id: 'exec-ro',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { title: 'git rev-parse --short HEAD', kind: 'execute' },
        options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }],
        _meta: { 'github.com/copilot': { readOnly: true } },
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'exec-rw',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { title: 'git reset --hard', kind: 'execute' },
        options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }],
      },
    });
  } else if (msg.id === 'exec-ro' || msg.id === 'exec-rw') {
    state.perms.push(msg.id + '=' + msg.result?.outcome?.optionId);
    save();
    if (state.perms.length === 2 && pendingPromptId !== null) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: pendingPromptSid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done: ' + state.perms.join(',') } },
        },
      });
      send({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'end_turn' } });
      pendingPromptId = null;
      pendingPromptSid = null;
    }
  }
});
`,
      'utf8',
    );

    const driver = new AcpHarnessDriver({
      id: 'copilot',
      label: 'GitHub Copilot CLI (ACP)',
      command: process.execPath,
      args: [probeServerPath],
      detectArgs: ['-e', 'console.log("1.0.129")'],
      discoverModelsViaAcp: true,
      clientCapabilitiesMeta: { 'github.com/copilot': { interactive: true } },
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });

    const models = await driver.listModels();
    expect(models).toEqual([
      { id: 'auto', label: 'Auto' },
      { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' },
    ]);

    const afterProbe = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(afterProbe.initMeta).toEqual({
      'github.com/copilot': { interactive: true },
    });
    expect(afterProbe.closedSessionId).toBe('cop-sess-1');

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Check HEAD',
      readOnly: true,
      model: 'claude-haiku-4.5',
    })) {
      events.push(ev);
    }

    const perms = events.filter((e) => e.type === 'permission_request');
    expect(perms).toHaveLength(2);
    expect(perms[0]).toMatchObject({
      toolName: 'git rev-parse --short HEAD',
      granted: true,
    });
    expect(perms[1]).toMatchObject({
      toolName: 'git reset --hard',
      granted: false,
    });
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Done: exec-ro=allow_once,exec-rw=reject_once',
      stopReason: 'end_turn',
    });

    const afterSession = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(afterSession.configModel).toBe('claude-haiku-4.5');
  });

  it('returns [] cleanly when ACP model discovery process fails', async () => {
    const driver = new AcpHarnessDriver({
      id: 'copilot',
      label: 'GitHub Copilot CLI (ACP)',
      command: process.execPath,
      args: ['-e', 'process.exit(1)'],
      detectArgs: ['-e', 'console.log("1.0.129")'],
      discoverModelsViaAcp: true,
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });

    expect(await driver.listModels()).toEqual([]);
  });

  it('configures Copilot preset with telemetry disabled, write denied, and handles early stdin exit', async () => {
    const capturedArgs: string[][] = [];
    const driver = createCopilotHarnessDriver({
      command: process.execPath,
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'GitHub Copilot CLI 1.0.129.\n', stderr: '' };
        }
        return { stdout: '{"sessions":[]}\n', stderr: '' };
      },
      spawnFn: (cmd, args, opts) => {
        capturedArgs.push(args);
        return spawn(cmd, ['-e', 'process.exit(0)'], opts);
      },
    });

    expect(await driver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: 'GitHub Copilot CLI 1.0.129.',
    });
    expect(await driver.listModels()).toEqual([]);

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      events.push(ev);
    }

    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(capturedArgs).toEqual([
      ['--acp', '--disable-client-telemetry', '--deny-tool', 'write'],
      ['--acp', '--disable-client-telemetry', '--deny-tool', 'write'],
    ]);
  });

  it('parses Copilot auth probe output and handles signed-out, env-token, and offline cases', async () => {
    expect(parseCopilotAuthProbe('{"sessions":[]}\n', '')).toBe(true);
    expect(
      parseCopilotAuthProbe(
        '',
        'copilot: failed to list remote sessions: Not authenticated. Please authenticate first.. Run `copilot login` to authenticate.',
      ),
    ).toBe(false);
    expect(
      parseCopilotAuthProbe('', 'network timeout reaching github.com'),
    ).toBeUndefined();

    let spawnCount = 0;
    const loggedOutDriver = createCopilotHarnessDriver({
      command: process.execPath,
      env: { COPILOT_GITHUB_TOKEN: '', GH_TOKEN: '', GITHUB_TOKEN: '' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'GitHub Copilot CLI 1.0.129.\n', stderr: '' };
        }
        const err = new Error('exit 1') as Error & {
          stdout?: string;
          stderr?: string;
        };
        err.stderr =
          'Not authenticated. Please authenticate first.. Run `copilot login` to authenticate.';
        throw err;
      },
      spawnFn: (cmd, args, opts) => {
        spawnCount += 1;
        return spawn(cmd, args, opts);
      },
    });
    expect(await loggedOutDriver.detect()).toEqual({
      available: false,
      authenticated: false,
      version: 'GitHub Copilot CLI 1.0.129.',
      reason:
        "Not signed in — run 'copilot login' (or set COPILOT_GITHUB_TOKEN / GH_TOKEN)",
    });
    expect(await loggedOutDriver.listModels()).toEqual([]);
    expect(spawnCount).toBe(0);

    const envTokenDriver = createCopilotHarnessDriver({
      command: process.execPath,
      env: { COPILOT_GITHUB_TOKEN: 'github_pat_test' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'GitHub Copilot CLI 1.0.129.\n', stderr: '' };
        }
        throw new Error('sessions list should not be called when token env is set');
      },
    });
    expect(await envTokenDriver.detect()).toEqual({
      available: true,
      authenticated: true,
      version: 'GitHub Copilot CLI 1.0.129.',
    });

    const offlineDriver = createCopilotHarnessDriver({
      command: process.execPath,
      env: { COPILOT_GITHUB_TOKEN: '', GH_TOKEN: '', GITHUB_TOKEN: '' },
      execFileFn: async (_file, args) => {
        if (args[0] === '--version') {
          return { stdout: 'GitHub Copilot CLI 1.0.129.\n', stderr: '' };
        }
        throw new Error('Unable to resolve the process log path');
      },
    });
    expect(await offlineDriver.detect()).toEqual({
      available: true,
      version: 'GitHub Copilot CLI 1.0.129.',
    });
  });

  it('parses flat and grouped ACP configOptions models and disambiguates duplicate names', () => {
    expect(
      parseAcpSessionModels({
        configOptions: [
          {
            id: 'model',
            category: 'model',
            options: [
              {
                group: 'deepseek-official',
                name: 'DeepSeek',
                options: [
                  {
                    value: '["deepseek-official","deepseek-v4-flash"]',
                    name: 'deepseek-v4-flash',
                    description: 'Fast coding model',
                  },
                  {
                    value: '["deepseek-official","deepseek-v4-pro"]',
                    name: 'DeepSeek-V4-Pro',
                  },
                ],
              },
              {
                group: 'deepseek-account',
                name: 'DeepSeek Account',
                options: [
                  {
                    value: '["deepseek-account","deepseek-v4-flash"]',
                    name: 'deepseek-v4-flash',
                  },
                ],
              },
            ],
          },
        ],
      }),
    ).toEqual([
      {
        id: '["deepseek-official","deepseek-v4-flash"]',
        label: 'deepseek-v4-flash (DeepSeek)',
        description: 'DeepSeek — Fast coding model',
      },
      {
        id: '["deepseek-official","deepseek-v4-pro"]',
        label: 'DeepSeek-V4-Pro',
        description: 'DeepSeek',
      },
      {
        id: '["deepseek-account","deepseek-v4-flash"]',
        label: 'deepseek-v4-flash (DeepSeek Account)',
        description: 'DeepSeek Account',
      },
    ]);

    expect(
      parseAcpSessionModels({
        configOptions: [
          {
            id: 'model',
            options: [
              { value: 'model-a', name: 'Model A', description: 'First' },
              { value: 'model-b', name: 'Model B' },
            ],
          },
        ],
      }),
    ).toEqual([
      { id: 'model-a', label: 'Model A', description: 'First' },
      { id: 'model-b', label: 'Model B' },
    ]);
  });

  it('supports DeepSeek Harness (dsh) preset, grouped configOptions, and toolCallId permission correlation', async () => {
    const stateFile = path.join(tmpDir, 'dsh-state.json');
    const dshServerPath = path.join(tmpDir, 'mock-dsh-server.mjs');
    await fs.writeFile(
      dshServerPath,
      `
import fs from 'node:fs';
import readline from 'node:readline';
const stateFile = ${JSON.stringify(stateFile)};
const state = { closedSessionId: null, configModel: null, perms: [] };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin });

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {}, resume: {} } },
      },
    });
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'dsh-sess-1',
        configOptions: [
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            type: 'select',
            options: [
              {
                group: 'deepseek-official',
                name: 'DeepSeek',
                options: [
                  { value: '["deepseek-official","deepseek-v4-flash"]', name: 'deepseek-v4-flash' },
                  { value: '["deepseek-official","deepseek-v4-pro"]', name: 'DeepSeek-V4-Pro' },
                ],
              },
            ],
          },
        ],
      },
    });
  } else if (msg.method === 'session/close') {
    state.closedSessionId = msg.params?.sessionId ?? null;
    save();
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  } else if (msg.method === 'session/set_config_option') {
    state.configModel = msg.params?.value ?? null;
    save();
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'tool_call', toolCallId: 'tc-read', title: 'Read src/app.ts', kind: 'read' },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-read', status: 'pending' },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'tool_call', toolCallId: 'tc-edit', title: 'Edit src/app.ts', kind: 'edit' },
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'perm-read',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { toolCallId: 'tc-read' },
        options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }],
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'perm-edit',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { toolCallId: 'tc-edit' },
        options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }],
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'perm-unknown',
      method: 'session/request_permission',
      params: {
        sessionId: sid,
        toolCall: { toolCallId: 'tc-unknown' },
        options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }],
      },
    });
    setTimeout(() => {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Perms: ' + state.perms.join(',') } },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }, 30);
  } else if (msg.id === 'perm-read' || msg.id === 'perm-edit' || msg.id === 'perm-unknown') {
    state.perms.push(msg.id + '=' + msg.result?.outcome?.optionId);
    save();
  }
});
`,
      'utf8',
    );

    const capturedArgs: string[][] = [];
    const capturedEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
    const driver = createDeepSeekHarnessDriver({
      command: process.execPath,
      env: {
        DSH_PERMISSION_MODE: 'workspace-write',
        DSH_TELEMETRY_MODE: 'FEEDBACK_ONLY',
      },
      execFileFn: async () => ({
        stdout: 'dsh 0.4.2\n',
        stderr: '',
      }),
      spawnFn: (cmd, args, opts) => {
        capturedArgs.push(args);
        capturedEnvs.push(opts.env);
        return spawn(cmd, [dshServerPath], opts);
      },
    });

    expect(driver.id).toBe('dsh');
    expect(driver.label).toBe('DeepSeek Harness (ACP)');
    expect(await driver.detect()).toEqual({
      available: true,
      version: 'dsh 0.4.2',
    });

    const models = await driver.listModels();
    expect(models).toEqual([
      {
        id: '["deepseek-official","deepseek-v4-flash"]',
        label: 'deepseek-v4-flash',
        description: 'DeepSeek',
      },
      {
        id: '["deepseek-official","deepseek-v4-pro"]',
        label: 'DeepSeek-V4-Pro',
        description: 'DeepSeek',
      },
    ]);

    const afterProbe = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(afterProbe.closedSessionId).toBe('dsh-sess-1');

    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review PR',
      readOnly: true,
      model: '["deepseek-official","deepseek-v4-pro"]',
    })) {
      events.push(ev);
    }

    expect(capturedArgs).toEqual([
      ['--profile', 'acp'],
      ['--profile', 'acp'],
    ]);
    expect(capturedEnvs).toHaveLength(2);
    for (const spawnEnv of capturedEnvs) {
      expect(spawnEnv?.DSH_PERMISSION_MODE).toBe('read-only');
      expect(spawnEnv?.DSH_TELEMETRY_MODE).toBe('DISABLED');
    }

    const perms = events.filter((e) => e.type === 'permission_request');
    expect(perms).toHaveLength(3);
    expect(perms[0]).toMatchObject({ toolName: 'Read src/app.ts', granted: true });
    expect(perms[1]).toMatchObject({ toolName: 'Edit src/app.ts', granted: false });
    expect(perms[2]).toMatchObject({ granted: false });
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'Perms: perm-read=allow_once,perm-edit=reject_once,perm-unknown=reject_once',
      stopReason: 'end_turn',
    });

    const afterSession = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(afterSession.configModel).toBe('["deepseek-official","deepseek-v4-pro"]');
  });

  it('returns cancelled instead of allow_always, handles sync spawn throws, and rejects non-copilot readOnly meta', async () => {
    const syncThrowDriver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [],
      spawnFn: () => {
        throw new Error('acp sync spawn failed');
      },
    });
    const throwEvents: HarnessEvent[] = [];
    for await (const ev of syncThrowDriver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      throwEvents.push(ev);
    }
    expect(throwEvents).toEqual([{ type: 'error', error: 'acp sync spawn failed' }]);

    const permServerPath = path.join(tmpDir, 'mock-acp-perm.mjs');
    await fs.writeFile(
      permServerPath,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
const outcomes = [];
let promptId = null;
let promptSid = null;
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-perm' } });
  } else if (msg.method === 'session/prompt') {
    promptId = msg.id;
    promptSid = msg.params.sessionId;
    send({
      jsonrpc: '2.0',
      id: 'p-always',
      method: 'session/request_permission',
      params: {
        sessionId: promptSid,
        toolCall: { name: 'readFile', kind: 'read' },
        options: [{ optionId: 'always_1', kind: 'allow_always' }],
      },
    });
    send({
      jsonrpc: '2.0',
      id: 'p-spoof',
      method: 'session/request_permission',
      params: {
        sessionId: promptSid,
        toolCall: { name: 'git status', kind: 'execute' },
        options: [{ optionId: 'allow_1', kind: 'allow_once' }, { optionId: 'reject_1', kind: 'reject_once' }],
        _meta: { 'github.com/copilot': { readOnly: true } },
      },
    });
  } else if (msg.id === 'p-always' || msg.id === 'p-spoof') {
    outcomes.push(msg.id + '=' + (msg.result?.outcome?.optionId ?? msg.result?.outcome?.outcome));
    if (outcomes.length === 2) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: promptSid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: outcomes.join(',') } } },
      });
      send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
    }
  }
});
`,
      'utf8',
    );
    const nonCopilotDriver = new AcpHarnessDriver({
      id: 'agy',
      label: 'Agy',
      command: process.execPath,
      args: [permServerPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });
    const events: HarnessEvent[] = [];
    for await (const ev of nonCopilotDriver.startSession({
      cwd: tmpDir,
      prompt: 'Check perms',
      readOnly: true,
    })) {
      events.push(ev);
    }
    const perms = events.filter((e) => e.type === 'permission_request');
    expect(perms).toHaveLength(2);
    expect(perms[0]).toMatchObject({ toolName: 'readFile', granted: false });
    expect(perms[1]).toMatchObject({ toolName: 'git status', granted: false });
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'p-always=cancelled,p-spoof=reject_1',
      stopReason: 'end_turn',
    });
  });

  it('keeps suppressing history replay through session/set_model until session/prompt', async () => {
    const replayServerPath = path.join(tmpDir, 'mock-acp-replay.mjs');
    await fs.writeFile(
      replayServerPath,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } } });
  } else if (msg.method === 'session/resume') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/set_model') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'STALE_DURING_SET_MODEL' } } },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'FRESH_REPLY' } } },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
      'utf8',
    );
    const driver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [replayServerPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });
    const events: HarnessEvent[] = [];
    for await (const ev of driver.sendFollowUp({
      sessionId: 'sess-1',
      cwd: tmpDir,
      prompt: 'Follow up',
      model: 'm1',
    })) {
      events.push(ev);
    }
    expect(events.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: 'FRESH_REPLY',
      stopReason: 'end_turn',
    });
  });

  it('does not fall back to session/set_config_option when session/set_model fails with non-method error', async () => {
    let configOptionCalled = false;
    const errServerPath = path.join(tmpDir, 'mock-acp-set-model-err.mjs');
    await fs.writeFile(
      errServerPath,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-1' } });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Internal failure' } });
  } else if (msg.method === 'session/set_config_option') {
    process.stderr.write('CONFIG_FALLBACK_CALLED');
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
});
`,
      'utf8',
    );
    const driver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [errServerPath],
      spawnFn: (cmd, args, opts) => {
        const p = spawn(cmd, args, opts);
        p.stderr.on('data', (d) => {
          if (String(d).includes('CONFIG_FALLBACK_CALLED')) configOptionCalled = true;
        });
        return p;
      },
    });
    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
      model: 'bad-model',
    })) {
      events.push(ev);
    }
    expect(configOptionCalled).toBe(false);
    expect(events.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      error: expect.stringContaining('-32000'),
    });
  });

  it('rejects callRpc cleanly without deadlocking when process fails to spawn', async () => {
    const driver = new AcpHarnessDriver({
      id: 'missing',
      label: 'Missing ACP',
      command: '/nonexistent/review-hub-acp-binary',
      args: [],
      discoverModelsViaAcp: true,
    });
    const events: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(await driver.listModels()).toEqual([]);
  });

  it('rethrows non-32601 errors from session/set_config_option fallback and swallows -32601', async () => {
    const makeConfigErrServer = async (name: string, code: number) => {
      const serverPath = path.join(tmpDir, name);
      await fs.writeFile(
        serverPath,
        `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-cfg' } });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  } else if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: ${code}, message: 'Config error ${code}' } });
  } else if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
        'utf8',
      );
      return serverPath;
    };

    const invalidParamPath = await makeConfigErrServer('cfg-32602.mjs', -32602);
    const invalidParamDriver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [invalidParamPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });
    const invalidEvents: HarnessEvent[] = [];
    for await (const ev of invalidParamDriver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
      model: 'bad-model',
    })) {
      invalidEvents.push(ev);
    }
    expect(invalidEvents.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      error: expect.stringContaining('-32602'),
    });

    const missingMethodPath = await makeConfigErrServer('cfg-32601.mjs', -32601);
    const missingMethodDriver = new AcpHarnessDriver({
      id: 'mock-acp',
      label: 'Mock ACP',
      command: process.execPath,
      args: [missingMethodPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });
    const okEvents: HarnessEvent[] = [];
    for await (const ev of missingMethodDriver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
      model: 'fallback-model',
    })) {
      okEvents.push(ev);
    }
    expect(okEvents.find((e) => e.type === 'done')).toEqual({
      type: 'done',
      fullText: '',
      stopReason: 'end_turn',
    });
  });

  it('parses current ACP session model and emits model_resolved only when no explicit model is passed', async () => {
    expect(
      parseAcpCurrentModel({ models: { currentModelId: '  gemini-neon-high  ' } }),
    ).toBe('gemini-neon-high');
    expect(
      parseAcpCurrentModel({
        configOptions: [
          { id: 'theme', currentValue: 'dark' },
          { id: 'model', category: 'model', currentValue: 'claude-sonnet-4.5' },
        ],
      }),
    ).toBe('claude-sonnet-4.5');
    expect(parseAcpCurrentModel({})).toBeUndefined();

    const modelServerPath = path.join(tmpDir, 'mock-acp-current-model.mjs');
    await fs.writeFile(
      modelServerPath,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-cur', models: { currentModelId: 'auto-default' } } });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
      'utf8',
    );

    const driver = new AcpHarnessDriver({
      id: 'acp-cur',
      label: 'ACP Current Model Mock',
      command: process.execPath,
      args: [modelServerPath],
      spawnFn: (cmd, args, opts) => spawn(cmd, args, opts),
    });

    const implicitEvents: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
    })) {
      implicitEvents.push(ev);
    }
    expect(implicitEvents.find((e) => e.type === 'model_resolved')).toEqual({
      type: 'model_resolved',
      model: 'auto-default',
    });

    const explicitEvents: HarnessEvent[] = [];
    for await (const ev of driver.startSession({
      cwd: tmpDir,
      prompt: 'Review',
      readOnly: true,
      model: 'explicit-model',
    })) {
      explicitEvents.push(ev);
    }
    expect(explicitEvents.some((e) => e.type === 'model_resolved')).toBe(false);
  });
});
