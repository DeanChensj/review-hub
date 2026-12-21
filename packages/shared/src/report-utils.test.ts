import { describe, expect, it } from 'vitest';
import {
  appendFollowUpToWalkthrough,
  isGeneratedOrLockfilePath,
  summarizeQuestionLabel,
} from './report-utils.js';

describe('report-utils', () => {
  it('summarizes plain, quoted, markdown-prefixed, and long follow-up questions', () => {
    expect(summarizeQuestionLabel('Is line 42 safe?\nMore details')).toBe(
      'Is line 42 safe?',
    );
    expect(summarizeQuestionLabel('> ## Check lock TTL')).toBe('Check lock TTL');

    const quotedPrompt = [
      '### #1 src/webhooks/stripe.ts:L18-L24',
      '```diff',
      '+  const acquired = await deps.redis.set(lockKey, "1", { ex: 60 });',
      '```',
      '> Draft comment: missing nx: true',
      'Question for #1: What happens if two deliveries race here?',
    ].join('\n');
    expect(summarizeQuestionLabel(quotedPrompt)).toBe(
      'What happens if two deliveries race here?',
    );

    const quoteHeaderOnly = [
      '### #1 src/webhooks/stripe.ts:L18',
      '```diff',
      '+  await deps.redis.del(lockKey);',
      '```',
    ].join('\n');
    expect(summarizeQuestionLabel(quoteHeaderOnly)).toBe(
      '#1 src/webhooks/stripe.ts:L18',
    );

    expect(summarizeQuestionLabel('   \n```diff\n+x\n```   ')).toBe('Follow-up');

    const long = summarizeQuestionLabel('a'.repeat(120), 20);
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long.endsWith('…')).toBe(true);
  });

  it('appends follow-up answers under a single Follow-up Updates section', () => {
    const first = appendFollowUpToWalkthrough(
      '## Walkthrough\n\nInitial review.',
      'Could Redis crash double-charge?',
      'Yes unless `event_id` is unique.',
    );
    expect(first).toBe(
      [
        '## Walkthrough',
        '',
        'Initial review.',
        '',
        '---',
        '',
        '## Follow-up Updates',
        '',
        '### Could Redis crash double-charge?',
        '',
        'Yes unless `event_id` is unique.',
      ].join('\n'),
    );

    const second = appendFollowUpToWalkthrough(
      first,
      'Does finally release the lock?',
      'No — wrap the call in `try/finally`.',
    );
    expect(second.match(/## Follow-up Updates/g)).toHaveLength(1);
    expect(second).toContain('### Does finally release the lock?');
    expect(second).toContain('No — wrap the call in `try/finally`.');

    expect(
      appendFollowUpToWalkthrough('', 'Quick question?', 'Direct answer.'),
    ).toBe('## Follow-up Updates\n\n### Quick question?\n\nDirect answer.');

    expect(appendFollowUpToWalkthrough('Existing', 'Ignored?', '   ')).toBe(
      'Existing',
    );
  });

  it('demotes markdown headings inside follow-up answers while preserving code-block comments', () => {
    const answer = [
      '# Top heading',
      '## Root Cause',
      '### Details',
      '#### Already nested',
      '```bash',
      '# shell comment stays untouched',
      '## still inside fence',
      '```',
      '~~~python',
      '# python comment stays untouched',
      '~~~',
      '## Next Steps',
    ].join('\n');

    const result = appendFollowUpToWalkthrough(
      '## Walkthrough\n\nInitial.',
      'Why does it race?',
      answer,
    );

    expect(result).toContain('#### Top heading');
    expect(result).toContain('#### Root Cause');
    expect(result).toContain('#### Details');
    expect(result).toContain('#### Already nested');
    expect(result).toContain('#### Next Steps');
    expect(result).toContain('# shell comment stays untouched');
    expect(result).toContain('## still inside fence');
    expect(result).toContain('# python comment stays untouched');
    expect(result.match(/^## /gm)).toEqual([
      '## ',
      '## ',
      '## ',
    ]);
  });

  it('detects lockfiles, generated files, and vendored/dist paths without matching docs or source code', () => {
    const generated = [
      'package-lock.json',
      'packages/web/Package-Lock.JSON',
      'npm-shrinkwrap.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'rust/Cargo.lock',
      'go.sum',
      'uv.lock',
      'poetry.lock',
      'composer.lock',
      'Gemfile.lock',
      'ios/Podfile.lock',
      'bun.lock',
      'bun.lockb',
      'flake.lock',
      'Pipfile.lock',
      'proto/service.pb.go',
      'proto/service.pb.ts',
      'proto/service_pb2.py',
      'public/app.min.js',
      'public/app.min.css',
      'src/graphql/types.generated.ts',
      'src/schema.generated.d.ts',
      'internal/models.gen.go',
      'src/api.gen.ts',
      'src/__snapshots__/App.test.tsx.snap',
      'lib/index.d.ts.map',
      'lib/index.js.map',
      'lib/styles.css.map',
      'dist/index.js',
      'packages/cli/web-dist/assets/main.js',
      'vendor/github.com/pkg/errors/errors.go',
      'packages\\web\\dist\\bundle.js',
      './vendor/lib.go',
    ];

    for (const p of generated) {
      expect(isGeneratedOrLockfilePath(p), `expected generated: ${p}`).toBe(true);
    }

    const normal = [
      '',
      '   ',
      'README.md',
      'ARCHITECTURE.md',
      'docs/guide.md',
      'docs/getting-started.mdx',
      'CHANGELOG.txt',
      'package.json',
      'src/index.ts',
      'src/distributor/worker.ts',
      'src/vendorUtils.ts',
      'src/components/DistPanel.tsx',
      'src/lockfile-helper.ts',
      'packages/server/src/core/action-plan.ts',
    ];

    for (const p of normal) {
      expect(isGeneratedOrLockfilePath(p), `expected normal: ${p}`).toBe(false);
    }
  });
});
