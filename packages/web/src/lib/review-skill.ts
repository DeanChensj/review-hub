import type {
  RepoSkillScanSource,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';

export const AUTO_REVIEW_SKILL: ReviewSkillSelection = { mode: 'auto' };
export const BUILTIN_REVIEW_SKILL: ReviewSkillSelection = { mode: 'builtin' };

export const SKILL_VALUE_AUTO = '__auto__';
export const SKILL_VALUE_BUILTIN = '__builtin__';
export const SKILL_VALUE_CUSTOM_REPO = '__custom_repo__';
export const SKILL_VALUE_CUSTOM_LOCAL = '__custom_local__';

export function normalizeReviewSkill(
  selection?: ReviewSkillSelection | null,
): ReviewSkillSelection {
  if (!selection) {
    return AUTO_REVIEW_SKILL;
  }
  if (selection.mode === 'builtin') {
    return BUILTIN_REVIEW_SKILL;
  }
  if (selection.mode === 'skill') {
    const path = selection.path.trim();
    if (!path) {
      return AUTO_REVIEW_SKILL;
    }
    return {
      mode: 'skill',
      source: selection.source,
      path,
      ...(selection.includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
    };
  }
  return AUTO_REVIEW_SKILL;
}

export function reviewSkillEquals(
  a?: ReviewSkillSelection | null,
  b?: ReviewSkillSelection | null,
): boolean {
  const na = normalizeReviewSkill(a);
  const nb = normalizeReviewSkill(b);
  if (na.mode !== nb.mode) return false;
  if (na.mode !== 'skill' || nb.mode !== 'skill') return true;
  return (
    na.source === nb.source &&
    na.path === nb.path &&
    Boolean(na.includeBuiltinRubric) === Boolean(nb.includeBuiltinRubric)
  );
}

export function encodeSkillSelectValue(selection: ReviewSkillSelection): string {
  const normalized = normalizeReviewSkill(selection);
  if (normalized.mode === 'auto') return SKILL_VALUE_AUTO;
  if (normalized.mode === 'builtin') return SKILL_VALUE_BUILTIN;
  return `${normalized.source}:${normalized.path}`;
}

export function decodeSkillSelectValue(
  raw: string,
  includeBuiltinRubric = false,
): ReviewSkillSelection {
  if (!raw || raw === SKILL_VALUE_AUTO) {
    return { mode: 'auto' };
  }
  if (raw === SKILL_VALUE_BUILTIN) {
    return { mode: 'builtin' };
  }
  if (raw.startsWith('repo:')) {
    const path = raw.slice('repo:'.length).trim();
    if (!path) return { mode: 'auto' };
    return {
      mode: 'skill',
      source: 'repo',
      path,
      ...(includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
    };
  }
  if (raw.startsWith('local:')) {
    const path = raw.slice('local:'.length).trim();
    if (!path) return { mode: 'auto' };
    return {
      mode: 'skill',
      source: 'local',
      path,
      ...(includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
    };
  }
  return { mode: 'auto' };
}

function fallbackSkillLabelFromPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] ?? rawPath;
  if (fileName.toLowerCase() === 'skill.md' && segments.length >= 2) {
    return segments[segments.length - 2] ?? fileName;
  }
  return fileName.replace(/\.(?:md|mdc|txt)$/i, '') || fileName;
}

export function formatReviewSkillShortLabel(
  selection: ReviewSkillSelection | null | undefined,
  catalog: ReviewSkillCatalogItem[] = [],
): string {
  const normalized = normalizeReviewSkill(selection);
  if (normalized.mode === 'auto') return 'Auto';
  if (normalized.mode === 'builtin') return 'Built-in';
  const match = catalog.find(
    (item) => item.source === normalized.source && item.path === normalized.path,
  );
  return match?.label ?? fallbackSkillLabelFromPath(normalized.path);
}

export function isRepoSkillMissingFromCatalog(
  selection: ReviewSkillSelection | null | undefined,
  repoSkills: ReviewSkillCatalogItem[],
  repoScanSource: RepoSkillScanSource = 'none',
): boolean {
  const normalized = normalizeReviewSkill(selection);
  if (normalized.mode !== 'skill' || normalized.source !== 'repo') {
    return false;
  }
  if (repoScanSource === 'none') {
    return false;
  }
  return !repoSkills.some((item) => item.path === normalized.path);
}

export function partitionCatalogSkills(skills: ReviewSkillCatalogItem[]): {
  reviewMatched: ReviewSkillCatalogItem[];
  other: ReviewSkillCatalogItem[];
} {
  const reviewMatched: ReviewSkillCatalogItem[] = [];
  const other: ReviewSkillCatalogItem[] = [];
  for (const item of skills) {
    if (item.reviewRelevant) {
      reviewMatched.push(item);
    } else {
      other.push(item);
    }
  }
  return { reviewMatched, other };
}
