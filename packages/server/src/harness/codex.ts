import {
  execFile as nodeExecFile,
  spawn as nodeSpawn,
} from 'node:child_process';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { ExecFileFn } from '../forge/github.js';
import { AsyncEventQueue, SpawnFn, summarizeToolInput } from './acp.js';
import {
  HarnessDetectResult,
  HarnessDriver,
  HarnessEvent,
  HarnessFollowUpOptions,
  HarnessStartSessionOptions,
} from './driver.js';

const execFileAsync = promisify(nodeExecFile);

export interface CodexHarnessDriverOptions {
  command?: string;
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
}

export class CodexHarnessDriver implements HarnessDriver {
  readonly id = 'codex';
  readonly label = 'OpenAI Codex CLI';
  readonly kind = 'codex' as const;
  private readonly command: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;

  constructor(opts: CodexHarnessDriverOptions = {}) {
    this.command = opts.command ?? 'codex';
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
        ['--version'],
        { env: { ...process.env, ...(this.env ?? {}) } },
      );
      const line = (stdout || stderr).trim().split(/\r?\n/)[0]?.trim();
      return {
        available: true,
        version: line || 'available',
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
    const args = ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check'];
    if (opts.model) {
      args.push('-m', opts.model);
    }
    args.push('-');
    return this.runCodex(args, opts.cwd, opts.prompt, opts.signal);
  }

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent> {
    const args = ['exec', 'resume', '--json', '--sandbox', 'read-only'];
    if (opts.model) {
      args.push('-m', opts.model);
    }
    args.push(opts.sessionId, '-');
    return this.runCodex(args, opts.cwd, opts.prompt, opts.signal);
  }

  private runCodex(
    args: string[],
    cwd: string,
    prompt: string,
    signal?: AbortSignal,
  ): AsyncIterable<HarnessEvent> {
    const queue = new AsyncEventQueue<HarnessEvent>();
    void this.execute(args, cwd, prompt, signal, queue);
    return queue;
  }

  private async execute(
    args: string[],
    cwd: string,
    prompt: string,
    signal: AbortSignal | undefined,
    queue: AsyncEventQueue<HarnessEvent>,
  ): Promise<void> {
    if (signal?.aborted) {
      queue.push({ type: 'error', error: 'Review session aborted before start' });
      queue.close();
      return;
    }

    const proc = this.spawnFn(this.command, args, {
      cwd,
      env: { ...process.env, ...(this.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: proc.stdout });
    const stderrChunks: string[] = [];
    let fullText = '';
    let terminalEmitted = false;
    let exited = false;
    let aborted = false;

    const onAbort = (): void => {
      aborted = true;
      if (!exited) {
        proc.kill('SIGTERM');
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk.toString('utf8'));
      if (stderrChunks.length > 40) {
        stderrChunks.shift();
      }
    });

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (ev.type === 'thread.started' && typeof ev.thread_id === 'string') {
        queue.push({ type: 'session_id', sessionId: ev.thread_id });
        return;
      }

      if (ev.type === 'item.started' || ev.type === 'item.completed') {
        const item = ev.item as Record<string, unknown> | undefined;
        if (!item) {
          return;
        }
        if (
          ev.type === 'item.completed' &&
          item.type === 'agent_message' &&
          typeof item.text === 'string'
        ) {
          const delta = fullText.length > 0 ? `\n${item.text}` : item.text;
          fullText += delta;
          queue.push({ type: 'text_delta', delta });
        } else if (
          ev.type === 'item.started' &&
          (item.type === 'command_execution' || item.type === 'mcp_tool_call')
        ) {
          const toolName =
            typeof item.tool === 'string'
              ? item.tool
              : typeof item.command === 'string'
                ? 'command_execution'
                : String(item.type);
          queue.push({
            type: 'tool_call',
            toolName,
            inputSummary: summarizeToolInput(item.command ?? item.arguments, cwd),
          });
        }
        return;
      }

      if (ev.type === 'turn.completed') {
        terminalEmitted = true;
        queue.push({ type: 'done', fullText, stopReason: 'end_turn' });
        return;
      }

      if (ev.type === 'turn.failed' || ev.type === 'error') {
        const errObj = ev.error as { message?: string } | undefined;
        const msg =
          (typeof ev.message === 'string' && ev.message) ||
          errObj?.message ||
          'Codex turn failed';
        terminalEmitted = true;
        queue.push({ type: 'error', error: msg });
      }
    });

    const exitPromise = new Promise<{ code: number | null; err?: Error }>(
      (resolve) => {
        proc.on('error', (err) => {
          exited = true;
          resolve({ code: null, err });
        });
        proc.on('close', (code) => {
          exited = true;
          resolve({ code });
        });
      },
    );

    if (!proc.stdin.destroyed) {
      proc.stdin.write(prompt);
      proc.stdin.end();
    }

    try {
      const exit = await exitPromise;
      await new Promise((r) => setImmediate(r));

      if (!terminalEmitted) {
        if (aborted) {
          queue.push({
            type: 'error',
            error: 'Review session aborted by caller',
          });
        } else if (exit.err) {
          queue.push({ type: 'error', error: exit.err.message });
        } else if (exit.code !== 0) {
          const stderrTail = stderrChunks.join('').trim().slice(-400);
          queue.push({
            type: 'error',
            error: `Codex exited with code ${exit.code}${stderrTail ? `: ${stderrTail}` : ''}`,
          });
        } else {
          queue.push({ type: 'done', fullText, stopReason: 'end_turn' });
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      rl.close();
      queue.close();
    }
  }
}
