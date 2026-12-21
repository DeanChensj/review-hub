import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  normalizeRepoSkillKey,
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
import { resolveWorkspacePath } from './local.js';

const MAX_REPO_REVIEW_SKILLS = 200;

const UpdateSkillConfigSchema = z.object({
  defaultReviewSkill: ReviewSkillSelectionSchema.optional(),
  extraSkillDirs: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
  repoReviewSkill: z
    .object({
      repoKey: z.string().trim().min(1).max(256),
      skill: ReviewSkillSelectionSchema.nullable(),
    })
    .optional(),
});

async function dirExists(dirPath: string): Promise<boolean> {
  return fs.stat(dirPath).then((s) => s.isDirectory(), () => false);
}

function findLinkedRepoPath(linkedRepos: Record<string, string>, owner: string, repo: string): string | undefined {
  const target = `${owner}/${repo}`.toLowerCase();
  return Object.entries(linkedRepos).find(([slug, p]) => slug.toLowerCase() === target && p.trim())?.[1];
}

function normalizeRepoReviewSkillsMap(
  raw?: Record<string, ReviewSkillSelection>,
): Record<string, ReviewSkillSelection> {
  const out: Record<string, ReviewSkillSelection> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    const normalized = normalizeRepoSkillKey(k);
    if (normalized) {
      out[normalized] = v;
    }
  }
  return out;
}

async function validateSkillSelection(
  selection: ReviewSkillSelection,
  userHomeDir?: string,
): Promise<ReviewSkillSelection> {
  if (selection.mode !== 'skill') return selection;
  try {
    if (selection.source === 'repo') {
      return {
        ...selection,
        path: assertSafeRepoRelativeSkillPath(selection.path),
      };
    }
    const { displayPath } = await resolveSafeLocalSkillPath(selection.path, {
      userHomeDir,
      allowDir: false,
    });
    return { ...selection, path: displayPath };
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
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
    worktreePath = await resolveWorkspacePath(ctx, workspaceId);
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
  const skills: ReviewSkillCatalogItem[] = [...repoSkills, ...listed.localSkills];

  return {
    defaultReviewSkill: ctx.config.defaultReviewSkill ?? { mode: 'auto' as const },
    repoReviewSkills: normalizeRepoReviewSkillsMap(ctx.config.repoReviewSkills),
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
        try {
          await resolveSafeLocalSkillPath(trimmed, { userHomeDir: ctx.userHomeDir, allowDir: true });
        } catch (err) {
          throw new HttpError(400, err instanceof Error ? err.message : String(err));
        }
        seen.add(trimmed);
        nextExtraSkillDirs.push(trimmed);
      }
    }

    const nextDefaultSkill = body.defaultReviewSkill
      ? await validateSkillSelection(body.defaultReviewSkill, ctx.userHomeDir)
      : undefined;

    let normalizedRepoKey: string | undefined;
    let validatedRepoSkill: ReviewSkillSelection | null | undefined;
    if (body.repoReviewSkill !== undefined) {
      const key = normalizeRepoSkillKey(body.repoReviewSkill.repoKey);
      if (!key) {
        throw new HttpError(400, 'Invalid repository key for review skill.');
      }
      normalizedRepoKey = key;
      validatedRepoSkill =
        body.repoReviewSkill.skill === null
          ? null
          : await validateSkillSelection(body.repoReviewSkill.skill, ctx.userHomeDir);
    }

    await withConfigMutationLock(ctx, async () => {
      let nextRepoSkills: Record<string, ReviewSkillSelection> | undefined;
      if (normalizedRepoKey !== undefined && validatedRepoSkill !== undefined) {
        const map = normalizeRepoReviewSkillsMap(ctx.config.repoReviewSkills);
        if (validatedRepoSkill === null) {
          delete map[normalizedRepoKey];
        } else {
          if (!(normalizedRepoKey in map) && Object.keys(map).length >= MAX_REPO_REVIEW_SKILLS) {
            throw new HttpError(400, 'Too many saved per-repo review skills (max 200).');
          }
          map[normalizedRepoKey] = validatedRepoSkill;
        }
        nextRepoSkills = Object.keys(map).length > 0 ? map : undefined;
      }

      const nextConfig = {
        ...ctx.config,
        ...(nextDefaultSkill !== undefined ? { defaultReviewSkill: nextDefaultSkill } : {}),
        ...(nextExtraSkillDirs !== undefined ? { extraSkillDirs: nextExtraSkillDirs } : {}),
        ...(normalizedRepoKey !== undefined ? { repoReviewSkills: nextRepoSkills } : {}),
      };
      if (normalizedRepoKey !== undefined && nextRepoSkills === undefined) {
        delete nextConfig.repoReviewSkills;
      }

      await saveConfig(nextConfig, ctx.configHomeDir);
      if (nextDefaultSkill !== undefined) ctx.config.defaultReviewSkill = nextDefaultSkill;
      if (nextExtraSkillDirs !== undefined) ctx.config.extraSkillDirs = nextExtraSkillDirs;
      if (normalizedRepoKey !== undefined) {
        if (nextRepoSkills !== undefined) {
          ctx.config.repoReviewSkills = nextRepoSkills;
        } else {
          delete ctx.config.repoReviewSkills;
        }
      }
    });

    sendJson(res, 200, await resolveSkillsResponse(ctx));
    return true;
  }

  return false;
}
