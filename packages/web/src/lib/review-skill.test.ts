import {
  makeLocalRepoSkillKey,
  makePrRepoSkillKey,
  normalizeRepoSkillKey,
  resolveConfiguredReviewSkill,
} from '@review-hub/shared';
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

  it('normalizes repo skill keys and resolves per-repo precedence over global default', () => {
    expect(makePrRepoSkillKey('Acme', 'Payments-API')).toBe('acme/payments-api');
    expect(makeLocalRepoSkillKey('A1B2C3D4E5F6')).toBe('local:a1b2c3d4e5f6');
    expect(normalizeRepoSkillKey('  Acme/App  ')).toBe('acme/app');
    expect(normalizeRepoSkillKey('LOCAL:0123456789AB')).toBe('local:0123456789ab');
    expect(normalizeRepoSkillKey('../bad/repo')).toBeNull();
    expect(normalizeRepoSkillKey('local:not-hex')).toBeNull();
    expect(normalizeRepoSkillKey('missing-slash')).toBeNull();

    const globalDefault = { mode: 'builtin' as const };
    const repoSkill = {
      mode: 'skill' as const,
      source: 'repo' as const,
      path: '.claude/skills/api-review/SKILL.md',
    };
    const localRepoSkill = {
      mode: 'skill' as const,
      source: 'local' as const,
      path: '~/skills/local-check/SKILL.md',
    };
    const config = {
      defaultReviewSkill: globalDefault,
      repoReviewSkills: {
        'Acme/Payments-API': repoSkill,
        'local:0123456789ab': localRepoSkill,
      },
    };

    expect(resolveConfiguredReviewSkill(config, 'acme/payments-api')).toEqual(repoSkill);
    expect(resolveConfiguredReviewSkill(config, 'ACME/PAYMENTS-API')).toEqual(repoSkill);
    expect(resolveConfiguredReviewSkill(config, 'local:0123456789ab')).toEqual(localRepoSkill);
    expect(resolveConfiguredReviewSkill(config, 'acme/other-repo')).toEqual(globalDefault);
    expect(resolveConfiguredReviewSkill(config, 'invalid!')).toEqual(globalDefault);
    expect(resolveConfiguredReviewSkill({}, 'acme/other-repo')).toBeUndefined();
  });
});
