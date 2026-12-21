import { describe, expect, it } from 'vitest';
import { ReviewHubServer } from '../server.js';
import { createDemoRuntime } from './demo-runtime.js';

describe('demo runtime', () => {
  it('serves health, inbox, PR bundle, drafts CRUD, and simulated chat without gh/git', async () => {
    const demo = await createDemoRuntime();
    const server = new ReviewHubServer({
      forge: demo.forge,
      store: demo.store,
      worktrees: demo.worktrees,
      harnesses: demo.harnesses,
      config: demo.config,
      configHomeDir: demo.homeDir,
      userHomeDir: demo.homeDir,
      port: 0,
      demoMode: true,
    });

    try {
      const info = await server.start();
      const headers = { Authorization: `Bearer ${info.token}` };

      const healthRes = await fetch(`${info.url}/api/health`, { headers });
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as {
        ok: boolean;
        demoMode?: boolean;
        auth: { authenticated: boolean; username?: string };
      };
      expect(health.ok).toBe(true);
      expect(health.demoMode).toBe(true);
      expect(health.auth.authenticated).toBe(true);

      const inboxRes = await fetch(`${info.url}/api/inbox`, { headers });
      expect(inboxRes.status).toBe(200);
      const inbox = (await inboxRes.json()) as { prs: Array<{ id: string }> };
      expect(inbox.prs.length).toBeGreaterThanOrEqual(4);

      const bundleRes = await fetch(
        `${info.url}/api/prs/acme/payments-api/142`,
        { headers },
      );
      expect(bundleRes.status).toBe(200);
      const bundle = (await bundleRes.json()) as {
        drafts: Array<{
          id: string;
          line: number;
          confidence?: number;
          source: string;
          harnessMessages?: Record<string, string>;
        }>;
        threads: Array<{ id: string }>;
      };
      expect(bundle.drafts.length).toBeGreaterThan(0);
      expect(bundle.threads.length).toBeGreaterThan(0);
      expect(
        bundle.drafts
          .map((d) => d.confidence)
          .sort((a, b) => (b ?? 0) - (a ?? 0)),
      ).toEqual([96, 92, 86]);
      const consensusDraft = bundle.drafts.find((d) => d.source === 'consensus');
      expect(consensusDraft?.harnessMessages?.codex).toBeTruthy();
      expect(consensusDraft?.harnessMessages?.agy).toBeTruthy();

      const createDraftRes = await fetch(
        `${info.url}/api/prs/acme/payments-api/142/drafts`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            file: 'src/webhooks/stripe.ts',
            line: 20,
            side: 'RIGHT',
            severity: 'nit',
            body: 'nit: demo comment',
          }),
        },
      );
      expect(createDraftRes.status).toBe(201);

      const statsRes = await fetch(`${info.url}/api/stats/precision`, { headers });
      expect(statsRes.status).toBe(200);
      const stats = (await statsRes.json()) as { stats: Array<{ harnessId: string }> };
      expect(stats.stats.length).toBeGreaterThanOrEqual(3);

      const modelsRes = await fetch(`${info.url}/api/harnesses/agy/models`, {
        headers,
      });
      expect(modelsRes.status).toBe(200);
      const modelsData = (await modelsRes.json()) as {
        harnessId: string;
        models: Array<{ id: string; label: string }>;
      };
      expect(modelsData.harnessId).toBe('agy');
      expect(modelsData.models.length).toBeGreaterThan(0);

      expect(demo.forge.parsePrUrl('github:acme/payments-api#142')).toEqual({
        owner: 'acme',
        repo: 'payments-api',
        number: 142,
      });

      const followUpRes = await fetch(
        `${info.url}/api/sessions/demo-sess-142-main/followup`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'Is skipping redis.get safe?' }),
        },
      );
      expect(followUpRes.status).toBe(202);
      const followUpData = (await followUpRes.json()) as { started: boolean };
      expect(followUpData.started).toBe(true);

      const publishRes = await fetch(
        `${info.url}/api/prs/acme/infra-cli/54/publish-review`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'APPROVE', body: 'LGTM' }),
        },
      );
      expect(publishRes.status).toBe(200);

      const updatedInboxRes = await fetch(`${info.url}/api/inbox`, { headers });
      expect(updatedInboxRes.status).toBe(200);
      const updatedInbox = (await updatedInboxRes.json()) as {
        prs: Array<{ number: number; reviewState: string; hasNewCommits?: boolean }>;
      };
      const pr54 = updatedInbox.prs.find((p) => p.number === 54);
      expect(pr54?.reviewState).toBe('APPROVED');
      expect(pr54?.hasNewCommits).toBe(false);
    } finally {
      await server.close();
      await demo.cleanup();
    }
  });

  it('returns isolated temp homeDir and aborts simulated harness stream cleanly', async () => {
    const demo = await createDemoRuntime();
    try {
      expect(demo.homeDir).toContain('review-hub-demo-');
      const driver = demo.harnesses.get('agy');
      expect(driver).toBeDefined();

      const ac = new AbortController();
      const events: Array<{ type: string }> = [];
      const stream = driver!.startSession({
        cwd: demo.homeDir,
        prompt: 'Review PR',
        readOnly: true,
        signal: ac.signal,
      });

      for await (const ev of stream) {
        events.push(ev);
        if (ev.type === 'permission_request') {
          ac.abort();
        }
      }

      expect(events[events.length - 1]?.type).toBe('error');
      expect(events.some((e) => e.type === 'done')).toBe(false);
    } finally {
      await demo.cleanup();
    }
  });
});
