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
      'dsh',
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
          dsh: '/cfg/dsh',
        },
        rubricGlobs: ['AGENTS.md'],
      },
      {
        REVIEW_HUB_CODEX_BIN: '/env/codex',
        REVIEW_HUB_OPENCODE_BIN: '/env/opencode',
        REVIEW_HUB_DSH_BIN: '/env/dsh',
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
    expect(
      (registry.get('dsh') as unknown as { command: string }).command,
    ).toBe('/env/dsh');
  });

  it('caches and deduplicates listModels calls, supports refresh, and does not cache failures', async () => {
    let calls = 0;
    let shouldFail = false;
    const registry = new HarnessRegistry();
    registry.register({
      id: 'agy',
      label: 'Agy',
      kind: 'acp',
      async detect() {
        return { available: true };
      },
      async listModels() {
        calls += 1;
        await new Promise((r) => setTimeout(r, 20));
        if (shouldFail) {
          throw new Error('boom');
        }
        return [
          { id: 'm1', label: 'Model 1' },
          { id: 'm2', label: 'Model 2' },
        ];
      },
      async *startSession(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
      async *sendFollowUp(): AsyncIterable<HarnessEvent> {
        yield { type: 'done', fullText: '' };
      },
    });

    // Concurrent calls should deduplicate into a single driver.listModels call
    const [r1, r2] = await Promise.all([
      registry.listModels('agy'),
      registry.listModels('agy'),
    ]);
    expect(calls).toBe(1);
    expect(r1).toEqual([
      { id: 'm1', label: 'Model 1' },
      { id: 'm2', label: 'Model 2' },
    ]);
    expect(r2).toEqual(r1);

    // Subsequent call hits cache
    await registry.listModels('agy');
    expect(calls).toBe(1);

    // refresh: true bypasses cache; failure returns [] without caching failure
    shouldFail = true;
    const errRes = await registry.listModels('agy', { refresh: true });
    expect(calls).toBe(2);
    expect(errRes).toEqual([]);

    // Next call retries because failure was not cached
    shouldFail = false;
    const recovered = await registry.listModels('agy');
    expect(calls).toBe(3);
    expect(recovered).toEqual(r1);
  });

  it('propagates env to all registered drivers in createDefaultHarnessRegistry', () => {
    const customEnv = { CUSTOM_TEST_VAR: 'enabled' };
    const registry = createDefaultHarnessRegistry(
      {
        version: 1,
        defaultHarness: 'agy',
        linkedRepos: {},
        watchedRepos: [],
        rubricGlobs: [],
        extraSkillDirs: [],
        minConfidence: 80,
        customAcpHarnesses: [
          {
            id: 'custom-acp',
            label: 'Custom ACP',
            command: 'custom-bin',
            args: ['--acp'],
          },
        ],
      },
      customEnv,
    );

    for (const id of [
      'agy',
      'claude',
      'codex',
      'gemini',
      'opencode',
      'copilot',
      'dsh',
      'custom-acp',
    ]) {
      const driver = registry.get(id) as unknown as { env?: NodeJS.ProcessEnv };
      expect(driver?.env, `driver ${id} should receive env`).toMatchObject(customEnv);
    }
  });
});
