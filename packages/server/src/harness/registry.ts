import { ReviewHubConfig } from '@review-hub/shared';
import {
  AcpHarnessDriver,
  createAgyHarnessDriver,
  createCopilotHarnessDriver,
  createDeepSeekHarnessDriver,
  createGeminiHarnessDriver,
  createOpenCodeHarnessDriver,
} from './acp.js';
import { ClaudeHarnessDriver } from './claude.js';
import { CodexHarnessDriver } from './codex.js';
import { HarnessRegistry } from './driver.js';

function resolveHarnessCommandOverride(
  id: 'agy' | 'claude' | 'codex' | 'gemini' | 'opencode' | 'copilot' | 'dsh',
  envVar: string,
  config?: ReviewHubConfig,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const fromEnv = env[envVar]?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  const fromConfig = config?.harnessCommands?.[id]?.trim();
  return fromConfig || undefined;
}

export function createDefaultHarnessRegistry(
  config?: ReviewHubConfig,
  env: NodeJS.ProcessEnv = process.env,
): HarnessRegistry {
  const registry = new HarnessRegistry();
  const agyCommand = resolveHarnessCommandOverride(
    'agy',
    'REVIEW_HUB_AGY_BIN',
    config,
    env,
  );
  const claudeCommand = resolveHarnessCommandOverride(
    'claude',
    'REVIEW_HUB_CLAUDE_BIN',
    config,
    env,
  );
  const codexCommand = resolveHarnessCommandOverride(
    'codex',
    'REVIEW_HUB_CODEX_BIN',
    config,
    env,
  );
  const geminiCommand = resolveHarnessCommandOverride(
    'gemini',
    'REVIEW_HUB_GEMINI_BIN',
    config,
    env,
  );
  const opencodeCommand = resolveHarnessCommandOverride(
    'opencode',
    'REVIEW_HUB_OPENCODE_BIN',
    config,
    env,
  );
  const copilotCommand = resolveHarnessCommandOverride(
    'copilot',
    'REVIEW_HUB_COPILOT_BIN',
    config,
    env,
  );
  const dshCommand = resolveHarnessCommandOverride(
    'dsh',
    'REVIEW_HUB_DSH_BIN',
    config,
    env,
  );

  registry.register(createAgyHarnessDriver({ command: agyCommand, env }));
  registry.register(new ClaudeHarnessDriver({ command: claudeCommand, env }));
  registry.register(new CodexHarnessDriver({ command: codexCommand, env }));
  registry.register(createGeminiHarnessDriver({ command: geminiCommand, env }));
  registry.register(createOpenCodeHarnessDriver({ command: opencodeCommand, env }));
  registry.register(createCopilotHarnessDriver({ command: copilotCommand, env }));
  registry.register(createDeepSeekHarnessDriver({ command: dshCommand, env }));

  for (const custom of config?.customAcpHarnesses ?? []) {
    registry.register(
      new AcpHarnessDriver({
        id: custom.id,
        label: custom.label,
        command: custom.command,
        args: custom.args,
        env,
      }),
    );
  }

  return registry;
}
