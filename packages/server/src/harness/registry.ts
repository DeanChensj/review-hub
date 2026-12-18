import { ReviewHubConfig } from '@review-hub/shared';
import { AcpHarnessDriver, createAgyHarnessDriver } from './acp.js';
import { ClaudeHarnessDriver } from './claude.js';
import { CodexHarnessDriver } from './codex.js';
import { HarnessRegistry } from './driver.js';

export function createDefaultHarnessRegistry(
  config?: ReviewHubConfig,
): HarnessRegistry {
  const registry = new HarnessRegistry();
  registry.register(createAgyHarnessDriver());
  registry.register(new ClaudeHarnessDriver());
  registry.register(new CodexHarnessDriver());

  for (const custom of config?.customAcpHarnesses ?? []) {
    registry.register(
      new AcpHarnessDriver({
        id: custom.id,
        label: custom.label,
        command: custom.command,
        args: custom.args,
      }),
    );
  }

  return registry;
}
