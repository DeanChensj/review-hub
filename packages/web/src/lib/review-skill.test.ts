import { describe, expect, it } from 'vitest';
import {
  formatAutoSkillSummary,
  formatSkillLabel,
  mergeLocalSkillsIntoCatalog,
  normalizeReviewSkill,
  partitionReviewSkills,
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

  it('partitions repo and local skills into relevant and other buckets', () => {
    const mixed = [
      {
        source: 'repo' as const,
        path: '.claude/skills/repo-review/SKILL.md',
        label: 'repo-review',
        reviewRelevant: true,
      },
      {
        source: 'repo' as const,
        path: 'skills/atlas/SKILL.md',
        label: 'atlas',
        reviewRelevant: false,
      },
      {
        source: 'local' as const,
        path: '~/.codex/skills/review-agent/SKILL.md',
        label: 'review-agent',
        reviewRelevant: true,
      },
      {
        source: 'local' as const,
        path: '~/.codex/skills/imagegen/SKILL.md',
        label: 'imagegen',
        reviewRelevant: false,
      },
    ];

    expect(partitionReviewSkills(mixed, true)).toEqual({
      relevantRepo: [mixed[0]],
      relevantLocal: [mixed[2]],
      otherSkills: [mixed[1], mixed[3]],
    });

    expect(partitionReviewSkills(mixed, false)).toEqual({
      relevantRepo: [],
      relevantLocal: [mixed[2]],
      otherSkills: [mixed[3]],
    });
  });

  it('formats auto skill summaries using review-relevant skills only', () => {
    expect(formatAutoSkillSummary([])).toBe('Built-in rubric + repo rules');
    expect(
      formatAutoSkillSummary([
        {
          source: 'local',
          path: '~/.codex/skills/imagegen/SKILL.md',
          label: 'imagegen',
          reviewRelevant: false,
        },
      ]),
    ).toBe('Built-in rubric + repo rules');
    expect(
      formatAutoSkillSummary([
        {
          source: 'repo',
          path: 'REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.codex/skills/imagegen/SKILL.md',
          label: 'imagegen',
          reviewRelevant: false,
        },
      ]),
    ).toBe('Built-in + REVIEW');
    expect(
      formatAutoSkillSummary([
        {
          source: 'repo',
          path: 'REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.codex/skills/review-agent/SKILL.md',
          label: 'review-agent',
          reviewRelevant: true,
        },
      ]),
    ).toBe('Built-in + REVIEW, review-agent');
    expect(
      formatAutoSkillSummary([
        {
          source: 'repo',
          path: 'REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.codex/skills/review-agent/SKILL.md',
          label: 'review-agent',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.claude/skills/sec-review/SKILL.md',
          label: 'sec-review',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.claude/skills/perf-review/SKILL.md',
          label: 'perf-review',
          reviewRelevant: true,
        },
      ]),
    ).toBe('Built-in + REVIEW, review-agent (+2)');
    expect(
      formatAutoSkillSummary([
        {
          source: 'repo',
          path: 'REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.review-hub/REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/.claude/skills/security-code-review/SKILL.md',
          label: 'security-code-review',
          reviewRelevant: true,
        },
      ]),
    ).toBe('Built-in + REVIEW [repo], REVIEW [local] (+1)');
    expect(
      formatAutoSkillSummary([
        {
          source: 'local',
          path: '~/.review-hub/REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
        {
          source: 'local',
          path: '~/team/REVIEW.md',
          label: 'REVIEW',
          reviewRelevant: true,
        },
      ]),
    ).toBe('Built-in + REVIEW');
  });

  it('merges fresh local skills without dropping cached repo skills', () => {
    const existing = [
      {
        source: 'repo' as const,
        path: 'skills/repo-a/SKILL.md',
        label: 'repo-a',
        reviewRelevant: true,
      },
      {
        source: 'local' as const,
        path: '~/.old/SKILL.md',
        label: 'old',
        reviewRelevant: true,
      },
    ];
    const fresh = [
      {
        source: 'local' as const,
        path: '~/.new/SKILL.md',
        label: 'new',
        reviewRelevant: true,
      },
      {
        source: 'repo' as const,
        path: 'should-be-ignored/SKILL.md',
        label: 'ignored',
        reviewRelevant: true,
      },
    ];
    expect(mergeLocalSkillsIntoCatalog(existing, fresh)).toEqual([
      existing[0],
      fresh[0],
    ]);
  });
});
