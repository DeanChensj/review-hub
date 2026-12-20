import {
  execFile as nodeExecFile,
  spawn as nodeSpawn,
} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { HarnessModelOption } from '@review-hub/shared';
import { ExecFileFn } from '../forge/github.js';
import { AsyncEventQueue, SpawnFn, summarizeToolInput } from './acp.js';
import {
  formatIdleTimeoutDuration,
  HARNESS_KILL_GRACE_MS,
  resolveIdleTimeoutMs,
} from './errors.js';
import {
  defaultFallbackCommands,
  probeCommandVersion,
  resolveExecutableCandidates,
} from './detect.js';
import {
  HarnessDetectResult,
  HarnessDriver,
  HarnessEvent,
  HarnessFollowUpOptions,
  HarnessStartSessionOptions,
  mergeModelOptions,
} from './driver.js';

const execFileAsync = promisify(nodeExecFile);

const CLAUDE_READ_ONLY_TOOLS = 'Read,Glob,Grep';
const CLAUDE_LOGGED_OUT_REGEX = /not logged in|logged out|login required/i;
const CLAUDE_LOGGED_IN_REGEX = /logged in/i;
const CLAUDE_NOT_SIGNED_IN_REASON =
  "Not signed in — run 'claude auth login' (or set ANTHROPIC_API_KEY)";

export function parseClaudeAuthStatus(
  stdout: string,
  stderr: string,
): boolean | undefined {
  const candidates: string[] = [];
  const trimmed = stdout.trim();
  if (trimmed) {
    candidates.push(trimmed);
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start && (start > 0 || end < trimmed.length - 1)) {
      candidates.push(trimmed.slice(start, end + 1));
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof (parsed as { loggedIn?: unknown }).loggedIn === 'boolean'
      ) {
        return (parsed as { loggedIn: boolean }).loggedIn;
      }
    } catch {
      // Try next candidate or regex fallback
    }
  }

  const combined = `${stdout}\n${stderr}`;
  if (CLAUDE_LOGGED_OUT_REGEX.test(combined)) {
    return false;
  }
  if (CLAUDE_LOGGED_IN_REGEX.test(combined)) {
    return true;
  }
  return undefined;
}

export const CLAUDE_DEFAULT_MODELS: HarnessModelOption[] = [
  {
    id: 'sonnet',
    label: 'Claude Sonnet (latest)',
    description: 'Balanced speed & review depth',
  },
  {
    id: 'opus',
    label: 'Claude Opus (latest)',
    description: 'Deepest reasoning for complex PRs',
  },
  {
    id: 'haiku',
    label: 'Claude Haiku (latest)',
    description: 'Fastest lightweight checks',
  },
];

export interface ClaudeHarnessDriverOptions {
  command?: string;
  fallbackCommands?: string[];
  claudeHome?: string;
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
  idleTimeoutMs?: number;
}

export class ClaudeHarnessDriver implements HarnessDriver {
  readonly id = 'claude';
  readonly label = 'Claude Code CLI';
  readonly kind = 'claude' as const;
  private readonly command: string;
  private resolvedCommand: string;
  private readonly fallbackCommands: string[];
  private readonly claudeHome?: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;
  private readonly idleTimeoutMs?: number;

  constructor(opts: ClaudeHarnessDriverOptions = {}) {
    this.command = opts.command ?? 'claude';
    this.resolvedCommand = this.command;
    this.fallbackCommands =
      opts.fallbackCommands ??
      (!opts.command ? defaultFallbackCommands('claude') : []);
    this.claudeHome = opts.claudeHome;
    this.env = opts.env;
    this.idleTimeoutMs = opts.idleTimeoutMs;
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
          timeout: options?.timeout,
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
  }

  private buildChildEnv(): NodeJS.ProcessEnv {
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...(this.env ?? {}) };
    delete childEnv.CLAUDECODE;
    return childEnv;
  }

  async detect(): Promise<HarnessDetectResult> {
    const childEnv = this.buildChildEnv();
    const candidates = resolveExecutableCandidates(
      this.command,
      this.fallbackCommands,
    );
    const probe = await probeCommandVersion({
      candidates,
      args: ['--version'],
      env: childEnv,
      execFileFn: this.execFileFn,
    });
    if (!probe.ok) {
      return {
        available: false,
        reason: probe.reason,
      };
    }
    this.resolvedCommand = probe.command;

    if (childEnv.ANTHROPIC_API_KEY?.trim()) {
      return {
        available: true,
        authenticated: true,
        version: probe.version,
      };
    }

    try {
      const { stdout, stderr } = await this.execFileFn(
        probe.command,
        ['auth', 'status'],
        { env: childEnv, timeout: 10_000 },
      );
      const auth = parseClaudeAuthStatus(stdout, stderr);
      if (auth === false) {
        return {
          available: false,
          authenticated: false,
          version: probe.version,
          reason: CLAUDE_NOT_SIGNED_IN_REASON,
        };
      }
      if (auth === true) {
        return {
          available: true,
          authenticated: true,
          version: probe.version,
        };
      }
      return {
        available: true,
        version: probe.version,
      };
    } catch (err) {
      const e = err as {
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      const auth = parseClaudeAuthStatus(
        e.stdout ?? '',
        `${e.stderr ?? ''}\n${e.message ?? ''}`,
      );
      if (auth === false) {
        return {
          available: false,
          authenticated: false,
          version: probe.version,
          reason: CLAUDE_NOT_SIGNED_IN_REASON,
        };
      }
      if (auth === true) {
        return {
          available: true,
          authenticated: true,
          version: probe.version,
        };
      }
      return {
        available: true,
        version: probe.version,
      };
    }
  }

  async listModels(): Promise<HarnessModelOption[]> {
    const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...(this.env ?? {}) };
    const defaultIds = new Set(CLAUDE_DEFAULT_MODELS.map((m) => m.id));
    const configured: HarnessModelOption[] = [];

    const fromEnv = mergedEnv.ANTHROPIC_MODEL?.trim();
    if (fromEnv && !defaultIds.has(fromEnv)) {
      configured.push({ id: fromEnv, label: `${fromEnv} (configured)` });
    }

    const claudeHome =
      this.claudeHome?.trim() ||
      mergedEnv.CLAUDE_CONFIG_DIR?.trim() ||
      path.join(os.homedir(), '.claude');
    try {
      const raw = await fs.readFile(path.join(claudeHome, 'settings.json'), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const settingsModel =
          typeof (parsed as { model?: unknown }).model === 'string'
            ? (parsed as { model: string }).model.trim()
            : '';
        if (settingsModel && !defaultIds.has(settingsModel)) {
          configured.push({
            id: settingsModel,
            label: `${settingsModel} (configured)`,
          });
        }
      }
    } catch {
      // Ignore missing or unreadable Claude settings.json
    }

    return mergeModelOptions([...configured, ...CLAUDE_DEFAULT_MODELS]);
  }

  startSession(opts: HarnessStartSessionOptions): AsyncIterable<HarnessEvent> {
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      'dontAsk',
      '--tools',
      CLAUDE_READ_ONLY_TOOLS,
      '--allowedTools',
      CLAUDE_READ_ONLY_TOOLS,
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
      '--include-partial-messages',
      '--permission-mode',
      'dontAsk',
      '--tools',
      CLAUDE_READ_ONLY_TOOLS,
      '--allowedTools',
      CLAUDE_READ_ONLY_TOOLS,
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

    const proc = this.spawnFn(this.resolvedCommand, args, {
      cwd,
      env: this.buildChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    proc.stdin.on('error', () => undefined);

    const rl = readline.createInterface({ input: proc.stdout });
    const stderrChunks: string[] = [];
    let fullText = '';
    let sawStreamEventText = false;
    let sawTextInCurrentBlock = false;
    const seenToolUseIds = new Set<string>();
    let emittedSessionId = false;
    let terminalEmitted = false;
    let exited = false;
    let aborted = false;
    let timedOut = false;
    const effectiveIdleTimeoutMs = resolveIdleTimeoutMs(this.idleTimeoutMs);
    let idleTimer: NodeJS.Timeout | null = null;
    let killGraceTimer: NodeJS.Timeout | null = null;

    const clearTimers = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (killGraceTimer) {
        clearTimeout(killGraceTimer);
        killGraceTimer = null;
      }
    };

    const scheduleKillGrace = (): void => {
      if (killGraceTimer || exited) return;
      killGraceTimer = setTimeout(() => {
        if (!exited) {
          proc.kill('SIGKILL');
        }
      }, HARNESS_KILL_GRACE_MS);
      killGraceTimer.unref();
    };

    const resetIdleTimer = (): void => {
      if (effectiveIdleTimeoutMs <= 0 || exited || terminalEmitted || timedOut || aborted) {
        return;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => {
        if (exited || terminalEmitted || aborted) return;
        timedOut = true;
        terminalEmitted = true;
        queue.push({
          type: 'error',
          error: `Claude idle timeout: no output for ${formatIdleTimeoutDuration(effectiveIdleTimeoutMs)}`,
        });
        proc.kill('SIGTERM');
        scheduleKillGrace();
      }, effectiveIdleTimeoutMs);
      idleTimer.unref();
    };

    const onAbort = (): void => {
      aborted = true;
      clearTimers();
      if (!exited) {
        proc.kill('SIGTERM');
        scheduleKillGrace();
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    resetIdleTimer();

    proc.stderr.on('data', (chunk: Buffer) => {
      resetIdleTimer();
      stderrChunks.push(chunk.toString('utf8'));
      if (stderrChunks.length > 40) {
        stderrChunks.shift();
      }
    });

    rl.on('line', (line) => {
      resetIdleTimer();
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
        if (inner?.type === 'message_start') {
          sawTextInCurrentBlock = false;
          return;
        }
        if (inner?.type === 'content_block_start') {
          const contentBlock = inner.content_block as
            | { type?: unknown }
            | undefined;
          if (contentBlock?.type === 'tool_use') {
            sawTextInCurrentBlock = false;
          }
          return;
        }
        const delta = inner?.delta as Record<string, unknown> | undefined;
        if (
          inner?.type === 'content_block_delta' &&
          delta?.type === 'text_delta' &&
          typeof delta.text === 'string'
        ) {
          const sep =
            !sawTextInCurrentBlock && fullText.length > 0
              ? fullText.endsWith('\n\n')
                ? ''
                : fullText.endsWith('\n')
                  ? '\n'
                  : '\n\n'
              : '';
          const chunk = sep + delta.text;
          sawStreamEventText = true;
          sawTextInCurrentBlock = true;
          fullText += chunk;
          queue.push({ type: 'text_delta', delta: chunk });
        }
        return;
      }

      if (ev.type === 'user') {
        sawTextInCurrentBlock = false;
        return;
      }

      if (ev.type === 'assistant') {
        if (ev.is_api_error_message === true) {
          return;
        }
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
            const toolUseId = typeof block.id === 'string' ? block.id : '';
            if (toolUseId) {
              if (seenToolUseIds.has(toolUseId)) {
                continue;
              }
              seenToolUseIds.add(toolUseId);
            }
            const toolName =
              typeof block.name === 'string' ? block.name : 'tool';
            queue.push({
              type: 'tool_call',
              toolName,
              inputSummary: summarizeToolInput(block.input, cwd),
            });
          }
        }
        sawTextInCurrentBlock = false;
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
      clearTimers();
      signal?.removeEventListener('abort', onAbort);
      rl.close();
      queue.close();
    }
  }
}
