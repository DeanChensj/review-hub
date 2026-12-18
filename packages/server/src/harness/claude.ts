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

export interface ClaudeHarnessDriverOptions {
  command?: string;
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
}

export class ClaudeHarnessDriver implements HarnessDriver {
  readonly id = 'claude';
  readonly label = 'Claude Code CLI';
  readonly kind = 'claude' as const;
  private readonly command: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;

  constructor(opts: ClaudeHarnessDriverOptions = {}) {
    this.command = opts.command ?? 'claude';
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
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'plan',
      '--allowedTools',
      'Read,Glob,Grep,LS',
    ];
    if (opts.model) {
      args.push('--model', opts.model);
    }
    return this.runClaude(args, opts.cwd, opts.prompt, opts.signal);
  }

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent> {
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'plan',
      '--allowedTools',
      'Read,Glob,Grep,LS',
      '--resume',
      opts.sessionId,
    ];
    if (opts.model) {
      args.push('--model', opts.model);
    }
    return this.runClaude(args, opts.cwd, opts.prompt, opts.signal);
  }

  private runClaude(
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
    let sawStreamEventText = false;
    let emittedSessionId = false;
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

      if (
        !emittedSessionId &&
        typeof ev.session_id === 'string' &&
        ev.session_id
      ) {
        emittedSessionId = true;
        queue.push({ type: 'session_id', sessionId: ev.session_id });
      }

      if (ev.type === 'stream_event') {
        const inner = ev.event as Record<string, unknown> | undefined;
        const delta = inner?.delta as Record<string, unknown> | undefined;
        if (
          inner?.type === 'content_block_delta' &&
          delta?.type === 'text_delta' &&
          typeof delta.text === 'string'
        ) {
          sawStreamEventText = true;
          fullText += delta.text;
          queue.push({ type: 'text_delta', delta: delta.text });
        }
        return;
      }

      if (ev.type === 'assistant') {
        const message = ev.message as
          | { content?: Array<Record<string, unknown>> }
          | undefined;
        const blocks = Array.isArray(message?.content) ? message.content : [];
        for (const block of blocks) {
          if (block.type === 'text' && typeof block.text === 'string') {
            // Avoid double-emitting if stream_event already streamed text deltas
            if (!sawStreamEventText) {
              const delta =
                fullText.length > 0 ? `\n\n${block.text}` : block.text;
              fullText += delta;
              queue.push({ type: 'text_delta', delta });
            }
          } else if (block.type === 'tool_use') {
            const toolName =
              typeof block.name === 'string' ? block.name : 'tool';
            queue.push({
              type: 'tool_call',
              toolName,
              inputSummary: summarizeToolInput(block.input, cwd),
            });
          }
        }
        return;
      }

      if (ev.type === 'result') {
        if (ev.is_error === true) {
          const msg =
            typeof ev.result === 'string' && ev.result
              ? ev.result
              : 'Claude Code returned an error';
          terminalEmitted = true;
          queue.push({ type: 'error', error: msg });
        } else {
          if (
            fullText.length === 0 &&
            typeof ev.result === 'string' &&
            ev.result
          ) {
            fullText = ev.result;
            queue.push({ type: 'text_delta', delta: ev.result });
          }
          terminalEmitted = true;
          queue.push({
            type: 'done',
            fullText,
            stopReason:
              typeof ev.subtype === 'string' ? ev.subtype : 'end_turn',
          });
        }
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
      // Ensure readline flushes any buffered lines before finalizing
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
            error: `Claude exited with code ${exit.code}${stderrTail ? `: ${stderrTail}` : ''}`,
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
