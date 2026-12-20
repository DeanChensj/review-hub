import os from 'node:os';
import path from 'node:path';
import { ExecFileFn } from '../forge/github.js';

const VERSION_NOISE_REGEX =
  /^(?:WARNING|WARN|Warning|DeprecationWarning|\(node:\d+\)|\(Use `node --trace-warnings)/i;
const SEMVER_REGEX = /\d+\.\d+(?:\.\d+)?/;

function splitNonEmptyLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function extractVersionLine(stdout: string, stderr: string): string {
  const stdoutLines = splitNonEmptyLines(stdout);
  const stderrLines = splitNonEmptyLines(stderr);
  const stdoutClean = stdoutLines.filter((line) => !VERSION_NOISE_REGEX.test(line));
  const stderrClean = stderrLines.filter((line) => !VERSION_NOISE_REGEX.test(line));

  return (
    stdoutClean.find((line) => SEMVER_REGEX.test(line)) ??
    stderrClean.find((line) => SEMVER_REGEX.test(line)) ??
    stdoutClean[0] ??
    stderrClean[0] ??
    stdoutLines[0] ??
    stderrLines[0] ??
    'available'
  );
}

export function defaultFallbackCommands(
  kind: 'agy' | 'claude' | 'codex' | 'gemini' | 'opencode' | 'copilot' | 'dsh',
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (kind === 'codex') {
    return [
      path.join(homeDir, '.local', 'bin', 'codex'),
      ...(platform === 'darwin'
        ? [
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
            '/opt/homebrew/bin/codex',
            '/usr/local/bin/codex',
          ]
        : []),
    ];
  }

  if (kind === 'claude') {
    return [
      path.join(homeDir, '.claude', 'local', 'claude'),
      path.join(homeDir, '.local', 'bin', 'claude'),
      ...(platform === 'darwin'
        ? ['/opt/homebrew/bin/claude', '/usr/local/bin/claude']
        : []),
    ];
  }

  if (kind === 'gemini') {
    return [
      path.join(homeDir, '.local', 'bin', 'gemini'),
      ...(platform === 'darwin'
        ? ['/opt/homebrew/bin/gemini', '/usr/local/bin/gemini']
        : ['/usr/local/bin/gemini']),
    ];
  }

  if (kind === 'opencode') {
    return [
      path.join(homeDir, '.opencode', 'bin', 'opencode'),
      path.join(homeDir, '.local', 'bin', 'opencode'),
      ...(platform === 'darwin'
        ? ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode']
        : ['/usr/local/bin/opencode']),
    ];
  }

  if (kind === 'copilot') {
    if (platform === 'win32') {
      const localAppData = env.LOCALAPPDATA?.trim();
      return [
        path.join(homeDir, '.local', 'bin', 'copilot'),
        ...(localAppData
          ? [path.join(localAppData, 'GitHub CLI', 'copilot', 'copilot.exe')]
          : []),
        path.join(homeDir, 'AppData', 'Local', 'GitHub CLI', 'copilot', 'copilot.exe'),
      ];
    }

    const xdgDataHome = env.XDG_DATA_HOME?.trim();
    return [
      path.join(homeDir, '.local', 'bin', 'copilot'),
      ...(xdgDataHome
        ? [path.join(xdgDataHome, 'gh', 'copilot', 'copilot')]
        : []),
      path.join(homeDir, '.local', 'share', 'gh', 'copilot', 'copilot'),
      ...(platform === 'darwin'
        ? ['/opt/homebrew/bin/copilot', '/usr/local/bin/copilot']
        : ['/usr/local/bin/copilot']),
    ];
  }

  if (kind === 'dsh') {
    if (platform === 'win32') {
      const localAppData = env.LOCALAPPDATA?.trim();
      return [
        path.join(homeDir, '.dsh', 'bin', 'dsh'),
        path.join(homeDir, '.local', 'bin', 'dsh'),
        ...(localAppData
          ? [
              path.join(
                localAppData,
                'Programs',
                'DeepSeek Harness',
                'resources',
                'runtime',
                'cli',
                'bin',
                'dsh.exe',
              ),
            ]
          : []),
      ];
    }

    return [
      path.join(homeDir, '.dsh', 'bin', 'dsh'),
      path.join(homeDir, '.local', 'bin', 'dsh'),
      ...(platform === 'darwin'
        ? [
            '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
            '/opt/homebrew/bin/dsh',
            '/usr/local/bin/dsh',
          ]
        : ['/usr/local/bin/dsh']),
    ];
  }

  return [
    path.join(homeDir, '.local', 'bin', 'agy'),
    path.join(homeDir, '.gemini', 'antigravity', 'bin', 'agy'),
    ...(platform === 'darwin'
      ? [
          path.join(
            homeDir,
            'Library',
            'Application Support',
            'Antigravity',
            'bin',
            'agy',
          ),
        ]
      : []),
  ];
}

export function resolveExecutableCandidates(
  primary: string,
  fallbackCommands: string[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [primary, ...fallbackCommands]) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export type ProbeCommandVersionResult =
  | { ok: true; command: string; version: string }
  | { ok: false; reason: string };

export async function probeCommandVersion(opts: {
  candidates: string[];
  args: string[];
  env: NodeJS.ProcessEnv;
  execFileFn: ExecFileFn;
}): Promise<ProbeCommandVersionResult> {
  const primary = opts.candidates[0] ?? '';
  for (const candidate of opts.candidates) {
    try {
      const { stdout, stderr } = await opts.execFileFn(candidate, opts.args, {
        env: opts.env,
      });
      return {
        ok: true,
        command: candidate,
        version: extractVersionLine(stdout, stderr),
      };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === 'ENOENT') {
        continue;
      }
      return {
        ok: false,
        reason: e.message,
      };
    }
  }
  const isExplicitPath = primary.includes('/') || primary.includes('\\');
  return {
    ok: false,
    reason: isExplicitPath
      ? `Command '${primary}' not found`
      : `Command '${primary}' not found in PATH`,
  };
}
