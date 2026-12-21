import { describe, expect, it } from 'vitest';
import {
  formatSkillLabel,
  normalizeReviewSkill,
  reviewSkillEquals,
} from './review-skill.js';

describe('review-skill helpers', () => {
  const skills = [
    {
      source: 'repo' as const,
      path: '.claude/skills/payments-review/SKILL.md',
      label: 'payments-review',
      reviewRelevant: true,
    },
    {
      source: 'local' as const,
      path: '~/.claude/skills/react-perf/SKILL.md',
      label: 'react-perf',
      reviewRelevant: false,
    },
  ];

  it('normalizes skill selections accurately', () => {
    expect(normalizeReviewSkill(undefined)).toEqual({ mode: 'auto' });
    expect(normalizeReviewSkill({ mode: 'builtin' })).toEqual({ mode: 'builtin' });
    expect(
      normalizeReviewSkill({ mode: 'skill', source: 'local', path: '   ' }),
    ).toEqual({ mode: 'auto' });
    expect(
      normalizeReviewSkill({
        mode: 'skill',
        source: 'repo',
        path: ' .claude/skills/payments-review/SKILL.md ',
        includeBuiltinRubric: true,
      }),
    ).toEqual({
      mode: 'skill',
      source: 'repo',
      path: '.claude/skills/payments-review/SKILL.md',
      includeBuiltinRubric: true,
    });
  });

  it('compares selections and formats labels', () => {
    expect(reviewSkillEquals(undefined, { mode: 'auto' })).toBe(true);
    expect(
      reviewSkillEquals(
        { mode: 'skill', source: 'repo', path: 'REVIEW.md' },
        { mode: 'skill', source: 'repo', path: 'REVIEW.md', includeBuiltinRubric: true },
      ),
    ).toBe(false);

    expect(formatSkillLabel({ mode: 'auto' }, skills)).toBe('Auto');
    expect(formatSkillLabel({ mode: 'builtin' }, skills)).toBe('Built-in');
    expect(
      formatSkillLabel(
        { mode: 'skill', source: 'repo', path: '.claude/skills/payments-review/SKILL.md' },
        skills,
      ),
    ).toBe('payments-review');
    expect(
      formatSkillLabel(
        { mode: 'skill', source: 'local', path: '~/custom/security-audit/SKILL.md' },
        skills,
      ),
    ).toBe('security-audit');
  });
});
