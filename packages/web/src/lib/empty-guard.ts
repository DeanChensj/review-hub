import type { InboxScope } from '@review-hub/shared';
import type { PrSizeTier } from './format-meta.js';
import type { InboxAiVerdictFilter, InboxStatusFilter } from './inbox-view.js';

export interface EmptyInboxInput {
  loading: boolean;
  totalPrCount: number;
  scope: InboxScope;
  search: string;
  statusFilter: InboxStatusFilter;
  repoFilter: string | null;
  hideDrafts: boolean;
  hideBots?: boolean;
  sizeFilter: PrSizeTier | null;
  aiVerdictFilter: InboxAiVerdictFilter | null;
}

export interface EmptyInboxGuidance {
  kind: 'loading' | 'filtered_out' | 'narrow_scope' | 'empty';
  title: string;
  description: string;
  activeFilters: string[];
  canResetFilters: boolean;
  canSwitchToAll: boolean;
}

export function describeEmptyInboxState(
  input: EmptyInboxInput,
): EmptyInboxGuidance {
  const activeFilters: string[] = [];
  const trimmedSearch = input.search.trim();
  if (trimmedSearch) {
    activeFilters.push(`Search: "${trimmedSearch}"`);
  }
  if (input.statusFilter !== 'All') {
    activeFilters.push(`Status: ${input.statusFilter}`);
  }
  if (input.repoFilter) {
    activeFilters.push(`Repo: ${input.repoFilter}`);
  }
  if (input.hideDrafts) {
    activeFilters.push('Drafts hidden');
  }
  if (input.hideBots) {
    activeFilters.push('Bots hidden');
  }
  if (input.sizeFilter) {
    activeFilters.push(`Size: ${input.sizeFilter}`);
  }
  if (input.aiVerdictFilter) {
    activeFilters.push(`Verdict: ${input.aiVerdictFilter}`);
  }

  if (input.loading) {
    return {
      kind: 'loading',
      title: 'Loading PR inbox...',
      description: '',
      activeFilters,
      canResetFilters: false,
      canSwitchToAll: false,
    };
  }

  if (input.totalPrCount > 0) {
    return {
      kind: 'filtered_out',
      title: 'No matching pull requests',
      description: `${input.totalPrCount} pull request${input.totalPrCount === 1 ? '' : 's'} hidden by active filters.`,
      activeFilters,
      canResetFilters: true,
      canSwitchToAll: input.scope !== 'all',
    };
  }

  if (input.scope !== 'all') {
    const scopeTitles: Record<Exclude<InboxScope, 'all'>, string> = {
      requested: 'No review requests right now',
      authored: 'No open PRs authored by you',
      my_repos: 'No open PRs in your repositories',
    };
    return {
      kind: 'narrow_scope',
      title: scopeTitles[input.scope],
      description:
        input.scope === 'my_repos'
          ? 'Switch to All or watch a repository to pull in open PRs.'
          : 'Switch to All to view other open pull requests in your queue.',
      activeFilters,
      canResetFilters: activeFilters.length > 0,
      canSwitchToAll: true,
    };
  }

  return {
    kind: 'empty',
    title: 'Inbox is clear',
    description:
      'No open pull requests found. Paste a PR URL, watch a repo, or add a local repository to review.',
    activeFilters,
    canResetFilters: activeFilters.length > 0,
    canSwitchToAll: false,
  };
}
