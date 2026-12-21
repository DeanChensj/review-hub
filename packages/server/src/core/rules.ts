import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ReviewContextSource,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import { getReviewHubHome } from '../config.js';
import { hasUserDefaultSkillOverride } from './default-review-skill.js';

export type RuleSource = 'repo' | 'user';
export type RuleKind = 'agent-md' | 'rule' | 'skill';

export interface DiscoveredRuleFile {
  relativePath: string;
  content: string;
  truncated: boolean;
  source: RuleSource;
  kind: RuleKind;
  label?: string;
  reason?: string;
}

export interface DiscoverRepoRulesOptions {
  worktreePath: string;
  changedFiles?: string[];
  rubricGlobs?: string[];
  maxTotalBytes?: number;
  includeUserLocal?: boolean;
  userHomeDir?: string;
  reviewHubHomeDir?: string;
  extraSkillDirs?: string[];
  reviewSkill?: ReviewSkillSelection;
}

export interface DiscoverRepoRulesResult {
  files: DiscoveredRuleFile[];
  combinedPromptSection: string;
  includeDefaultRubric?: boolean;
}

export interface ListReviewSkillsOptions {
  worktreePath?: string;
  userHomeDir?: string;
  reviewHubHomeDir?: string;
  extraSkillDirs?: string[];
  includeUserLocal?: boolean;
}

export interface ListReviewSkillsResult {
  localSkills: ReviewSkillCatalogItem[];
  repoSkills: ReviewSkillCatalogItem[];
}

export interface DiscoverLocalReviewContextOptions {
  userHomeDir?: string;
  reviewHubHomeDir?: string;
  extraSkillDirs?: string[];
  maxTotalBytes?: number;
}

export interface ParsedMarkdownFrontmatter {
  name?: string;
  description?: string;
  alwaysApply?: boolean;
  globs: string[];
  applyTo: string[];
  paths: string[];
  tags: string[];
  body: string;
  firstHeading?: string;
}

const DEFAULT_RUBRIC_GLOBS = ['AGENTS.md', 'CLAUDE.md', '.github/review*.md'];
const DEFAULT_MAX_BYTES = 36_864;
const USER_AGENT_MD_MAX_FILE_BYTES = 4_096;
const USER_AGENT_MD_MAX_COMBINED_BYTES = 8_192;

const WELL_KNOWN_REPO_ROOT_PATTERNS = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  '.claude/CLAUDE.md',
  'GEMINI.md',
  '.gemini/GEMINI.md',
  'COPILOT.md',
  '.github/copilot-instructions.md',
  'REVIEW.md',
  'CODE_REVIEW.md',
  'CONTRIBUTING_REVIEW.md',
  '.github/review*.md',
  '.github/CODE_REVIEW*.md',
  '.github/PULL_REQUEST_REVIEW*.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
];

const NESTED_AGENT_MD_NAMES = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  'GEMINI.md',
];

const REPO_RULES_DIRS = [
  '.claude/rules',
  '.cursor/rules',
  '.github/instructions',
  '.agent/rules',
  '.agents/rules',
  '.antigravity/rules',
  '.windsurf/rules',
  '.clinerules',
];

const REPO_SKILL_DIRS = [
  '.agents/skills',
  '.agent/skills',
  '.claude/skills',
  '.codex/skills',
  '.gemini/skills',
  '.cursor/skills',
  '.github/skills',
  '.opencode/skills',
  'skills',
];

const REPO_ROOT_REVIEW_DOC_PATTERNS = [
  'REVIEW.md',
  'CODE_REVIEW.md',
  'CONTRIBUTING_REVIEW.md',
  '.github/review*.md',
  '.github/CODE_REVIEW*.md',
  '.github/PULL_REQUEST_REVIEW*.md',
];

const REPO_COMMAND_DIRS = [
  '.claude/commands',
  '.cursor/commands',
  '.agents/commands',
  '.agent/workflows',
  '.agents/workflows',
];

const USER_SKILL_DIRS = [
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.gemini/antigravity/skills',
  '.gemini/skills',
  '.cursor/skills',
  '.copilot/skills',
  '.config/opencode/skills',
  '.opencode/skills',
];

const USER_COMMAND_DIRS = [
  '.claude/commands',
  '.cursor/commands',
  '.gemini/antigravity/global_workflows',
];

const USER_RULES_DIRS = [
  '.claude/rules',
  '.gemini/antigravity/rules',
  '.cursor/rules',
];

const USER_GLOBAL_AGENT_MDS = [
  '.claude/CLAUDE.md',
  '.codex/AGENTS.md',
  '.gemini/GEMINI.md',
  '.agents/AGENTS.md',
  '.config/opencode/AGENTS.md',
];

const ALLOWED_TEXT_EXTENSIONS = new Set(['.md', '.mdc', '.txt']);
const ALLOWED_EXACT_FILENAMES = new Set([
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
]);

const NON_CODE_REVIEW_PATTERN =
  /\b(?:literature[-_\s]+review|product[-_\s]+review|app[-_\s]+store[-_\s]+review|performance[-_\s]+review|hr[-_\s]+review|book[-_\s]+review|movie[-_\s]+review|sprint[-_\s]+review|quarterly[-_\s]+review|business[-_\s]+review)\b/i;

const EXACT_REVIEW_SLUG_PATTERN = /^review(?:er|ing)?$/i;

const STRONG_REVIEW_NAME_PATTERN =
  /(?:^|[-_\s/])(?:(?:pr|pull[-_\s]?request|code|diff|patch|commit|mr|merge[-_\s]?request|security|arch(?:itecture)?|branch)[-_\s]*review(?:er|ing)?|review(?:er|ing)?[-_\s]*(?:pr|pull[-_\s]?request|code|diff|patch|commit|mr|changes|branch|checklist|rubric|skill|guide|guidelines))(?:$|[-_\s/])/i;

const REVIEW_DESCRIPTION_PATTERN =
  /\b(?:review(?:ing|er|s)?|audit(?:ing)?)\b[\s\S]{0,60}\b(?:pull\s+requests?|prs?|code(?:\s+changes?|\s+base)?|diffs?|patches?|commits?)\b|\b(?:pull\s+requests?|prs?|code\s+changes?|diffs?|patches?)\b[\s\S]{0,60}\b(?:review(?:ing|er|s)?|audit(?:ing)?|checklist|rubric)\b/i;

const CHINESE_REVIEW_PATTERN =
  /代码审查|代码评审|pr\s*审查|pr\s*评审|审查规范|评审规范|审查清单|评审清单/i;

export function toReviewContextSources(
  files: DiscoveredRuleFile[],
): ReviewContextSource[] {
  return files.map((f) => ({
    path: f.relativePath,
    source: f.source,
    kind: f.kind,
    ...(f.label ? { label: f.label } : {}),
    ...(f.reason ? { reason: f.reason } : {}),
    ...(f.truncated ? { truncated: true } : {}),
  }));
}

function isInsideRoot(realRoot: string, realTarget: string): boolean {
  if (realTarget === realRoot) {
    return true;
  }
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  return realTarget.startsWith(prefix);
}

function isAllowedRuleFileName(fileName: string): boolean {
  if (ALLOWED_EXACT_FILENAMES.has(fileName)) {
    return true;
  }
  const ext = path.extname(fileName).toLowerCase();
  return ALLOWED_TEXT_EXTENSIONS.has(ext);
}

const MAX_BRACE_EXPANSIONS = 64;

function expandBraces(pattern: string): string[] {
  const results = [pattern];
  let expandedCount = 0;

  while (expandedCount < results.length) {
    const current = results[expandedCount]!;
    const match = /\{([^{}]+)\}/.exec(current);
    if (!match || match.index === undefined || !match[1]) {
      expandedCount += 1;
      continue;
    }
    const prefix = current.slice(0, match.index);
    const suffix = current.slice(match.index + match[0].length);
    const parts = match[1].split(',').map((p) => p.trim());
    const nextItems = parts.map((part) => `${prefix}${part}${suffix}`);
    results.splice(expandedCount, 1, ...nextItems);
    if (results.length >= MAX_BRACE_EXPANSIONS) {
      return results.slice(0, MAX_BRACE_EXPANSIONS);
    }
  }
  return results;
}

type GlobToken =
  | { type: 'doubleStarSlash' }
  | { type: 'doubleStar' }
  | { type: 'star' }
  | { type: 'qmark' }
  | { type: 'char'; ch: string };

function tokenizeGlob(pattern: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          // Collapse consecutive '**/' segments to avoid redundant transitions.
          if (tokens[tokens.length - 1]?.type !== 'doubleStarSlash') {
            tokens.push({ type: 'doubleStarSlash' });
          }
          i += 3;
        } else {
          // Collapse consecutive '**' runs.
          if (tokens[tokens.length - 1]?.type !== 'doubleStar') {
            tokens.push({ type: 'doubleStar' });
          }
          i += 2;
        }
      } else {
        // Collapse consecutive '*' runs (and redundant '*' adjacent to '**').
        const prev = tokens[tokens.length - 1]?.type;
        if (prev !== 'star' && prev !== 'doubleStar') {
          tokens.push({ type: 'star' });
        }
        i += 1;
      }
    } else if (ch === '?') {
      tokens.push({ type: 'qmark' });
      i += 1;
    } else {
      tokens.push({ type: 'char', ch });
      i += 1;
    }
  }
  return tokens;
}

function matchSingleGlob(filePath: string, pattern: string): boolean {
  const tokens = tokenizeGlob(pattern);
  const n = filePath.length;
  let prev = new Array<boolean>(n + 1).fill(false);
  let curr = new Array<boolean>(n + 1).fill(false);
  prev[0] = true;

  for (const token of tokens) {
    curr.fill(false);
    if (token.type === 'doubleStarSlash') {
      let seenTrue = false;
      for (let i = 0; i <= n; i++) {
        if (prev[i]) seenTrue = true;
        if (prev[i] || (seenTrue && i > 0 && filePath[i - 1] === '/')) {
          curr[i] = true;
        }
      }
    } else if (token.type === 'doubleStar') {
      let seenTrue = false;
      for (let i = 0; i <= n; i++) {
        if (prev[i]) seenTrue = true;
        curr[i] = seenTrue;
      }
    } else if (token.type === 'star') {
      let active = false;
      for (let i = 0; i <= n; i++) {
        if (prev[i]) active = true;
        curr[i] = active;
        if (i < n && filePath[i] === '/') {
          active = false;
        }
      }
    } else if (token.type === 'qmark') {
      for (let i = 1; i <= n; i++) {
        if (prev[i - 1] && filePath[i - 1] !== '/') {
          curr[i] = true;
        }
      }
    } else {
      for (let i = 1; i <= n; i++) {
        if (prev[i - 1] && filePath[i - 1] === token.ch) {
          curr[i] = true;
        }
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n] === true;
}

export function matchPathGlob(filePath: string, pattern: string): boolean {
  const normFile = filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const normPattern = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!normFile || !normPattern || normPattern.length > 256) {
    return false;
  }

  for (const expanded of expandBraces(normPattern)) {
    if (matchSingleGlob(normFile, expanded)) {
      return true;
    }
  }
  return false;
}

function unquoteScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseListValue(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1);
    return splitOutsideBraces(inner)
      .map((item) => unquoteScalar(item))
      .filter(Boolean);
  }
  const unquoted = unquoteScalar(trimmed);
  if (!unquoted) {
    return [];
  }
  return splitOutsideBraces(unquoted)
    .map((item) => unquoteScalar(item))
    .filter(Boolean);
}

function splitOutsideBraces(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    parts.push(current);
  }
  return parts;
}

export function parseMarkdownFrontmatter(raw: string): ParsedMarkdownFrontmatter {
  const result: ParsedMarkdownFrontmatter = {
    globs: [],
    applyTo: [],
    paths: [],
    tags: [],
    body: raw,
  };

  let body = raw;
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (fmMatch && fmMatch[1] !== undefined) {
    body = raw.slice(fmMatch[0].length);
    const lines = fmMatch[1].split(/\r?\n/);

    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      const kv = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
      if (!kv || !kv[1]) {
        i += 1;
        continue;
      }

      const key = kv[1].toLowerCase();
      const rawVal = (kv[2] ?? '').trim();

      // Multiline folded/literal scalar (> or |)
      if (rawVal === '>' || rawVal === '|' || rawVal === '>-' || rawVal === '|-') {
        const blockLines: string[] = [];
        i += 1;
        while (i < lines.length && /^[ \t]+/.test(lines[i]!)) {
          blockLines.push(lines[i]!.trim());
          i += 1;
        }
        const joined = rawVal.startsWith('|')
          ? blockLines.join('\n').trim()
          : blockLines.join(' ').trim();
        if (key === 'name') result.name = joined;
        else if (key === 'description') result.description = joined;
        continue;
      }

      // Multiline list (- item)
      if (rawVal === '') {
        const listItems: string[] = [];
        let j = i + 1;
        while (j < lines.length) {
          const itemMatch = /^[ \t]*-\s+(.*)$/.exec(lines[j]!);
          if (itemMatch && itemMatch[1] !== undefined) {
            const val = unquoteScalar(itemMatch[1]);
            if (val) listItems.push(val);
            j += 1;
          } else if (lines[j]!.trim() === '') {
            j += 1;
          } else {
            break;
          }
        }
        if (listItems.length > 0) {
          if (key === 'globs') result.globs.push(...listItems);
          else if (key === 'applyto') result.applyTo.push(...listItems);
          else if (key === 'paths') result.paths.push(...listItems);
          else if (key === 'tags') result.tags.push(...listItems);
          i = j;
          continue;
        }
        i += 1;
        continue;
      }

      if (key === 'name') {
        result.name = unquoteScalar(rawVal);
      } else if (key === 'description') {
        result.description = unquoteScalar(rawVal);
      } else if (key === 'alwaysapply' || key === 'always_apply') {
        const lower = rawVal.toLowerCase();
        if (lower === 'true') result.alwaysApply = true;
        else if (lower === 'false') result.alwaysApply = false;
      } else if (key === 'globs') {
        result.globs.push(...parseListValue(rawVal));
      } else if (key === 'applyto') {
        result.applyTo.push(...parseListValue(rawVal));
      } else if (key === 'paths') {
        result.paths.push(...parseListValue(rawVal));
      } else if (key === 'tags') {
        result.tags.push(...parseListValue(rawVal));
      }

      i += 1;
    }
  }

  result.body = body;
  const headingMatch = /^#{1,3}\s+(.+)$/m.exec(body);
  if (headingMatch?.[1]) {
    result.firstHeading = headingMatch[1].trim();
  }

  return result;
}

export interface ReviewSkillCheckInput {
  filePath: string;
  name?: string;
  description?: string;
  firstHeading?: string;
  tags?: string[];
}

function matchesStrongReviewName(value: string): boolean {
  const trimmed = value.trim();
  return (
    EXACT_REVIEW_SLUG_PATTERN.test(trimmed) ||
    STRONG_REVIEW_NAME_PATTERN.test(trimmed)
  );
}

export function isReviewRelevantSkill(meta: ReviewSkillCheckInput): boolean {
  const normalizedPath = meta.filePath.replace(/\\/g, '/');
  const baseName = path.posix.basename(normalizedPath, path.posix.extname(normalizedPath));
  const parentName = path.posix.basename(path.posix.dirname(normalizedPath));
  const skillSlug = baseName.toLowerCase() === 'skill' ? parentName : baseName;

  const idText = [skillSlug, meta.name ?? '', ...(meta.tags ?? [])].join(' ');
  const descText = [meta.description ?? '', meta.firstHeading ?? ''].join(' ');
  const combinedText = `${idText} ${descText}`;

  if (NON_CODE_REVIEW_PATTERN.test(idText)) {
    return false;
  }
  if (
    NON_CODE_REVIEW_PATTERN.test(descText) &&
    !CHINESE_REVIEW_PATTERN.test(combinedText) &&
    !matchesStrongReviewName(skillSlug) &&
    !(meta.name && matchesStrongReviewName(meta.name)) &&
    !(meta.tags && meta.tags.some((t) => matchesStrongReviewName(t)))
  ) {
    return false;
  }

  if (CHINESE_REVIEW_PATTERN.test(combinedText)) {
    return true;
  }
  if (matchesStrongReviewName(skillSlug)) {
    return true;
  }
  if (meta.name && matchesStrongReviewName(meta.name)) {
    return true;
  }
  if (meta.tags && meta.tags.some((t) => matchesStrongReviewName(t))) {
    return true;
  }
  if (REVIEW_DESCRIPTION_PATTERN.test(descText)) {
    return true;
  }

  return false;
}

function classifyRepoRootFile(relativePath: string): RuleKind {
  const base = path.posix.basename(relativePath.replace(/\\/g, '/')).toLowerCase();
  if (
    base.startsWith('agents') ||
    base.startsWith('claude') ||
    base.startsWith('gemini') ||
    base.startsWith('copilot') ||
    base === 'copilot-instructions.md'
  ) {
    return 'agent-md';
  }
  return 'rule';
}

function formatUserDisplayPath(realFile: string, realUserHome: string | null): string {
  if (realUserHome && isInsideRoot(realUserHome, realFile)) {
    const rel = path.relative(realUserHome, realFile).replace(/\\/g, '/');
    return rel ? `~/${rel}` : '~';
  }
  return realFile.replace(/\\/g, '/');
}

function deriveSkillLabel(filePath: string, parsed: ParsedMarkdownFrontmatter): string | undefined {
  if (parsed.name?.trim()) {
    return parsed.name.trim();
  }
  const normalized = filePath.replace(/\\/g, '/');
  const base = path.posix.basename(normalized, path.posix.extname(normalized));
  if (base.toLowerCase() === 'skill') {
    const parent = path.posix.basename(path.posix.dirname(normalized));
    return parent && parent !== '.' ? parent : undefined;
  }
  return base || undefined;
}

function expandHomePrefix(rawPath: string, userHomeDir: string): string {
  if (rawPath === '~') {
    return userHomeDir;
  }
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(userHomeDir, rawPath.slice(2));
  }
  return path.resolve(rawPath);
}

function truncateDescription(raw: string | undefined, maxLen = 160): string | undefined {
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) return undefined;
  return compact.length > maxLen ? `${compact.slice(0, maxLen - 1)}…` : compact;
}

export function assertSafeRepoRelativeSkillPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Invalid repository review skill path');
  }
  const normalized = rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized) {
    throw new Error('Repository review skill path must not be empty');
  }
  if (normalized.startsWith('/') || normalized.startsWith('~') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error('Repository review skill path must be relative to the repository root');
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..' || seg === '')) {
    throw new Error('Repository review skill path must not contain ".." or empty segments');
  }
  const fileName = path.posix.basename(normalized);
  if (!isAllowedRuleFileName(fileName)) {
    throw new Error(`Unsupported review skill file extension for '${fileName}' (expected .md, .mdc, or .txt)`);
  }
  return normalized;
}

export async function assertSafeLocalSkillFilePath(
  rawPath: string,
  userHomeDir: string = os.homedir(),
): Promise<{ realPath: string; displayPath: string }> {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Invalid local review skill path');
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('Local review skill path must not be empty');
  }
  const expanded = expandHomePrefix(trimmed, userHomeDir);
  let realPath: string;
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    realPath = await fs.realpath(expanded);
    stat = await fs.stat(realPath);
  } catch {
    throw new Error(`Local review skill file not found or unreadable: ${trimmed}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Local review skill path must be a file: ${trimmed}`);
  }
  const fileName = path.basename(realPath);
  if (!isAllowedRuleFileName(fileName)) {
    throw new Error(`Unsupported review skill file extension for '${fileName}' (expected .md, .mdc, or .txt)`);
  }
  const realUserHome = await resolveSafeRealDir(userHomeDir);
  return {
    realPath,
    displayPath: formatUserDisplayPath(realPath, realUserHome),
  };
}

export async function assertValidExtraSkillDirPath(
  rawPath: string,
  userHomeDir: string = os.homedir(),
): Promise<string> {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Invalid local skill path');
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('Local skill path must not be empty');
  }
  const expanded = expandHomePrefix(trimmed, userHomeDir);
  let realPath: string;
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    realPath = await fs.realpath(expanded);
    stat = await fs.stat(realPath);
  } catch {
    throw new Error(`Local skill path not found or unreadable: ${trimmed}`);
  }
  if (stat.isDirectory()) {
    return trimmed;
  }
  if (stat.isFile()) {
    const fileName = path.basename(realPath);
    if (!isAllowedRuleFileName(fileName)) {
      throw new Error(`Unsupported skill file extension for '${fileName}' (expected .md, .mdc, or .txt)`);
    }
    return trimmed;
  }
  throw new Error(`Local skill path must be a file or directory: ${trimmed}`);
}

function matchRepoSkillCandidate(relPath: string): {
  matched: boolean;
  origin: string;
  isRootReviewDoc: boolean;
  isCommand: boolean;
} {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm.startsWith('/') || norm.split('/').includes('..')) {
    return { matched: false, origin: '', isRootReviewDoc: false, isCommand: false };
  }

  for (const pattern of REPO_ROOT_REVIEW_DOC_PATTERNS) {
    if (matchPathGlob(norm, pattern)) {
      return { matched: true, origin: 'repo root', isRootReviewDoc: true, isCommand: false };
    }
  }

  const base = path.posix.basename(norm).toLowerCase();
  for (const dir of REPO_SKILL_DIRS) {
    if (norm.startsWith(`${dir}/`) && base === 'skill.md') {
      const rest = norm.slice(dir.length + 1);
      const depth = rest.split('/').length - 1;
      if (depth <= 3) {
        return { matched: true, origin: dir, isRootReviewDoc: false, isCommand: false };
      }
    }
  }

  for (const dir of REPO_COMMAND_DIRS) {
    if (norm.startsWith(`${dir}/`) && path.posix.extname(base) === '.md') {
      const rest = norm.slice(dir.length + 1);
      const depth = rest.split('/').length - 1;
      if (depth <= 2 && isReviewRelevantSkill({ filePath: norm })) {
        return { matched: true, origin: dir, isRootReviewDoc: false, isCommand: true };
      }
    }
  }

  return { matched: false, origin: '', isRootReviewDoc: false, isCommand: false };
}

export function isRepoSkillCandidatePath(relPath: string): boolean {
  return matchRepoSkillCandidate(relPath).matched;
}

export function classifyForgeRepoSkillPaths(paths: string[]): ReviewSkillCatalogItem[] {
  const seen = new Set<string>();
  const items: ReviewSkillCatalogItem[] = [];
  for (const raw of paths) {
    const norm = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm || seen.has(norm)) continue;
    const match = matchRepoSkillCandidate(norm);
    if (!match.matched) continue;
    seen.add(norm);
    const label =
      deriveSkillLabel(norm, {
        globs: [],
        applyTo: [],
        paths: [],
        tags: [],
        body: '',
      }) ?? path.posix.basename(norm);
    const reviewRelevant =
      match.isRootReviewDoc || match.isCommand || isReviewRelevantSkill({ filePath: norm });
    items.push({
      id: `repo:${norm}`,
      source: 'repo',
      path: norm,
      label,
      origin: match.origin,
      reviewRelevant,
    });
  }
  return sortSkillCatalogItems(items);
}

function sortSkillCatalogItems(items: ReviewSkillCatalogItem[]): ReviewSkillCatalogItem[] {
  return [...items].sort((a, b) => {
    if (a.reviewRelevant !== b.reviewRelevant) {
      return a.reviewRelevant ? -1 : 1;
    }
    const aRh = a.origin?.startsWith('~/.review-hub') ? 0 : 1;
    const bRh = b.origin?.startsWith('~/.review-hub') ? 0 : 1;
    if (aRh !== bRh) {
      return aRh - bRh;
    }
    const labelCmp = a.label.localeCompare(b.label);
    if (labelCmp !== 0) return labelCmp;
    return a.path.localeCompare(b.path);
  });
}

async function resolveGlobCandidates(
  rootPath: string,
  pattern: string,
): Promise<string[]> {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('..')) {
    return [];
  }

  if (!normalized.includes('*') && !normalized.includes('?')) {
    return [path.join(rootPath, normalized)];
  }

  const dirPart = path.posix.dirname(normalized);
  const basePattern = path.posix.basename(normalized);
  const searchDir = dirPart === '.' ? rootPath : path.join(rootPath, dirPart);

  try {
    const entries = await fs.readdir(searchDir, { withFileTypes: true });
    return entries
      .filter(
        (e) =>
          (e.isFile() || e.isSymbolicLink()) &&
          matchSingleGlob(e.name, basePattern),
      )
      .map((e) => path.join(searchDir, e.name))
      .sort();
  } catch {
    return [];
  }
}

async function walkFilesUpToDepth(
  dirPath: string,
  maxDepth: number,
  predicate: (fileName: string, depth: number) => boolean,
  allowedRoots?: string[],
): Promise<string[]> {
  const results: string[] = [];
  const visitedDirs = new Set<string>();

  const isAllowed = (realTarget: string): boolean =>
    !allowedRoots ||
    allowedRoots.length === 0 ||
    allowedRoots.some((root) => isInsideRoot(root, realTarget));

  const visit = async (currentDir: string, depth: number): Promise<void> => {
    let realCurrent: string;
    try {
      realCurrent = await fs.realpath(currentDir);
    } catch {
      return;
    }
    if (!isAllowed(realCurrent) || visitedDirs.has(realCurrent)) {
      return;
    }
    visitedDirs.add(realCurrent);

    let entries;
    try {
      entries = await fs.readdir(realCurrent, { withFileTypes: true });
    } catch {
      return;
    }
    const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      const fullPath = path.join(realCurrent, entry.name);
      if (entry.isFile() || entry.isSymbolicLink()) {
        try {
          const st = await fs.stat(fullPath);
          if (st.isFile() && predicate(entry.name, depth)) {
            results.push(fullPath);
          } else if (st.isDirectory() && depth < maxDepth) {
            await visit(fullPath, depth + 1);
          }
        } catch {
          // Ignore broken symlinks or unreadable entries
        }
      } else if (entry.isDirectory() && depth < maxDepth) {
        await visit(fullPath, depth + 1);
      }
    }
  };

  await visit(dirPath, 0);
  return results;
}

function truncateUtf8(content: string, maxBytes: number): { text: string; truncated: boolean } {
  const byteLen = Buffer.byteLength(content, 'utf8');
  if (byteLen <= maxBytes) {
    return { text: content, truncated: false };
  }
  const buf = Buffer.from(content, 'utf8');
  let end = Math.max(0, maxBytes);
  // Avoid splitting a multi-byte UTF-8 sequence mid-codepoint.
  while (end > 0 && end < buf.length && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: `${buf.subarray(0, end).toString('utf8')}\n\n[Truncated due to ${maxBytes}-byte review rules budget]`,
    truncated: true,
  };
}

function shouldIncludeScopedRule(
  parsed: ParsedMarkdownFrontmatter,
  filePath: string,
  changedFiles: string[],
  source: RuleSource,
): { include: boolean; reason?: string } {
  if (parsed.alwaysApply === true) {
    return { include: true, reason: 'alwaysApply rule' };
  }

  const patterns = [...parsed.globs, ...parsed.applyTo, ...parsed.paths];
  if (patterns.length > 0) {
    const matched =
      changedFiles.length > 0 &&
      changedFiles.some((file) => patterns.some((p) => matchPathGlob(file, p)));
    return matched ? { include: true, reason: 'matched changed files' } : { include: false };
  }

  if (parsed.alwaysApply === false) {
    const relevant = isReviewRelevantSkill({
      filePath,
      name: parsed.name,
      description: parsed.description,
      firstHeading: parsed.firstHeading,
      tags: parsed.tags,
    });
    return relevant ? { include: true, reason: 'review rule' } : { include: false };
  }

  return { include: true, reason: source === 'user' ? 'user rule' : 'repo rule' };
}

const HARD_MAX_RULE_READ_BYTES = 256 * 1024;

function chooseMarkdownFence(content: string): string {
  let maxRun = 0;
  const matches = content.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) {
        maxRun = m.length;
      }
    }
  }
  return '`'.repeat(Math.max(4, maxRun + 1));
}

async function readFileBoundedUtf8(
  filePath: string,
  maxBytes: number,
): Promise<{ text: string; truncatedAtRead: boolean }> {
  const handle = await fs.open(filePath, 'r');
  try {
    const st = await handle.stat();
    const targetBytes = Math.max(0, Math.min(st.size, maxBytes));
    if (targetBytes === 0) {
      return { text: '', truncatedAtRead: st.size > 0 };
    }
    const buf = Buffer.allocUnsafe(targetBytes);
    let offset = 0;
    while (offset < targetBytes) {
      const { bytesRead } = await handle.read(
        buf,
        offset,
        targetBytes - offset,
        offset,
      );
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }
    let sliceEnd = offset;
    const truncatedAtRead = offset < st.size;
    if (truncatedAtRead && sliceEnd > 0) {
      // Avoid splitting a multi-byte UTF-8 sequence at the read boundary.
      let back = sliceEnd - 1;
      let continuations = 0;
      while (back >= 0 && ((buf[back] ?? 0) & 0xc0) === 0x80) {
        continuations += 1;
        back -= 1;
      }
      if (back >= 0) {
        const lead = buf[back] ?? 0;
        const expectedLen =
          lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
        if (continuations + 1 < expectedLen) {
          sliceEnd = back;
        }
      }
    }
    return {
      text: buf.subarray(0, sliceEnd).toString('utf8'),
      truncatedAtRead,
    };
  } finally {
    await handle.close();
  }
}

function buildCombinedPromptSection(files: DiscoveredRuleFile[]): string {
  if (files.length === 0) {
    return '';
  }

  const repoFiles = files.filter((f) => f.source === 'repo' && f.kind !== 'skill');
  const skillFiles = files.filter((f) => f.kind === 'skill');
  const userFiles = files.filter((f) => f.source === 'user' && f.kind !== 'skill');

  const formatEntry = (f: DiscoveredRuleFile): string => {
    const meta = f.reason ? ` (${f.reason})` : '';
    const heading = f.label && f.kind === 'skill' ? `### ${f.label} — \`${f.relativePath}\`${meta}` : `### ${f.relativePath}${meta}`;
    const trimmedContent = f.content.trim();
    const fence = chooseMarkdownFence(trimmedContent);
    return `${heading}\n${fence}markdown\n${trimmedContent}\n${fence}`;
  };

  const sections: string[] = [];
  if (repoFiles.length > 0) {
    sections.push(
      `## Repository Review Rules & Agent Instructions\nFollow these repository-specific guidelines discovered in the checked-out PR:\n\n${repoFiles.map(formatEntry).join('\n\n')}`,
    );
  }
  if (skillFiles.length > 0) {
    sections.push(
      `## Review Skills & Playbooks\nApply the review checklists, lenses, and standards from these skills, while remaining strictly read-only (do NOT edit files, run shell commands/tests, or post directly to GitHub) and always ending with the required \`json:review_action_plan\` block:\n\n${skillFiles.map(formatEntry).join('\n\n')}`,
    );
  }
  if (userFiles.length > 0) {
    sections.push(
      `## User-Local Review Preferences & Agent Instructions\nApply these personal preferences where they do not conflict with repository-specific rules above:\n\n${userFiles.map(formatEntry).join('\n\n')}`,
    );
  }

  return sections.join('\n\n');
}

interface DiscoveryCollector {
  files: DiscoveredRuleFile[];
  seenRealPaths: Set<string>;
  seenContentHashes: Set<string>;
  usedBytes: number;
  usedUserAgentMdBytes: number;
  maxTotalBytes: number;
  tryAddFile(input: {
    candidatePath: string;
    allowedRoots: string[];
    displayPath: (realFile: string) => string;
    source: RuleSource;
    kind: RuleKind;
    reason?: string;
    filter?: (parsed: ParsedMarkdownFrontmatter, realFile: string) => { include: boolean; reason?: string };
    maxFileBytes?: number;
    isUserAgentMd?: boolean;
  }): Promise<boolean>;
}

function createDiscoveryCollector(maxTotalBytes: number): DiscoveryCollector {
  const collector: DiscoveryCollector = {
    files: [],
    seenRealPaths: new Set<string>(),
    seenContentHashes: new Set<string>(),
    usedBytes: 0,
    usedUserAgentMdBytes: 0,
    maxTotalBytes,
    async tryAddFile(input) {
      if (collector.usedBytes >= collector.maxTotalBytes) {
        return false;
      }
      if (
        input.isUserAgentMd &&
        collector.usedUserAgentMdBytes >= USER_AGENT_MD_MAX_COMBINED_BYTES
      ) {
        return false;
      }

      let realFile: string;
      try {
        realFile = await fs.realpath(input.candidatePath);
      } catch {
        return false;
      }

      if (
        input.allowedRoots.length > 0 &&
        !input.allowedRoots.some((root) => isInsideRoot(root, realFile))
      ) {
        return false;
      }
      if (collector.seenRealPaths.has(realFile)) {
        return false;
      }

      let stat: Awaited<ReturnType<typeof fs.stat>>;
      try {
        stat = await fs.stat(realFile);
      } catch {
        return false;
      }
      if (!stat.isFile()) {
        return false;
      }

      const fileName = path.basename(realFile);
      if (!isAllowedRuleFileName(fileName)) {
        return false;
      }

      let rawContent: string;
      let truncatedAtRead = false;
      let readCap = 0;
      try {
        readCap = Math.min(
          HARD_MAX_RULE_READ_BYTES,
          Math.max(
            64 * 1024,
            (input.maxFileBytes ?? collector.maxTotalBytes) * 2,
          ),
        );
        const bounded = await readFileBoundedUtf8(realFile, readCap);
        rawContent = bounded.text;
        truncatedAtRead = bounded.truncatedAtRead;
      } catch {
        return false;
      }
      if (!rawContent.trim()) {
        return false;
      }

      const parsed = parseMarkdownFrontmatter(rawContent);
      let reason = input.reason;
      if (input.filter) {
        const verdict = input.filter(parsed, realFile);
        if (!verdict.include) {
          return false;
        }
        if (verdict.reason) {
          reason = verdict.reason;
        }
      }

      // Deduplicate identical files across symlinks or mirrored AGENTS.md / CLAUDE.md
      const hash = crypto.createHash('sha256').update(rawContent.trim()).digest('hex');
      if (collector.seenContentHashes.has(hash)) {
        collector.seenRealPaths.add(realFile);
        return false;
      }
      collector.seenRealPaths.add(realFile);
      collector.seenContentHashes.add(hash);

      let budget = collector.maxTotalBytes - collector.usedBytes;
      if (input.maxFileBytes !== undefined) {
        budget = Math.min(budget, input.maxFileBytes);
      }
      if (input.isUserAgentMd) {
        budget = Math.min(
          budget,
          USER_AGENT_MD_MAX_COMBINED_BYTES - collector.usedUserAgentMdBytes,
        );
      }
      if (budget <= 0) {
        return false;
      }

      const truncatedRes = truncateUtf8(rawContent, budget);
      const isTruncated = truncatedRes.truncated || truncatedAtRead;
      const content =
        truncatedAtRead && !truncatedRes.truncated
          ? `${truncatedRes.text}\n\n[Truncated due to ${readCap}-byte review rules budget]`
          : truncatedRes.text;
      const consumed = Math.min(Buffer.byteLength(rawContent, 'utf8'), budget);
      collector.usedBytes += consumed;
      if (input.isUserAgentMd) {
        collector.usedUserAgentMdBytes += consumed;
      }

      const label =
        input.kind === 'skill' ? deriveSkillLabel(realFile, parsed) : undefined;

      collector.files.push({
        relativePath: input.displayPath(realFile),
        content,
        truncated: isTruncated,
        source: input.source,
        kind: input.kind,
        ...(label ? { label } : {}),
        ...(reason ? { reason } : {}),
      });
      return true;
    },
  };

  return collector;
}

async function resolveSafeRealDir(dirPath: string): Promise<string | null> {
  try {
    const resolved = await fs.realpath(dirPath);
    const stat = await fs.stat(resolved);
    return stat.isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

async function discoverUserLocalTiers(
  collector: DiscoveryCollector,
  opts: {
    userHomeDir: string;
    reviewHubHomeDir: string;
    extraSkillDirs: string[];
    changedFiles: string[];
    skipSkillsAndReviewMd?: boolean;
  },
): Promise<void> {
  const realUserHome = await resolveSafeRealDir(opts.userHomeDir);
  const realReviewHubHome = await resolveSafeRealDir(opts.reviewHubHomeDir);
  const allowedHomeRoots = [realUserHome, realReviewHubHome].filter(
    (v): v is string => Boolean(v),
  );
  const displayUserPath = (realFile: string) =>
    formatUserDisplayPath(realFile, realUserHome);

  // Tier 5: Dedicated ~/.review-hub/ rules & skills (unconditional)
  if (realReviewHubHome) {
    const rootFiles = opts.skipSkillsAndReviewMd
      ? ['AGENTS.md']
      : ['REVIEW.md', 'AGENTS.md'];
    for (const fileName of rootFiles) {
      await collector.tryAddFile({
        candidatePath: path.join(realReviewHubHome, fileName),
        allowedRoots: allowedHomeRoots,
        displayPath: displayUserPath,
        source: 'user',
        kind: 'agent-md',
        reason: 'review-hub local instructions',
      });
    }

    const rhRuleFiles = await walkFilesUpToDepth(
      path.join(realReviewHubHome, 'rules'),
      2,
      (name) => {
        const ext = path.extname(name).toLowerCase();
        return ext === '.md' || ext === '.mdc';
      },
      allowedHomeRoots,
    );
    for (const file of rhRuleFiles) {
      await collector.tryAddFile({
        candidatePath: file,
        allowedRoots: allowedHomeRoots,
        displayPath: displayUserPath,
        source: 'user',
        kind: 'rule',
        reason: 'review-hub local rule',
      });
    }

    if (!opts.skipSkillsAndReviewMd) {
      const rhSkillFiles = await walkFilesUpToDepth(
        path.join(realReviewHubHome, 'skills'),
        3,
        (name) => name.toLowerCase() === 'skill.md',
        allowedHomeRoots,
      );
      for (const file of rhSkillFiles) {
        await collector.tryAddFile({
          candidatePath: file,
          allowedRoots: allowedHomeRoots,
          displayPath: displayUserPath,
          source: 'user',
          kind: 'skill',
          reason: 'review-hub local skill',
        });
      }
    }
  }

  // Extra explicitly configured skill dirs / files
  if (!opts.skipSkillsAndReviewMd) {
    for (const rawEntry of opts.extraSkillDirs) {
      const trimmed = rawEntry.trim();
      if (!trimmed) continue;
      const expanded = expandHomePrefix(trimmed, opts.userHomeDir);
      let stat: Awaited<ReturnType<typeof fs.stat>>;
      let realEntry: string;
      try {
        realEntry = await fs.realpath(expanded);
        stat = await fs.stat(realEntry);
      } catch {
        continue;
      }

      if (stat.isFile()) {
        await collector.tryAddFile({
          candidatePath: realEntry,
          allowedRoots: [realEntry],
          displayPath: displayUserPath,
          source: 'user',
          kind: 'skill',
          reason: 'configured skill file',
        });
      } else if (stat.isDirectory()) {
        const candidates = await walkFilesUpToDepth(
          realEntry,
          3,
          (name, depth) =>
            name.toLowerCase() === 'skill.md' ||
            (depth === 0 && path.extname(name).toLowerCase() === '.md'),
          [realEntry],
        );
        for (const file of candidates) {
          await collector.tryAddFile({
            candidatePath: file,
            allowedRoots: [realEntry],
            displayPath: displayUserPath,
            source: 'user',
            kind: 'skill',
            filter: (parsed, realFile) => {
              if (isReviewRelevantSkill({
                filePath: realFile,
                name: parsed.name,
                description: parsed.description,
                firstHeading: parsed.firstHeading,
                tags: parsed.tags,
              })) {
                return { include: true, reason: 'configured review skill' };
              }
              return { include: false };
            },
          });
        }
      }
    }
  }

  // Tier 6: User-local ecosystem review skills, commands, and scoped rules
  if (realUserHome) {
    if (!opts.skipSkillsAndReviewMd) {
      for (const relDir of USER_SKILL_DIRS) {
        const skillFiles = await walkFilesUpToDepth(
          path.join(realUserHome, relDir),
          3,
          (name) => name.toLowerCase() === 'skill.md',
          allowedHomeRoots,
        );
        for (const file of skillFiles) {
          await collector.tryAddFile({
            candidatePath: file,
            allowedRoots: allowedHomeRoots,
            displayPath: displayUserPath,
            source: 'user',
            kind: 'skill',
            filter: (parsed, realFile) =>
              isReviewRelevantSkill({
                filePath: realFile,
                name: parsed.name,
                description: parsed.description,
                firstHeading: parsed.firstHeading,
                tags: parsed.tags,
              })
                ? { include: true, reason: 'user review skill' }
                : { include: false },
          });
        }
      }

      for (const relDir of USER_COMMAND_DIRS) {
        const cmdFiles = await walkFilesUpToDepth(
          path.join(realUserHome, relDir),
          2,
          (name) => path.extname(name).toLowerCase() === '.md',
          allowedHomeRoots,
        );
        for (const file of cmdFiles) {
          await collector.tryAddFile({
            candidatePath: file,
            allowedRoots: allowedHomeRoots,
            displayPath: displayUserPath,
            source: 'user',
            kind: 'skill',
            filter: (parsed, realFile) =>
              isReviewRelevantSkill({
                filePath: realFile,
                name: parsed.name,
                description: parsed.description,
                firstHeading: parsed.firstHeading,
                tags: parsed.tags,
              })
                ? { include: true, reason: 'user review command' }
                : { include: false },
          });
        }
      }
    }

    for (const relDir of USER_RULES_DIRS) {
      const ruleFiles = await walkFilesUpToDepth(
        path.join(realUserHome, relDir),
        2,
        (name) => {
          const ext = path.extname(name).toLowerCase();
          return ext === '.md' || ext === '.mdc';
        },
        allowedHomeRoots,
      );
      for (const file of ruleFiles) {
        await collector.tryAddFile({
          candidatePath: file,
          allowedRoots: allowedHomeRoots,
          displayPath: displayUserPath,
          source: 'user',
          kind: 'rule',
          filter: (parsed, realFile) =>
            shouldIncludeScopedRule(parsed, realFile, opts.changedFiles, 'user'),
        });
      }
    }

    // Tier 7: User-local global agent MDs (capped to avoid crowding out repo rules & skills)
    for (const relFile of USER_GLOBAL_AGENT_MDS) {
      await collector.tryAddFile({
        candidatePath: path.join(realUserHome, relFile),
        allowedRoots: allowedHomeRoots,
        displayPath: displayUserPath,
        source: 'user',
        kind: 'agent-md',
        reason: 'user global agent md',
        maxFileBytes: USER_AGENT_MD_MAX_FILE_BYTES,
        isUserAgentMd: true,
      });
    }
  }
}

export async function discoverLocalReviewContext(
  opts: DiscoverLocalReviewContextOptions = {},
): Promise<DiscoveredRuleFile[]> {
  const collector = createDiscoveryCollector(opts.maxTotalBytes ?? DEFAULT_MAX_BYTES);
  await discoverUserLocalTiers(collector, {
    userHomeDir: opts.userHomeDir ?? os.homedir(),
    reviewHubHomeDir: opts.reviewHubHomeDir ?? getReviewHubHome(),
    extraSkillDirs: opts.extraSkillDirs ?? [],
    changedFiles: [],
  });
  return collector.files;
}

export async function listAvailableReviewSkills(
  opts: ListReviewSkillsOptions = {},
): Promise<ListReviewSkillsResult> {
  const userHomeDir = opts.userHomeDir ?? os.homedir();
  const reviewHubHomeDir = opts.reviewHubHomeDir ?? getReviewHubHome();
  const extraSkillDirs = opts.extraSkillDirs ?? [];
  const includeUserLocal = opts.includeUserLocal !== false;

  const readSkillMeta = async (
    candidatePath: string,
    allowedRoots: string[],
    displayPath: (realFile: string) => string,
    source: 'local' | 'repo',
    origin: string,
    forceReviewRelevant?: boolean,
    requireReviewRelevant = false,
    seenRealPaths?: Set<string>,
    seenHashes?: Set<string>,
  ): Promise<ReviewSkillCatalogItem | null> => {
    let realFile: string;
    try {
      realFile = await fs.realpath(candidatePath);
    } catch {
      return null;
    }
    if (
      allowedRoots.length > 0 &&
      !allowedRoots.some((root) => isInsideRoot(root, realFile))
    ) {
      return null;
    }
    if (seenRealPaths?.has(realFile)) {
      return null;
    }
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(realFile);
    } catch {
      return null;
    }
    if (!stat.isFile() || !isAllowedRuleFileName(path.basename(realFile))) {
      return null;
    }
    let rawContent: string;
    try {
      const bounded = await readFileBoundedUtf8(realFile, 16 * 1024);
      rawContent = bounded.text;
    } catch {
      return null;
    }
    if (!rawContent.trim()) {
      return null;
    }

    const parsed = parseMarkdownFrontmatter(rawContent);
    const detectedRelevant = isReviewRelevantSkill({
      filePath: realFile,
      name: parsed.name,
      description: parsed.description,
      firstHeading: parsed.firstHeading,
      tags: parsed.tags,
    });
    if (requireReviewRelevant && !detectedRelevant && !forceReviewRelevant) {
      return null;
    }

    const hash = crypto.createHash('sha256').update(rawContent.trim()).digest('hex');
    if (seenHashes?.has(hash)) {
      seenRealPaths?.add(realFile);
      return null;
    }
    seenRealPaths?.add(realFile);
    seenHashes?.add(hash);

    const relOrDisplay = displayPath(realFile);
    const label = deriveSkillLabel(realFile, parsed) ?? path.basename(realFile);
    const description = truncateDescription(parsed.description ?? parsed.firstHeading);
    return {
      id: `${source}:${relOrDisplay}`,
      source,
      path: relOrDisplay,
      label,
      ...(description ? { description } : {}),
      origin,
      reviewRelevant: forceReviewRelevant ?? detectedRelevant,
    };
  };

  const localSkills: ReviewSkillCatalogItem[] = [];
  if (includeUserLocal) {
    const realUserHome = await resolveSafeRealDir(userHomeDir);
    const realReviewHubHome = await resolveSafeRealDir(reviewHubHomeDir);
    const allowedHomeRoots = [realUserHome, realReviewHubHome].filter(
      (v): v is string => Boolean(v),
    );
    const displayUserPath = (realFile: string) =>
      formatUserDisplayPath(realFile, realUserHome);
    const seenPaths = new Set<string>();
    const seenHashes = new Set<string>();

    if (realReviewHubHome) {
      const rhReview = await readSkillMeta(
        path.join(realReviewHubHome, 'REVIEW.md'),
        allowedHomeRoots,
        displayUserPath,
        'local',
        '~/.review-hub',
        true,
        false,
        seenPaths,
        seenHashes,
      );
      if (rhReview) localSkills.push(rhReview);

      const rhSkillFiles = await walkFilesUpToDepth(
        path.join(realReviewHubHome, 'skills'),
        3,
        (name, depth) =>
          name.toLowerCase() === 'skill.md' ||
          (depth === 0 && path.extname(name).toLowerCase() === '.md'),
        allowedHomeRoots,
      );
      for (const file of rhSkillFiles) {
        const item = await readSkillMeta(
          file,
          allowedHomeRoots,
          displayUserPath,
          'local',
          '~/.review-hub/skills',
          true,
          false,
          seenPaths,
          seenHashes,
        );
        if (item) localSkills.push(item);
      }
    }

    for (const rawEntry of extraSkillDirs) {
      const trimmed = rawEntry.trim();
      if (!trimmed) continue;
      const expanded = expandHomePrefix(trimmed, userHomeDir);
      let realEntry: string;
      let stat: Awaited<ReturnType<typeof fs.stat>>;
      try {
        realEntry = await fs.realpath(expanded);
        stat = await fs.stat(realEntry);
      } catch {
        continue;
      }

      if (stat.isFile()) {
        const item = await readSkillMeta(
          realEntry,
          [realEntry],
          displayUserPath,
          'local',
          'extraSkillDirs',
          true,
          false,
          seenPaths,
          seenHashes,
        );
        if (item) localSkills.push(item);
      } else if (stat.isDirectory()) {
        const candidates = await walkFilesUpToDepth(
          realEntry,
          3,
          (name, depth) =>
            name.toLowerCase() === 'skill.md' ||
            (depth === 0 && path.extname(name).toLowerCase() === '.md'),
          [realEntry],
        );
        for (const file of candidates) {
          const item = await readSkillMeta(
            file,
            [realEntry],
            displayUserPath,
            'local',
            trimmed,
            undefined,
            false,
            seenPaths,
            seenHashes,
          );
          if (item) localSkills.push(item);
        }
      }
    }

    if (realUserHome) {
      for (const relDir of USER_SKILL_DIRS) {
        const files = await walkFilesUpToDepth(
          path.join(realUserHome, relDir),
          3,
          (name) => name.toLowerCase() === 'skill.md',
          allowedHomeRoots,
        );
        for (const file of files) {
          const item = await readSkillMeta(
            file,
            allowedHomeRoots,
            displayUserPath,
            'local',
            `~/${relDir}`,
            undefined,
            false,
            seenPaths,
            seenHashes,
          );
          if (item) localSkills.push(item);
        }
      }

      for (const relDir of USER_COMMAND_DIRS) {
        const files = await walkFilesUpToDepth(
          path.join(realUserHome, relDir),
          2,
          (name) => path.extname(name).toLowerCase() === '.md',
          allowedHomeRoots,
        );
        for (const file of files) {
          const item = await readSkillMeta(
            file,
            allowedHomeRoots,
            displayUserPath,
            'local',
            `~/${relDir}`,
            true,
            true,
            seenPaths,
            seenHashes,
          );
          if (item) localSkills.push(item);
        }
      }
    }
  }

  const repoSkills: ReviewSkillCatalogItem[] = [];
  if (opts.worktreePath) {
    const realRoot = await resolveSafeRealDir(opts.worktreePath);
    if (realRoot) {
      const displayRepoPath = (realFile: string) =>
        path.relative(realRoot, realFile).replace(/\\/g, '/');
      const seenPaths = new Set<string>();
      const seenHashes = new Set<string>();

      for (const pattern of REPO_ROOT_REVIEW_DOC_PATTERNS) {
        const candidates = await resolveGlobCandidates(realRoot, pattern);
        for (const candidate of candidates) {
          const item = await readSkillMeta(
            candidate,
            [realRoot],
            displayRepoPath,
            'repo',
            'repo root',
            true,
            false,
            seenPaths,
            seenHashes,
          );
          if (item) repoSkills.push(item);
        }
      }

      for (const relDir of REPO_SKILL_DIRS) {
        const dirAbs = path.join(realRoot, relDir);
        const st = await resolveSafeRealDir(dirAbs);
        if (!st || !isInsideRoot(realRoot, st)) continue;
        const files = await walkFilesUpToDepth(
          st,
          3,
          (name) => name.toLowerCase() === 'skill.md',
          [realRoot],
        );
        for (const file of files) {
          const item = await readSkillMeta(
            file,
            [realRoot],
            displayRepoPath,
            'repo',
            relDir,
            undefined,
            false,
            seenPaths,
            seenHashes,
          );
          if (item) repoSkills.push(item);
        }
      }

      for (const relDir of REPO_COMMAND_DIRS) {
        const dirAbs = path.join(realRoot, relDir);
        const st = await resolveSafeRealDir(dirAbs);
        if (!st || !isInsideRoot(realRoot, st)) continue;
        const files = await walkFilesUpToDepth(
          st,
          2,
          (name) => path.extname(name).toLowerCase() === '.md',
          [realRoot],
        );
        for (const file of files) {
          const item = await readSkillMeta(
            file,
            [realRoot],
            displayRepoPath,
            'repo',
            relDir,
            true,
            true,
            seenPaths,
            seenHashes,
          );
          if (item) repoSkills.push(item);
        }
      }
    }
  }

  return {
    localSkills: sortSkillCatalogItems(localSkills),
    repoSkills: sortSkillCatalogItems(repoSkills),
  };
}

export async function discoverRepoRules(
  opts: DiscoverRepoRulesOptions,
): Promise<DiscoverRepoRulesResult> {
  const maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_MAX_BYTES;
  const rubricGlobs =
    opts.rubricGlobs && opts.rubricGlobs.length > 0
      ? opts.rubricGlobs
      : DEFAULT_RUBRIC_GLOBS;
  const changedFiles = opts.changedFiles ?? [];
  const reviewSkill = opts.reviewSkill ?? { mode: 'auto' as const };
  const userHomeDir = opts.userHomeDir ?? os.homedir();
  const reviewHubHomeDir = opts.reviewHubHomeDir ?? getReviewHubHome();
  const skipAutoSkills = reviewSkill.mode !== 'auto';

  const realRoot = await resolveSafeRealDir(opts.worktreePath);
  const collector = createDiscoveryCollector(maxTotalBytes);

  // When an explicit review skill is chosen, load it FIRST with priority budget.
  if (reviewSkill.mode === 'skill') {
    const selectedSkillMaxBytes = Math.min(
      maxTotalBytes,
      Math.max(16_384, Math.floor(maxTotalBytes * 0.6)),
    );
    if (reviewSkill.source === 'repo') {
      const relPath = assertSafeRepoRelativeSkillPath(reviewSkill.path);
      if (!realRoot) {
        throw new Error(
          `Selected repo review skill not found or unreadable: ${relPath}`,
        );
      }
      const candidatePath = path.join(realRoot, relPath);
      const displayRepoPath = (realFile: string) =>
        path.relative(realRoot, realFile).replace(/\\/g, '/');
      const added = await collector.tryAddFile({
        candidatePath,
        allowedRoots: [realRoot],
        displayPath: displayRepoPath,
        source: 'repo',
        kind: 'skill',
        reason: 'selected review skill',
        maxFileBytes: selectedSkillMaxBytes,
      });
      if (!added) {
        throw new Error(
          `Selected repo review skill not found or unreadable: ${relPath}`,
        );
      }
    } else {
      const { realPath, displayPath } = await assertSafeLocalSkillFilePath(
        reviewSkill.path,
        userHomeDir,
      );
      const added = await collector.tryAddFile({
        candidatePath: realPath,
        allowedRoots: [realPath],
        displayPath: () => displayPath,
        source: 'user',
        kind: 'skill',
        reason: 'selected review skill',
        maxFileBytes: selectedSkillMaxBytes,
      });
      if (!added) {
        throw new Error(
          `Selected local review skill not found or unreadable: ${reviewSkill.path}`,
        );
      }
    }
  }

  if (realRoot) {
    const displayRepoPath = (realFile: string) =>
      path.relative(realRoot, realFile).replace(/\\/g, '/');

    // Tier 1: Configured rubricGlobs first, then well-known root agent MDs / review docs
    const tier1MaxFileBytes =
      maxTotalBytes >= 16_384 ? Math.floor(maxTotalBytes * 0.5) : undefined;
    const rootPatterns = [...rubricGlobs, ...WELL_KNOWN_REPO_ROOT_PATTERNS];
    const seenPatterns = new Set<string>();
    for (const pattern of rootPatterns) {
      if (seenPatterns.has(pattern)) continue;
      seenPatterns.add(pattern);
      const resolved = await resolveGlobCandidates(realRoot, pattern);
      for (const candidate of resolved) {
        const relCandidate = path.relative(realRoot, candidate).replace(/\\/g, '/');
        await collector.tryAddFile({
          candidatePath: candidate,
          allowedRoots: [realRoot],
          displayPath: displayRepoPath,
          source: 'repo',
          kind: classifyRepoRootFile(relCandidate),
          maxFileBytes: tier1MaxFileBytes,
        });
      }
    }

    // Tier 2: Nested ancestor agent MDs for changed files
    if (changedFiles.length > 0) {
      const seenDirs = new Set<string>();
      for (const relFile of changedFiles) {
        let dir = path.posix.dirname(relFile.replace(/\\/g, '/'));
        while (dir && dir !== '.' && !dir.startsWith('..')) {
          if (!seenDirs.has(dir)) {
            seenDirs.add(dir);
            for (const name of NESTED_AGENT_MD_NAMES) {
              await collector.tryAddFile({
                candidatePath: path.join(realRoot, dir, name),
                allowedRoots: [realRoot],
                displayPath: displayRepoPath,
                source: 'repo',
                kind: 'agent-md',
                reason: 'ancestor directory',
              });
            }
          }
          const parent = path.posix.dirname(dir);
          if (parent === dir) {
            break;
          }
          dir = parent;
        }
      }
    }

    // Tier 3: Repo scoped rules directories (frontmatter alwaysApply / globs / applyTo / paths)
    for (const relDir of REPO_RULES_DIRS) {
      const dirAbs = path.join(realRoot, relDir);
      const st = await resolveSafeRealDir(dirAbs);
      if (!st || !isInsideRoot(realRoot, st)) {
        continue;
      }
      const ruleFiles = await walkFilesUpToDepth(
        st,
        2,
        (name) => {
          const ext = path.extname(name).toLowerCase();
          return ext === '.md' || ext === '.mdc';
        },
        [realRoot],
      );
      for (const file of ruleFiles) {
        const relFile = path.relative(realRoot, file).replace(/\\/g, '/');
        await collector.tryAddFile({
          candidatePath: file,
          allowedRoots: [realRoot],
          displayPath: displayRepoPath,
          source: 'repo',
          kind: 'rule',
          filter: (parsed) =>
            shouldIncludeScopedRule(parsed, relFile, changedFiles, 'repo'),
        });
      }
    }

    // Tier 4: Repo review skills & commands (auto mode only)
    if (!skipAutoSkills) {
      for (const relDir of REPO_SKILL_DIRS) {
        const dirAbs = path.join(realRoot, relDir);
        const st = await resolveSafeRealDir(dirAbs);
        if (!st || !isInsideRoot(realRoot, st)) {
          continue;
        }
        const skillFiles = await walkFilesUpToDepth(
          st,
          3,
          (name) => name.toLowerCase() === 'skill.md',
          [realRoot],
        );
        for (const file of skillFiles) {
          await collector.tryAddFile({
            candidatePath: file,
            allowedRoots: [realRoot],
            displayPath: displayRepoPath,
            source: 'repo',
            kind: 'skill',
            filter: (parsed, realFile) =>
              isReviewRelevantSkill({
                filePath: realFile,
                name: parsed.name,
                description: parsed.description,
                firstHeading: parsed.firstHeading,
                tags: parsed.tags,
              })
                ? { include: true, reason: 'repo review skill' }
                : { include: false },
          });
        }
      }

      for (const relDir of REPO_COMMAND_DIRS) {
        const dirAbs = path.join(realRoot, relDir);
        const st = await resolveSafeRealDir(dirAbs);
        if (!st || !isInsideRoot(realRoot, st)) {
          continue;
        }
        const cmdFiles = await walkFilesUpToDepth(
          st,
          2,
          (name) => path.extname(name).toLowerCase() === '.md',
          [realRoot],
        );
        for (const file of cmdFiles) {
          await collector.tryAddFile({
            candidatePath: file,
            allowedRoots: [realRoot],
            displayPath: displayRepoPath,
            source: 'repo',
            kind: 'skill',
            filter: (parsed, realFile) =>
              isReviewRelevantSkill({
                filePath: realFile,
                name: parsed.name,
                description: parsed.description,
                firstHeading: parsed.firstHeading,
                tags: parsed.tags,
              })
                ? { include: true, reason: 'repo review command' }
                : { include: false },
          });
        }
      }
    }
  }

  // Tiers 5-7: User-local Review Hub rules/skills, ecosystem review skills, global agent MDs
  if (opts.includeUserLocal) {
    await discoverUserLocalTiers(collector, {
      userHomeDir,
      reviewHubHomeDir,
      extraSkillDirs: opts.extraSkillDirs ?? [],
      changedFiles,
      skipSkillsAndReviewMd: skipAutoSkills,
    });
  }

  const result: DiscoverRepoRulesResult = {
    files: collector.files,
    combinedPromptSection: buildCombinedPromptSection(collector.files),
  };

  if (reviewSkill.mode === 'builtin') {
    result.includeDefaultRubric = true;
  } else if (reviewSkill.mode === 'skill') {
    result.includeDefaultRubric = Boolean(reviewSkill.includeBuiltinRubric);
  } else {
    result.includeDefaultRubric = !hasUserDefaultSkillOverride(result);
  }

  return result;
}
