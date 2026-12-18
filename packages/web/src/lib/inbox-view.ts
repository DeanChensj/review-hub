import type { ReviewVerdict } from '@review-hub/shared';
import type { InboxPullRequest } from './api.js';

export type InboxStatusFilter =
  | 'All'
  | 'Needs Work'
  | 'LGTM with Nits'
  | 'LGTM'
  | 'Unreviewed'
  | 'Starred';

export type InboxGroupBy = 'repo' | 'status' | 'none';
export type InboxSortBy = 'updated' | 'priority' | 'smallest' | 'largest';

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
  const q = opts.search.trim().toLowerCase();
  const repoLower = opts.repoFilter?.toLowerCase() ?? null;

  return prs.filter((pr) => {
    if (opts.hideDrafts && pr.isDraft) return false;
    if (repoLower && repoSlugOf(pr).toLowerCase() !== repoLower) return false;

    const verdict = pr.localState?.latestVerdict ?? null;
    const starred = pr.localState?.starred ?? false;

    if (opts.statusFilter === 'Starred' && !starred) return false;
    if (opts.statusFilter === 'Unreviewed' && verdict !== null) return false;
    if (
      (opts.statusFilter === 'Needs Work' ||
        opts.statusFilter === 'LGTM with Nits' ||
        opts.statusFilter === 'LGTM') &&
      verdict !== opts.statusFilter
    ) {
      return false;
    }

    if (!q) return true;
    return (
      pr.title.toLowerCase().includes(q) ||
      `${repoSlugOf(pr)}#${pr.number}`.toLowerCase().includes(q) ||
      pr.author.login.toLowerCase().includes(q)
    );
  });
}

/**
 * Sorts inbox PRs according to the selected sort key without mutating the input array.
 */
export function sortInboxPrs(
  prs: InboxPullRequest[],
  sortBy: InboxSortBy,
): InboxPullRequest[] {
  return [...prs].sort((a, b) => {
    if (sortBy === 'smallest') {
      const diff = diffSize(a) - diffSize(b);
      if (diff !== 0) return diff;
    } else if (sortBy === 'largest') {
      const diff = diffSize(b) - diffSize(a);
      if (diff !== 0) return diff;
    } else if (sortBy === 'priority') {
      const starDiff =
        Number(Boolean(b.localState?.starred)) -
        Number(Boolean(a.localState?.starred));
      if (starDiff !== 0) return starDiff;

      const draftDiff = Number(a.isDraft) - Number(b.isDraft);
      if (draftDiff !== 0) return draftDiff;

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
  { key: 'Needs Work', label: 'Needs Work' },
  { key: 'Unreviewed', label: 'Unreviewed' },
  { key: 'LGTM with Nits', label: 'LGTM with Nits' },
  { key: 'LGTM', label: 'LGTM' },
];

/**
 * Groups pre-sorted PRs by repository, review status, or leaves them flat.
 * Grouping by repo automatically degrades to flat when 0 or 1 repository is present.
 */
export function groupInboxPrs(
  sortedPrs: InboxPullRequest[],
  groupBy: InboxGroupBy,
): InboxGroup[] {
  if (groupBy === 'none') {
    return [{ key: '__flat__', label: '', prs: sortedPrs }];
  }

  if (groupBy === 'status') {
    const buckets = new Map<string, InboxPullRequest[]>();
    for (const pr of sortedPrs) {
      const key = pr.localState?.latestVerdict ?? 'Unreviewed';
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
