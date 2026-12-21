import {
  type InboxScope,
  makeLocalRepoSkillKey,
  type ReviewSkillCatalogItem,
  type ReviewSkillSelection,
} from '@review-hub/shared';
import { BookOpen, ChevronDown, ChevronRight, Filter } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { InboxLocalTarget, InboxPullRequest } from '../lib/api.js';
import type { PrSizeTier } from '../lib/format-meta.js';
import {
  INBOX_DEFAULT_LIMIT,
  INBOX_MAX_LIMIT,
  type InboxAiVerdictFilter,
  type InboxGroup,
  type InboxStatusFilter,
  isPrAuthoredByViewer,
  type PrStackInfo,
} from '../lib/inbox-view.js';
import type { PrCardJobStatus } from '../lib/job-state.js';
import { formatSkillLabel } from '../lib/review-skill.js';
import { EmptyResultGuard } from './inbox/EmptyResultGuard.js';
import { InboxLocalCard } from './inbox/InboxLocalCard.js';
import { InboxPrCard } from './inbox/InboxPrCard.js';
import {
  type RepoSkillPickerTarget,
  RepoSkillPopover,
} from './inbox/RepoSkillPopover.js';

interface ReviewInboxProps {
  groups: InboxGroup[];
  filteredPrCount: number;
  totalPrCount?: number;
  filteredLocalTargets: InboxLocalTarget[];
  stackMap: Map<string, PrStackInfo>;
  repoLabelBySlug: Map<string, string>;
  effectiveRepoFilter: string | null;
  showRepoEyebrow: boolean;
  selectedPrId: string | null;
  jobStatusByPrId?: Record<string, PrCardJobStatus>;
  collapsedGroups?: Set<string>;
  onToggleGroupCollapsed?: (key: string) => void;
  loading: boolean;
  scope?: InboxScope;
  search?: string;
  statusFilter?: InboxStatusFilter;
  hideDrafts?: boolean;
  hideBots?: boolean;
  viewerLogin?: string | null;
  sizeFilter?: PrSizeTier | null;
  aiVerdictFilter?: InboxAiVerdictFilter | null;
  inboxLimit?: number;
  inboxTruncated?: boolean;
  onLoadMoreInbox?: () => void;
  onSwitchToAllScope?: () => void;
  onRefresh?: () => void;
  onResetAllFilters: () => void;
  onToggleRepoFilter: (slug: string) => void;
  onSelectPr: (pr: InboxPullRequest) => void;
  onSelectLocalTarget?: (target: InboxLocalTarget) => void;
  onToggleLocalStar?: (target: InboxLocalTarget, starred: boolean) => void;
  onRemoveLocalRepo?: (target: InboxLocalTarget) => Promise<void>;
  onToggleStar: (pr: InboxPullRequest, starred: boolean) => void;
  repoReviewSkills?: Record<string, ReviewSkillSelection>;
  globalDefaultReviewSkill?: ReviewSkillSelection;
  localSkills?: ReviewSkillCatalogItem[];
  onSaveRepoReviewSkill?: (
    repoKey: string,
    repoLabel: string,
    skill: ReviewSkillSelection | null,
  ) => Promise<void>;
}

function readStoredStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

export const ReviewInbox: React.FC<ReviewInboxProps> = ({
  groups,
  filteredPrCount,
  totalPrCount = filteredPrCount,
  filteredLocalTargets,
  stackMap,
  repoLabelBySlug,
  effectiveRepoFilter,
  showRepoEyebrow,
  selectedPrId,
  jobStatusByPrId,
  collapsedGroups: externalCollapsedGroups,
  onToggleGroupCollapsed: externalToggleGroupCollapsed,
  loading,
  scope = 'all',
  search = '',
  statusFilter = 'All',
  hideDrafts = false,
  hideBots = false,
  viewerLogin = null,
  sizeFilter = null,
  aiVerdictFilter = null,
  inboxLimit = INBOX_DEFAULT_LIMIT,
  inboxTruncated = false,
  onLoadMoreInbox,
  onSwitchToAllScope,
  onRefresh,
  onResetAllFilters,
  onToggleRepoFilter,
  onSelectPr,
  onSelectLocalTarget,
  onToggleLocalStar,
  onRemoveLocalRepo,
  onToggleStar,
  repoReviewSkills,
  globalDefaultReviewSkill = { mode: 'auto' },
  localSkills = [],
  onSaveRepoReviewSkill,
}) => {
  const [internalCollapsedGroups, setInternalCollapsedGroups] = useState<Set<string>>(
    () => new Set(readStoredStringArray('rh-inbox-collapsed-groups')),
  );
  const [activeSkillPicker, setActiveSkillPicker] =
    useState<RepoSkillPickerTarget | null>(null);

  useEffect(() => {
    if (!externalCollapsedGroups) {
      writeStored(
        'rh-inbox-collapsed-groups',
        JSON.stringify(Array.from(internalCollapsedGroups)),
      );
    }
  }, [internalCollapsedGroups, externalCollapsedGroups]);

  const collapsedGroups = externalCollapsedGroups ?? internalCollapsedGroups;
  const toggleGroupCollapsed = (key: string) => {
    if (externalToggleGroupCollapsed) {
      externalToggleGroupCollapsed(key);
      return;
    }
    setInternalCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <aside className="flex h-full w-[288px] shrink-0 flex-col border-r border-[var(--rh-border)] bg-[var(--rh-surface)] xl:w-[312px] 2xl:w-[340px]">
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--rh-border)]">
        {filteredLocalTargets.length > 0 && onSelectLocalTarget && (
          <div className="divide-y divide-[var(--rh-border)]">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-1 bg-[var(--rh-surface)]/92 px-2.5 py-1.5 backdrop-blur-md">
              <button
                type="button"
                onClick={() => toggleGroupCollapsed('__local__')}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {collapsedGroups.has('__local__') ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                )}
                <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--rh-text)]">
                  Local
                </span>
                <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                  {filteredLocalTargets.length}
                </span>
              </button>
            </div>
            {!collapsedGroups.has('__local__') &&
              filteredLocalTargets.map((target) => {
                const repoKey = makeLocalRepoSkillKey(target.workspaceId);
                const saved = repoReviewSkills?.[repoKey];
                const savedSkillLabel = saved
                  ? formatSkillLabel(saved, localSkills)
                  : null;
                return (
                  <InboxLocalCard
                    key={target.id}
                    target={target}
                    selected={target.id === selectedPrId}
                    jobStatus={jobStatusByPrId?.[target.id]}
                    savedSkillLabel={savedSkillLabel}
                    skillPickerOpen={activeSkillPicker?.repoKey === repoKey}
                    onOpenSkillPicker={
                      onSaveRepoReviewSkill
                        ? (t, rect) => {
                            setActiveSkillPicker((prev) =>
                              prev?.repoKey === repoKey
                                ? null
                                : {
                                    repoKey,
                                    repoLabel: t.repoName,
                                    skillsTarget: {
                                      kind: 'local',
                                      workspaceId: t.workspaceId,
                                    },
                                    anchorRect: {
                                      top: rect.top,
                                      left: rect.left,
                                      right: rect.right,
                                      bottom: rect.bottom,
                                    },
                                  },
                            );
                          }
                        : undefined
                    }
                    onSelect={onSelectLocalTarget}
                    onToggleStar={onToggleLocalStar ?? (() => undefined)}
                    onRemovePinned={
                      target.pinned && onRemoveLocalRepo
                        ? (t) => void onRemoveLocalRepo(t)
                        : undefined
                    }
                  />
                );
              })}
          </div>
        )}
        {filteredPrCount === 0 ? (
          <EmptyResultGuard
            loading={loading}
            totalPrCount={totalPrCount}
            scope={scope}
            search={search}
            statusFilter={statusFilter}
            repoFilter={effectiveRepoFilter}
            hideDrafts={hideDrafts}
            hideBots={hideBots}
            sizeFilter={sizeFilter}
            aiVerdictFilter={aiVerdictFilter}
            compact={filteredLocalTargets.length > 0}
            onResetAllFilters={onResetAllFilters}
            onSwitchToAllScope={onSwitchToAllScope}
            onRefresh={onRefresh}
          />
        ) : (
          groups.map((group) => {
            const isFlat = group.key === '__flat__';
            const isCollapsed = !isFlat && collapsedGroups.has(group.key);
            const cards = group.prs.map((pr) => (
              <InboxPrCard
                key={pr.id}
                pr={pr}
                selected={pr.id === selectedPrId}
                showRepoEyebrow={showRepoEyebrow}
                repoShortLabel={
                  repoLabelBySlug.get(`${pr.owner}/${pr.repo}`.toLowerCase()) ??
                  pr.repo
                }
                isMine={isPrAuthoredByViewer(pr, viewerLogin)}
                showMineLabel={scope !== 'authored'}
                stackInfo={stackMap.get(pr.id)}
                jobStatus={jobStatusByPrId?.[pr.id]}
                onSelect={onSelectPr}
                onToggleStar={onToggleStar}
              />
            ));

            if (isFlat) {
              return <React.Fragment key={group.key}>{cards}</React.Fragment>;
            }

            return (
              <div key={group.key} className="divide-y divide-[var(--rh-border)]">
                <div className="group sticky top-0 z-10 flex items-center justify-between gap-1 bg-[var(--rh-surface)]/92 px-2.5 py-1.5 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(group.key)}
                    title={group.fullLabel ?? group.label}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                    )}
                    <span className="truncate font-mono text-[11px] font-semibold text-[var(--rh-text)]">
                      {group.label}
                    </span>
                    <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                      {group.prs.length}
                    </span>
                  </button>
                  {group.repoSlug && (() => {
                    const repoKey = group.repoSlug.toLowerCase();
                    const firstPr = group.prs[0];
                    const saved = repoReviewSkills?.[repoKey];
                    const savedLabel = saved
                      ? formatSkillLabel(saved, localSkills)
                      : null;
                    const pickerOpen = activeSkillPicker?.repoKey === repoKey;
                    const filtered =
                      effectiveRepoFilter?.toLowerCase() === repoKey;
                    return (
                      <div className="flex shrink-0 items-center gap-0.5">
                        {onSaveRepoReviewSkill && firstPr &&
                          (savedLabel ? (
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                setActiveSkillPicker((prev) =>
                                  prev?.repoKey === repoKey
                                    ? null
                                    : {
                                        repoKey,
                                        repoLabel:
                                          group.fullLabel ?? group.label,
                                        skillsTarget: {
                                          kind: 'pr',
                                          owner: firstPr.owner,
                                          repo: firstPr.repo,
                                          number: firstPr.number,
                                        },
                                        anchorRect: {
                                          top: rect.top,
                                          left: rect.left,
                                          right: rect.right,
                                          bottom: rect.bottom,
                                        },
                                      },
                                );
                              }}
                              title={`Repo review skill: ${savedLabel} (click to change)`}
                              aria-label={`Change review skill for ${group.fullLabel ?? group.label}`}
                              className="inline-flex max-w-[76px] items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                            >
                              <BookOpen className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{savedLabel}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                setActiveSkillPicker((prev) =>
                                  prev?.repoKey === repoKey
                                    ? null
                                    : {
                                        repoKey,
                                        repoLabel:
                                          group.fullLabel ?? group.label,
                                        skillsTarget: {
                                          kind: 'pr',
                                          owner: firstPr.owner,
                                          repo: firstPr.repo,
                                          number: firstPr.number,
                                        },
                                        anchorRect: {
                                          top: rect.top,
                                          left: rect.left,
                                          right: rect.right,
                                          bottom: rect.bottom,
                                        },
                                      },
                                );
                              }}
                              title={`Set review skill for ${group.fullLabel ?? group.label}`}
                              aria-label={`Set review skill for ${group.fullLabel ?? group.label}`}
                              className={`rounded p-0.5 transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] ${
                                pickerOpen
                                  ? 'text-[var(--rh-accent)] opacity-100'
                                  : 'text-[var(--rh-muted)] opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
                              }`}
                            >
                              <BookOpen className="h-3 w-3" />
                            </button>
                          ))}
                        <button
                          type="button"
                          onClick={() => onToggleRepoFilter(group.repoSlug!)}
                          title={
                            filtered
                              ? 'Show all repos'
                              : `Only show ${group.fullLabel ?? group.label}`
                          }
                          aria-label={`Filter to ${group.fullLabel ?? group.label}`}
                          className={`rounded p-0.5 transition ${
                            filtered
                              ? 'text-[var(--rh-accent)]'
                              : 'text-[var(--rh-muted)] opacity-0 hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] focus-visible:opacity-100 group-hover:opacity-100'
                          }`}
                        >
                          <Filter className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })()}
                </div>
                {!isCollapsed && cards}
              </div>
            );
          })
        )}
        {inboxTruncated && !loading && (
          <div className="flex flex-col items-center gap-1.5 bg-[var(--rh-surface-2)]/35 px-3 py-2.5 text-center text-[11px] text-[var(--rh-muted)]">
            {inboxLimit < INBOX_MAX_LIMIT && onLoadMoreInbox ? (
              <>
                <span>Showing latest {totalPrCount} PRs</span>
                <button
                  type="button"
                  onClick={onLoadMoreInbox}
                  className="rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--rh-text)] transition hover:bg-[var(--rh-surface-hover)]"
                >
                  Load more
                </button>
              </>
            ) : (
              <span>
                Showing latest {totalPrCount} PRs ({INBOX_MAX_LIMIT}-item cap).
                Narrow by repo or scope.
              </span>
            )}
          </div>
        )}
      </div>
      {activeSkillPicker && onSaveRepoReviewSkill && (
        <RepoSkillPopover
          target={activeSkillPicker}
          currentSelection={repoReviewSkills?.[activeSkillPicker.repoKey]}
          globalDefault={globalDefaultReviewSkill}
          localSkillsFallback={localSkills}
          onSelect={onSaveRepoReviewSkill}
          onClose={() => setActiveSkillPicker(null)}
        />
      )}
    </aside>
  );
};
