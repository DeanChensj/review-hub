#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildHtmlReportFilename,
  InboxScopeSchema,
  type LinkedIssue,
  type LocalDiffMode,
  type PullRequestDetail,
  renderHtmlReviewReport,
  type ReviewContextSource,
  type ReviewSkillSelection,
} from '@review-hub/shared';
import { ensureSecureDir, getReviewHubHome, loadConfig } from './config.js';
import { DEFAULT_REVIEW_SKILL_MARKDOWN } from './core/default-review-skill.js';
import { DeltaVerifier } from './core/delta.js';
import { ReviewRunner } from './core/review-runner.js';
import { discoverLocalReviewContext } from './core/rules.js';
import { WorktreeManager } from './core/worktree.js';
import { GitHubForgeProvider } from './forge/github.js';
import { createDefaultHarnessRegistry } from './harness/registry.js';
import { LocalGitSource } from './local/git.js';
import { getBrowserOpenCommand } from './cli-utils.js';
import { createDemoRuntime } from './demo/demo-runtime.js';
import { ReviewHubServer } from './server.js';
import { ReviewHubStore } from './store/db.js';
import { getPackageVersion } from './version.js';

function printUsage(): void {
  console.log(
    [
      'Review Hub CLI (local-first AI PR review cockpit)',
      '',
      'Usage:',
      '  review-hub [serve] [--port <n>] [--no-open] [--demo]',
      '  review-hub local [path] [--base <ref>] [--branch|--uncommitted|--staged] [--cli] [--harness <id>] [--model <id>] [--skill <spec>] [--keep-default-rubric] [--html [path]] [--html-out <path>] [--open] [--port <n>] [--no-open]',
      '  review-hub doctor',
      '  review-hub inbox [--limit <n>] [--scope <all|requested|my_repos|authored>]',
      '  review-hub pr <url|owner/repo#num> [--harness <id>] [--model <id>] [--skill <spec>] [--keep-default-rubric] [--html [path]] [--html-out <path>] [--open]',
      '  review-hub verify <url|owner/repo#num> [--base <sha>] [--harness <id>] [--model <id>] [--html [path]] [--html-out <path>] [--open]',
      '  review-hub skill [--init] [--force]',
      '  review-hub stats',
      '  review-hub --version | -v',
    ].join('\n'),
  );
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

function extractPositionalArgs(
  args: string[],
  valueFlags: ReadonlySet<string>,
  optionalHtmlFlag = false,
): string[] {
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg) continue;
    if (arg === '--html' && optionalHtmlFlag) {
      const next = args[i + 1];
      if (next && !next.startsWith('-') && /\.html?$/i.test(next)) {
        i += 1;
      }
      continue;
    }
    if (arg.startsWith('-')) {
      if (valueFlags.has(arg) && i + 1 < args.length) {
        i += 1;
      }
      continue;
    }
    positional.push(arg);
  }
  return positional;
}

function parseHtmlOutputFlag(args: string[]): {
  enabled: boolean;
  path?: string;
  error?: string;
} {
  const outIdx = args.indexOf('--html-out');
  if (outIdx !== -1) {
    const explicitOut = args[outIdx + 1];
    if (!explicitOut || explicitOut.startsWith('-')) {
      return { enabled: false, error: 'Missing file path after --html-out' };
    }
    return { enabled: true, path: explicitOut };
  }
  const idx = args.indexOf('--html');
  if (idx === -1) {
    return { enabled: false };
  }
  const next = args[idx + 1];
  if (next && !next.startsWith('-') && /\.html?$/i.test(next)) {
    return { enabled: true, path: next };
  }
  return { enabled: true };
}

function parseCliReviewSkill(
  raw: string | undefined,
  keepDefaultRubric: boolean,
): ReviewSkillSelection | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'auto') {
    return { mode: 'auto' };
  }
  if (lower === 'builtin' || lower === 'default') {
    return { mode: 'builtin' };
  }
  if (lower.startsWith('local:')) {
    const skillPath = trimmed.slice('local:'.length).trim();
    if (!skillPath) {
      throw new Error('Missing path after local: in --skill');
    }
    return {
      mode: 'skill',
      source: 'local',
      path: skillPath,
      ...(keepDefaultRubric ? { includeBuiltinRubric: true } : {}),
    };
  }
  if (lower.startsWith('repo:')) {
    const skillPath = trimmed.slice('repo:'.length).trim();
    if (!skillPath) {
      throw new Error('Missing path after repo: in --skill');
    }
    return {
      mode: 'skill',
      source: 'repo',
      path: skillPath,
      ...(keepDefaultRubric ? { includeBuiltinRubric: true } : {}),
    };
  }
  const isLocalPath =
    trimmed.startsWith('~/') ||
    trimmed.startsWith('~\\') ||
    trimmed.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(trimmed);
  return {
    mode: 'skill',
    source: isLocalPath ? 'local' : 'repo',
    path: trimmed,
    ...(keepDefaultRubric ? { includeBuiltinRubric: true } : {}),
  };
}

function formatDefaultSkillConfig(sel?: ReviewSkillSelection): string {
  if (!sel || sel.mode === 'auto') return 'auto (built-in + auto-discovered)';
  if (sel.mode === 'builtin') return 'builtin (review-hub-default)';
  const suffix = sel.includeBuiltinRubric ? ' + built-in rubric' : '';
  return `${sel.source}:${sel.path}${suffix}`;
}

function formatDraftConfidence(confidence?: number): string {
  return typeof confidence === 'number' ? ` · ${confidence}%` : '';
}

async function writeHtmlReportFile(
  html: string,
  defaultFilename: string,
  explicitPath?: string,
): Promise<string> {
  let outPath: string;
  if (explicitPath) {
    outPath = path.resolve(explicitPath);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
  } else {
    const reportsDir = path.join(getReviewHubHome(), 'reports');
    await ensureSecureDir(reportsDir);
    outPath = path.join(reportsDir, defaultFilename);
  }
  await fs.writeFile(outPath, html, { encoding: 'utf8', mode: 0o600 });
  return outPath;
}

function maybeOpenHtmlReport(filePath: string, shouldOpen: boolean): void {
  if (!shouldOpen) return;
  const openCmd = getBrowserOpenCommand(process.platform);
  if (openCmd) {
    execFile(openCmd, [filePath], () => undefined);
  }
}

async function runSkill(args: string[]): Promise<number> {
  const init = args.includes('--init');
  const force = args.includes('--force');

  if (!init) {
    process.stdout.write(DEFAULT_REVIEW_SKILL_MARKDOWN);
    return 0;
  }

  const rhHome = getReviewHubHome();
  await ensureSecureDir(rhHome);
  const targetPath = path.join(rhHome, 'REVIEW.md');

  if (!force) {
    try {
      await fs.access(targetPath);
      console.error(
        `Already exists: ${targetPath}\nPass --force to overwrite with the default Review Hub skill.`,
      );
      return 1;
    } catch {
      // Does not exist; safe to write.
    }
  }

  await fs.writeFile(targetPath, DEFAULT_REVIEW_SKILL_MARKDOWN, {
    encoding: 'utf8',
    mode: 0o600,
  });
  console.log(`Initialized default review skill at ${targetPath}`);
  console.log(
    'Edit this file to customize your global review principles, report/skip criteria, or confidence thresholds.',
  );
  return 0;
}

function formatLinkedIssueBrief(issue: LinkedIssue, pr: PullRequestDetail): string {
  const sameRepo =
    issue.owner.toLowerCase() === pr.owner.toLowerCase() &&
    issue.repo.toLowerCase() === pr.repo.toLowerCase();
  const ref = sameRepo ? `#${issue.number}` : `${issue.owner}/${issue.repo}#${issue.number}`;
  return `${ref} ${issue.title}`;
}

async function runDoctor(): Promise<number> {
  const config = await loadConfig();
  const forge = new GitHubForgeProvider();
  const registry = createDefaultHarnessRegistry(config);

  const localContextEnabled = config.discoverLocalContext !== false;
  const [auth, harnesses, localContext] = await Promise.all([
    forge.checkAuth(),
    registry.detectAll(),
    localContextEnabled
      ? discoverLocalReviewContext({ extraSkillDirs: config.extraSkillDirs })
      : Promise.resolve([]),
  ]);

  console.log('GitHub Auth:');
  if (auth.authenticated) {
    console.log(`  ✓ authenticated as @${auth.username} (${auth.host})`);
  } else {
    console.log(`  ✗ not authenticated (${auth.reason ?? 'unknown error'})`);
  }

  console.log('\nDetected Coding Agent Harnesses:');
  for (const h of harnesses) {
    if (h.available) {
      console.log(
        `  ✓ ${h.id} (${h.label}) — ${h.version ?? 'available'}${h.authenticated === true ? ', signed in' : ''}`,
      );
    } else if (h.authenticated === false) {
      console.log(
        `  ! ${h.id} (${h.label}) — ${h.version ?? 'installed'} (${h.reason ?? 'not signed in'})`,
      );
    } else {
      console.log(`  - ${h.id} (${h.label}) — unavailable (${h.reason ?? 'not installed'})`);
    }
  }

  console.log('\nLocal Review Skills & Agent MDs:');
  console.log(`  Default Review Skill: ${formatDefaultSkillConfig(config.defaultReviewSkill)}`);
  if (!localContextEnabled) {
    console.log('  (disabled via discoverLocalContext: false in config.json)');
  } else if (localContext.length === 0) {
    console.log(
      '  (none detected — place custom rules in ~/.review-hub/REVIEW.md or skills in ~/.agents/skills/)',
    );
  } else {
    for (const item of localContext) {
      const label = item.label ? ` (${item.label})` : '';
      const reason = item.reason ? ` — ${item.reason}` : '';
      console.log(`  ✓ [${item.kind}] ${item.relativePath}${label}${reason}`);
    }
  }

  return auth.authenticated ? 0 : 1;
}

async function runInbox(args: string[]): Promise<number> {
  const limitRaw = getFlagValue(args, '--limit');
  const limit = limitRaw ? Number(limitRaw) : 20;
  const scopeRaw = getFlagValue(args, '--scope') ?? 'all';
  const scopeParsed = InboxScopeSchema.safeParse(scopeRaw);
  if (!scopeParsed.success) {
    console.error(
      `Invalid --scope "${scopeRaw}". Expected: all, requested, my_repos, or authored.`,
    );
    return 1;
  }
  const config = await loadConfig();
  const forge = new GitHubForgeProvider();
  const store = new ReviewHubStore();

  try {
    const prs = await forge.listReviewRequests({
      limit: Number.isFinite(limit) && limit > 0 ? limit : 20,
      scope: scopeParsed.data,
      watchedRepos: config.watchedRepos,
    });
    const states = store.listPrStates(prs.map((p) => p.id));
    const stateMap = new Map(states.map((s) => [s.prId, s]));

    if (prs.length === 0) {
      console.log('No open PRs in your inbox.');
      return 0;
    }

    for (const pr of prs) {
      const local = stateMap.get(pr.id);
      const star = local?.starred ? '★ ' : '';
      const aiVerdict = local?.latestVerdict ?? 'Unreviewed';
      console.log(
        `${star}${pr.owner}/${pr.repo}#${pr.number} [${aiVerdict}] (${pr.ciStatus}, +${pr.additions} -${pr.deletions}) — ${pr.title}`,
      );
    }
    return 0;
  } finally {
    store.close();
  }
}

async function runPrReview(args: string[]): Promise<number> {
  const target = extractPositionalArgs(
    args,
    new Set(['--harness', '--model', '--skill', '--html-out']),
    true,
  )[0];
  if (!target) {
    console.error('Error: missing PR URL or owner/repo#number');
    printUsage();
    return 1;
  }

  const harnessId = getFlagValue(args, '--harness');
  const model = getFlagValue(args, '--model');
  const keepDefaultRubric = args.includes('--keep-default-rubric');
  let reviewSkill: ReviewSkillSelection | undefined;
  try {
    reviewSkill = parseCliReviewSkill(
      getFlagValue(args, '--skill'),
      keepDefaultRubric,
    );
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const htmlFlag = parseHtmlOutputFlag(args);
  if (htmlFlag.error) {
    console.error(`Error: ${htmlFlag.error}`);
    return 1;
  }
  const shouldOpen = args.includes('--open');

  const config = await loadConfig();
  const forge = new GitHubForgeProvider();
  const parsed = forge.parsePrUrl(target);
  if (!parsed) {
    console.error(`Error: invalid PR reference '${target}'`);
    return 1;
  }

  const store = new ReviewHubStore();
  const worktrees = new WorktreeManager({
    getAuthToken: () => forge.getToken().catch(() => null),
  });
  const harnesses = createDefaultHarnessRegistry(config);
  const runner = new ReviewRunner({
    forge,
    store,
    worktrees,
    harnesses,
    config,
  });

  try {
    const res = await runner.reviewPullRequest({
      owner: parsed.owner,
      repo: parsed.repo,
      number: parsed.number,
      harnessId,
      model,
      reviewSkill,
      onEvent: (ev) => {
        if (ev.type === 'session_started') {
          process.stderr.write(
            `[review-hub] Started ${ev.harnessId} review session ${ev.sessionId} for ${ev.prId}\n`,
          );
        } else if (ev.type === 'tool_call') {
          process.stderr.write(
            `[tool] ${ev.toolName}${ev.inputSummary ? ` (${ev.inputSummary})` : ''}\n`,
          );
        } else if (ev.type === 'permission_request') {
          process.stderr.write(
            `[perm] ${ev.granted ? 'ALLOWED' : 'DENIED'} ${ev.toolName}${ev.reason ? ` — ${ev.reason}` : ''}\n`,
          );
        }
      },
    });

    console.log(`\nPR: ${res.pr.owner}/${res.pr.repo}#${res.pr.number} — ${res.pr.title}`);
    console.log(
      `Linked Issues: ${
        res.pr.linkedIssues && res.pr.linkedIssues.length > 0
          ? res.pr.linkedIssues.map((i) => formatLinkedIssueBrief(i, res.pr)).join(', ')
          : 'none'
      }`,
    );
    console.log(`Worktree: ${res.worktreePath}`);
    console.log(
      `Context Discovered: ${
        res.rules.files
          .map((f) => `${f.relativePath} [${f.source} ${f.kind}]`)
          .join(', ') || 'none'
      }`,
    );
    console.log(`Session ID: ${res.session.id} (harness=${res.session.harnessId})`);

    if (res.actionPlan) {
      console.log(`Verdict: ${res.actionPlan.verdict} | Risk: ${res.actionPlan.risk}`);
      console.log(`Summary: ${res.actionPlan.summary}`);
      console.log(`\nLocal Draft Comments (${res.drafts.length}):`);
      for (const d of res.drafts) {
        console.log(
          `  - [${d.severity}${formatDraftConfidence(d.confidence)}] ${d.file}:${d.line} (${d.side}): ${d.body}`,
        );
      }
    } else {
      console.log('Verdict: (no structured action plan parsed)');
    }

    if (res.warnings.length > 0) {
      console.log(`\nWarnings: ${res.warnings.join('; ')}`);
    }

    if (htmlFlag.enabled) {
      const diff = await forge
        .getPullRequestDiff(
          res.pr.owner,
          res.pr.repo,
          res.pr.number,
          res.pr.baseSha,
          res.pr.headSha,
        )
        .catch(() => null);
      const html = renderHtmlReviewReport({
        targetKind: 'pr',
        title: `${res.pr.owner}/${res.pr.repo}#${res.pr.number} — ${res.pr.title}`,
        url: res.pr.url,
        author: res.pr.author.login,
        baseRef: res.pr.baseRef,
        headRef: res.pr.headRef,
        headSha: res.pr.headSha,
        additions: res.pr.additions,
        deletions: res.pr.deletions,
        changedFiles: res.pr.changedFiles,
        verdict: res.actionPlan?.verdict ?? null,
        risk: res.actionPlan?.risk ?? null,
        summary: res.actionPlan?.summary ?? null,
        walkthroughMarkdown: res.session.walkthroughMarkdown,
        drafts: res.drafts,
        diffFiles: diff?.files,
        linkedIssues: res.pr.linkedIssues,
        contextSources: res.session.contextSources as ReviewContextSource[] | undefined,
        harnessId: res.session.harnessId,
      });
      const filename = buildHtmlReportFilename({
        targetKind: 'pr',
        owner: res.pr.owner,
        repo: res.pr.repo,
        number: res.pr.number,
        headSha: res.pr.headSha,
      });
      const savedPath = await writeHtmlReportFile(html, filename, htmlFlag.path);
      console.log(`\nHTML Report: ${savedPath}`);
      maybeOpenHtmlReport(savedPath, shouldOpen);
    }

    console.log('\n--- Walkthrough ---\n');
    console.log(res.session.walkthroughMarkdown);
    return 0;
  } finally {
    store.close();
  }
}

async function runVerifyFixes(args: string[]): Promise<number> {
  const target = extractPositionalArgs(
    args,
    new Set(['--base', '--harness', '--model', '--html-out']),
    true,
  )[0];
  if (!target) {
    console.error('Error: missing PR URL or owner/repo#number');
    printUsage();
    return 1;
  }

  const baseSha = getFlagValue(args, '--base');
  if (baseSha !== undefined && !/^[0-9a-fA-F]{7,64}$/.test(baseSha)) {
    console.error('Error: --base must be a 7-64 char hex commit SHA');
    return 1;
  }
  const harnessId = getFlagValue(args, '--harness');
  const model = getFlagValue(args, '--model');
  const htmlFlag = parseHtmlOutputFlag(args);
  if (htmlFlag.error) {
    console.error(`Error: ${htmlFlag.error}`);
    return 1;
  }
  const shouldOpen = args.includes('--open');

  const config = await loadConfig();
  const forge = new GitHubForgeProvider();
  const parsed = forge.parsePrUrl(target);
  if (!parsed) {
    console.error(`Error: invalid PR reference '${target}'`);
    return 1;
  }

  const store = new ReviewHubStore();
  const worktrees = new WorktreeManager({
    getAuthToken: () => forge.getToken().catch(() => null),
  });
  const harnesses = createDefaultHarnessRegistry(config);
  const verifier = new DeltaVerifier({
    forge,
    store,
    worktrees,
    harnesses,
    config,
  });

  try {
    const res = await verifier.verifyFixes({
      owner: parsed.owner,
      repo: parsed.repo,
      number: parsed.number,
      baseSha,
      harnessId,
      model,
      onEvent: (ev) => {
        if (ev.type === 'session_started') {
          process.stderr.write(
            `[review-hub] Started delta verify session ${ev.sessionId} (${ev.harnessId}) for ${ev.prId}\n`,
          );
        } else if (ev.type === 'tool_call') {
          process.stderr.write(
            `[tool] ${ev.toolName}${ev.inputSummary ? ` (${ev.inputSummary})` : ''}\n`,
          );
        } else if (ev.type === 'permission_request') {
          process.stderr.write(
            `[perm] ${ev.granted ? 'ALLOWED' : 'DENIED'} ${ev.toolName}${ev.reason ? ` — ${ev.reason}` : ''}\n`,
          );
        }
      },
    });

    console.log(
      `\nDelta Verify: ${res.pr.owner}/${res.pr.repo}#${res.pr.number} (${res.fromSha.slice(0, 7)}..${res.headSha.slice(0, 7)})`,
    );
    console.log(
      `Linked Issues: ${
        res.pr.linkedIssues && res.pr.linkedIssues.length > 0
          ? res.pr.linkedIssues.map((i) => formatLinkedIssueBrief(i, res.pr)).join(', ')
          : 'none'
      }`,
    );
    console.log(
      `Context Discovered: ${
        res.rules.files
          .map((f) => `${f.relativePath} [${f.source} ${f.kind}]`)
          .join(', ') || 'none'
      }`,
    );
    if (res.fallbackToFullDiff) {
      console.log('Note: Commit range unavailable (force-push/rebase); fell back to full PR diff.');
    }
    for (const warning of res.warnings) {
      console.warn(`Warning: ${warning}`);
    }
    if (res.actionPlan) {
      console.log(`Verdict: ${res.actionPlan.verdict} | Risk: ${res.actionPlan.risk}`);
      console.log(`Summary: ${res.actionPlan.summary}`);
      console.log(
        `Threads Verified Fixed (suggest resolve): ${res.resolveThreadIds.join(', ') || 'none'}`,
      );
      console.log(`Remaining Draft Comments (${res.drafts.length}):`);
      for (const d of res.drafts) {
        console.log(
          `  - [${d.severity}${formatDraftConfidence(d.confidence)}] ${d.file}:${d.line} (${d.side}): ${d.body}`,
        );
      }
    } else {
      console.log('Verdict: (no structured action plan parsed)');
    }
    if (htmlFlag.enabled) {
      const diff = await forge
        .getPullRequestDiff(
          res.pr.owner,
          res.pr.repo,
          res.pr.number,
          res.pr.baseSha,
          res.pr.headSha,
        )
        .catch(() => null);
      const html = renderHtmlReviewReport({
        targetKind: 'pr',
        title: `${res.pr.owner}/${res.pr.repo}#${res.pr.number} — ${res.pr.title}`,
        subtitle: `Delta ${res.fromSha.slice(0, 7)}..${res.headSha.slice(0, 7)}`,
        url: res.pr.url,
        author: res.pr.author.login,
        baseRef: res.pr.baseRef,
        headRef: res.pr.headRef,
        headSha: res.pr.headSha,
        additions: res.pr.additions,
        deletions: res.pr.deletions,
        changedFiles: res.pr.changedFiles,
        verdict: res.actionPlan?.verdict ?? null,
        risk: res.actionPlan?.risk ?? null,
        summary: res.actionPlan?.summary ?? null,
        walkthroughMarkdown: res.session.walkthroughMarkdown,
        drafts: res.drafts,
        diffFiles: diff?.files,
        linkedIssues: res.pr.linkedIssues,
        contextSources: res.session.contextSources as ReviewContextSource[] | undefined,
        harnessId: res.session.harnessId,
      });
      const filename = buildHtmlReportFilename({
        targetKind: 'pr',
        owner: res.pr.owner,
        repo: res.pr.repo,
        number: res.pr.number,
        headSha: res.pr.headSha,
      });
      const savedPath = await writeHtmlReportFile(html, filename, htmlFlag.path);
      console.log(`\nHTML Report: ${savedPath}`);
      maybeOpenHtmlReport(savedPath, shouldOpen);
    }
    console.log('\n--- Verification Notes ---\n');
    console.log(res.session.walkthroughMarkdown);
    return 0;
  } finally {
    store.close();
  }
}

async function runStats(): Promise<number> {
  const store = new ReviewHubStore();
  try {
    const stats = store.getHarnessPrecisionStats();
    if (stats.length === 0) {
      console.log('No local harness precision telemetry recorded yet.');
      console.log('Publish or drop AI draft comments in Review Hub to build local stats.');
      return 0;
    }

    console.log('Local Per-Harness Precision Stats (100% local SQLite):');
    for (const s of stats) {
      const pct = Math.round(s.acceptanceRate * 100);
      console.log(
        `  ${s.harnessId}: ${pct}% accepted (total=${s.totalDrafts}, verbatim=${s.keptVerbatim}, edited=${s.edited}, dropped=${s.dropped})`,
      );
    }
    return 0;
  } finally {
    store.close();
  }
}

async function runLocal(args: string[]): Promise<number> {
  const targetPathArg = extractPositionalArgs(
    args,
    new Set(['--base', '--harness', '--model', '--skill', '--port', '--html-out']),
    true,
  )[0];
  const baseRef = getFlagValue(args, '--base');
  const harnessId = getFlagValue(args, '--harness');
  const model = getFlagValue(args, '--model');
  const keepDefaultRubric = args.includes('--keep-default-rubric');
  let reviewSkill: ReviewSkillSelection | undefined;
  try {
    reviewSkill = parseCliReviewSkill(
      getFlagValue(args, '--skill'),
      keepDefaultRubric,
    );
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const htmlFlag = parseHtmlOutputFlag(args);
  if (htmlFlag.error) {
    console.error(`Error: ${htmlFlag.error}`);
    return 1;
  }
  const cliMode = args.includes('--cli') || htmlFlag.enabled;
  const shouldOpen = args.includes('--open');

  let mode: LocalDiffMode | undefined;
  if (args.includes('--staged')) mode = 'staged';
  else if (args.includes('--uncommitted')) mode = 'uncommitted';
  else if (args.includes('--branch')) mode = 'branch';

  const localGit = new LocalGitSource();
  let repoRoot: string;
  try {
    repoRoot = await localGit.resolveGitRepoRoot(targetPathArg ?? process.cwd());
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  let inspected;
  try {
    inspected = await localGit.inspectWorktree(repoRoot, { mode, baseRef });
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  if (!cliMode) {
    let openWorkspaceId: string | null =
      inspected.diff.files.length > 0 ? inspected.target.workspaceId : null;
    if (!openWorkspaceId) {
      const activeTargets = await localGit.discoverTargets({
        seedPaths: [repoRoot],
      });
      openWorkspaceId = activeTargets[0]?.workspaceId ?? null;
    }
    return runServe(args, {
      initialLocalPaths: [repoRoot],
      openUrlSuffix: openWorkspaceId
        ? `/?local=${encodeURIComponent(openWorkspaceId)}`
        : undefined,
    });
  }

  if (inspected.diff.files.length === 0) {
    console.log(
      `No local changes detected in ${inspected.target.repoName} (${inspected.target.branch}, mode=${inspected.target.diffMode}).`,
    );
    return 0;
  }

  const config = await loadConfig();
  const forge = new GitHubForgeProvider();
  const store = new ReviewHubStore();
  const worktrees = new WorktreeManager({
    getAuthToken: () => forge.getToken().catch(() => null),
  });
  const harnesses = createDefaultHarnessRegistry(config);
  const runner = new ReviewRunner({
    forge,
    store,
    worktrees,
    harnesses,
    config,
  });

  try {
    const res = await runner.reviewLocalTarget({
      target: inspected.target,
      diff: inspected.diff,
      harnessId,
      model,
      reviewSkill,
      onEvent: (ev) => {
        if (ev.type === 'session_started') {
          process.stderr.write(
            `[review-hub] Started ${ev.harnessId} local self-review session ${ev.sessionId} for ${inspected.target.repoName} (${inspected.target.branch})\n`,
          );
        } else if (ev.type === 'tool_call') {
          process.stderr.write(
            `[tool] ${ev.toolName}${ev.inputSummary ? ` (${ev.inputSummary})` : ''}\n`,
          );
        } else if (ev.type === 'permission_request') {
          process.stderr.write(
            `[perm] ${ev.granted ? 'ALLOWED' : 'DENIED'} ${ev.toolName}${ev.reason ? ` — ${ev.reason}` : ''}\n`,
          );
        }
      },
    });

    console.log(
      `\nLocal Self-Review: ${res.target.repoName} (${res.target.branch}, mode=${res.target.diffMode}, base=${res.target.baseRef})`,
    );
    console.log(`Workspace: ${res.worktreePath}`);
    console.log(
      `Context Discovered: ${
        res.rules.files
          .map((f) => `${f.relativePath} [${f.source} ${f.kind}]`)
          .join(', ') || 'none'
      }`,
    );
    console.log(`Session ID: ${res.session.id} (harness=${res.session.harnessId})`);

    if (res.actionPlan) {
      console.log(`Verdict: ${res.actionPlan.verdict} | Risk: ${res.actionPlan.risk}`);
      console.log(`Summary: ${res.actionPlan.summary}`);
      console.log(`\nLocal Draft Comments (${res.drafts.length}):`);
      for (const d of res.drafts) {
        console.log(
          `  - [${d.severity}${formatDraftConfidence(d.confidence)}] ${d.file}:${d.line} (${d.side}): ${d.body}`,
        );
      }
    } else {
      console.log('Verdict: (no structured action plan parsed)');
    }

    if (res.warnings.length > 0) {
      console.log(`\nWarnings: ${res.warnings.join('; ')}`);
    }

    if (htmlFlag.enabled) {
      const html = renderHtmlReviewReport({
        targetKind: 'local',
        title: `${res.target.repoName} (${res.target.branch})`,
        subtitle: res.target.diffMode,
        baseRef: res.target.baseRef,
        headRef: res.target.branch,
        headSha: res.target.snapshotId,
        additions: res.target.additions,
        deletions: res.target.deletions,
        changedFiles: res.target.changedFiles,
        verdict: res.actionPlan?.verdict ?? null,
        risk: res.actionPlan?.risk ?? null,
        summary: res.actionPlan?.summary ?? null,
        walkthroughMarkdown: res.session.walkthroughMarkdown,
        drafts: res.drafts,
        diffFiles: inspected.diff.files,
        contextSources: res.session.contextSources as ReviewContextSource[] | undefined,
        harnessId: res.session.harnessId,
      });
      const filename = buildHtmlReportFilename({
        targetKind: 'local',
        repoName: res.target.repoName,
        branch: res.target.branch,
        headSha: res.target.snapshotId,
      });
      const savedPath = await writeHtmlReportFile(html, filename, htmlFlag.path);
      console.log(`\nHTML Report: ${savedPath}`);
      maybeOpenHtmlReport(savedPath, shouldOpen);
    }

    console.log('\n--- Walkthrough ---\n');
    console.log(res.session.walkthroughMarkdown);
    return 0;
  } finally {
    store.close();
  }
}

async function runServe(
  args: string[],
  opts: { initialLocalPaths?: string[]; openUrlSuffix?: string } = {},
): Promise<number> {
  const portRaw = getFlagValue(args, '--port');
  const port = portRaw ? Number(portRaw) : 4317;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid --port value: ${portRaw}`);
    return 1;
  }
  const noOpen = args.includes('--no-open');
  const demoMode = args.includes('--demo');

  let server: ReviewHubServer;
  let cleanupResources: () => Promise<void>;

  if (demoMode) {
    const demo = await createDemoRuntime();
    server = new ReviewHubServer({
      forge: demo.forge,
      store: demo.store,
      worktrees: demo.worktrees,
      harnesses: demo.harnesses,
      config: demo.config,
      configHomeDir: demo.homeDir,
      userHomeDir: demo.homeDir,
      port,
      demoMode: true,
    });
    cleanupResources = demo.cleanup;
  } else {
    const config = await loadConfig();
    const forge = new GitHubForgeProvider();
    const store = new ReviewHubStore();
    const worktrees = new WorktreeManager({
      getAuthToken: () => forge.getToken().catch(() => null),
    });
    let initialLocalPaths = opts.initialLocalPaths;
    if (!initialLocalPaths) {
      const localGit = new LocalGitSource({
        excludeDirPrefixes: [worktrees.worktreesDir],
      });
      try {
        const cwdRoot = await localGit.resolveGitRepoRoot(process.cwd());
        initialLocalPaths = [cwdRoot];
      } catch {
        initialLocalPaths = [];
      }
    }
    const harnesses = createDefaultHarnessRegistry(config);
    server = new ReviewHubServer({
      forge,
      store,
      worktrees,
      harnesses,
      config,
      port,
      initialLocalPaths,
    });
    cleanupResources = async () => {
      store.close();
    };
  }

  let info: { port: number; url: string; token: string };
  try {
    info = await server.start();
  } catch (err) {
    try {
      await cleanupResources();
    } catch (cleanupErr) {
      console.error(
        `Error cleaning up after failed server start: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`,
      );
    }
    throw err;
  }
  const launchUrl = `${info.url}${opts.openUrlSuffix ?? ''}`;
  console.log(`Review Hub Cockpit running at ${launchUrl}`);
  if (demoMode) {
    console.log('Demo Mode (zero GitHub writes, simulated AI streams, temp SQLite).');
  } else {
    console.log('Localhost-only (127.0.0.1) with per-session Bearer auth.');
  }

  const openCmd = getBrowserOpenCommand(process.platform);
  if (!noOpen && openCmd) {
    execFile(openCmd, [launchUrl], () => undefined);
  }

  await new Promise<void>((resolve) => {
    let shuttingDown = false;
    const onSignal = (): void => {
      void shutdown();
    };
    const shutdown = async (): Promise<void> => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      try {
        await server.close();
      } catch (err) {
        console.error(
          `Error closing server: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        await cleanupResources();
      } catch (err) {
        console.error(
          `Error cleaning up resources: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      resolve();
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
  });

  return 0;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);

  if (cmd === '--help' || cmd === '-h') {
    printUsage();
    process.exitCode = 0;
    return;
  }

  if (cmd === '--version' || cmd === '-v') {
    console.log(`review-hub v${getPackageVersion()}`);
    process.exitCode = 0;
    return;
  }

  if (!cmd || cmd === 'serve' || cmd.startsWith('-')) {
    const serveArgs = cmd === 'serve' ? rest : argv;
    process.exitCode = await runServe(serveArgs);
    return;
  }

  switch (cmd) {
    case 'local':
      process.exitCode = await runLocal(rest);
      return;
    case 'doctor':
      process.exitCode = await runDoctor();
      return;
    case 'inbox':
      process.exitCode = await runInbox(rest);
      return;
    case 'pr':
      process.exitCode = await runPrReview(rest);
      return;
    case 'verify':
      process.exitCode = await runVerifyFixes(rest);
      return;
    case 'skill':
      process.exitCode = await runSkill(rest);
      return;
    case 'stats':
      process.exitCode = await runStats();
      return;
    default:
      console.error(`Unknown command: ${cmd}`);
      printUsage();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
