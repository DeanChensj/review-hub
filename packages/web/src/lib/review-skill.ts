import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';

export const AUTO_REVIEW_SKILL: ReviewSkillSelection = { mode: 'auto' };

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

export interface PartitionedReviewSkills {
  relevantRepo: ReviewSkillCatalogItem[];
  relevantLocal: ReviewSkillCatalogItem[];
  otherSkills: ReviewSkillCatalogItem[];
}

export function partitionReviewSkills(
  skills: ReviewSkillCatalogItem[],
  allowRepoSkills = true,
): PartitionedReviewSkills {
  const visible = allowRepoSkills
    ? skills
    : skills.filter((s) => s.source === 'local');
  const relevantRepo = visible.filter((s) => s.source === 'repo' && s.reviewRelevant);
  const relevantLocal = visible.filter((s) => s.source === 'local' && s.reviewRelevant);
  const otherSkills = [
    ...visible.filter((s) => s.source === 'repo' && !s.reviewRelevant),
    ...visible.filter((s) => s.source === 'local' && !s.reviewRelevant),
  ];
  return { relevantRepo, relevantLocal, otherSkills };
}

export function formatAutoSkillSummary(skills: ReviewSkillCatalogItem[]): string {
  const relevant = skills.filter((s) => s.reviewRelevant);
  if (relevant.length === 0) return 'Built-in rubric + repo rules';
  const sourcesByLabel = new Map<string, Set<'repo' | 'local'>>();
  for (const s of relevant) {
    const key = s.label.toLowerCase();
    let sources = sourcesByLabel.get(key);
    if (!sources) {
      sources = new Set();
      sourcesByLabel.set(key, sources);
    }
    sources.add(s.source);
  }
  const labels = Array.from(
    new Set(
      relevant.map((s) => {
        const sources = sourcesByLabel.get(s.label.toLowerCase());
        return sources && sources.size > 1 ? `${s.label} [${s.source}]` : s.label;
      }),
    ),
  );
  if (labels.length <= 2) {
    return `Built-in + ${labels.join(', ')}`;
  }
  return `Built-in + ${labels.slice(0, 2).join(', ')} (+${labels.length - 2})`;
}

export function mergeLocalSkillsIntoCatalog(
  existing: ReviewSkillCatalogItem[],
  freshSkills: ReviewSkillCatalogItem[],
): ReviewSkillCatalogItem[] {
  return [
    ...existing.filter((s) => s.source === 'repo'),
    ...freshSkills.filter((s) => s.source === 'local'),
  ];
}
