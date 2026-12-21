import {
  ChildProcessWithoutNullStreams,
  execFile as nodeExecFile,
  spawn as nodeSpawn,
} from 'node:child_process';
import os from 'node:os';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { HarnessModelOption } from '@review-hub/shared';
import { ExecFileFn } from '../forge/github.js';
import { getPackageVersion } from '../version.js';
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
import {
  formatIdleTimeoutDuration,
  HARNESS_KILL_GRACE_MS,
  resolveIdleTimeoutMs,
} from './errors.js';

const execFileAsync = promisify(nodeExecFile);
const CLIENT_VERSION = getPackageVersion();

export type SpawnFn = (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; stdio: ['pipe', 'pipe', 'pipe'] },
) => ChildProcessWithoutNullStreams;

export type AcpAuthCheckFn = (ctx: {
  command: string;
  env: NodeJS.ProcessEnv;
  execFileFn: ExecFileFn;
}) => Promise<
  | { authenticated: true }
  | { authenticated: false; reason: string }
  | { authenticated?: undefined }
>;

export interface AcpHarnessDriverOptions {
  id: string;
  label: string;
  command: string;
  fallbackCommands?: string[];
  args: string[];
  detectArgs?: string[];
  listModelsArgs?: string[];
  discoverModelsViaAcp?: boolean;
  clientCapabilitiesMeta?: Record<string, unknown>;
  checkAuth?: AcpAuthCheckFn;
  env?: NodeJS.ProcessEnv;
  spawnFn?: SpawnFn;
  execFileFn?: ExecFileFn;
  idleTimeoutMs?: number;
}

const ANSI_ESCAPE_REGEX = /\x1b\[[0-9;]*[A-Za-z]/g;
const MODEL_WARNING_LINE_REGEX =
  /^(?:WARNING|WARN|Warning|DeprecationWarning)\b/i;
const MODEL_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/;
const COPILOT_LOGGED_OUT_REGEX =
  /not authenticated|authentication required|please authenticate|run [`'"]?copilot login[`'"]?|not logged in/i;
const COPILOT_NOT_SIGNED_IN_REASON =
  "Not signed in — run 'copilot login' (or set COPILOT_GITHUB_TOKEN / GH_TOKEN)";

export function parseCopilotAuthProbe(
  stdout: string,
  stderr: string,
): boolean | undefined {
  const combined = `${stdout}\n${stderr}`;
  if (COPILOT_LOGGED_OUT_REGEX.test(combined)) {
    return false;
  }
  const trimmed = stdout.trim();
  if (trimmed) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isPlainObject(parsed) && Array.isArray(parsed.sessions)) {
        return true;
      }
    } catch {
      // Fall through to fail-open undefined
    }
  }
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCopilotModelAvailable(meta: unknown): boolean {
  if (!isPlainObject(meta)) {
    return true;
  }
  const enablement = meta.copilotEnablement;
  if (typeof enablement === 'string') {
    const normalized = enablement.toLowerCase().trim();
    if (normalized === 'required' || normalized === 'disabled') {
      return false;
    }
  }
  return true;
}

export function parseAcpCurrentModel(
  result: Record<string, unknown>,
): string | undefined {
  const modelsObj = isPlainObject(result.models) ? result.models : undefined;
  if (modelsObj && typeof modelsObj.currentModelId === 'string') {
    const trimmed = modelsObj.currentModelId.trim();
    if (trimmed) return trimmed;
  }

  if (Array.isArray(result.configOptions)) {
    const modelConfig = result.configOptions.find(
      (entry): entry is Record<string, unknown> =>
        isPlainObject(entry) &&
        (entry.id === 'model' || entry.category === 'model'),
    );
    if (modelConfig && typeof modelConfig.currentValue === 'string') {
      const trimmed = modelConfig.currentValue.trim();
      if (trimmed) return trimmed;
    }
  }

  return undefined;
}

export function parseAcpSessionModels(
  result: Record<string, unknown>,
): HarnessModelOption[] {
  const candidates: HarnessModelOption[] = [];

  const modelsObj = isPlainObject(result.models) ? result.models : undefined;
  if (modelsObj && Array.isArray(modelsObj.availableModels)) {
    for (const rawEntry of modelsObj.availableModels) {
      if (!isPlainObject(rawEntry)) continue;
      const modelId =
        typeof rawEntry.modelId === 'string' ? rawEntry.modelId.trim() : '';
      if (!modelId || !isCopilotModelAvailable(rawEntry._meta)) continue;
      const label =
        typeof rawEntry.name === 'string' && rawEntry.name.trim()
          ? rawEntry.name.trim()
          : modelId;
      const description =
        typeof rawEntry.description === 'string' && rawEntry.description.trim()
          ? rawEntry.description.trim()
          : undefined;
      candidates.push({
        id: modelId,
        label,
        ...(description ? { description } : {}),
      });
    }
  }

  if (candidates.length === 0 && Array.isArray(result.configOptions)) {
    const modelConfig = result.configOptions.find(
      (entry): entry is Record<string, unknown> =>
        isPlainObject(entry) &&
        (entry.id === 'model' || entry.category === 'model') &&
        Array.isArray(entry.options),
    );
    if (modelConfig && Array.isArray(modelConfig.options)) {
      const collected: Array<{
        id: string;
        rawLabel: string;
        groupLabel?: string;
        optDescription?: string;
      }> = [];

      const pushOption = (
        rawOpt: unknown,
        groupLabel?: string,
      ): void => {
        if (!isPlainObject(rawOpt)) return;
        const value =
          typeof rawOpt.value === 'string' ? rawOpt.value.trim() : '';
        if (!value || !isCopilotModelAvailable(rawOpt._meta)) return;
        const rawLabel =
          typeof rawOpt.name === 'string' && rawOpt.name.trim()
            ? rawOpt.name.trim()
            : value;
        const optDescription =
          typeof rawOpt.description === 'string' && rawOpt.description.trim()
            ? rawOpt.description.trim()
            : undefined;
        collected.push({
          id: value,
          rawLabel,
          ...(groupLabel ? { groupLabel } : {}),
          ...(optDescription ? { optDescription } : {}),
        });
      };

      for (const rawEntry of modelConfig.options) {
        if (!isPlainObject(rawEntry)) continue;
        if (Array.isArray(rawEntry.options)) {
          const groupLabel =
            (typeof rawEntry.name === 'string' && rawEntry.name.trim()) ||
            (typeof rawEntry.group === 'string' && rawEntry.group.trim()) ||
            undefined;
          for (const nestedOpt of rawEntry.options) {
            pushOption(nestedOpt, groupLabel);
          }
        } else {
          pushOption(rawEntry);
        }
      }

      const labelCounts = new Map<string, number>();
      for (const entry of collected) {
        labelCounts.set(entry.rawLabel, (labelCounts.get(entry.rawLabel) ?? 0) + 1);
      }

      for (const entry of collected) {
        const hasDuplicateLabel = (labelCounts.get(entry.rawLabel) ?? 0) > 1;
        const label =
          entry.groupLabel && hasDuplicateLabel
            ? `${entry.rawLabel} (${entry.groupLabel})`
            : entry.rawLabel;
        const description =
          entry.groupLabel && entry.optDescription
            ? `${entry.groupLabel} — ${entry.optDescription}`
            : (entry.optDescription ?? entry.groupLabel);
        candidates.push({
          id: entry.id,
          label,
          ...(description ? { description } : {}),
        });
      }
    }
  }

  return mergeModelOptions(candidates);
}

export function parseAgyModelsOutput(stdout: string): HarnessModelOption[] {
  const cleaned = stdout.replace(ANSI_ESCAPE_REGEX, '');
  const seen = new Set<string>();
  const models: HarnessModelOption[] = [];

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const segment = rawLine.includes('\r')
      ? (rawLine.split('\r').pop() ?? '')
      : rawLine;
    const line = segment.trim();
    if (!line) continue;
    if (MODEL_WARNING_LINE_REGEX.test(line)) continue;
    if (line.includes('Fetching available models')) continue;

    const parts = line.split(/\t+|\s{2,}/);
    const id = parts[0]?.trim() ?? '';
    if (!id || !MODEL_ID_REGEX.test(id) || seen.has(id)) continue;

    seen.add(id);
    const label = parts.slice(1).join(' ').trim() || id;
    models.push({ id, label });
  }

  return models;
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
  _meta?: Record<string, unknown>;
}

function mergeAcpToolCallInfo(
  prev: AcpToolCallInfo | undefined,
  next: AcpToolCallInfo | undefined,
): AcpToolCallInfo | undefined {
  if (!prev) return next;
  if (!next) return prev;
  const pickNonEmpty = (a: string | undefined, b: string | undefined): string | undefined => {
    if (typeof b === 'string' && b.trim()) return b;
    return a;
  };
  const mergedMeta =
    prev._meta || next._meta
      ? { ...(prev._meta ?? {}), ...(next._meta ?? {}) }
      : undefined;
  return {
    toolCallId: pickNonEmpty(prev.toolCallId, next.toolCallId),
    title: pickNonEmpty(prev.title, next.title),
    name: pickNonEmpty(prev.name, next.name),
    kind: pickNonEmpty(prev.kind, next.kind),
    rawInput: next.rawInput !== undefined ? next.rawInput : prev.rawInput,
    ...(mergedMeta ? { _meta: mergedMeta } : {}),
  };
}

interface AcpPermissionOption {
  optionId: string;
  kind?: string;
  name?: string;
}

class AcpRpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(`ACP RPC error (${code}): ${message}`);
    this.name = 'AcpRpcError';
    this.code = code;
  }
}

const READ_ONLY_KINDS = new Set(['read', 'search', 'think']);
const MUTATING_TITLE_REGEX =
  /(?:^|[\s._/:-])(write|edit|delete|remove|rm|mv|patch|replace|create|modify|run[\s_-]?command|bash|shell|exec|terminal|append|overwrite)(?:$|[\s._/:-])/i;

function splitIdentifierWords(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

function isCopilotReadOnlyMeta(meta: unknown): boolean {
  if (!isPlainObject(meta)) {
    return false;
  }
  const copilotMeta = meta['github.com/copilot'];
  return isPlainObject(copilotMeta) && copilotMeta.readOnly === true;
}

/**
 * Strict read-only classifier for ACP `session/request_permission`.
 * Only explicit read/search/think calls without mutating keywords are auto-allowed,
 * plus `execute` calls explicitly attested as `readOnly: true` via Copilot metadata
 * when trusted for the Copilot preset.
 */
export function isReadOnlyToolCall(
  toolCall: AcpToolCallInfo | undefined,
  requestMeta?: Record<string, unknown>,
  opts?: { trustCopilotReadOnlyMeta?: boolean },
): {
  allowed: boolean;
  toolName: string;
  reason: string;
} {
  const explicitName = toolCall?.name?.trim();
  const title = toolCall?.title?.trim();
  const toolName =
    title || explicitName || toolCall?.kind?.trim() || 'unknown_tool';
  const kind = (toolCall?.kind ?? '').toLowerCase().trim();

  if (
    opts?.trustCopilotReadOnlyMeta === true &&
    kind === 'execute' &&
    (isCopilotReadOnlyMeta(requestMeta) || isCopilotReadOnlyMeta(toolCall?._meta))
  ) {
    return {
      allowed: true,
      toolName,
      reason: "Allowed Copilot-verified read-only 'execute' tool",
    };
  }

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
  if (
    targetToInspect &&
    MUTATING_TITLE_REGEX.test(splitIdentifierWords(targetToInspect))
  ) {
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

function normalizePathForTrace(rawPath: string, worktreePath?: string): string {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (worktreePath) {
    const wt = worktreePath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (normalized === wt) return '.';
    if (normalized.startsWith(`${wt}/`)) {
      return normalized.slice(wt.length + 1);
    }
  }
  const worktreeMatch = /\/worktrees\/[^/]+\/[^/]+\/(.+)$/.exec(normalized);
  if (worktreeMatch?.[1]) {
    return worktreeMatch[1];
  }
  return normalized;
}

function toFiniteLine(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.floor(val);
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    return n > 0 ? n : null;
  }
  return null;
}

function formatLineSuffix(obj: Record<string, unknown>): string {
  const start =
    toFiniteLine(obj.StartLine) ??
    toFiniteLine(obj.start_line) ??
    toFiniteLine(obj.startLine) ??
    toFiniteLine(obj.line) ??
    toFiniteLine(obj.Line) ??
    toFiniteLine(obj.offset);
  const end =
    toFiniteLine(obj.EndLine) ??
    toFiniteLine(obj.end_line) ??
    toFiniteLine(obj.endLine);
  const limit = toFiniteLine(obj.limit);

  if (start !== null && end !== null && end >= start) {
    return `:${start}-${end}`;
  }
  if (start !== null && limit !== null && obj.offset !== undefined) {
    return `:${start}-${start + limit - 1}`;
  }
  if (start !== null) {
    return `:${start}`;
  }
  return '';
}

function formatObjectToolInput(
  obj: Record<string, unknown>,
  worktreePath?: string,
): string | undefined {
  const rawPathVal =
    obj.Path ??
    obj.path ??
    obj.file_path ??
    obj.filePath ??
    obj.AbsolutePath ??
    obj.TargetFile ??
    obj.file ??
    obj.filename ??
    obj.DirectoryPath ??
    obj.SearchPath ??
    obj.dir;
  const relPath =
    typeof rawPathVal === 'string' && rawPathVal.trim()
      ? normalizePathForTrace(rawPathVal, worktreePath)
      : undefined;

  const queryVal = obj.Query ?? obj.query ?? obj.pattern ?? obj.regex ?? obj.glob;
  const query = typeof queryVal === 'string' && queryVal.trim() ? queryVal.trim() : undefined;

  const cmdVal = obj.command ?? obj.CommandLine ?? obj.cmd;
  const cmd = typeof cmdVal === 'string' && cmdVal.trim() ? cmdVal.trim() : undefined;

  if (query && relPath) {
    const out = `"${query}" in ${relPath}`;
    return out.length > 140 ? `${out.slice(0, 140)}...` : out;
  }
  if (query) {
    const out = `"${query}"`;
    return out.length > 140 ? `${out.slice(0, 140)}...` : out;
  }
  if (relPath) {
    const out = `${relPath}${formatLineSuffix(obj)}`;
    return out.length > 140 ? `${out.slice(0, 140)}...` : out;
  }
  if (cmd) {
    const out = worktreePath ? normalizePathForTrace(cmd, worktreePath) : cmd;
    return out.length > 140 ? `${out.slice(0, 140)}...` : out;
  }

  const pairs: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    const text =
      typeof v === 'string'
        ? normalizePathForTrace(v, worktreePath)
        : typeof v === 'number' || typeof v === 'boolean'
          ? String(v)
          : Array.isArray(v)
            ? v.slice(0, 3).map(String).join(',')
            : '';
    if (text) {
      pairs.push(`${k}=${text}`);
    }
  }
  if (pairs.length === 0) {
    return undefined;
  }
  const summary = pairs.join(' · ');
  return summary.length > 140 ? `${summary.slice(0, 140)}...` : summary;
}

export function summarizeToolInput(
  rawInput: unknown,
  worktreePath?: string,
): string | undefined {
  if (rawInput === undefined || rawInput === null) {
    return undefined;
  }
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return undefined;
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return formatObjectToolInput(
            parsed as Record<string, unknown>,
            worktreePath,
          );
        }
      } catch {
        // Fall through to plain string normalization
      }
    }
    const clean = normalizePathForTrace(trimmed, worktreePath);
    return clean.length > 140 ? `${clean.slice(0, 140)}...` : clean;
  }
  if (typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    return formatObjectToolInput(
      rawInput as Record<string, unknown>,
      worktreePath,
    );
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
    const allowOpt = options.find((o) => o.kind === 'allow_once');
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
  private resolvedCommand: string;
  private readonly fallbackCommands: string[];
  private readonly args: string[];
  private readonly detectArgs: string[];
  private readonly listModelsArgs?: string[];
  private readonly discoverModelsViaAcp: boolean;
  private readonly clientCapabilitiesMeta?: Record<string, unknown>;
  private readonly checkAuth?: AcpAuthCheckFn;
  private hasDetected = false;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly spawnFn: SpawnFn;
  private readonly execFileFn: ExecFileFn;
  private readonly idleTimeoutMs?: number;

  constructor(opts: AcpHarnessDriverOptions) {
    this.id = opts.id;
    this.label = opts.label;
    this.command = opts.command;
    this.resolvedCommand = this.command;
    this.fallbackCommands = opts.fallbackCommands ?? [];
    this.args = opts.args;
    this.detectArgs = opts.detectArgs ?? ['--version'];
    this.listModelsArgs = opts.listModelsArgs;
    this.discoverModelsViaAcp = opts.discoverModelsViaAcp ?? false;
    this.clientCapabilitiesMeta = opts.clientCapabilitiesMeta;
    this.checkAuth = opts.checkAuth;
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

  async detect(): Promise<HarnessDetectResult> {
    const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...(this.env ?? {}) };
    const candidates = resolveExecutableCandidates(
      this.command,
      this.fallbackCommands,
    );
    const probe = await probeCommandVersion({
      candidates,
      args: this.detectArgs,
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
    if (this.checkAuth) {
      const auth = await this.checkAuth({
        command: probe.command,
        env: mergedEnv,
        execFileFn: this.execFileFn,
      });
      if (auth.authenticated === false) {
        this.hasDetected = false;
        return {
          available: false,
          authenticated: false,
          version: probe.version,
          reason: auth.reason,
        };
      }
      if (auth.authenticated === true) {
        this.hasDetected = true;
        return {
          available: true,
          authenticated: true,
          version: probe.version,
        };
      }
    }
    this.hasDetected = true;
    return {
      available: true,
      version: probe.version,
    };
  }

  private buildClientCapabilities(): Record<string, unknown> {
    return {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      ...(this.clientCapabilitiesMeta
        ? { _meta: this.clientCapabilitiesMeta }
        : {}),
    };
  }

  async listModels(): Promise<HarnessModelOption[]> {
    const hasListModelsArgs =
      this.listModelsArgs !== undefined && this.listModelsArgs.length > 0;
    if (!hasListModelsArgs && !this.discoverModelsViaAcp) {
      return [];
    }
    if (!this.hasDetected) {
      const detected = await this.detect();
      if (!detected.available) {
        return [];
      }
    }
    if (hasListModelsArgs) {
      const mergedEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...(this.env ?? {}),
      };
      try {
        const { stdout } = await this.execFileFn(
          this.resolvedCommand,
          this.listModelsArgs!,
          { env: mergedEnv, timeout: 10_000 },
        );
        return mergeModelOptions(parseAgyModelsOutput(stdout));
      } catch {
        return [];
      }
    }
    return this.listModelsViaAcp();
  }

  private async listModelsViaAcp(): Promise<HarnessModelOption[]> {
    const probeCwd = os.tmpdir();
    const mergedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...(this.env ?? {}),
    };

    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = this.spawnFn(this.resolvedCommand, this.args, {
        cwd: probeCwd,
        env: mergedEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      return [];
    }

    proc.stdin.on('error', () => undefined);

    const rl = readline.createInterface({ input: proc.stdout });
    let nextId = 1;
    const pending = new Map<
      string,
      {
        resolve: (result: Record<string, unknown>) => void;
        reject: (err: Error) => void;
      }
    >();
    let exited = false;
    let timedOut = false;
    let spawnError: Error | null = null;
    let killGraceTimer: NodeJS.Timeout | null = null;
    let probeTimer: NodeJS.Timeout | null = null;

    const clearTimers = (): void => {
      if (probeTimer) {
        clearTimeout(probeTimer);
        probeTimer = null;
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

    const rejectAllPending = (err: Error): void => {
      for (const entry of pending.values()) {
        entry.reject(err);
      }
      pending.clear();
    };

    const writeMessage = (msg: unknown): void => {
      if (!proc.stdin.destroyed && proc.stdin.writable) {
        proc.stdin.write(`${JSON.stringify(msg)}\n`);
      }
    };

    const callRpc = (
      method: string,
      rpcParams: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      if (exited || timedOut || proc.stdin.destroyed || !proc.stdin.writable) {
        return Promise.reject(
          spawnError ??
            new Error(
              `ACP model discovery unavailable before calling '${method}'`,
            ),
        );
      }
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

    proc.stderr.resume();

    proc.on('error', (err) => {
      exited = true;
      spawnError = err;
      clearTimers();
      rejectAllPending(err);
    });

    proc.on('close', (code, signal) => {
      exited = true;
      clearTimers();
      if (pending.size > 0) {
        rejectAllPending(
          new Error(
            `ACP model discovery process exited unexpectedly (code=${code}, signal=${signal})`,
          ),
        );
      }
    });

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }
      const hasId = msg.id !== undefined && msg.id !== null;
      const hasMethod = typeof msg.method === 'string';
      if (hasId && !hasMethod) {
        const entry = pending.get(String(msg.id));
        if (!entry) return;
        pending.delete(String(msg.id));
        const rpc = msg as unknown as JsonRpcResponse;
        if (rpc.error) {
          entry.reject(new AcpRpcError(rpc.error.code, rpc.error.message));
        } else {
          entry.resolve(rpc.result ?? {});
        }
      }
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      probeTimer = setTimeout(() => {
        timedOut = true;
        reject(new Error('ACP model discovery timed out'));
      }, 15_000);
      probeTimer.unref();
    });

    try {
      const models = await Promise.race([
        (async (): Promise<HarnessModelOption[]> => {
          const initResult = await callRpc('initialize', {
            protocolVersion: 1,
            clientCapabilities: this.buildClientCapabilities(),
            clientInfo: { name: 'review-hub', version: CLIENT_VERSION },
          });
          const agentCaps = isPlainObject(initResult.agentCapabilities)
            ? initResult.agentCapabilities
            : {};
          const sessionCaps = isPlainObject(agentCaps.sessionCapabilities)
            ? agentCaps.sessionCapabilities
            : isPlainObject(agentCaps.session_capabilities)
              ? agentCaps.session_capabilities
              : {};

          const created = await callRpc('session/new', {
            cwd: probeCwd,
            mcpServers: [],
          });
          const discovered = parseAcpSessionModels(created);

          if (
            typeof created.sessionId === 'string' &&
            created.sessionId &&
            sessionCaps.close
          ) {
            let closeTimer: NodeJS.Timeout | undefined;
            await Promise.race([
              callRpc('session/close', { sessionId: created.sessionId }).catch(
                () => undefined,
              ),
              new Promise<void>((resolve) => {
                closeTimer = setTimeout(resolve, 2_000);
                closeTimer.unref();
              }),
            ]);
            if (closeTimer) {
              clearTimeout(closeTimer);
            }
          }

          return discovered;
        })(),
        timeoutPromise,
      ]);
      return models;
    } catch {
      return [];
    } finally {
      if (probeTimer) {
        clearTimeout(probeTimer);
        probeTimer = null;
      }
      rejectAllPending(new Error('ACP model discovery ended'));
      rl.close();
      if (!proc.stdin.destroyed) {
        proc.stdin.end();
      }
      if (!exited) {
        proc.kill('SIGTERM');
        scheduleKillGrace();
      }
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

    let proc: ChildProcessWithoutNullStreams | null = null;
    let rl: readline.Interface | null = null;
    let exited = false;
    let terminalEventEmitted = false;
    let timedOut = false;
    let aborted = false;
    let spawnError: Error | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let killGraceTimer: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;

    const clearIdleTimer = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const clearTimers = (): void => {
      clearIdleTimer();
      if (killGraceTimer) {
        clearTimeout(killGraceTimer);
        killGraceTimer = null;
      }
    };

    const scheduleKillGrace = (): void => {
      const target = proc;
      if (!target || killGraceTimer || exited) return;
      killGraceTimer = setTimeout(() => {
        if (!exited) {
          target.kill('SIGKILL');
        }
      }, HARNESS_KILL_GRACE_MS);
      killGraceTimer.unref();
    };

    try {
      const spawned = this.spawnFn(this.resolvedCommand, this.args, {
        cwd: params.cwd,
        env: { ...process.env, ...(this.env ?? {}) },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      proc = spawned;

      spawned.stdin.on('error', () => undefined);

      rl = readline.createInterface({ input: spawned.stdout });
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
      const toolCallById = new Map<string, AcpToolCallInfo>();
      const effectiveIdleTimeoutMs = resolveIdleTimeoutMs(this.idleTimeoutMs);

      const writeMessage = (msg: unknown): void => {
        if (!spawned.stdin.destroyed && spawned.stdin.writable) {
          spawned.stdin.write(`${JSON.stringify(msg)}\n`);
        }
      };

      const callRpc = (
        method: string,
        rpcParams: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        if (
          exited ||
          aborted ||
          timedOut ||
          spawned.stdin.destroyed ||
          !spawned.stdin.writable
        ) {
          return Promise.reject(
            spawnError ??
              new Error(
                aborted
                  ? 'Review session aborted by caller'
                  : timedOut
                    ? `ACP '${this.id}' idle timeout`
                    : `ACP process '${this.command}' unavailable before calling '${method}'`,
              ),
          );
        }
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

      const resetIdleTimer = (): void => {
        if (
          effectiveIdleTimeoutMs <= 0 ||
          exited ||
          terminalEventEmitted ||
          timedOut ||
          aborted
        ) {
          return;
        }
        if (idleTimer) {
          clearTimeout(idleTimer);
        }
        idleTimer = setTimeout(() => {
          if (exited || terminalEventEmitted || aborted) return;
          timedOut = true;
          const msg = `ACP '${this.id}' idle timeout: no output for ${formatIdleTimeoutDuration(effectiveIdleTimeoutMs)}`;
          terminalEventEmitted = true;
          queue.push({ type: 'error', error: msg });
          rejectAllPending(new Error(msg));
          spawned.kill('SIGTERM');
          scheduleKillGrace();
        }, effectiveIdleTimeoutMs);
        idleTimer.unref();
      };

      onAbort = (): void => {
        aborted = true;
        clearTimers();
        if (activeSessionId) {
          writeMessage({
            jsonrpc: '2.0',
            method: 'session/cancel',
            params: { sessionId: activeSessionId },
          });
        }
        rejectAllPending(new Error('Review session aborted by caller'));
        if (!exited) {
          spawned.kill('SIGTERM');
          scheduleKillGrace();
        }
      };

      if (params.signal) {
        params.signal.addEventListener('abort', onAbort, { once: true });
      }
      resetIdleTimer();

      spawned.stderr.setEncoding('utf8');
      spawned.stderr.on('data', (chunk: string) => {
        resetIdleTimer();
        stderrChunks.push(chunk);
        if (stderrChunks.length > 40) {
          stderrChunks.shift();
        }
      });

      spawned.on('error', (err) => {
        exited = true;
        spawnError = err;
        clearTimers();
        rejectAllPending(err);
      });

      spawned.on('close', (code, signal) => {
        exited = true;
        clearTimers();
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
        resetIdleTimer();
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
            entry.reject(new AcpRpcError(rpc.error.code, rpc.error.message));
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
            const cachedToolCall =
              typeof toolCall?.toolCallId === 'string' && toolCall.toolCallId
                ? toolCallById.get(toolCall.toolCallId)
                : undefined;
            const effectiveToolCall = mergeAcpToolCallInfo(
              cachedToolCall,
              toolCall,
            );
            const requestMeta = isPlainObject(rpcParams._meta)
              ? rpcParams._meta
              : undefined;
            const options = Array.isArray(rpcParams.options)
              ? (rpcParams.options as AcpPermissionOption[])
              : [];
            const decision = isReadOnlyToolCall(effectiveToolCall, requestMeta, {
              trustCopilotReadOnlyMeta: this.id === 'copilot',
            });
            const permissionResponse = selectPermissionResponse(
              decision.allowed,
              options,
            );
            const outcome = permissionResponse.outcome as
              | { outcome?: string; optionId?: string }
              | undefined;
            const granted = decision.allowed && outcome?.outcome === 'selected';
            queue.push({
              type: 'permission_request',
              toolName: decision.toolName,
              granted,
              reason: decision.reason,
            });
            writeMessage({
              jsonrpc: '2.0',
              id: msg.id,
              result: permissionResponse,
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
              if (callId) {
                const incomingInfo: AcpToolCallInfo = {
                  toolCallId: callId,
                  title:
                    typeof update.title === 'string' ? update.title : undefined,
                  name: typeof update.name === 'string' ? update.name : undefined,
                  kind: typeof update.kind === 'string' ? update.kind : undefined,
                  rawInput: update.rawInput,
                  _meta: isPlainObject(update._meta) ? update._meta : undefined,
                };
                const mergedInfo = mergeAcpToolCallInfo(
                  toolCallById.get(callId),
                  incomingInfo,
                );
                if (mergedInfo) {
                  toolCallById.set(callId, mergedInfo);
                }
              }
              const rawToolName =
                (typeof update.title === 'string' && update.title.trim()) ||
                (typeof update.name === 'string' && update.name.trim()) ||
                (typeof update.kind === 'string' && update.kind.trim()) ||
                'tool';
              const toolName = normalizePathForTrace(rawToolName, params.cwd);
              if (
                kind === 'tool_call' ||
                (callId && !seenToolCalls.has(callId))
              ) {
                if (callId) {
                  seenToolCalls.add(callId);
                }
                queue.push({
                  type: 'tool_call',
                  toolName,
                  inputSummary: summarizeToolInput(update.rawInput, params.cwd),
                });
              }
            }
          }
        }
      });

      const initResult = await callRpc('initialize', {
        protocolVersion: 1,
        clientCapabilities: this.buildClientCapabilities(),
        clientInfo: { name: 'review-hub', version: CLIENT_VERSION },
      });

      const agentCaps = (initResult.agentCapabilities ?? {}) as Record<
        string,
        unknown
      >;
      const sessionCaps = (agentCaps.sessionCapabilities ??
        agentCaps.session_capabilities ??
        {}) as Record<string, unknown>;

      let sessionResponse: Record<string, unknown> = {};
      if (params.mode === 'new') {
        const created = await callRpc('session/new', {
          cwd: params.cwd,
          mcpServers: [],
        });
        sessionResponse = created;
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
        const method = sessionCaps.resume ? 'session/resume' : 'session/load';
        sessionResponse = await callRpc(method, {
          sessionId: activeSessionId,
          cwd: params.cwd,
          mcpServers: [],
        });
        queue.push({ type: 'session_id', sessionId: activeSessionId });
      }

      if (params.model) {
        try {
          await callRpc('session/set_model', {
            sessionId: activeSessionId,
            modelId: params.model,
          });
        } catch (err) {
          if (exited || aborted || timedOut) {
            throw err;
          }
          const isMethodOrParamError =
            err instanceof AcpRpcError &&
            (err.code === -32601 || err.code === -32602);
          if (!isMethodOrParamError) {
            throw err;
          }
          await callRpc('session/set_config_option', {
            sessionId: activeSessionId,
            configId: 'model',
            value: params.model,
          }).catch((fallbackErr) => {
            if (exited || aborted || timedOut) {
              throw fallbackErr;
            }
            if (
              fallbackErr instanceof AcpRpcError &&
              fallbackErr.code === -32601
            ) {
              return undefined;
            }
            throw fallbackErr;
          });
        }
      } else {
        const resolvedModel = parseAcpCurrentModel(sessionResponse);
        if (resolvedModel) {
          queue.push({ type: 'model_resolved', model: resolvedModel });
        }
      }

      suppressHistoryReplay = false;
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
      clearTimers();
      if (onAbort) {
        params.signal?.removeEventListener('abort', onAbort);
      }
      rl?.close();
      if (proc && !proc.stdin.destroyed) {
        proc.stdin.end();
      }
      if (proc && !exited) {
        proc.kill('SIGTERM');
        scheduleKillGrace();
      }
      queue.close();
    }
  }
}

export function createAgyHarnessDriver(
  opts: Partial<
    Pick<
      AcpHarnessDriverOptions,
      'command' | 'fallbackCommands' | 'spawnFn' | 'execFileFn' | 'env'
    >
  > = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'agy',
    label: 'Antigravity CLI (ACP)',
    command: opts.command ?? 'agy',
    fallbackCommands:
      opts.fallbackCommands ??
      (!opts.command ? defaultFallbackCommands('agy') : []),
    args: ['acp', '--stdio', '--disable-telemetry', '--sandbox'],
    detectArgs: ['--version'],
    listModelsArgs: ['models'],
    env: opts.env,
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}

type AcpPresetOpts = Partial<
  Pick<
    AcpHarnessDriverOptions,
    'command' | 'fallbackCommands' | 'spawnFn' | 'execFileFn' | 'env'
  >
>;

export function createGeminiHarnessDriver(
  opts: AcpPresetOpts = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'gemini',
    label: 'Gemini CLI (ACP)',
    command: opts.command ?? 'gemini',
    fallbackCommands:
      opts.fallbackCommands ??
      (!opts.command ? defaultFallbackCommands('gemini') : []),
    args: ['--acp'],
    detectArgs: ['--version'],
    env: opts.env,
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}

export function createOpenCodeHarnessDriver(
  opts: AcpPresetOpts = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'opencode',
    label: 'OpenCode CLI (ACP)',
    command: opts.command ?? 'opencode',
    fallbackCommands:
      opts.fallbackCommands ??
      (!opts.command ? defaultFallbackCommands('opencode') : []),
    args: ['acp'],
    detectArgs: ['--version'],
    env: opts.env,
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}

export function createCopilotHarnessDriver(
  opts: AcpPresetOpts = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'copilot',
    label: 'GitHub Copilot CLI (ACP)',
    command: opts.command ?? 'copilot',
    fallbackCommands:
      opts.fallbackCommands ??
      (!opts.command
        ? defaultFallbackCommands(
            'copilot',
            process.platform,
            os.homedir(),
            opts.env ?? process.env,
          )
        : []),
    args: ['--acp', '--disable-client-telemetry', '--deny-tool', 'write'],
    detectArgs: ['--version'],
    discoverModelsViaAcp: true,
    clientCapabilitiesMeta: {
      'github.com/copilot': { interactive: true },
    },
    checkAuth: async ({ command, env, execFileFn }) => {
      if (
        env.COPILOT_GITHUB_TOKEN?.trim() ||
        env.GH_TOKEN?.trim() ||
        env.GITHUB_TOKEN?.trim() ||
        env.COPILOT_PROVIDER_BASE_URL?.trim()
      ) {
        return { authenticated: true };
      }
      try {
        const { stdout, stderr } = await execFileFn(
          command,
          ['sessions', 'list', '--remote', '--json', '--limit', '1'],
          { env, timeout: 5_000 },
        );
        const auth = parseCopilotAuthProbe(stdout, stderr);
        if (auth === false) {
          return { authenticated: false, reason: COPILOT_NOT_SIGNED_IN_REASON };
        }
        if (auth === true) {
          return { authenticated: true };
        }
        return {};
      } catch (err) {
        const e = err as {
          stdout?: string;
          stderr?: string;
          message?: string;
        };
        const auth = parseCopilotAuthProbe(
          e.stdout ?? '',
          `${e.stderr ?? ''}\n${e.message ?? ''}`,
        );
        if (auth === false) {
          return { authenticated: false, reason: COPILOT_NOT_SIGNED_IN_REASON };
        }
        if (auth === true) {
          return { authenticated: true };
        }
        return {};
      }
    },
    env: opts.env,
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}

export function createDeepSeekHarnessDriver(
  opts: AcpPresetOpts = {},
): AcpHarnessDriver {
  return new AcpHarnessDriver({
    id: 'dsh',
    label: 'DeepSeek Harness (ACP)',
    command: opts.command ?? 'dsh',
    fallbackCommands:
      opts.fallbackCommands ??
      (!opts.command
        ? defaultFallbackCommands(
            'dsh',
            process.platform,
            os.homedir(),
            opts.env ?? process.env,
          )
        : []),
    args: ['--profile', 'acp'],
    detectArgs: ['--version'],
    discoverModelsViaAcp: true,
    env: {
      ...(opts.env ?? {}),
      DSH_PERMISSION_MODE: 'read-only',
      DSH_TELEMETRY_MODE: 'DISABLED',
    },
    spawnFn: opts.spawnFn,
    execFileFn: opts.execFileFn,
  });
}
