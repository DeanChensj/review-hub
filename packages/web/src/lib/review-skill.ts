import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';

export const AUTO_REVIEW_SKILL: ReviewSkillSelection = { mode: 'auto' };
export const SKILL_VALUE_AUTO = '__auto__';
export const SKILL_VALUE_BUILTIN = '__builtin__';
export const SKILL_VALUE_CUSTOM_REPO = '__custom_repo__';
export const SKILL_VALUE_CUSTOM_LOCAL = '__custom_local__';

export function normalizeReviewSkill(
  selection?: ReviewSkillSelection | null,
): ReviewSkillSelection {
  if (!selection || selection.mode === 'auto') return AUTO_REVIEW_SKILL;
  if (selection.mode === 'builtin') return { mode: 'builtin' };
  const path = selection.path.trim();
  if (!path) return AUTO_REVIEW_SKILL;
  return {
    mode: 'skill',
    source: selection.source,
    path,
    ...(selection.includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
  };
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

export function encodeSkillValue(selection: ReviewSkillSelection): string {
  const n = normalizeReviewSkill(selection);
  if (n.mode === 'auto') return SKILL_VALUE_AUTO;
  if (n.mode === 'builtin') return SKILL_VALUE_BUILTIN;
  return `${n.source}:${n.path}`;
}

export function decodeSkillValue(
  raw: string,
  includeBuiltinRubric = false,
): ReviewSkillSelection {
  if (!raw || raw === SKILL_VALUE_AUTO) return AUTO_REVIEW_SKILL;
  if (raw === SKILL_VALUE_BUILTIN) return { mode: 'builtin' };
  const colon = raw.indexOf(':');
  if (colon > 0) {
    const source = raw.slice(0, colon);
    const path = raw.slice(colon + 1).trim();
    if ((source === 'repo' || source === 'local') && path) {
      return {
        mode: 'skill',
        source,
        path,
        ...(includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
      };
    }
  }
  return AUTO_REVIEW_SKILL;
}

export function formatSkillLabel(
  selection: ReviewSkillSelection | null | undefined,
  skills: ReviewSkillCatalogItem[] = [],
): string {
  const n = normalizeReviewSkill(selection);
  if (n.mode === 'auto') return 'Auto';
  if (n.mode === 'builtin') return 'Built-in';
  const found = skills.find((s) => s.source === n.source && s.path === n.path);
  if (found) return found.label;
  const parts = n.path.replace(/\\/g, '/').split('/').filter(Boolean);
  const file = parts[parts.length - 1] ?? n.path;
  return file.toLowerCase() === 'skill.md' && parts.length >= 2
    ? (parts[parts.length - 2] ?? file)
    : file.replace(/\.(?:md|mdc|txt)$/i, '') || file;
}
