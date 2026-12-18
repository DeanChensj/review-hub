import {
  ChildProcessWithoutNullStreams,
  execFile as nodeExecFile,
  spawn as nodeSpawn,
} from 'node:child_process';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { ExecFileFn } from '../forge/github.js';
import {
  HarnessDetectResult,
  HarnessDriver,
  HarnessEvent,
  HarnessFollowUpOptions,
  HarnessStartSessionOptions,
} from './driver.js';

const execFileAsync = promisify(nodeExecFile);

export type SpawnFn = (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; stdio: ['pipe', 'pipe', 'pipe'] },
) => ChildProcessWithoutNullStreams;

export interface AcpHarnessDriverOptions {
  id: string;
  label: string;
  command: string;
  args: string[];
  detectArgs?: string[];
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

interface AcpToolCallInfo {
  toolCallId?: string;
  title?: string;
  name?: string;
  kind?: string;
  rawInput?: unknown;
}

interface AcpPermissionOption {
  optionId: string;
  kind?: string;
  name?: string;
}

const READ_ONLY_KINDS = new Set(['read', 'search', 'think']);
const MUTATING_TITLE_REGEX =
  /(?:^|[\s._/-])(write|edit|delete|remove|rm|mv|patch|replace|create|modify|run_command|bash|shell|exec|terminal|append|overwrite)(?:$|[\s._/-])/i;

/**
 * Strict read-only classifier for ACP `session/request_permission`.
 * Only explicit read/search/think calls without mutating keywords are auto-allowed.
 */
export function isReadOnlyToolCall(toolCall: AcpToolCallInfo | undefined): {
  allowed: boolean;
  toolName: string;
  reason: string;
} {
  const explicitName = toolCall?.name?.trim();
  const title = toolCall?.title?.trim();
  const toolName =
    title || explicitName || toolCall?.kind?.trim() || 'unknown_tool';
  const kind = (toolCall?.kind ?? '').toLowerCase().trim();

  if (!READ_ONLY_KINDS.has(kind)) {
    return {
      allowed: false,
      toolName,
      reason: `Denied non-read-only ACP tool kind '${kind || 'unknown'}'`,
    };
  }

  // Prefer checking the structured tool name when available so filenames like
  // "File src/create_user.ts" don't trigger false-positive mutating denials.
  const targetToInspect = explicitName || title || '';
  if (targetToInspect && MUTATING_TITLE_REGEX.test(targetToInspect)) {
    return {
      allowed: false,
      toolName,
      reason: `Denied potentially mutating tool '${targetToInspect}'`,
    };
  }

  return {
    allowed: true,
    toolName,
    reason: `Allowed read-only '${kind}' tool`,
  };
}

export function summarizeToolInput(rawInput: unknown): string | undefined {
  if (rawInput === undefined || rawInput === null) {
    return undefined;
  }
  if (typeof rawInput === 'string') {
    return rawInput.length > 140 ? `${rawInput.slice(0, 140)}...` : rawInput;
  }
  if (typeof rawInput === 'object') {
    const serialized = JSON.stringify(rawInput);
    if (!serialized || serialized === '{}') {
      return undefined;
    }
    return serialized.length > 140
      ? `${serialized.slice(0, 140)}...`
      : serialized;
  }
  return String(rawInput);
}

export class AsyncEventQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<(res: IteratorResult<T>) => void> = [];
  private closed = false;

  push(item: T): void {
    if (this.closed) {
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      waiter?.({ value: undefined as unknown as T, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.items.length > 0) {
          const item = this.items.shift() as T;
          return Promise.resolve({ value: item, done: false });
        }
        if (this.closed) {
          return Promise.resolve({
            value: undefined as unknown as T,
            done: true,
          });
        }
        return new Promise<IteratorResult<T>>((resolve) => {
          this.waiters.push(resolve);
        });
      },
    };
  }
}

function selectPermissionResponse(
  allowed: boolean,
  options: AcpPermissionOption[],
): Record<string, unknown> {
  if (allowed) {
    const allowOpt =
      options.find((o) => o.kind === 'allow_once') ??
      options.find((o) => o.kind === 'allow_always');
    if (allowOpt?.optionId) {
      return { outcome: { outcome: 'selected', optionId: allowOpt.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
  }

  const rejectOpt =
    options.find((o) => o.kind === 'reject_once') ??
    options.find((o) => o.kind === 'reject_always');
  if (rejectOpt?.optionId) {
    return { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

export class AcpHarnessDriver implements HarnessDriver {
  readonly id: string;
  readonly label: string;
  readonly kind = 'acp' as const;
  private readonly command: string;
  private readonly args: string[];
  private readonly detectArgs: string[];
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;

  constructor(opts: AcpHarnessDriverOptions) {
    this.id = opts.id;
    this.label = opts.label;
    this.command = opts.command;
    this.args = opts.args;
    this.detectArgs = opts.detectArgs ?? ['--version'];
    this.env = opts.env;
    this.spawnFn =
      opts.spawnFn ??
      ((command, args, options) =>
        nodeSpawn(command, args, {
          cwd: options.cwd,
          env: options.env,
          stdio: options.stdio,
        }));
    this.execFileFn =
      opts.execFileFn ??
      (async (file, args, options) => {
        const res = await execFileAsync(file, args, {
          env: options?.env,
          maxBuffer: options?.maxBuffer ?? 5 * 1024 * 1024,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
  }

  async detect(): Promise<HarnessDetectResult> {
    try {
      const { stdout, stderr } = await this.execFileFn(
        this.command,
        this.detectArgs,
        { env: { ...process.env, ...(this.env ?? {}) } },
      );
      const raw = (stdout || stderr).trim();
      const firstLine = raw.split(/\r?\n/)[0]?.trim();
      return {
        available: true,
        version: firstLine || 'available',
      };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      return {
        available: false,
        reason:
          e.code === 'ENOENT'
            ? `Command '${this.command}' not found in PATH`
            : e.message,
      };
    }
  }

  startSession(opts: HarnessStartSessionOptions): AsyncIterable<HarnessEvent> {
    return this.runAcpSession({
      mode: 'new',
      cwd: opts.cwd,
      prompt: opts.prompt,
      model: opts.model,
      signal: opts.signal,
    });
  }

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent> {
    return this.runAcpSession({
      mode: 'followUp',
      sessionId: opts.sessionId,
      cwd: opts.cwd,
      prompt: opts.prompt,
      model: opts.model,
      signal: opts.signal,
    });
  }

  private runAcpSession(params: {
    mode: 'new' | 'followUp';
    sessionId?: string;
    cwd: string;
    prompt: string;
    model?: string;
    signal?: AbortSignal;
  }): AsyncIterable<HarnessEvent> {
    const queue = new AsyncEventQueue<HarnessEvent>();

    void this.executeSession(params, queue);

    return queue;
  }

  private async executeSession(
    params: {
      mode: 'new' | 'followUp';
      sessionId?: string;
      cwd: string;
      prompt: string;
      model?: string;
      signal?: AbortSignal;
    },
    queue: AsyncEventQueue<HarnessEvent>,
  ): Promise<void> {
    if (params.signal?.aborted) {
      queue.push({ type: 'error', error: 'Review session aborted before start' });
      queue.close();
      return;
    }

    const proc = this.spawnFn(this.command, this.args, {
      cwd: params.cwd,
      env: { ...process.env, ...(this.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: proc.stdout });
    let nextId = 1;
    const pending = new Map<
      string,
      {
        resolve: (result: Record<string, unknown>) => void;
        reject: (err: Error) => void;
      }
    >();
    const stderrChunks: string[] = [];
    let suppressHistoryReplay = false;
    let activeSessionId = params.sessionId ?? '';
    let fullText = '';
    const seenToolCalls = new Set<string>();
    let exited = false;
    let terminalEventEmitted = false;

    const writeMessage = (msg: unknown): void => {
      if (!proc.stdin.destroyed && proc.stdin.writable) {
        proc.stdin.write(`${JSON.stringify(msg)}\n`);
      }
    };

    const callRpc = (
      method: string,
      rpcParams: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      const id = nextId++;
      const req: JsonRpcRequest = {
        jsonrpc: '2.0',
        id,
        method,
        params: rpcParams,
      };
      return new Promise((resolve, reject) => {
        pending.set(String(id), { resolve, reject });
        writeMessage(req);
      });
    };

    const rejectAllPending = (err: Error): void => {
      for (const entry of pending.values()) {
        entry.reject(err);
      }
      pending.clear();
    };

    const onAbort = (): void => {
      if (activeSessionId) {
        writeMessage({
          jsonrpc: '2.0',
          method: 'session/cancel',
          params: { sessionId: activeSessionId },
        });
      }
      rejectAllPending(new Error('Review session aborted by caller'));
      if (!exited) {
        proc.kill('SIGTERM');
      }
    };

    if (params.signal) {
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrChunks.push(text);
      if (stderrChunks.length > 40) {
        stderrChunks.shift();
      }
    });

    proc.on('error', (err) => {
      rejectAllPending(err);
    });

    proc.on('close', (code, signal) => {
      exited = true;
      if (pending.size > 0) {
        const stderrTail = stderrChunks.join('').trim().slice(-400);
        rejectAllPending(
          new Error(
            `ACP process '${this.command}' exited unexpectedly (code=${code}, signal=${signal})${stderrTail ? `: ${stderrTail}` : ''}`,
          ),
        );
      }
    });

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      const hasId = msg.id !== undefined && msg.id !== null;
      const hasMethod = typeof msg.method === 'string';

      // 1. Response to one of our outgoing JSON-RPC requests
      if (hasId && !hasMethod) {
        const key = String(msg.id);
        const entry = pending.get(key);
        if (!entry) {
          return;
        }
        pending.delete(key);
        const rpc = msg as unknown as JsonRpcResponse;
        if (rpc.error) {
          entry.reject(
            new Error(
              `ACP RPC error (${rpc.error.code}): ${rpc.error.message}`,
            ),
          );
        } else {
          entry.resolve(rpc.result ?? {});
        }
        return;
      }

      // 2. Agent-to-client request (e.g., session/request_permission)
      if (hasId && hasMethod) {
        const method = String(msg.method);
        const rpcParams = (msg.params ?? {}) as Record<string, unknown>;
        if (method === 'session/request_permission') {
          const toolCall = rpcParams.toolCall as AcpToolCallInfo | undefined;
          const options = Array.isArray(rpcParams.options)
            ? (rpcParams.options as AcpPermissionOption[])
            : [];
          const decision = isReadOnlyToolCall(toolCall);
          queue.push({
            type: 'permission_request',
            toolName: decision.toolName,
            granted: decision.allowed,
            reason: decision.reason,
          });
          writeMessage({
            jsonrpc: '2.0',
            id: msg.id,
            result: selectPermissionResponse(decision.allowed, options),
          });
        } else {
          writeMessage({
            jsonrpc: '2.0',
            id: msg.id,
            error: {
              code: -32601,
              message: `Unsupported client method in read-only Review Hub: ${method}`,
            },
          });
        }
        return;
      }

      // 3. Notification (e.g., session/update)
      if (hasMethod) {
        const notif = msg as unknown as JsonRpcNotification;
        if (notif.method === 'session/update' && !suppressHistoryReplay) {
          const update = notif.params?.update as
            | Record<string, unknown>
            | undefined;
          if (!update) {
            return;
          }
          const kind = update.sessionUpdate;
          if (kind === 'agent_message_chunk') {
            const content = update.content as
              | { type?: string; text?: string }
              | undefined;
            if (content?.type === 'text' && typeof content.text === 'string') {
              fullText += content.text;
              queue.push({ type: 'text_delta', delta: content.text });
            }
          } else if (kind === 'tool_call' || kind === 'tool_call_update') {
            const callId =
              typeof update.toolCallId === 'string' ? update.toolCallId : '';
            const toolName =
              (typeof update.title === 'string' && update.title.trim()) ||
              (typeof update.name === 'string' && update.name.trim()) ||
              (typeof update.kind === 'string' && update.kind.trim()) ||
              'tool';
            if (kind === 'tool_call' || (callId && !seenToolCalls.has(callId))) {
              if (callId) {
                seenToolCalls.add(callId);
              }
              queue.push({
                type: 'tool_call',
                toolName,
                inputSummary: summarizeToolInput(update.rawInput),
              });
            }
          }
        }
      }
    });

    try {
      const initResult = await callRpc('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: 'review-hub', version: '0.1.0' },
      });

      const agentCaps = (initResult.agentCapabilities ?? {}) as Record<
        string,
        unknown
      >;
      const sessionCaps = (agentCaps.sessionCapabilities ??
        agentCaps.session_capabilities ??
        {}) as Record<string, unknown>;

      if (params.mode === 'new') {
        const created = await callRpc('session/new', {
          cwd: params.cwd,
          mcpServers: [],
        });
        const sid = created.sessionId;
        if (typeof sid !== 'string' || !sid) {
          throw new Error('ACP session/new did not return a sessionId');
        }
        activeSessionId = sid;
        queue.push({ type: 'session_id', sessionId: sid });
      } else {
        if (!params.sessionId) {
          throw new Error('ACP follow-up requires sessionId');
        }
        activeSessionId = params.sessionId;
        suppressHistoryReplay = true;
        try {
          const method = sessionCaps.resume ? 'session/resume' : 'session/load';
          await callRpc(method, {
            sessionId: activeSessionId,
            cwd: params.cwd,
            mcpServers: [],
          });
        } finally {
          suppressHistoryReplay = false;
        }
        queue.push({ type: 'session_id', sessionId: activeSessionId });
      }

      if (params.model) {
        await callRpc('session/set_model', {
          sessionId: activeSessionId,
          modelId: params.model,
        }).catch(() => undefined);
      }

      const promptResult = await callRpc('session/prompt', {
        sessionId: activeSessionId,
        prompt: [{ type: 'text', text: params.prompt }],
      });

      const stopReason =
        typeof promptResult.stopReason === 'string'
          ? promptResult.stopReason
          : undefined;
      terminalEventEmitted = true;
      queue.push({ type: 'done', fullText, stopReason });
    } catch (err) {
      if (!terminalEventEmitted) {
        terminalEventEmitted = true;
        queue.push({
          type: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      params.signal?.removeEventListener('abort', onAbort);
      rl.close();
      if (!proc.stdin.destroyed) {
        proc.stdin.end();
      }
      if (!exited) {
        proc.kill('SIGTERM');
      }
      queue.close();
    }
  }
}

export function createAgyHarnessDriver(
  opts: Partial<
    Pick<AcpHarnessDriverOptions, 'spawnFn' | 'execFileFn' | 'env'>
  > = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'agy',
    label: 'Antigravity CLI (ACP)',
    command: 'agy',
    args: ['acp', '--stdio', '--disable-telemetry', '--sandbox'],
    detectArgs: ['--version'],
    env: opts.env,
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}
