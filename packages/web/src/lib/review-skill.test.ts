import { describe, expect, it } from 'vitest';
import {
  decodeSkillSelectValue,
  encodeSkillSelectValue,
  formatReviewSkillShortLabel,
  isRepoSkillMissingFromCatalog,
  partitionCatalogSkills,
  reviewSkillEquals,
} from './review-skill.js';

describe('review-skill helpers', () => {
  const catalog = [
    {
      id: 'repo:.claude/skills/payments-review/SKILL.md',
      source: 'repo' as const,
      path: '.claude/skills/payments-review/SKILL.md',
      label: 'payments-review',
      reviewRelevant: true,
    },
    {
      id: 'local:~/.claude/skills/react-perf/SKILL.md',
      source: 'local' as const,
      path: '~/.claude/skills/react-perf/SKILL.md',
      label: 'react-perf',
      reviewRelevant: false,
    },
  ];

  it('encodes and decodes select values accurately', () => {
    expect(encodeSkillSelectValue({ mode: 'auto' })).toBe('__auto__');
    expect(encodeSkillSelectValue({ mode: 'builtin' })).toBe('__builtin__');
    expect(
      encodeSkillSelectValue({
        mode: 'skill',
        source: 'repo',
        path: '.claude/skills/payments-review/SKILL.md',
      }),
    ).toBe('repo:.claude/skills/payments-review/SKILL.md');

    expect(decodeSkillSelectValue('__auto__')).toEqual({ mode: 'auto' });
    expect(decodeSkillSelectValue('__builtin__')).toEqual({ mode: 'builtin' });
    expect(
      decodeSkillSelectValue('local:~/.claude/skills/react-perf/SKILL.md', true),
    ).toEqual({
      mode: 'skill',
      source: 'local',
      path: '~/.claude/skills/react-perf/SKILL.md',
      includeBuiltinRubric: true,
    });
  });

  it('compares selections and formats short labels', () => {
    expect(reviewSkillEquals(undefined, { mode: 'auto' })).toBe(true);
    expect(
      reviewSkillEquals(
        { mode: 'skill', source: 'repo', path: 'REVIEW.md' },
        { mode: 'skill', source: 'repo', path: 'REVIEW.md', includeBuiltinRubric: true },
      ),
    ).toBe(false);

    expect(formatReviewSkillShortLabel({ mode: 'auto' }, catalog)).toBe('Auto');
    expect(formatReviewSkillShortLabel({ mode: 'builtin' }, catalog)).toBe('Built-in');
    expect(
      formatReviewSkillShortLabel(
        { mode: 'skill', source: 'repo', path: '.claude/skills/payments-review/SKILL.md' },
        catalog,
      ),
    ).toBe('payments-review');
    expect(
      formatReviewSkillShortLabel(
        { mode: 'skill', source: 'local', path: '~/custom/security-audit/SKILL.md' },
        catalog,
      ),
    ).toBe('security-audit');
  });

  it('detects missing repo skills only when a repo scan succeeded and partitions catalog', () => {
    const missing = { mode: 'skill' as const, source: 'repo' as const, path: 'missing.md' };
    expect(isRepoSkillMissingFromCatalog(missing, catalog, 'none')).toBe(false);
    expect(isRepoSkillMissingFromCatalog(missing, catalog, 'worktree')).toBe(true);
    expect(
      isRepoSkillMissingFromCatalog(
        { mode: 'skill', source: 'repo', path: '.claude/skills/payments-review/SKILL.md' },
        catalog,
        'worktree',
      ),
    ).toBe(false);

    const partitioned = partitionCatalogSkills(catalog);
    expect(partitioned.reviewMatched.map((s) => s.label)).toEqual(['payments-review']);
    expect(partitioned.other.map((s) => s.label)).toEqual(['react-perf']);
  });
});
