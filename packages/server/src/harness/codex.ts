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

const CODEX_LOGGED_OUT_REGEX =
  /not logged in|logged out|no active session|login required/i;
const CODEX_LOGGED_IN_REGEX = /logged in/i;

export function parseCodexModelsCache(raw: string): HarnessModelOption[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') {
    return [];
  }
  const rawModels = (parsed as { models?: unknown }).models;
  if (!Array.isArray(rawModels)) {
    return [];
  }

  const candidates: Array<{ priority: number; option: HarnessModelOption }> = [];
  for (const entry of rawModels) {
    if (!entry || typeof entry !== 'object') continue;
    const m = entry as Record<string, unknown>;
    const slug = typeof m.slug === 'string' ? m.slug.trim() : '';
    if (!slug) continue;
    if (m.visibility === 'hide') continue;
    if (m.supported_in_api === false) continue;

    const displayName =
      typeof m.display_name === 'string' ? m.display_name.trim() : '';
    const description =
      typeof m.description === 'string' ? m.description.trim() : '';
    const priority =
      typeof m.priority === 'number' && Number.isFinite(m.priority)
        ? m.priority
        : Number.MAX_SAFE_INTEGER;

    candidates.push({
      priority,
      option: {
        id: slug,
        label: displayName || slug,
        ...(description ? { description } : {}),
      },
    });
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return mergeModelOptions(candidates.map((c) => c.option));
}

export interface CodexHarnessDriverOptions {
  command?: string;
  fallbackCommands?: string[];
  codexHome?: string;
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
  idleTimeoutMs?: number;
}

export class CodexHarnessDriver implements HarnessDriver {
  readonly id = 'codex';
  readonly label = 'OpenAI Codex CLI';
  readonly kind = 'codex' as const;
  private readonly command: string;
  private resolvedCommand: string;
  private readonly fallbackCommands: string[];
  private readonly codexHome?: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;
  private readonly idleTimeoutMs?: number;

  constructor(opts: CodexHarnessDriverOptions = {}) {
    this.command = opts.command ?? 'codex';
    this.resolvedCommand = this.command;
    this.fallbackCommands =
      opts.fallbackCommands ??
      (!opts.command ? defaultFallbackCommands('codex') : []);
    this.codexHome = opts.codexHome;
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
        });
        return { stdout: res.stdout, stderr: res.stderr };
      });
  }

  async detect(): Promise<HarnessDetectResult> {
    const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...(this.env ?? {}) };
    const candidates = resolveExecutableCandidates(
      this.command,
      this.fallbackCommands,
    );
    const probe = await probeCommandVersion({
      candidates,
      args: ['--version'],
      env: mergedEnv,
      execFileFn: this.execFileFn,
    });
    if (!probe.ok) {
      return {
        available: false,
        reason: probe.reason,
      };
    }

    this.resolvedCommand = probe.command;

    if (mergedEnv.OPENAI_API_KEY?.trim()) {
      return {
        available: true,
        authenticated: true,
        version: probe.version,
      };
    }

    try {
      const { stdout, stderr } = await this.execFileFn(
        probe.command,
        ['login', 'status'],
        { env: mergedEnv },
      );
      const combined = `${stdout}\n${stderr}`;
      if (CODEX_LOGGED_OUT_REGEX.test(combined)) {
        return {
          available: false,
          authenticated: false,
          version: probe.version,
          reason:
            "Not signed in — sign in via ChatGPT / 'codex login' (or set OPENAI_API_KEY)",
        };
      }
      if (CODEX_LOGGED_IN_REGEX.test(combined)) {
        return {
          available: true,
          authenticated: true,
          version: probe.version,
        };
      }
      // Fail-open when login status output is unrecognized (e.g., older CLI or simple mocks).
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
      const combined = `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`;
      if (CODEX_LOGGED_OUT_REGEX.test(combined)) {
        return {
          available: false,
          authenticated: false,
          version: probe.version,
          reason:
            "Not signed in — sign in via ChatGPT / 'codex login' (or set OPENAI_API_KEY)",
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
    const codexHome =
      this.codexHome?.trim() ||
      mergedEnv.CODEX_HOME?.trim() ||
      path.join(os.homedir(), '.codex');
    const cachePath = path.join(codexHome, 'models_cache.json');
    try {
      const raw = await fs.readFile(cachePath, 'utf8');
      return parseCodexModelsCache(raw);
    } catch {
      // Best-effort internal cache read; degrade cleanly to Default + Custom
      return [];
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
    const args = [
      'exec',
      '--sandbox',
      'read-only',
      'resume',
      '--json',
      '--skip-git-repo-check',
    ];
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

    const proc = this.spawnFn(this.resolvedCommand, args, {
      cwd,
      env: { ...process.env, ...(this.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    proc.stdin.on('error', () => undefined);

    const rl = readline.createInterface({ input: proc.stdout });
    const stderrChunks: string[] = [];
    let fullText = '';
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
          error: `Codex idle timeout: no output for ${formatIdleTimeoutDuration(effectiveIdleTimeoutMs)}`,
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
      clearTimers();
      signal?.removeEventListener('abort', onAbort);
      rl.close();
      queue.close();
    }
  }
}
