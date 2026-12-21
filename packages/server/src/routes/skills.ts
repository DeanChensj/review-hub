import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEMO_LOCAL_SKILLS,
  DEMO_REPO_SKILLS_BY_SLUG,
  type RepoSkillScanSource,
  type ReviewSkillCatalogItem,
  type ReviewSkillSelection,
  ReviewSkillSelectionSchema,
} from '@review-hub/shared';
import { z } from 'zod';
import { saveConfig } from '../config.js';
import { DEFAULT_REVIEW_SKILL_NAME } from '../core/default-review-skill.js';
import {
  assertSafeLocalSkillFilePath,
  assertSafeRepoRelativeSkillPath,
  assertValidExtraSkillDirPath,
  classifyForgeRepoSkillPaths,
  listAvailableReviewSkills,
} from '../core/rules.js';
import {
  HttpError,
  parsePrRouteParams,
  readJsonBody,
  RouteContext,
  sendJson,
  withConfigMutationLock,
} from './context.js';

const REPO_SKILL_CACHE_TTL_MS = 5 * 60 * 1000;
const REPO_SKILL_CACHE_MAX_ENTRIES = 50;

const UpdateSkillConfigSchema = z.object({
  defaultReviewSkill: ReviewSkillSelectionSchema.optional(),
  discoverLocalContext: z.boolean().optional(),
  extraSkillDirs: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
});

const BUILTIN_SKILL_META = {
  id: DEFAULT_REVIEW_SKILL_NAME,
  label: 'Review Hub Default',
  description:
    'Built-in Karpathy-inspired high-signal rubric with 0–100 confidence calibration.',
};

async function dirExists(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

function findLinkedRepoPath(
  linkedRepos: Record<string, string>,
  owner: string,
  repo: string,
): string | undefined {
  const target = `${owner}/${repo}`.toLowerCase();
  for (const [slug, repoPath] of Object.entries(linkedRepos)) {
    if (slug.toLowerCase() === target && repoPath.trim()) {
      return repoPath;
    }
  }
  return undefined;
}

function setRepoSkillCacheEntry(
  cache: Map<string, { paths: string[]; fetchedAt: number }>,
  key: string,
  paths: string[],
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, { paths, fetchedAt: Date.now() });
  while (cache.size > REPO_SKILL_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function buildSkillsConfigResponse(ctx: RouteContext) {
  const includeUserLocal = ctx.config.discoverLocalContext !== false;
  let localSkills: ReviewSkillCatalogItem[];
  if (ctx.demoMode) {
    localSkills = includeUserLocal ? DEMO_LOCAL_SKILLS.map((s) => ({ ...s })) : [];
  } else {
    const listed = await listAvailableReviewSkills({
      userHomeDir: ctx.userHomeDir,
      reviewHubHomeDir: ctx.configHomeDir,
      extraSkillDirs: ctx.config.extraSkillDirs,
      includeUserLocal,
    });
    localSkills = listed.localSkills;
  }

  return {
    defaultReviewSkill: ctx.config.defaultReviewSkill ?? { mode: 'auto' as const },
    discoverLocalContext: ctx.config.discoverLocalContext ?? true,
    extraSkillDirs: ctx.config.extraSkillDirs ?? [],
    localSkills,
    builtinSkill: BUILTIN_SKILL_META,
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
  if (method === 'GET' && pathname === '/api/skills') {
    sendJson(res, 200, await buildSkillsConfigResponse(ctx));
    return true;
  }

  if (method === 'PUT' && pathname === '/api/skills/config') {
    const body = UpdateSkillConfigSchema.parse(await readJsonBody(req));

    let validatedExtraSkillDirs: string[] | undefined;
    if (body.extraSkillDirs !== undefined) {
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const rawEntry of body.extraSkillDirs) {
        const trimmed = rawEntry.trim();
        if (!trimmed) continue;
        let normalized = trimmed;
        if (!ctx.demoMode) {
          try {
            normalized = await assertValidExtraSkillDirPath(
              trimmed,
              ctx.userHomeDir,
            );
          } catch (err) {
            throw new HttpError(
              400,
              err instanceof Error ? err.message : String(err),
            );
          }
        }
        if (!seen.has(normalized)) {
          seen.add(normalized);
          deduped.push(normalized);
        }
      }
      validatedExtraSkillDirs = deduped;
    }

    let validatedDefaultSkill: ReviewSkillSelection | undefined =
      body.defaultReviewSkill;
    if (validatedDefaultSkill?.mode === 'skill') {
      if (validatedDefaultSkill.source === 'repo') {
        try {
          const safePath = assertSafeRepoRelativeSkillPath(
            validatedDefaultSkill.path,
          );
          validatedDefaultSkill = {
            ...validatedDefaultSkill,
            path: safePath,
          };
        } catch (err) {
          throw new HttpError(
            400,
            err instanceof Error ? err.message : String(err),
          );
        }
      } else if (!ctx.demoMode) {
        try {
          const { displayPath } = await assertSafeLocalSkillFilePath(
            validatedDefaultSkill.path,
            ctx.userHomeDir,
          );
          validatedDefaultSkill = {
            ...validatedDefaultSkill,
            path: displayPath,
          };
        } catch (err) {
          throw new HttpError(
            400,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }

    await withConfigMutationLock(ctx, async () => {
      const nextConfig = {
        ...ctx.config,
        ...(validatedDefaultSkill !== undefined
          ? { defaultReviewSkill: validatedDefaultSkill }
          : {}),
        ...(body.discoverLocalContext !== undefined
          ? { discoverLocalContext: body.discoverLocalContext }
          : {}),
        ...(validatedExtraSkillDirs !== undefined
          ? { extraSkillDirs: validatedExtraSkillDirs }
          : {}),
      };
      await saveConfig(nextConfig, ctx.configHomeDir);
      if (validatedDefaultSkill !== undefined) {
        ctx.config.defaultReviewSkill = validatedDefaultSkill;
      }
      if (body.discoverLocalContext !== undefined) {
        ctx.config.discoverLocalContext = body.discoverLocalContext;
      }
      if (validatedExtraSkillDirs !== undefined) {
        ctx.config.extraSkillDirs = validatedExtraSkillDirs;
      }
    });

    sendJson(res, 200, await buildSkillsConfigResponse(ctx));
    return true;
  }

  const prSkillsMatch = /^\/api\/prs\/([^/]+)\/([^/]+)\/(\d+)\/skills$/.exec(
    pathname,
  );
  if (
    method === 'GET' &&
    prSkillsMatch?.[1] &&
    prSkillsMatch[2] &&
    prSkillsMatch[3]
  ) {
    const { owner, repo, number } = parsePrRouteParams(
      prSkillsMatch[1],
      prSkillsMatch[2],
      prSkillsMatch[3],
    );
    const refreshParam = urlObj.searchParams.get('refresh');
    const refresh = refreshParam === '1' || refreshParam === 'true';
    const includeUserLocal = ctx.config.discoverLocalContext !== false;
    const worktreePath = ctx.worktrees.getWorktreePath(owner, repo, number);
    const linkedRepoPath = findLinkedRepoPath(ctx.config.linkedRepos, owner, repo);

    let repoSkills: ReviewSkillCatalogItem[] = [];
    let repoScanSource: RepoSkillScanSource = 'none';
    let localSkills: ReviewSkillCatalogItem[] = [];

    if (ctx.demoMode) {
      localSkills = includeUserLocal
        ? DEMO_LOCAL_SKILLS.map((s) => ({ ...s }))
        : [];
      const slug = `${owner}/${repo}`;
      repoSkills = (DEMO_REPO_SKILLS_BY_SLUG[slug] ?? []).map((s) => ({ ...s }));
      repoScanSource = repoSkills.length > 0 ? 'forge' : 'none';
    } else if (await dirExists(worktreePath)) {
      const listed = await listAvailableReviewSkills({
        worktreePath,
        userHomeDir: ctx.userHomeDir,
        reviewHubHomeDir: ctx.configHomeDir,
        extraSkillDirs: ctx.config.extraSkillDirs,
        includeUserLocal,
      });
      localSkills = listed.localSkills;
      repoSkills = listed.repoSkills;
      repoScanSource = 'worktree';
    } else if (linkedRepoPath && (await dirExists(linkedRepoPath))) {
      const listed = await listAvailableReviewSkills({
        worktreePath: linkedRepoPath,
        userHomeDir: ctx.userHomeDir,
        reviewHubHomeDir: ctx.configHomeDir,
        extraSkillDirs: ctx.config.extraSkillDirs,
        includeUserLocal,
      });
      localSkills = listed.localSkills;
      repoSkills = listed.repoSkills;
      repoScanSource = 'linked_repo';
    } else {
      const listed = await listAvailableReviewSkills({
        userHomeDir: ctx.userHomeDir,
        reviewHubHomeDir: ctx.configHomeDir,
        extraSkillDirs: ctx.config.extraSkillDirs,
        includeUserLocal,
      });
      localSkills = listed.localSkills;

      if (ctx.forge.listRepoSkillPaths) {
        try {
          const pr = await ctx.forge.getPullRequest(owner, repo, number);
          const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}@${pr.headSha}`;
          const cached = !refresh ? ctx.repoSkillCache.get(cacheKey) : undefined;
          let paths: string[];
          if (cached && Date.now() - cached.fetchedAt < REPO_SKILL_CACHE_TTL_MS) {
            paths = cached.paths;
          } else {
            paths = await ctx.forge.listRepoSkillPaths(owner, repo, pr.headSha);
            setRepoSkillCacheEntry(ctx.repoSkillCache, cacheKey, paths);
          }
          repoSkills = classifyForgeRepoSkillPaths(paths);
          repoScanSource = 'forge';
        } catch {
          repoSkills = [];
          repoScanSource = 'none';
        }
      }
    }

    sendJson(res, 200, {
      defaultReviewSkill: ctx.config.defaultReviewSkill ?? { mode: 'auto' as const },
      localSkills,
      repoSkills,
      repoScanSource,
    });
    return true;
  }

  return false;
}
