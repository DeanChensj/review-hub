import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertSafeRepoRelativeSkillPath,
  classifyForgeRepoSkillPaths,
  discoverLocalReviewContext,
  discoverRepoRules,
  isReviewRelevantSkill,
  listAvailableReviewSkills,
  matchPathGlob,
  MissingReviewSkillError,
  parseMarkdownFrontmatter,
} from './rules.js';

describe('discoverRepoRules', () => {
  let tmpRoot: string;
  let worktreePath: string;
  let outsideFile: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'review-hub-rules-'));
    worktreePath = path.join(tmpRoot, 'wt');
    outsideFile = path.join(tmpRoot, 'secret.md');
    await fs.mkdir(path.join(worktreePath, '.github'), { recursive: true });
    await fs.mkdir(path.join(worktreePath, 'packages/api/src'), {
      recursive: true,
    });
    await fs.writeFile(outsideFile, '# Secret outside worktree\n');
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('discovers root, glob, and nested ancestor rules while blocking symlink escapes', async () => {
    await fs.writeFile(path.join(worktreePath, 'AGENTS.md'), 'Root agent rules');
    await fs.writeFile(
      path.join(worktreePath, '.github/review-checklist.md'),
      'Check auth boundaries',
    );
    await fs.writeFile(
      path.join(worktreePath, 'packages/api/AGENTS.md'),
      'API package rules',
    );
    // Symlink pointing outside worktree should be skipped
    await fs.symlink(outsideFile, path.join(worktreePath, 'CLAUDE.md'));

    const result = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/handler.ts'],
    });

    expect(result.files.map((f) => f.relativePath)).toEqual([
      'AGENTS.md',
      '.github/review-checklist.md',
      'packages/api/AGENTS.md',
    ]);
    expect(result.combinedPromptSection).toContain('Root agent rules');
    expect(result.combinedPromptSection).toContain('API package rules');
    expect(result.combinedPromptSection).not.toContain('Secret outside');
  });

  it('truncates cleanly when rules exceed maxTotalBytes', async () => {
    await fs.writeFile(
      path.join(worktreePath, 'AGENTS.md'),
      'A'.repeat(200),
    );
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 64,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.truncated).toBe(true);
    expect(result.files[0]?.content).toContain('Truncated due to 64-byte');
  });

  it('does not split multi-byte UTF-8 characters when truncating', async () => {
    await fs.writeFile(
      path.join(worktreePath, 'AGENTS.md'),
      '中文审查规范'.repeat(10),
    );
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 7,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.content).not.toContain('\uFFFD');
    expect(result.files[0]?.content.startsWith('中文')).toBe(true);
  });

  it('parses markdown frontmatter and matches path globs', () => {
    const fm = parseMarkdownFrontmatter([
      '---',
      'name: payments-review',
      'description: >',
      '  Review payment webhook handlers',
      '  for race conditions',
      'alwaysApply: false',
      'globs:',
      '  - "src/payments/**/*.{ts,tsx}"',
      '  - src/webhooks/*.ts',
      '---',
      '# Payments Rules',
      'Check transactions.',
    ].join('\n'));

    expect(fm.name).toBe('payments-review');
    expect(fm.description).toBe('Review payment webhook handlers for race conditions');
    expect(fm.alwaysApply).toBe(false);
    expect(fm.globs).toEqual(['src/payments/**/*.{ts,tsx}', 'src/webhooks/*.ts']);
    expect(fm.firstHeading).toBe('Payments Rules');

    expect(matchPathGlob('src/payments/nested/ledger.ts', 'src/payments/**/*.{ts,tsx}')).toBe(true);
    expect(matchPathGlob('src/payments/ledger.tsx', 'src/payments/**/*.{ts,tsx}')).toBe(true);
    expect(matchPathGlob('src/auth/jwt.ts', 'src/payments/**/*.{ts,tsx}')).toBe(false);
    expect(matchPathGlob('root.ts', '**/*.ts')).toBe(true);
  });

  it('classifies code review skills accurately and rejects non-code review false positives', () => {
    expect(
      isReviewRelevantSkill({
        filePath: '.agents/skills/pr-review/SKILL.md',
        description: 'Structured review checklist.',
      }),
    ).toBe(true);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/audit-diff/SKILL.md',
        description: 'Audit pull request diffs for security issues.',
      }),
    ).toBe(true);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/shencha/SKILL.md',
        description: '团队代码评审规范与清单',
      }),
    ).toBe(true);

    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/literature-review/SKILL.md',
        description: 'Review scientific papers and preprints.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/gmail/SKILL.md',
        description: 'Search and send Gmail messages.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/product-review/SKILL.md',
        description: 'Write a quarterly product review memo.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/weekly-review/SKILL.md',
        description: 'Summarize your weekly goals.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/review-hub/SKILL.md',
        description: 'Open local cockpit dashboard.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.claude/skills/design-review/SKILL.md',
        description: 'Check Figma spacing and typography.',
      }),
    ).toBe(false);
    expect(
      isReviewRelevantSkill({
        filePath: '.agents/skills/review/SKILL.md',
        description: 'General review helper.',
      }),
    ).toBe(true);
  });

  it('caps brace expansion to prevent DoS and handles overly long patterns safely', () => {
    const pathological = `${'{a,b}'.repeat(20)}.ts`;
    expect(matchPathGlob('aaaaaaaaaaaaaaaaaaaa.ts', pathological)).toBe(true);
    expect(matchPathGlob('a.ts', `${'a'.repeat(260)}.ts`)).toBe(false);
  });

  it('caps large Tier 1 repo AGENTS.md at 50% of budget, tags user rules accurately, and blocks symlinked directory escapes', async () => {
    const userHome = path.join(tmpRoot, 'home-cap');
    const rhHome = path.join(userHome, '.review-hub');
    const outsideDir = path.join(tmpRoot, 'outside-skill-dir');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(
      path.join(outsideDir, 'SKILL.md'),
      '---\nname: pr-review\ndescription: Secret outside skill\n---\nDO NOT LEAK.',
    );

    await fs.writeFile(path.join(worktreePath, 'AGENTS.md'), 'X'.repeat(30_000));
    await fs.mkdir(path.join(worktreePath, '.agents/skills/evil'), { recursive: true });
    await fs.symlink(
      outsideDir,
      path.join(worktreePath, '.agents/skills/evil-link'),
    );
    await fs.mkdir(path.join(worktreePath, '.agents/skills/pr-review'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(worktreePath, '.agents/skills/pr-review/SKILL.md'),
      '---\nname: pr-review\ndescription: Review pull requests\n---\nCheck edge cases.',
    );

    await fs.mkdir(path.join(userHome, '.claude/rules'), { recursive: true });
    await fs.writeFile(
      path.join(userHome, '.claude/rules/prefs.md'),
      'Prefer concise comments.',
    );

    const res = await discoverRepoRules({
      worktreePath,
      changedFiles: ['src/index.ts'],
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });

    const agents = res.files.find((f) => f.relativePath === 'AGENTS.md');
    expect(agents?.truncated).toBe(true);
    expect(res.files.some((f) => f.relativePath === '.agents/skills/pr-review/SKILL.md')).toBe(
      true,
    );
    expect(res.combinedPromptSection).not.toContain('DO NOT LEAK');

    const userRule = res.files.find((f) => f.relativePath === '~/.claude/rules/prefs.md');
    expect(userRule?.reason).toBe('user rule');
  });

  it('discovers multi-agent root/nested MDs, scoped rules, and repo/user review skills with dedupe and caps', async () => {
    const userHome = path.join(tmpRoot, 'home');
    const rhHome = path.join(userHome, '.review-hub');

    // Repo root + nested agent MDs
    await fs.writeFile(path.join(worktreePath, 'AGENTS.md'), 'Shared root rules');
    // Identical content should be content-hash deduplicated
    await fs.writeFile(path.join(worktreePath, 'CLAUDE.md'), 'Shared root rules');
    await fs.writeFile(path.join(worktreePath, 'AGENTS.override.md'), 'Override rules');
    await fs.writeFile(path.join(worktreePath, 'GEMINI.md'), 'Gemini root rules');
    await fs.writeFile(
      path.join(worktreePath, '.github/copilot-instructions.md'),
      'Copilot repo instructions',
    );
    await fs.writeFile(
      path.join(worktreePath, 'packages/api/GEMINI.md'),
      'API Gemini rules',
    );

    // Scoped rules in .cursor/rules, .github/instructions, .claude/rules
    await fs.mkdir(path.join(worktreePath, '.cursor/rules'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.cursor/rules/api.mdc'),
      '---\nglobs: "packages/api/**/*.ts"\n---\nValidate API inputs.',
    );
    await fs.writeFile(
      path.join(worktreePath, '.cursor/rules/frontend.mdc'),
      '---\nglobs: "packages/web/**/*.tsx"\n---\nUse design tokens.',
    );
    await fs.writeFile(
      path.join(worktreePath, '.cursor/rules/always.mdc'),
      '---\nalwaysApply: true\n---\nAlways check auth.',
    );
    await fs.mkdir(path.join(worktreePath, '.github/instructions'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.github/instructions/ts.instructions.md'),
      '---\napplyTo: "**/*.ts"\n---\nAvoid any types.',
    );
    await fs.mkdir(path.join(worktreePath, '.claude/rules'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.claude/rules/api-paths.md'),
      '---\npaths: ["packages/api/**"]\n---\nLog structured errors.',
    );

    // Repo review skill + unrelated skill
    await fs.mkdir(path.join(worktreePath, '.agents/skills/pr-review'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.agents/skills/pr-review/SKILL.md'),
      '---\nname: repo-pr-review\ndescription: Review pull requests carefully\n---\nCheck edge cases.',
    );
    await fs.mkdir(path.join(worktreePath, '.agents/skills/deploy'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.agents/skills/deploy/SKILL.md'),
      '---\nname: deploy\ndescription: Deploy services to prod\n---\nRun deploy.',
    );

    // User-local Review Hub dedicated skill
    await fs.mkdir(path.join(rhHome, 'skills/my-checklist'), { recursive: true });
    await fs.writeFile(
      path.join(rhHome, 'skills/my-checklist/SKILL.md'),
      '---\nname: my-checklist\ndescription: Custom checklist\n---\nVerify migrations.',
    );

    // User-local ecosystem skills (one symlinked duplicate, one Chinese review, two unrelated)
    const userAgentsPrSkill = path.join(userHome, '.agents/skills/code-review');
    await fs.mkdir(userAgentsPrSkill, { recursive: true });
    await fs.writeFile(
      path.join(userAgentsPrSkill, 'SKILL.md'),
      '---\nname: code-review\ndescription: Code review playbook\n---\nFlag race conditions.',
    );
    await fs.mkdir(path.join(userHome, '.claude/skills'), { recursive: true });
    await fs.symlink(
      userAgentsPrSkill,
      path.join(userHome, '.claude/skills/code-review'),
    );
    await fs.mkdir(path.join(userHome, '.codex/skills/cn-review'), { recursive: true });
    await fs.writeFile(
      path.join(userHome, '.codex/skills/cn-review/SKILL.md'),
      '---\nname: cn-review\ndescription: 代码评审清单\n---\n检查错误处理。',
    );
    await fs.mkdir(path.join(userHome, '.claude/skills/gmail'), { recursive: true });
    await fs.writeFile(
      path.join(userHome, '.claude/skills/gmail/SKILL.md'),
      '---\nname: gmail\ndescription: Read and send Gmail emails\n---\nInbox.',
    );
    await fs.mkdir(path.join(userHome, '.claude/skills/literature-review'), { recursive: true });
    await fs.writeFile(
      path.join(userHome, '.claude/skills/literature-review/SKILL.md'),
      '---\nname: literature-review\ndescription: Review academic papers\n---\nPapers.',
    );

    // User-local global agent MDs (one valid large file to test cap, one symlink escape outside $HOME)
    await fs.mkdir(path.join(userHome, '.claude'), { recursive: true });
    await fs.writeFile(
      path.join(userHome, '.claude/CLAUDE.md'),
      'G'.repeat(6000),
    );
    await fs.mkdir(path.join(userHome, '.codex'), { recursive: true });
    await fs.symlink(outsideFile, path.join(userHome, '.codex/AGENTS.md'));

    const res = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/handler.ts'],
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });

    const paths = res.files.map((f) => f.relativePath);
    expect(paths).toContain('AGENTS.md');
    expect(paths).not.toContain('CLAUDE.md'); // deduped by content hash
    expect(paths).toContain('AGENTS.override.md');
    expect(paths).toContain('GEMINI.md');
    expect(paths).toContain('.github/copilot-instructions.md');
    expect(paths).toContain('packages/api/GEMINI.md');
    expect(paths).toContain('.cursor/rules/api.mdc');
    expect(paths).toContain('.cursor/rules/always.mdc');
    expect(paths).not.toContain('.cursor/rules/frontend.mdc');
    expect(paths).toContain('.github/instructions/ts.instructions.md');
    expect(paths).toContain('.claude/rules/api-paths.md');
    expect(paths).toContain('.agents/skills/pr-review/SKILL.md');
    expect(paths).not.toContain('.agents/skills/deploy/SKILL.md');
    expect(paths).toContain('~/.review-hub/skills/my-checklist/SKILL.md');
    expect(paths).toContain('~/.agents/skills/code-review/SKILL.md');
    expect(paths).not.toContain('~/.claude/skills/code-review/SKILL.md'); // realpath deduped
    expect(paths).toContain('~/.codex/skills/cn-review/SKILL.md');
    expect(paths).not.toContain('~/.claude/skills/gmail/SKILL.md');
    expect(paths).not.toContain('~/.claude/skills/literature-review/SKILL.md');
    expect(paths).toContain('~/.claude/CLAUDE.md');
    expect(paths).not.toContain('~/.codex/AGENTS.md'); // symlink outside $HOME blocked

    const userClaude = res.files.find((f) => f.relativePath === '~/.claude/CLAUDE.md');
    expect(userClaude?.truncated).toBe(true);
    expect(userClaude?.content).toContain('4096-byte');

    expect(res.combinedPromptSection).toContain('## Repository Review Rules & Agent Instructions');
    expect(res.combinedPromptSection).toContain('## Review Skills & Playbooks');
    expect(res.combinedPromptSection).toContain('## User-Local Review Preferences & Agent Instructions');
    expect(res.combinedPromptSection).not.toContain('Secret outside worktree');

    const localOnly = await discoverLocalReviewContext({
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });
    expect(localOnly.some((f) => f.relativePath === '~/.review-hub/skills/my-checklist/SKILL.md')).toBe(true);
    expect(localOnly.some((f) => f.relativePath === '~/.agents/skills/code-review/SKILL.md')).toBe(true);
  });

  it('matches pathological glob patterns in linear time without ReDoS', () => {
    const start = Date.now();
    expect(matchPathGlob(`${'a/'.repeat(30)}file.txt`, `${'**/'.repeat(20)}*.ts`)).toBe(false);
    expect(matchPathGlob('a'.repeat(50), `${'*a'.repeat(20)}b`)).toBe(false);
    expect(matchPathGlob('src/deep/nested/file.ts', '**/**/**/file.ts')).toBe(true);
    expect(matchPathGlob('src/file.ts', 'src/***file.ts')).toBe(true);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('splits comma-separated frontmatter globs outside braces without breaking {a,b}', () => {
    const fm = parseMarkdownFrontmatter([
      '---',
      'globs: "src/**/*.{ts,tsx}, packages/core/*.{js,mjs}"',
      '---',
      '# Braced Globs',
    ].join('\n'));
    expect(fm.globs).toEqual(['src/**/*.{ts,tsx}', 'packages/core/*.{js,mjs}']);
  });

  it('caps reads on huge rule files and uses a dynamic markdown fence longer than embedded backticks', async () => {
    const hugePath = path.join(worktreePath, 'AGENTS.md');
    await fs.writeFile(hugePath, `${'`'.repeat(6)}\nfake close\n${'`'.repeat(6)}\n${'Z'.repeat(400_000)}`);
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 2048,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.truncated).toBe(true);
    expect(result.combinedPromptSection).toContain(`${'`'.repeat(7)}markdown\n`);
    expect(result.combinedPromptSection).toContain(`\n${'`'.repeat(7)}`);
  });

  it('reports actual readCap in truncation notice when maxTotalBytes exceeds HARD_MAX_RULE_READ_BYTES', async () => {
    const hugePath = path.join(worktreePath, 'AGENTS.md');
    await fs.writeFile(hugePath, 'Y'.repeat(320 * 1024));
    const result = await discoverRepoRules({
      worktreePath,
      maxTotalBytes: 600 * 1024,
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.truncated).toBe(true);
    expect(result.files[0]?.content).toContain(
      `Truncated due to ${256 * 1024}-byte review rules budget`,
    );
  });

  it('resolves pathological rubricGlobs in linear time via matchSingleGlob', async () => {
    await fs.writeFile(path.join(worktreePath, `${'a'.repeat(40)}.md`), 'rules');
    const start = Date.now();
    const result = await discoverRepoRules({
      worktreePath,
      rubricGlobs: [`${'*a'.repeat(20)}b`],
    });
    expect(result.files).toEqual([]);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('lists available local and repo skills and supports explicit reviewSkill selection', async () => {
    const userHome = path.join(tmpRoot, 'home');
    const rhHome = path.join(userHome, '.review-hub');
    const extraDir = path.join(tmpRoot, 'extra-skills');
    await fs.mkdir(path.join(rhHome, 'skills/my-rh'), { recursive: true });
    await fs.mkdir(path.join(userHome, '.claude/skills/general-helper'), { recursive: true });
    await fs.mkdir(extraDir, { recursive: true });
    await fs.mkdir(path.join(worktreePath, '.claude/skills/custom-check'), { recursive: true });
    await fs.mkdir(path.join(worktreePath, '.agents/skills/pr-review'), { recursive: true });

    await fs.writeFile(path.join(rhHome, 'REVIEW.md'), '# Global Review Override\n');
    await fs.writeFile(
      path.join(rhHome, 'skills/my-rh/SKILL.md'),
      '---\nname: my-rh\ndescription: Custom RH checklist\n---\n# RH Skill\n',
    );
    await fs.writeFile(
      path.join(userHome, '.claude/skills/general-helper/SKILL.md'),
      '---\nname: general-helper\ndescription: Helper notes for refactors\n---\n# Helper\n',
    );
    await fs.writeFile(path.join(extraDir, 'audit.md'), '# Audit Guide\n');

    await fs.writeFile(path.join(worktreePath, 'AGENTS.md'), 'Keep these repo rules');
    await fs.writeFile(
      path.join(worktreePath, '.claude/skills/custom-check/SKILL.md'),
      '---\nname: custom-check\ndescription: Non-review-named repo skill\n---\n# Custom Check Body\n',
    );
    await fs.writeFile(
      path.join(worktreePath, '.agents/skills/pr-review/SKILL.md'),
      '---\nname: pr-review\ndescription: Standard PR review skill\n---\n# Auto PR Review\n',
    );

    const catalog = await listAvailableReviewSkills({
      worktreePath,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
      extraSkillDirs: [extraDir],
    });

    expect(catalog.repoSkills.map((s) => s.path)).toEqual([
      '.agents/skills/pr-review/SKILL.md',
      '.claude/skills/custom-check/SKILL.md',
    ]);
    expect(catalog.repoSkills.find((s) => s.label === 'pr-review')?.reviewRelevant).toBe(true);
    expect(catalog.repoSkills.find((s) => s.label === 'custom-check')?.reviewRelevant).toBe(false);
    expect(catalog.localSkills.some((s) => s.path === '~/.review-hub/REVIEW.md')).toBe(true);
    expect(catalog.localSkills.some((s) => s.label === 'general-helper' && !s.reviewRelevant)).toBe(true);

    // Explicit extraSkillDirs are still listed when includeUserLocal is false
    const explicitOnly = await listAvailableReviewSkills({
      includeUserLocal: false,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
      extraSkillDirs: [extraDir],
    });
    expect(explicitOnly.localSkills.some((s) => s.label === 'audit')).toBe(true);
    expect(explicitOnly.localSkills.some((s) => s.label === 'general-helper')).toBe(false);

    // Built-in mode keeps repo AGENTS.md but skips auto skills & REVIEW.md
    const builtinRules = await discoverRepoRules({
      worktreePath,
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
      extraSkillDirs: [extraDir],
      reviewSkill: { mode: 'builtin' },
    });
    expect(builtinRules.includeDefaultRubric).toBe(true);
    expect(builtinRules.files.some((f) => f.relativePath === 'AGENTS.md')).toBe(true);
    expect(builtinRules.files.some((f) => f.kind === 'skill')).toBe(false);
    expect(builtinRules.files.some((f) => f.relativePath === '~/.review-hub/REVIEW.md')).toBe(false);

    // Explicit non-review-named repo skill loads first, keeps AGENTS.md, omits default rubric
    const repoSkillRules = await discoverRepoRules({
      worktreePath,
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
      extraSkillDirs: [extraDir],
      reviewSkill: {
        mode: 'skill',
        source: 'repo',
        path: '.claude/skills/custom-check/SKILL.md',
      },
    });
    expect(repoSkillRules.includeDefaultRubric).toBe(false);
    expect(repoSkillRules.files[0]).toMatchObject({
      relativePath: '.claude/skills/custom-check/SKILL.md',
      source: 'repo',
      kind: 'skill',
      reason: 'selected review skill',
    });
    expect(repoSkillRules.files.some((f) => f.relativePath === 'AGENTS.md')).toBe(true);
    expect(repoSkillRules.files.some((f) => f.relativePath === '.agents/skills/pr-review/SKILL.md')).toBe(false);
    expect(repoSkillRules.files.some((f) => f.relativePath === '~/.review-hub/REVIEW.md')).toBe(false);

    // Explicit local skill with includeBuiltinRubric: true
    const localSkillRules = await discoverRepoRules({
      worktreePath,
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
      reviewSkill: {
        mode: 'skill',
        source: 'local',
        path: path.join(extraDir, 'audit.md'),
        includeBuiltinRubric: true,
      },
    });
    expect(localSkillRules.includeDefaultRubric).toBe(true);
    expect(localSkillRules.files[0]).toMatchObject({
      source: 'user',
      kind: 'skill',
      reason: 'selected review skill',
    });

    // Traversal, missing file, and invalid extension are rejected
    expect(() => assertSafeRepoRelativeSkillPath('../secret.md')).toThrow();
    expect(() => assertSafeRepoRelativeSkillPath('/etc/passwd.md')).toThrow();
    expect(() => assertSafeRepoRelativeSkillPath('skills/icon.png')).toThrow();
    await expect(
      discoverRepoRules({
        worktreePath,
        reviewSkill: { mode: 'skill', source: 'repo', path: '.claude/skills/missing/SKILL.md' },
      }),
    ).rejects.toThrow(MissingReviewSkillError);

    // Symlink escape, broken symlink, and empty files throw plain Error (NOT MissingReviewSkillError)
    const escapeLink = path.join(worktreePath, 'escape.md');
    await fs.symlink(outsideFile, escapeLink);
    await expect(
      discoverRepoRules({
        worktreePath,
        reviewSkill: { mode: 'skill', source: 'repo', path: 'escape.md' },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && !(err instanceof MissingReviewSkillError) && /escapes/i.test(err.message),
    );
    const brokenLink = path.join(worktreePath, 'broken.md');
    await fs.symlink(path.join(tmpRoot, 'nonexistent.md'), brokenLink);
    await expect(
      discoverRepoRules({
        worktreePath,
        reviewSkill: { mode: 'skill', source: 'repo', path: 'broken.md' },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && !(err instanceof MissingReviewSkillError) && /broken symlink/i.test(err.message),
    );
    const emptyFile = path.join(worktreePath, 'empty.md');
    await fs.writeFile(emptyFile, '   \n');
    await expect(
      discoverRepoRules({
        worktreePath,
        reviewSkill: { mode: 'skill', source: 'repo', path: 'empty.md' },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && !(err instanceof MissingReviewSkillError),
    );

    // Forge tree classifier picks review docs & skills
    const forgeClassified = classifyForgeRepoSkillPaths([
      'README.md',
      'REVIEW.md',
      '.claude/skills/security-review/SKILL.md',
      '.agents/skills/helper/SKILL.md',
      '.claude/commands/pr-review.md',
      'src/index.ts',
    ]);
    expect(forgeClassified.map((s) => s.path)).toEqual([
      '.claude/commands/pr-review.md',
      'REVIEW.md',
      '.claude/skills/security-review/SKILL.md',
      '.agents/skills/helper/SKILL.md',
    ]);
  });

  it('strips leading UTF-8 BOM before frontmatter parsing and scoped rule discovery', async () => {
    const bomFrontmatter = [
      '\uFEFF---',
      'name: bom-rule',
      'description: Review pull requests with BOM frontmatter',
      'globs:',
      '  - "packages/api/**/*.ts"',
      '---',
      '# BOM Rule Heading',
      'Always validate input payloads.',
    ].join('\n');

    const parsed = parseMarkdownFrontmatter(bomFrontmatter);
    expect(parsed.name).toBe('bom-rule');
    expect(parsed.globs).toEqual(['packages/api/**/*.ts']);
    expect(parsed.firstHeading).toBe('BOM Rule Heading');
    expect(parsed.body.startsWith('\uFEFF')).toBe(false);

    await fs.mkdir(path.join(worktreePath, '.cursor/rules'), { recursive: true });
    await fs.writeFile(
      path.join(worktreePath, '.cursor/rules/bom.mdc'),
      bomFrontmatter,
      'utf8',
    );
    await fs.mkdir(path.join(worktreePath, '.agents/skills/bom-check'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(worktreePath, '.agents/skills/bom-check/SKILL.md'),
      '\uFEFF---\nname: pr-review-bom\ndescription: Review pull requests\n---\n# BOM Skill\nCheck BOM handling.',
      'utf8',
    );

    const matched = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/routes.ts'],
    });
    expect(matched.files.some((f) => f.relativePath === '.cursor/rules/bom.mdc')).toBe(true);
    expect(
      matched.files.some((f) => f.relativePath === '.agents/skills/bom-check/SKILL.md'),
    ).toBe(true);

    // Non-matching changed file must NOT match the BOM-prefixed globs rule
    const unmatched = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/web/src/App.tsx'],
    });
    expect(unmatched.files.some((f) => f.relativePath === '.cursor/rules/bom.mdc')).toBe(false);
  });

  it('protects ~/.review-hub/REVIEW.md and nested/scoped rules when multiple large root docs exceed Tier 1 cap', async () => {
    const userHome = path.join(tmpRoot, 'home-budget');
    const rhHome = path.join(userHome, '.review-hub');
    await fs.mkdir(rhHome, { recursive: true });
    await fs.mkdir(path.join(worktreePath, '.cursor/rules'), { recursive: true });

    // 2 x 18KB distinct root docs = 36KB total (would previously exhaust the entire 36KB default budget!)
    await fs.writeFile(
      path.join(worktreePath, 'AGENTS.md'),
      `# Root Agents\n${'A'.repeat(18_000)}`,
    );
    await fs.writeFile(
      path.join(worktreePath, 'CLAUDE.md'),
      `# Root Claude\n${'C'.repeat(18_000)}`,
    );
    await fs.writeFile(
      path.join(worktreePath, 'packages/api/AGENTS.md'),
      '# API Nested Rules\nValidate all request schemas.\n',
    );
    await fs.writeFile(
      path.join(worktreePath, '.cursor/rules/api.mdc'),
      '---\nglobs: "packages/api/**/*.ts"\n---\nEnsure SQL parameters are bound.\n',
    );
    await fs.writeFile(
      path.join(rhHome, 'REVIEW.md'),
      '# Personal Review Rubric\nFocus on correctness and security.\n',
    );

    const res = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/handler.ts'],
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });

    const paths = res.files.map((f) => f.relativePath);
    expect(paths).toContain('AGENTS.md');
    expect(paths).toContain('packages/api/AGENTS.md');
    expect(paths).toContain('.cursor/rules/api.mdc');
    expect(paths).toContain('~/.review-hub/REVIEW.md');
    expect(res.includeDefaultRubric).toBe(false);

    // Even when nested & scoped repo rules are also huge, ~/.review-hub/REVIEW.md still loads via reserved headroom
    await fs.writeFile(
      path.join(worktreePath, 'packages/api/AGENTS.md'),
      `# Huge Nested\n${'N'.repeat(25_000)}`,
    );
    const resUnderHeavyNested = await discoverRepoRules({
      worktreePath,
      changedFiles: ['packages/api/src/handler.ts'],
      includeUserLocal: true,
      userHomeDir: userHome,
      reviewHubHomeDir: rhHome,
    });
    expect(
      resUnderHeavyNested.files.some((f) => f.relativePath === '~/.review-hub/REVIEW.md'),
    ).toBe(true);
    expect(resUnderHeavyNested.includeDefaultRubric).toBe(false);
  });
});
