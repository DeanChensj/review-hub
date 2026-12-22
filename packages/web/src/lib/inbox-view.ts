import { type InboxScope, makePrId, type ReviewVerdict } from '@review-hub/shared';
import type { InboxLocalTarget, InboxPullRequest } from './api.js';
import {
  computePrSize,
  isStackedBaseRef,
  type PrSizeTier,
} from './format-meta.js';

export type PrTurnStatus = 'Needs Review' | 'Waiting' | 'Approved';

export type InboxAiVerdictFilter = ReviewVerdict | 'Unreviewed';

export type InboxStatusFilter = 'All' | PrTurnStatus | 'Starred';

export type InboxGroupBy = 'repo' | 'status' | 'none';
export type InboxSortBy =
  | 'updated'
  | 'priority'
  | 'ai_verdict'
  | 'smallest'
  | 'largest';

export const INBOX_DEFAULT_LIMIT = 30;
export const INBOX_MAX_LIMIT = 250;
const INBOX_LIMIT_STEPS = [60, 100, 150, 200, INBOX_MAX_LIMIT] as const;

/**
 * Returns the next inbox fetch limit for "Load more", stepping cleanly up to
 * `INBOX_MAX_LIMIT` (250).
 */
export function nextInboxLimit(current: number): number {
  const safe = Number.isFinite(current) ? current : INBOX_DEFAULT_LIMIT;
  for (const step of INBOX_LIMIT_STEPS) {
    if (safe < step) return step;
  }
  return INBOX_MAX_LIMIT;
}

/**
 * Determines the inbox scope after watching a new repository.
 * Preserves `all` and `my_repos` (both include watched repos), while switching
 * `requested` and `authored` to `all` so the newly watched repo is visible.
 */
export function resolveScopeAfterWatchRepo(current: InboxScope): InboxScope {
  return current === 'all' || current === 'my_repos' ? current : 'all';
}

/**
 * Returns true when watched repos are actively included in the current inbox
 * query and not currently loading, so a quiet `0` badge accurately reflects
 * zero open PRs in the loaded inbox.
 */
export function shouldShowWatchedRepoZeroCount(
  scope: InboxScope,
  loading: boolean,
): boolean {
  return !loading && (scope === 'all' || scope === 'my_repos');
}

/**
 * Builds a case-insensitive `owner/repo` -> loaded PR count lookup map from
 * inbox repo options.
 */
export function buildLoadedRepoCountMap(
  repoOptions: ReadonlyArray<Pick<InboxRepoOption, 'slug' | 'count'>>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const opt of repoOptions) {
    const key = opt.slug.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + opt.count);
  }
  return counts;
}

const KNOWN_BOT_LOGINS = new Set([
  'dependabot',
  'dependabot-preview',
  'renovate',
  'renovate-bot',
  'github-actions',
  'codecov',
  'snyk-bot',
  'mergify',
  'greenkeeper',
  'allcontributors',
  'pre-commit-ci',
  'depfu',
  'pyup-bot',
]);

/**
 * Returns true when a PR was authored by a known bot account or GitHub App (`*[bot]`).
 */
export function isBotPr(pr: Pick<InboxPullRequest, 'author'>): boolean {
  const login = pr.author.login.trim().toLowerCase();
  if (!login) return false;
  return login.endsWith('[bot]') || KNOWN_BOT_LOGINS.has(login);
}

/**
 * Determines whether the viewer authored a PR using an explicit flag when present,
 * falling back to case-insensitive login comparison against `viewerLogin`.
 */
export function isPrAuthoredByViewer(
  pr: Partial<Pick<InboxPullRequest, 'author' | 'isAuthoredByViewer'>>,
  viewerLogin?: string | null,
): boolean {
  if (typeof pr.isAuthoredByViewer === 'boolean') {
    return pr.isAuthoredByViewer;
  }
  const viewer = viewerLogin?.trim().toLowerCase();
  const login = pr.author?.login.trim().toLowerCase();
  if (!viewer || !login) return false;
  return login === viewer;
}

/**
 * Classifies a PR by whose turn it is based on the viewer's GitHub reviewState,
 * authorship, and whether new commits landed since the last local or external review.
 */
export function classifyPrTurnStatus(
  pr: Pick<
    InboxPullRequest,
    | 'reviewState'
    | 'hasNewCommits'
    | 'viewerReviewedSha'
    | 'viewerReviewedAt'
    | 'headCommitCommittedAt'
    | 'headCommitPushedAt'
  > &
    Partial<Pick<InboxPullRequest, 'headSha' | 'author' | 'isAuthoredByViewer'>>,
  viewerLogin?: string | null,
): PrTurnStatus {
  if (pr.hasNewCommits) {
    return 'Needs Review';
  }
  const hasExternalReview =
    pr.reviewState === 'APPROVED' ||
    pr.reviewState === 'CHANGES_REQUESTED' ||
    pr.reviewState === 'COMMENTED';
  if (pr.hasNewCommits === undefined && hasExternalReview) {
    if (pr.viewerReviewedSha && pr.headSha) {
      if (pr.viewerReviewedSha.toLowerCase() !== pr.headSha.toLowerCase()) {
        return 'Needs Review';
      }
    } else if (pr.viewerReviewedAt) {
      const reviewedTs = Date.parse(pr.viewerReviewedAt);
      const headTs = Date.parse(
        pr.headCommitPushedAt || pr.headCommitCommittedAt || '',
      );
      if (Number.isFinite(reviewedTs) && Number.isFinite(headTs) && headTs > reviewedTs) {
        return 'Needs Review';
      }
    }
  }
  if (pr.reviewState === 'APPROVED') {
    return 'Approved';
  }
  if (pr.reviewState === 'CHANGES_REQUESTED' || pr.reviewState === 'COMMENTED') {
    return isPrAuthoredByViewer(pr, viewerLogin) ? 'Needs Review' : 'Waiting';
  }
  return 'Needs Review';
}

export interface InboxRepoOption {
  slug: string;
  label: string;
  count: number;
}

export interface InboxGroup {
  key: string;
  label: string;
  fullLabel?: string;
  repoSlug?: string;
  prs: InboxPullRequest[];
}

export interface FilterInboxOptions {
  search: string;
  statusFilter: InboxStatusFilter;
  repoFilter: string | null;
  hideDrafts: boolean;
  hideBots?: boolean;
  sizeFilter?: PrSizeTier | null;
  aiVerdictFilter?: InboxAiVerdictFilter | null;
  viewerLogin?: string | null;
}

export interface ParsedInboxSearchQuery {
  freeTerms: string[];
  authors: string[];
  notAuthors: string[];
  repos: string[];
  notRepos: string[];
  sizes: PrSizeTier[];
  aiVerdicts: Array<ReviewVerdict | 'Unreviewed'>;
  branches: string[];
  labels: string[];
  notLabels: string[];
  isFlags: Set<string>;
  notIsFlags: Set<string>;
}

export interface PrStackInfo {
  index: number;
  total: number;
  parentPrNumber?: number;
}

function normalizeAiToken(raw: string): ReviewVerdict | 'Unreviewed' | null {
  const v = raw.trim().toLowerCase();
  if (v === 'lgtm' || v === 'approved' || v === 'pass') return 'LGTM';
  if (v === 'nits' || v === 'nit' || v === 'lgtm-with-nits' || v === 'lgtm_with_nits') {
    return 'LGTM with Nits';
  }
  if (v === 'needs-work' || v === 'needs_work' || v === 'work' || v === 'changes') {
    return 'Needs Work';
  }
  if (v === 'unreviewed' || v === 'none' || v === 'pending') return 'Unreviewed';
  return null;
}

function normalizeSizeToken(raw: string): PrSizeTier | null {
  const v = raw.trim().toUpperCase();
  if (v === 'XS' || v === 'S' || v === 'M' || v === 'L' || v === 'XL') {
    return v;
  }
  return null;
}

/**
 * Parses structured inbox search tokens like `author:alice`, `-author:bob`,
 * `size:L,XL`, `ai:nits`, `repo:payments`, `-repo:legacy`, `branch:feat`,
 * `label:security`, `-label:wip`, `is:starred`, `-is:draft`, `-is:bot`
 * alongside free-text keywords.
 */
export function parseInboxSearchQuery(raw: string): ParsedInboxSearchQuery {
  const parsed: ParsedInboxSearchQuery = {
    freeTerms: [],
    authors: [],
    notAuthors: [],
    repos: [],
    notRepos: [],
    sizes: [],
    aiVerdicts: [],
    branches: [],
    labels: [],
    notLabels: [],
    isFlags: new Set<string>(),
    notIsFlags: new Set<string>(),
  };

  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const negKvMatch = /^-([a-z]+):(.+)$/i.exec(token);
    if (negKvMatch?.[1] && negKvMatch[2]) {
      const negKey = negKvMatch[1].toLowerCase();
      const negValueLower = negKvMatch[2].trim().toLowerCase();
      if (negKey === 'is') {
        parsed.notIsFlags.add(negValueLower);
        continue;
      }
      if (negKey === 'author') {
        parsed.notAuthors.push(negValueLower.replace(/^@/, ''));
        continue;
      }
      if (negKey === 'repo') {
        parsed.notRepos.push(negValueLower);
        continue;
      }
      if (negKey === 'label') {
        parsed.notLabels.push(negValueLower);
        continue;
      }
      parsed.freeTerms.push(token.toLowerCase());
      continue;
    }

    const kvMatch = /^([a-z]+):(.+)$/i.exec(token);
    if (!kvMatch?.[1] || !kvMatch[2]) {
      parsed.freeTerms.push(token.toLowerCase());
      continue;
    }

    const key = kvMatch[1].toLowerCase();
    const value = kvMatch[2].trim();
    const valueLower = value.toLowerCase();

    if (key === 'author') {
      parsed.authors.push(valueLower.replace(/^@/, ''));
    } else if (key === 'repo') {
      parsed.repos.push(valueLower);
    } else if (key === 'size') {
      const tiers = value
        .split(',')
        .map((part) => normalizeSizeToken(part))
        .filter((t): t is PrSizeTier => t !== null);
      if (tiers.length > 0) {
        parsed.sizes.push(...tiers);
      } else {
        parsed.freeTerms.push(token.toLowerCase());
      }
    } else if (key === 'ai') {
      const aiVal = normalizeAiToken(valueLower);
      if (aiVal) {
        parsed.aiVerdicts.push(aiVal);
      } else {
        parsed.freeTerms.push(token.toLowerCase());
      }
    } else if (key === 'branch' || key === 'base' || key === 'head') {
      parsed.branches.push(valueLower);
    } else if (key === 'label') {
      parsed.labels.push(valueLower);
    } else if (key === 'is') {
      parsed.isFlags.add(valueLower);
    } else {
      parsed.freeTerms.push(token.toLowerCase());
    }
  }

  return parsed;
}

function matchesIsFlag(
  pr: InboxPullRequest,
  flag: string,
  viewerLogin?: string | null,
): boolean | null {
  switch (flag) {
    case 'bot':
      return isBotPr(pr);
    case 'starred':
      return Boolean(pr.localState?.starred);
    case 'delta':
      return Boolean(pr.hasNewCommits);
    case 'draft':
      return pr.isDraft;
    case 'stacked':
      return isStackedBaseRef(pr.baseRef);
    case 'ci-fail':
    case 'ci-failure':
      return pr.ciStatus === 'FAILURE';
    case 'ci-pass':
    case 'ci-success':
      return pr.ciStatus === 'SUCCESS';
    case 'needs-review':
    case 'needs_review':
      return classifyPrTurnStatus(pr, viewerLogin) === 'Needs Review';
    case 'waiting':
      return classifyPrTurnStatus(pr, viewerLogin) === 'Waiting';
    case 'approved':
      return classifyPrTurnStatus(pr, viewerLogin) === 'Approved';
    case 'reviewed':
      return Boolean(pr.localState?.latestVerdict);
    case 'unreviewed':
      return !pr.localState?.latestVerdict;
    default:
      return null;
  }
}

/**
 * Computes stacked PR chain positions (`#index/total`) per repository when
 * `child.baseRef === parent.headRef`. Guarded against branch cycles.
 */
export function computePrStackMap(
  prs: InboxPullRequest[],
): Map<string, PrStackInfo> {
  const result = new Map<string, PrStackInfo>();
  const byRepo = new Map<string, InboxPullRequest[]>();

  for (const pr of prs) {
    const slug = repoSlugOf(pr).toLowerCase();
    const list = byRepo.get(slug);
    if (list) list.push(pr);
    else byRepo.set(slug, [pr]);
  }

  for (const repoPrs of byRepo.values()) {
    if (repoPrs.length < 2) continue;
    const byHeadRef = new Map<string, InboxPullRequest>();
    for (const pr of repoPrs) {
      if (pr.headRef && pr.headRef !== pr.baseRef) {
        byHeadRef.set(pr.headRef, pr);
      }
    }

    const parentOf = new Map<string, InboxPullRequest>();
    const hasChild = new Set<string>();
    for (const pr of repoPrs) {
      if (!isStackedBaseRef(pr.baseRef)) continue;
      const parent = byHeadRef.get(pr.baseRef);
      if (parent && parent.id !== pr.id) {
        parentOf.set(pr.id, parent);
        hasChild.add(parent.id);
      }
    }

    if (parentOf.size === 0) continue;

    // Build root-to-tip chain position for each PR in a stack (with cycle guard)
    const chainDepth = (pr: InboxPullRequest): { chain: InboxPullRequest[] } => {
      const chain: InboxPullRequest[] = [pr];
      const seen = new Set<string>([pr.id]);
      let cur = pr;
      while (true) {
        const parent = parentOf.get(cur.id);
        if (!parent || seen.has(parent.id)) break;
        seen.add(parent.id);
        chain.push(parent);
        cur = parent;
      }
      chain.reverse();
      return { chain };
    };

    const tips = repoPrs.filter((pr) => parentOf.has(pr.id) && !hasChild.has(pr.id));
    for (const tip of tips) {
      const { chain } = chainDepth(tip);
      if (chain.length < 2) continue;
      for (let i = 0; i < chain.length; i++) {
        const item = chain[i];
        if (!item) continue;
        result.set(item.id, {
          index: i + 1,
          total: chain.length,
          ...(i > 0 && chain[i - 1] ? { parentPrNumber: chain[i - 1]!.number } : {}),
        });
      }
    }

    // Handle any pure cycle members that were not reachable from a tip
    for (const pr of repoPrs) {
      if (parentOf.has(pr.id) && !result.has(pr.id)) {
        const { chain } = chainDepth(pr);
        if (chain.length >= 2) {
          for (let i = 0; i < chain.length; i++) {
            const item = chain[i];
            if (!item || result.has(item.id)) continue;
            result.set(item.id, {
              index: i + 1,
              total: chain.length,
              ...(i > 0 && chain[i - 1]
                ? { parentPrNumber: chain[i - 1]!.number }
                : {}),
            });
          }
        }
      }
    }
  }

  return result;
}

function repoSlugOf(pr: InboxPullRequest): string {
  return `${pr.owner}/${pr.repo}`;
}

function parseTimestamp(iso: string): number {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function diffSize(pr: InboxPullRequest): number {
  return pr.additions + pr.deletions;
}

function turnStatusRank(status: PrTurnStatus): number {
  switch (status) {
    case 'Needs Review':
      return 0;
    case 'Waiting':
      return 1;
    case 'Approved':
      return 2;
  }
}

function aiVerdictSortRank(verdict: ReviewVerdict | null | undefined): number {
  switch (verdict) {
    case 'Needs Work':
      return 0;
    case 'LGTM with Nits':
      return 1;
    case 'LGTM':
      return 3;
    default:
      return 2;
  }
}

function verdictRank(verdict: ReviewVerdict | null | undefined): number {
  switch (verdict) {
    case 'Needs Work':
      return 0;
    case 'LGTM with Nits':
      return 2;
    case 'LGTM':
      return 3;
    default:
      return 1;
  }
}

/**
 * Returns distinct repositories present in the inbox with disambiguated labels
 * when two different owners share a repository name.
 */
export function listRepoOptions(prs: InboxPullRequest[]): InboxRepoOption[] {
  const counts = new Map<string, { owner: string; repo: string; count: number }>();
  const repoNames = new Map<string, Set<string>>();

  for (const pr of prs) {
    const slug = repoSlugOf(pr);
    const existing = counts.get(slug);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(slug, { owner: pr.owner, repo: pr.repo, count: 1 });
    }
    let owners = repoNames.get(pr.repo);
    if (!owners) {
      owners = new Set<string>();
      repoNames.set(pr.repo, owners);
    }
    owners.add(pr.owner);
  }

  return Array.from(counts.entries())
    .map(([slug, info]) => {
      const hasNameCollision = (repoNames.get(info.repo)?.size ?? 0) > 1;
      return {
        slug,
        label: hasNameCollision ? slug : info.repo,
        count: info.count,
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.slug.toLowerCase().localeCompare(b.slug.toLowerCase()),
    );
}

/**
 * Filters inbox PRs by draft visibility, repository, review status, and search text.
 */
export function filterInboxPrs(
  prs: InboxPullRequest[],
  opts: FilterInboxOptions,
): InboxPullRequest[] {
  const query = parseInboxSearchQuery(opts.search);
  const repoLower = opts.repoFilter?.toLowerCase() ?? null;

  return prs.filter((pr) => {
    if (opts.hideDrafts && pr.isDraft) return false;
    if (opts.hideBots && isBotPr(pr)) return false;
    if (repoLower && repoSlugOf(pr).toLowerCase() !== repoLower) return false;

    const verdict = pr.localState?.latestVerdict ?? null;
    const starred = pr.localState?.starred ?? false;
    const turnStatus = classifyPrTurnStatus(pr, opts.viewerLogin);

    if (opts.statusFilter === 'Starred' && !starred) return false;
    if (
      (opts.statusFilter === 'Needs Review' ||
        opts.statusFilter === 'Waiting' ||
        opts.statusFilter === 'Approved') &&
      turnStatus !== opts.statusFilter
    ) {
      return false;
    }

    if (opts.aiVerdictFilter) {
      const normalized = verdict ?? 'Unreviewed';
      if (normalized !== opts.aiVerdictFilter) return false;
    }

    const sizeTier = computePrSize(pr.additions, pr.deletions).tier;
    if (opts.sizeFilter && sizeTier !== opts.sizeFilter) return false;
    if (query.sizes.length > 0 && !query.sizes.includes(sizeTier)) return false;

    if (query.authors.length > 0 || query.notAuthors.length > 0) {
      const loginLower = pr.author.login.toLowerCase();
      if (
        query.authors.length > 0 &&
        !query.authors.some((a) => loginLower.includes(a))
      ) {
        return false;
      }
      if (
        query.notAuthors.length > 0 &&
        query.notAuthors.some((a) => loginLower.includes(a))
      ) {
        return false;
      }
    }

    if (query.repos.length > 0 || query.notRepos.length > 0) {
      const slugLower = repoSlugOf(pr).toLowerCase();
      if (
        query.repos.length > 0 &&
        !query.repos.some((r) => slugLower.includes(r))
      ) {
        return false;
      }
      if (
        query.notRepos.length > 0 &&
        query.notRepos.some((r) => slugLower.includes(r))
      ) {
        return false;
      }
    }

    if (query.aiVerdicts.length > 0) {
      const normalized = verdict ?? 'Unreviewed';
      if (!query.aiVerdicts.includes(normalized)) return false;
    }

    if (query.branches.length > 0) {
      const branchHay = `${pr.headRef} ${pr.baseRef}`.toLowerCase();
      if (!query.branches.some((b) => branchHay.includes(b))) return false;
    }

    if (query.labels.length > 0 || query.notLabels.length > 0) {
      const labelHay = pr.labels.map((l) => l.toLowerCase());
      if (
        query.labels.length > 0 &&
        !query.labels.every((target) => labelHay.some((l) => l.includes(target)))
      ) {
        return false;
      }
      if (
        query.notLabels.length > 0 &&
        query.notLabels.some((target) => labelHay.some((l) => l.includes(target)))
      ) {
        return false;
      }
    }

    for (const flag of query.isFlags) {
      const matched = matchesIsFlag(pr, flag, opts.viewerLogin);
      if (matched === false) return false;
    }
    for (const flag of query.notIsFlags) {
      const matched = matchesIsFlag(pr, flag, opts.viewerLogin);
      if (matched === true) return false;
    }

    if (query.freeTerms.length === 0) return true;
    const hay = [
      pr.title,
      `${repoSlugOf(pr)}#${pr.number}`,
      `#${pr.number}`,
      pr.author.login,
      pr.headRef,
      pr.baseRef,
      ...pr.labels,
    ]
      .join(' ')
      .toLowerCase();
    return query.freeTerms.every((term) => hay.includes(term));
  });
}

/**
 * Sorts inbox PRs according to the selected sort key without mutating the input array.
 */
export function sortInboxPrs(
  prs: InboxPullRequest[],
  sortBy: InboxSortBy,
  viewerLogin?: string | null,
): InboxPullRequest[] {
  return [...prs].sort((a, b) => {
    if (sortBy === 'smallest') {
      const diff = diffSize(a) - diffSize(b);
      if (diff !== 0) return diff;
    } else if (sortBy === 'largest') {
      const diff = diffSize(b) - diffSize(a);
      if (diff !== 0) return diff;
    } else if (sortBy === 'ai_verdict') {
      const diff =
        aiVerdictSortRank(a.localState?.latestVerdict) -
        aiVerdictSortRank(b.localState?.latestVerdict);
      if (diff !== 0) return diff;
    } else if (sortBy === 'priority') {
      const starDiff =
        Number(Boolean(b.localState?.starred)) -
        Number(Boolean(a.localState?.starred));
      if (starDiff !== 0) return starDiff;

      const draftDiff = Number(a.isDraft) - Number(b.isDraft);
      if (draftDiff !== 0) return draftDiff;

      const turnDiff =
        turnStatusRank(classifyPrTurnStatus(a, viewerLogin)) -
        turnStatusRank(classifyPrTurnStatus(b, viewerLogin));
      if (turnDiff !== 0) return turnDiff;

      const rankDiff =
        verdictRank(a.localState?.latestVerdict) -
        verdictRank(b.localState?.latestVerdict);
      if (rankDiff !== 0) return rankDiff;

      const deltaDiff =
        Number(Boolean(b.hasNewCommits)) - Number(Boolean(a.hasNewCommits));
      if (deltaDiff !== 0) return deltaDiff;
    }

    return parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
  });
}

const STATUS_BUCKET_ORDER: ReadonlyArray<{
  key: string;
  label: string;
}> = [
  { key: 'Needs Review', label: 'Needs Review' },
  { key: 'Waiting', label: 'Waiting' },
  { key: 'Approved', label: 'Approved' },
];

/**
 * Groups pre-sorted PRs by repository, human review turn status, or leaves them flat.
 * Grouping by repo automatically degrades to flat when 0 or 1 repository is present.
 */
export function groupInboxPrs(
  sortedPrs: InboxPullRequest[],
  groupBy: InboxGroupBy,
  viewerLogin?: string | null,
): InboxGroup[] {
  if (groupBy === 'none') {
    return [{ key: '__flat__', label: '', prs: sortedPrs }];
  }

  if (groupBy === 'status') {
    const buckets = new Map<string, InboxPullRequest[]>();
    for (const pr of sortedPrs) {
      const key = classifyPrTurnStatus(pr, viewerLogin);
      const list = buckets.get(key);
      if (list) list.push(pr);
      else buckets.set(key, [pr]);
    }

    const groups: InboxGroup[] = [];
    for (const spec of STATUS_BUCKET_ORDER) {
      const list = buckets.get(spec.key);
      if (list && list.length > 0) {
        groups.push({ key: spec.key, label: spec.label, prs: list });
      }
    }
    return groups;
  }

  // groupBy === 'repo'
  const repoOwnersByName = new Map<string, Set<string>>();
  const grouped = new Map<
    string,
    { owner: string; repo: string; prs: InboxPullRequest[] }
  >();

  for (const pr of sortedPrs) {
    const slug = repoSlugOf(pr);
    let owners = repoOwnersByName.get(pr.repo);
    if (!owners) {
      owners = new Set<string>();
      repoOwnersByName.set(pr.repo, owners);
    }
    owners.add(pr.owner);

    const existing = grouped.get(slug);
    if (existing) {
      existing.prs.push(pr);
    } else {
      grouped.set(slug, { owner: pr.owner, repo: pr.repo, prs: [pr] });
    }
  }

  if (grouped.size <= 1) {
    return [{ key: '__flat__', label: '', prs: sortedPrs }];
  }

  return Array.from(grouped.entries()).map(([slug, info]) => {
    const hasCollision = (repoOwnersByName.get(info.repo)?.size ?? 0) > 1;
    return {
      key: slug,
      label: hasCollision ? slug : info.repo,
      fullLabel: slug,
      repoSlug: slug,
      prs: info.prs,
    };
  });
}

export type NavigableTarget =
  | { kind: 'local'; workspaceId: string; prId: string }
  | { kind: 'pr'; owner: string; repo: string; number: number; prId: string };

/**
 * Flattens visible sidebar targets in exact rendered order, skipping collapsed groups.
 */
export function buildVisibleNavTargets(opts: {
  filteredLocalTargets: InboxLocalTarget[];
  groups: InboxGroup[];
  collapsedGroups: ReadonlySet<string>;
}): NavigableTarget[] {
  const nav: NavigableTarget[] = [];
  if (!opts.collapsedGroups.has('__local__')) {
    for (const target of opts.filteredLocalTargets) {
      nav.push({
        kind: 'local',
        workspaceId: target.workspaceId,
        prId: target.id,
      });
    }
  }
  for (const group of opts.groups) {
    if (group.key !== '__flat__' && opts.collapsedGroups.has(group.key)) {
      continue;
    }
    for (const pr of group.prs) {
      nav.push({
        kind: 'pr',
        owner: pr.owner,
        repo: pr.repo,
        number: pr.number,
        prId: pr.id,
      });
    }
  }
  return nav;
}

/**
 * Flattens PRs from expanded groups only (preserving rendered order) so
 * post-publish auto-advance never jumps into a collapsed group.
 */
export function collectExpandedOrderedPrs(
  groups: InboxGroup[],
  collapsedGroups: ReadonlySet<string>,
): InboxPullRequest[] {
  const expanded: InboxPullRequest[] = [];
  for (const group of groups) {
    if (group.key !== '__flat__' && collapsedGroups.has(group.key)) {
      continue;
    }
    expanded.push(...group.prs);
  }
  return expanded;
}

export interface AdHocPrEntry {
  pr: InboxPullRequest;
  scope: InboxScope;
}

/**
 * Merges tracked ad-hoc PRs into an inbox response without resurrecting
 * dismissed entries or bleeding entries across scopes.
 */
export function mergeAdHocInboxPrs(opts: {
  adHocMap: Map<string, AdHocPrEntry>;
  serverPrs: InboxPullRequest[];
  fetchedScope: InboxScope;
  activePrId: string | null;
  silent: boolean;
}): InboxPullRequest[] {
  const serverIds = new Set(opts.serverPrs.map((p) => p.id));
  for (const id of serverIds) {
    opts.adHocMap.delete(id);
  }
  const kept: InboxPullRequest[] = [];
  for (const [id, entry] of opts.adHocMap.entries()) {
    const keep = opts.silent
      ? entry.scope === opts.fetchedScope || id === opts.activePrId
      : entry.scope === opts.fetchedScope && id === opts.activePrId;
    if (keep) {
      kept.push(entry.pr);
    } else if (!opts.silent) {
      opts.adHocMap.delete(id);
    }
  }
  return kept.length > 0 ? [...kept, ...opts.serverPrs] : opts.serverPrs;
}

export interface ParsedPrDeepLink {
  owner: string;
  repo: string;
  number: number;
  prId: string;
}

const PR_DEEP_LINK_REGEX = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#([1-9]\d*)$/;

/**
 * Strictly parses a `?pr=owner/repo#number` deep-link parameter.
 * Rejects invalid GitHub slugs, `.` / `..` segments, and non-positive or unsafe PR numbers.
 */
export function parsePrDeepLinkParam(raw: string | null): ParsedPrDeepLink | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = PR_DEEP_LINK_REGEX.exec(trimmed);
  if (!match?.[1] || !match[2] || !match[3]) {
    return null;
  }
  const owner = match[1];
  const repo = match[2];
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number <= 0) {
    return null;
  }
  return {
    owner,
    repo,
    number,
    prId: makePrId(owner, repo, number),
  };
}

/**
 * Formats a GitHub PR deep-link parameter value (`owner/repo#number`).
 */
export function formatPrDeepLinkParam(
  owner: string,
  repo: string,
  number: number,
): string {
  return `${owner}/${repo}#${number}`;
}

/**
 * Builds the next relative URL for `history.replaceState` when the selected
 * target changes, setting `?pr=` or `?local=`, clearing the opposite param,
 * and preserving unrelated query parameters and `hash`.
 */
export function buildTargetDeepLinkUrl(
  loc: { pathname: string; search: string; hash: string },
  target:
    | { kind: 'pr'; owner: string; repo: string; number: number }
    | { kind: 'local'; workspaceId: string },
): string {
  const params = new URLSearchParams(loc.search);
  if (target.kind === 'pr') {
    params.set('pr', formatPrDeepLinkParam(target.owner, target.repo, target.number));
    params.delete('local');
  } else {
    params.set('local', target.workspaceId);
    params.delete('pr');
  }
  const qs = params.toString();
  return `${loc.pathname}${qs ? `?${qs}` : ''}${loc.hash}`;
}

/**
 * Finds the next PR classified as `Needs Review` after `currentPrId` in
 * `orderedPrs`, wrapping around to the start if needed.
 */
export function findNextNeedsReviewPr(
  orderedPrs: InboxPullRequest[],
  currentPrId: string,
  viewerLogin?: string | null,
): InboxPullRequest | null {
  if (orderedPrs.length === 0) return null;
  const idx = orderedPrs.findIndex((p) => p.id === currentPrId);
  if (idx === -1) {
    return (
      orderedPrs.find(
        (p) =>
          p.id !== currentPrId &&
          classifyPrTurnStatus(p, viewerLogin) === 'Needs Review',
      ) ?? null
    );
  }
  for (let offset = 1; offset < orderedPrs.length; offset++) {
    const candidate = orderedPrs[(idx + offset) % orderedPrs.length];
    if (
      candidate &&
      candidate.id !== currentPrId &&
      classifyPrTurnStatus(candidate, viewerLogin) === 'Needs Review'
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * Counts active secondary inbox filters stored inside the pure Filter popover.
 * Excludes visible controls (scope, status pills, search, groupBy, sortBy).
 */
export function countActiveSecondaryFilters(opts: {
  aiVerdictFilter: InboxAiVerdictFilter | null;
  sizeFilter: PrSizeTier | null;
  repoFilter: string | null;
  hideDrafts: boolean;
  hideBots: boolean;
}): number {
  let count = 0;
  if (opts.aiVerdictFilter) count += 1;
  if (opts.sizeFilter) count += 1;
  if (opts.repoFilter) count += 1;
  if (opts.hideDrafts) count += 1;
  if (opts.hideBots) count += 1;
  return count;
}

/**
 * Toggles a human turn-status pill: clicking the already-active status clears
 * it back to `'All'`.
 */
export function toggleInboxStatusFilter(
  current: InboxStatusFilter,
  clicked: Exclude<InboxStatusFilter, 'All'>,
): InboxStatusFilter {
  return current === clicked ? 'All' : clicked;
}

/**
 * Merges `smallest` / `largest` into one size-sort toggle: first click sorts
 * smallest-first, clicking again flips to largest-first.
 */
export function toggleSizeSort(current: InboxSortBy): InboxSortBy {
  return current === 'smallest' ? 'largest' : 'smallest';
}

/**
 * Compact display label for the inbox Group By trigger.
 */
export function formatInboxGroupLabel(groupBy: InboxGroupBy): string {
  switch (groupBy) {
    case 'repo':
      return 'Repo';
    case 'status':
      return 'Status';
    case 'none':
      return 'Flat';
  }
}

/**
 * Compact display label for the inbox Sort By trigger.
 */
export function formatInboxSortLabel(sortBy: InboxSortBy): string {
  switch (sortBy) {
    case 'updated':
      return 'Updated';
    case 'priority':
      return 'Priority';
    case 'ai_verdict':
      return 'AI Verdict';
    case 'smallest':
      return 'Size ↑';
    case 'largest':
      return 'Size ↓';
  }
}
