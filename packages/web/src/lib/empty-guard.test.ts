import { describe, expect, it } from 'vitest';
import { describeEmptyInboxState } from './empty-guard.js';

const base = {
  loading: false,
  totalPrCount: 0,
  scope: 'all' as const,
  search: '',
  statusFilter: 'All' as const,
  repoFilter: null,
  hideDrafts: false,
  sizeFilter: null,
  aiVerdictFilter: null,
};

describe('describeEmptyInboxState', () => {
  it('reports loading state when inbox is fetching', () => {
    const state = describeEmptyInboxState({ ...base, loading: true, totalPrCount: 5 });
    expect(state.kind).toBe('loading');
    expect(state.title).toBe('Loading PR inbox...');
    expect(state.canResetFilters).toBe(false);
    expect(state.canSwitchToAll).toBe(false);
  });

  it('reports filtered_out with active filter labels when PRs exist but are hidden', () => {
    const state = describeEmptyInboxState({
      ...base,
      totalPrCount: 12,
      scope: 'requested',
      search: 'auth',
      statusFilter: 'Waiting',
      repoFilter: 'acme/app',
      hideDrafts: true,
      hideBots: true,
      sizeFilter: 'S',
      aiVerdictFilter: 'LGTM',
    });
    expect(state.kind).toBe('filtered_out');
    expect(state.description).toBe('12 pull requests hidden by active filters.');
    expect(state.activeFilters).toEqual([
      'Search: "auth"',
      'Status: Waiting',
      'Repo: acme/app',
      'Drafts hidden',
      'Bots hidden',
      'Size: S',
      'Verdict: LGTM',
    ]);
    expect(state.canResetFilters).toBe(true);
    expect(state.canSwitchToAll).toBe(true);
  });

  it('reports singular grammar for 1 hidden PR', () => {
    const state = describeEmptyInboxState({
      ...base,
      totalPrCount: 1,
      hideDrafts: true,
    });
    expect(state.description).toBe('1 pull request hidden by active filters.');
    expect(state.canSwitchToAll).toBe(false);
  });

  it('reports narrow_scope with tailored guidance per scope', () => {
    expect(describeEmptyInboxState({ ...base, scope: 'requested' })).toMatchObject({
      kind: 'narrow_scope',
      title: 'No review requests right now',
      canSwitchToAll: true,
      canResetFilters: false,
    });
    expect(describeEmptyInboxState({ ...base, scope: 'authored' })).toMatchObject({
      kind: 'narrow_scope',
      title: 'No open PRs authored by you',
      canSwitchToAll: true,
    });
    expect(describeEmptyInboxState({ ...base, scope: 'my_repos' })).toMatchObject({
      kind: 'narrow_scope',
      title: 'No open PRs in your repositories',
      canSwitchToAll: true,
    });
  });

  it('reports empty state when scope is all and no PRs exist', () => {
    const state = describeEmptyInboxState(base);
    expect(state.kind).toBe('empty');
    expect(state.title).toBe('Inbox is clear');
    expect(state.canResetFilters).toBe(false);
    expect(state.canSwitchToAll).toBe(false);
  });
});
