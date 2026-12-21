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
      userHomeDir: demo.userHomeDir,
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
      const inbox = (await inboxRes.json()) as {
        prs: Array<{ id: string }>;
        truncated: boolean;
      };
      expect(inbox.prs.length).toBeGreaterThanOrEqual(4);
      expect(inbox.truncated).toBe(false);

      // Exact limit match returns truncated: false; smaller limit returns truncated: true
      const exactInboxRes = await fetch(
        `${info.url}/api/inbox?limit=${inbox.prs.length}`,
        { headers },
      );
      expect(exactInboxRes.status).toBe(200);
      const exactInbox = (await exactInboxRes.json()) as {
        prs: Array<{ id: string }>;
        truncated: boolean;
      };
      expect(exactInbox.prs).toHaveLength(inbox.prs.length);
      expect(exactInbox.truncated).toBe(false);

      const pagedInboxRes = await fetch(`${info.url}/api/inbox?limit=2`, {
        headers,
      });
      expect(pagedInboxRes.status).toBe(200);
      const pagedInbox = (await pagedInboxRes.json()) as {
        prs: Array<{ id: string }>;
        truncated: boolean;
      };
      expect(pagedInbox.prs).toHaveLength(2);
      expect(pagedInbox.truncated).toBe(true);

      // Demo mode leaves verifyRepository undefined so offline watched-repo additions succeed
      const watchOfflineRes = await fetch(`${info.url}/api/inbox/watched-repos`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'offline-org/sandbox-repo' }),
      });
      expect(watchOfflineRes.status).toBe(200);
      expect(await watchOfflineRes.json()).toMatchObject({
        added: 'offline-org/sandbox-repo',
      });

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

  it('lists, configures, and runs demo reviews with repo and local review skills', async () => {
    const demo = await createDemoRuntime();
    const server = new ReviewHubServer({
      forge: demo.forge,
      store: demo.store,
      worktrees: demo.worktrees,
      harnesses: demo.harnesses,
      config: demo.config,
      configHomeDir: demo.homeDir,
      userHomeDir: demo.userHomeDir,
      port: 0,
      demoMode: true,
    });

    try {
      const info = await server.start();
      const headers = {
        Authorization: `Bearer ${info.token}`,
        'Content-Type': 'application/json',
      };

      const skillsRes = await fetch(
        `${info.url}/api/skills?owner=acme&repo=payments-api&number=142`,
        { headers: { Authorization: headers.Authorization } },
      );
      expect(skillsRes.status).toBe(200);
      const skillsData = (await skillsRes.json()) as {
        defaultReviewSkill: { mode: string };
        repoReviewSkills: Record<string, unknown>;
        skills: Array<{
          source: string;
          path: string;
          label: string;
          reviewRelevant: boolean;
        }>;
      };
      expect(skillsData.defaultReviewSkill.mode).toBe('auto');
      expect(skillsData.repoReviewSkills).toEqual({});
      expect(skillsData.skills).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'repo',
            path: '.claude/skills/payments-review/SKILL.md',
            reviewRelevant: false,
          }),
          expect.objectContaining({
            source: 'repo',
            path: 'REVIEW.md',
            reviewRelevant: true,
          }),
          expect.objectContaining({
            source: 'local',
            path: '~/.review-hub/REVIEW.md',
            reviewRelevant: true,
          }),
          expect.objectContaining({
            source: 'local',
            path: '~/.claude/skills/security-code-review/SKILL.md',
            reviewRelevant: true,
          }),
          expect.objectContaining({
            source: 'local',
            path: '~/.agents/skills/react-perf/SKILL.md',
            reviewRelevant: false,
          }),
        ]),
      );

      const invalidPutRes = await fetch(`${info.url}/api/skills`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          defaultReviewSkill: {
            mode: 'skill',
            source: 'local',
            path: '~/does-not-exist.md',
          },
        }),
      });
      expect(invalidPutRes.status).toBe(400);

      const validPutRes = await fetch(`${info.url}/api/skills`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          defaultReviewSkill: {
            mode: 'skill',
            source: 'local',
            path: '~/.claude/skills/security-code-review/SKILL.md',
          },
        }),
      });
      expect(validPutRes.status).toBe(200);
      const validPutData = (await validPutRes.json()) as {
        defaultReviewSkill: { mode: string; source?: string; path?: string };
      };
      expect(validPutData.defaultReviewSkill).toEqual({
        mode: 'skill',
        source: 'local',
        path: '~/.claude/skills/security-code-review/SKILL.md',
      });

      const setRepoPutRes = await fetch(`${info.url}/api/skills`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          repoReviewSkill: {
            repoKey: 'Acme/Payments-API',
            skill: {
              mode: 'skill',
              source: 'repo',
              path: '.claude/skills/payments-review/SKILL.md',
            },
          },
        }),
      });
      expect(setRepoPutRes.status).toBe(200);
      const setRepoPutData = (await setRepoPutRes.json()) as {
        repoReviewSkills: Record<string, unknown>;
      };
      expect(setRepoPutData.repoReviewSkills).toEqual({
        'acme/payments-api': {
          mode: 'skill',
          source: 'repo',
          path: '.claude/skills/payments-review/SKILL.md',
        },
      });

      const clearRepoPutRes = await fetch(`${info.url}/api/skills`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          repoReviewSkill: {
            repoKey: 'acme/payments-api',
            skill: null,
          },
        }),
      });
      expect(clearRepoPutRes.status).toBe(200);
      const clearRepoPutData = (await clearRepoPutRes.json()) as {
        repoReviewSkills: Record<string, unknown>;
      };
      expect(clearRepoPutData.repoReviewSkills).toEqual({});

      const pollNewSession = async (existingIds: Set<string>) => {
        for (let i = 0; i < 80; i++) {
          const sessions = demo.store.listSessionsByPr('github:acme/payments-api#142');
          const created = sessions.find(
            (s) => !existingIds.has(s.id) && s.status === 'completed',
          );
          if (created) return created;
          await new Promise((r) => setTimeout(r, 25));
        }
        return null;
      };

      const beforeRepoRun = new Set(
        demo.store.listSessionsByPr('github:acme/payments-api#142').map((s) => s.id),
      );
      const repoReviewRes = await fetch(
        `${info.url}/api/prs/acme/payments-api/142/review`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            harnessId: 'codex',
            reviewSkill: {
              mode: 'skill',
              source: 'repo',
              path: '.claude/skills/payments-review/SKILL.md',
            },
          }),
        },
      );
      expect(repoReviewRes.status).toBe(202);
      const repoSession = await pollNewSession(beforeRepoRun);
      expect(repoSession).not.toBeNull();
      expect(repoSession?.contextSources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '.claude/skills/payments-review/SKILL.md',
            reason: 'selected review skill',
          }),
        ]),
      );

      const postWorktreeSkillsRes = await fetch(
        `${info.url}/api/skills?owner=acme&repo=payments-api&number=142`,
        { headers: { Authorization: headers.Authorization } },
      );
      expect(postWorktreeSkillsRes.status).toBe(200);
      const postWorktreeSkills = (await postWorktreeSkillsRes.json()) as {
        skills: Array<{ source: string; path: string; reviewRelevant: boolean }>;
      };
      expect(postWorktreeSkills.skills).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'repo',
            path: '.claude/skills/payments-review/SKILL.md',
            reviewRelevant: true,
          }),
        ]),
      );

      const beforeLocalRun = new Set(
        demo.store.listSessionsByPr('github:acme/payments-api#142').map((s) => s.id),
      );
      const localReviewRes = await fetch(
        `${info.url}/api/prs/acme/payments-api/142/review`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ harnessId: 'codex' }),
        },
      );
      expect(localReviewRes.status).toBe(202);
      const localSession = await pollNewSession(beforeLocalRun);
      expect(localSession).not.toBeNull();
      expect(localSession?.contextSources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '~/.claude/skills/security-code-review/SKILL.md',
            reason: 'selected review skill',
          }),
        ]),
      );
    } finally {
      await server.close();
      await demo.cleanup();
    }
  });

  it('implements DemoForgeProvider.listReviewRequestsPage with accurate hasMore and scope semantics', async () => {
    const demo = await createDemoRuntime();
    try {
      const total = demo.dataset.prs.length;
      expect(total).toBeGreaterThanOrEqual(4);
      expect('verifyRepository' in demo.forge).toBe(false);

      const pagePartial = await demo.forge.listReviewRequestsPage({
        limit: 2,
        scope: 'all',
      });
      expect(pagePartial.prs).toHaveLength(2);
      expect(pagePartial.hasMore).toBe(true);

      const pageExact = await demo.forge.listReviewRequestsPage({
        limit: total,
        scope: 'all',
      });
      expect(pageExact.prs).toHaveLength(total);
      expect(pageExact.hasMore).toBe(false);

      const listDelegated = await demo.forge.listReviewRequests({
        limit: 2,
        scope: 'all',
      });
      expect(listDelegated).toEqual(pagePartial.prs);

      const myReposExact = await demo.forge.listReviewRequestsPage({
        limit: 1,
        scope: 'my_repos',
        watchedRepos: ['ACME/payments-api'],
      });
      expect(myReposExact.prs.map((p) => p.id)).toEqual([
        'github:acme/payments-api#142',
      ]);
      expect(myReposExact.hasMore).toBe(false);

      const myReposPaged = await demo.forge.listReviewRequestsPage({
        limit: 1,
        scope: 'my_repos',
        watchedRepos: ['acme/payments-api', 'acme/web-checkout'],
      });
      expect(myReposPaged.prs).toHaveLength(1);
      expect(myReposPaged.hasMore).toBe(true);
    } finally {
      await demo.cleanup();
    }
  });
});
