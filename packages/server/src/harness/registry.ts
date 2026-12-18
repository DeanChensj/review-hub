import { ReviewHubConfig } from '@review-hub/shared';
import { AcpHarnessDriver, createAgyHarnessDriver } from './acp.js';
import { ClaudeHarnessDriver } from './claude.js';
import { CodexHarnessDriver } from './codex.js';
import { HarnessRegistry } from './driver.js';

function resolveHarnessCommandOverride(
  id: 'agy' | 'claude' | 'codex',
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

  registry.register(createAgyHarnessDriver({ command: agyCommand }));
  registry.register(new ClaudeHarnessDriver({ command: claudeCommand }));
  registry.register(new CodexHarnessDriver({ command: codexCommand }));

  for (const custom of config?.customAcpHarnesses ?? []) {
    registry.register(
      new AcpHarnessDriver({
        id: custom.id,
        label: custom.label,
        command: custom.command,
        args: custom.args,
        staticModels: custom.models?.map((id) => ({ id, label: id })),
      }),
    );
  }

  for (const [harnessId, models] of Object.entries(config?.harnessModels ?? {})) {
    registry.setConfiguredModels(harnessId, models);
  }

  return registry;
}
