import { describe, expect, it } from 'vitest';
import {
  decodeSkillValue,
  encodeSkillValue,
  formatSkillLabel,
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

  it('encodes and decodes select values accurately', () => {
    expect(encodeSkillValue({ mode: 'auto' })).toBe('__auto__');
    expect(encodeSkillValue({ mode: 'builtin' })).toBe('__builtin__');
    expect(
      encodeSkillValue({
        mode: 'skill',
        source: 'repo',
        path: '.claude/skills/payments-review/SKILL.md',
      }),
    ).toBe('repo:.claude/skills/payments-review/SKILL.md');

    expect(decodeSkillValue('__auto__')).toEqual({ mode: 'auto' });
    expect(decodeSkillValue('__builtin__')).toEqual({ mode: 'builtin' });
    expect(decodeSkillValue('local:~/.claude/skills/react-perf/SKILL.md', true)).toEqual({
      mode: 'skill',
      source: 'local',
      path: '~/.claude/skills/react-perf/SKILL.md',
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
