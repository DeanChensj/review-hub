import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEMO_LOCAL_SKILLS,
  DEMO_REPO_SKILLS_BY_SLUG,
  type ReviewSkillCatalogItem,
  type ReviewSkillSelection,
  ReviewSkillSelectionSchema,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import {
  assertSafeRepoRelativeSkillPath,
  classifyForgeRepoSkillPaths,
  listAvailableReviewSkills,
  resolveSafeLocalSkillPath,
} from '../core/rules.js';
import {
  HttpError,
  parsePrRouteParams,
  readJsonBody,
  RouteContext,
  sendJson,
  withConfigMutationLock,
} from './context.js';

const UpdateSkillConfigSchema = z.object({
  defaultReviewSkill: ReviewSkillSelectionSchema.optional(),
  extraSkillDirs: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
});

async function dirExists(dirPath: string): Promise<boolean> {
  return fs.stat(dirPath).then((s) => s.isDirectory(), () => false);
}

function findLinkedRepoPath(linkedRepos: Record<string, string>, owner: string, repo: string): string | undefined {
  const target = `${owner}/${repo}`.toLowerCase();
  return Object.entries(linkedRepos).find(([slug, p]) => slug.toLowerCase() === target && p.trim())?.[1];
}

async function resolveSkillsResponse(ctx: RouteContext, urlObj?: URL) {
  const includeUserLocal = ctx.config.discoverLocalContext !== false;
  const ownerParam = urlObj?.searchParams.get('owner');
  const repoParam = urlObj?.searchParams.get('repo');
  const numberParam = urlObj?.searchParams.get('number');
  const workspaceId = urlObj?.searchParams.get('workspaceId')?.trim();

  let worktreePath: string | undefined;
  let forgePr: { owner: string; repo: string; number: number } | undefined;

  if (workspaceId) {
    worktreePath = ctx.localWorkspacePaths.get(workspaceId);
    if (!worktreePath) {
      throw new HttpError(404, `Local workspace '${workspaceId}' not found`);
    }
  } else if (ownerParam && repoParam && numberParam) {
    forgePr = parsePrRouteParams(ownerParam, repoParam, numberParam);
    const wt = ctx.worktrees.getWorktreePath(forgePr.owner, forgePr.repo, forgePr.number);
    const linked = findLinkedRepoPath(ctx.config.linkedRepos, forgePr.owner, forgePr.repo);
    if (await dirExists(wt)) {
      worktreePath = wt;
    } else if (linked && (await dirExists(linked))) {
      worktreePath = linked;
    }
  }

  let skills: ReviewSkillCatalogItem[];
  if (ctx.demoMode) {
    const repoSkills = forgePr
      ? (DEMO_REPO_SKILLS_BY_SLUG[`${forgePr.owner}/${forgePr.repo}`] ?? [])
      : [];
    const localSkills = includeUserLocal ? DEMO_LOCAL_SKILLS : [];
    skills = [...repoSkills, ...localSkills].map((s) => ({ ...s }));
  } else {
    const listed = await listAvailableReviewSkills({
      worktreePath,
      userHomeDir: ctx.userHomeDir,
      reviewHubHomeDir: ctx.configHomeDir,
      extraSkillDirs: ctx.config.extraSkillDirs,
      includeUserLocal,
    });
    let repoSkills = listed.repoSkills;
    if (!worktreePath && forgePr && ctx.forge.listRepoSkillPaths) {
      try {
        const pr = await ctx.forge.getPullRequest(forgePr.owner, forgePr.repo, forgePr.number);
        const paths = await ctx.forge.listRepoSkillPaths(forgePr.owner, forgePr.repo, pr.headSha);
        repoSkills = classifyForgeRepoSkillPaths(paths);
      } catch {
        repoSkills = [];
      }
    }
    skills = [...repoSkills, ...listed.localSkills];
  }

  return {
    defaultReviewSkill: ctx.config.defaultReviewSkill ?? { mode: 'auto' as const },
    extraSkillDirs: ctx.config.extraSkillDirs ?? [],
    skills,
  };
}

export async function handleSkillRoutes(
  ctx: RouteContext,
  method: string,
  pathname: string,
  urlObj: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (pathname !== '/api/skills') {
    return false;
  }

  if (method === 'GET') {
    sendJson(res, 200, await resolveSkillsResponse(ctx, urlObj));
    return true;
  }

  if (method === 'PUT') {
    const body = UpdateSkillConfigSchema.parse(await readJsonBody(req));

    let nextExtraSkillDirs: string[] | undefined;
    if (body.extraSkillDirs !== undefined) {
      const seen = new Set<string>();
      nextExtraSkillDirs = [];
      for (const raw of body.extraSkillDirs) {
        const trimmed = raw.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        if (!ctx.demoMode) {
          try {
            await resolveSafeLocalSkillPath(trimmed, { userHomeDir: ctx.userHomeDir, allowDir: true });
          } catch (err) {
            throw new HttpError(400, err instanceof Error ? err.message : String(err));
          }
        }
        seen.add(trimmed);
        nextExtraSkillDirs.push(trimmed);
      }
    }

    let nextDefaultSkill: ReviewSkillSelection | undefined = body.defaultReviewSkill;
    if (nextDefaultSkill?.mode === 'skill') {
      try {
        if (nextDefaultSkill.source === 'repo') {
          nextDefaultSkill = {
            ...nextDefaultSkill,
            path: assertSafeRepoRelativeSkillPath(nextDefaultSkill.path),
          };
        } else if (!ctx.demoMode) {
          const { displayPath } = await resolveSafeLocalSkillPath(nextDefaultSkill.path, {
            userHomeDir: ctx.userHomeDir,
            allowDir: false,
          });
          nextDefaultSkill = { ...nextDefaultSkill, path: displayPath };
        }
      } catch (err) {
        throw new HttpError(400, err instanceof Error ? err.message : String(err));
      }
    }

    await withConfigMutationLock(ctx, async () => {
      await saveConfig(
        {
          ...ctx.config,
          ...(nextDefaultSkill !== undefined ? { defaultReviewSkill: nextDefaultSkill } : {}),
          ...(nextExtraSkillDirs !== undefined ? { extraSkillDirs: nextExtraSkillDirs } : {}),
        },
        ctx.configHomeDir,
      );
      if (nextDefaultSkill !== undefined) ctx.config.defaultReviewSkill = nextDefaultSkill;
      if (nextExtraSkillDirs !== undefined) ctx.config.extraSkillDirs = nextExtraSkillDirs;
    });

    sendJson(res, 200, await resolveSkillsResponse(ctx));
    return true;
  }

  return false;
}
