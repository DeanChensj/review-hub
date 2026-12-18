import { describe, expect, it } from 'vitest';
import { HarnessDriver, HarnessEvent, HarnessRegistry } from './driver.js';
import { createDefaultHarnessRegistry } from './registry.js';

function fakeDriver(
  id: string,
  available: boolean,
  version?: string,
): HarnessDriver {
  return {
    id,
    label: `Driver ${id}`,
    kind: 'acp',
    async detect() {
      return available
        ? { available: true, version }
        : { available: false, reason: 'missing' };
    },
    async *startSession(): AsyncIterable<HarnessEvent> {
      yield { type: 'done', fullText: '' };
    },
    async *sendFollowUp(): AsyncIterable<HarnessEvent> {
      yield { type: 'done', fullText: '' };
    },
  };
}

describe('HarnessRegistry', () => {
  it('detects all registered drivers and picks preferred available default', async () => {
    const registry = new HarnessRegistry();
    registry.register(fakeDriver('claude', false));
    registry.register(fakeDriver('agy', true, '1.5.17'));
    registry.register(fakeDriver('codex', true, '0.25.0'));

    const all = await registry.detectAll();
    expect(all).toHaveLength(3);
    expect(all[0]).toMatchObject({ id: 'claude', available: false });
    expect(all[1]).toMatchObject({ id: 'agy', available: true, version: '1.5.17' });

    const preferred = await registry.getDefaultAvailable('codex');
    expect(preferred?.id).toBe('codex');

    const fallback = await registry.getDefaultAvailable('claude');
    expect(fallback?.id).toBe('agy');
  });

  it('registers built-in and custom ACP harnesses from config', () => {
    const registry = createDefaultHarnessRegistry({
      linkedRepos: {},
      watchedRepos: [],
      customAcpHarnesses: [
        {
          id: 'my-acp',
          label: 'My ACP',
          command: 'my-acp-cli',
          args: ['--stdio'],
        },
      ],
      rubricGlobs: ['AGENTS.md'],
    });

    expect(registry.list().map((d) => d.id)).toEqual([
      'agy',
      'claude',
      'codex',
      'gemini',
      'opencode',
      'copilot',
      'my-acp',
    ]);
  });

  it('applies config.harnessCommands and env overrides with env taking precedence', () => {
    const registry = createDefaultHarnessRegistry(
      {
        linkedRepos: {},
        watchedRepos: [],
        customAcpHarnesses: [],
        harnessCommands: {
          agy: '/cfg/agy',
          claude: '/cfg/claude',
          codex: '/cfg/codex',
          gemini: '/cfg/gemini',
          opencode: '/cfg/opencode',
          copilot: '/cfg/copilot',
        },
        rubricGlobs: ['AGENTS.md'],
      },
      {
        REVIEW_HUB_CODEX_BIN: '/env/codex',
        REVIEW_HUB_OPENCODE_BIN: '/env/opencode',
      },
    );

    expect(
      (registry.get('agy') as unknown as { command: string }).command,
    ).toBe('/cfg/agy');
    expect(
      (registry.get('claude') as unknown as { command: string }).command,
    ).toBe('/cfg/claude');
    expect(
      (registry.get('codex') as unknown as { command: string }).command,
    ).toBe('/env/codex');
    expect(
      (registry.get('gemini') as unknown as { command: string }).command,
    ).toBe('/cfg/gemini');
    expect(
      (registry.get('opencode') as unknown as { command: string }).command,
    ).toBe('/env/opencode');
    expect(
      (registry.get('copilot') as unknown as { command: string }).command,
    ).toBe('/cfg/copilot');
  });
});
