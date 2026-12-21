import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import {
  BookOpen,
  Check,
  ChevronRight,
  FileCode2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { SkillsResponse } from '../lib/api.js';
import {
  formatSkillLabel,
  normalizeReviewSkill,
  partitionReviewSkills,
} from '../lib/review-skill.js';

interface ReviewSkillsModalProps {
  skillsConfig: SkillsResponse | null;
  localRepoNamesByKey?: Record<string, string>;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSaveConfig: (patch: {
    defaultReviewSkill?: ReviewSkillSelection;
    extraSkillDirs?: string[];
    repoReviewSkill?: { repoKey: string; skill: ReviewSkillSelection | null };
  }) => Promise<SkillsResponse>;
  onClose: () => void;
}

export const ReviewSkillsModal: React.FC<ReviewSkillsModalProps> = ({
  skillsConfig,
  localRepoNamesByKey,
  loading,
  onRefresh,
  onSaveConfig,
  onClose,
}) => {
  const [newPath, setNewPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultSkill = useMemo(
    () => normalizeReviewSkill(skillsConfig?.defaultReviewSkill),
    [skillsConfig?.defaultReviewSkill],
  );
  const extraSkillDirs = skillsConfig?.extraSkillDirs ?? [];
  const repoOverrideEntries = useMemo(
    () =>
      Object.entries(skillsConfig?.repoReviewSkills ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      ),
    [skillsConfig?.repoReviewSkills],
  );
  const localSkills = useMemo(
    () => (skillsConfig?.skills ?? []).filter((s) => s.source === 'local'),
    [skillsConfig?.skills],
  );
  const { relevantLocal, otherSkills } = useMemo(
    () => partitionReviewSkills(localSkills, false),
    [localSkills],
  );
  const defaultMatchesOther =
    defaultSkill.mode === 'skill' &&
    defaultSkill.source === 'local' &&
    otherSkills.some((s) => s.path === defaultSkill.path);
  const [otherExpanded, setOtherExpanded] = useState(defaultMatchesOther);

  useEffect(() => {
    if (defaultMatchesOther) {
      setOtherExpanded(true);
    }
  }, [defaultMatchesOther]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const runSave = async (patch: {
    defaultReviewSkill?: ReviewSkillSelection;
    extraSkillDirs?: string[];
    repoReviewSkill?: { repoKey: string; skill: ReviewSkillSelection | null };
  }): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      await onSaveConfig(patch);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save review skills.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setError(null);
    try {
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to refresh review skills.',
      );
    }
  };

  const handleAddDir = async () => {
    const trimmed = newPath.trim();
    if (!trimmed) return;
    if (extraSkillDirs.includes(trimmed)) {
      setNewPath('');
      return;
    }
    const ok = await runSave({ extraSkillDirs: [...extraSkillDirs, trimmed] });
    if (ok) setNewPath('');
  };

  const isDefaultLocalSkill = (item: ReviewSkillCatalogItem) =>
    defaultSkill.mode === 'skill' &&
    defaultSkill.source === 'local' &&
    defaultSkill.path === item.path;

  const renderLocalSkillRow = (item: ReviewSkillCatalogItem) => {
    const isDefault = isDefaultLocalSkill(item);
    return (
      <div
        key={item.path}
        className={`flex items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 transition ${
          isDefault
            ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)]'
            : 'border-[var(--rh-border)] bg-[var(--rh-bg)]'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <FileCode2
            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
              isDefault ? 'text-[var(--rh-accent)]' : 'text-sky-600 dark:text-sky-400'
            }`}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium text-[var(--rh-text)]">
              {item.label}
            </div>
            <div
              title={item.path}
              className="mt-0.5 truncate font-mono text-[10.5px] leading-tight text-[var(--rh-muted)]"
            >
              {item.path}
            </div>
          </div>
        </div>
        {isDefault ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--rh-accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rh-accent)]">
            <Check className="h-2.5 w-2.5" />
            Default
          </span>
        ) : (
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void runSave({
                defaultReviewSkill: {
                  mode: 'skill',
                  source: 'local',
                  path: item.path,
                },
              })
            }
            className="shrink-0 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-50"
          >
            Set default
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review Skills Settings"
        className="rh-popover-in flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--rh-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--rh-accent)]" />
            <div>
              <h2 className="text-[13.5px] font-semibold text-[var(--rh-text)]">
                Review Skills
              </h2>
              <p className="text-[11px] text-[var(--rh-muted)]">
                Global fallback skill &amp; extra local skill paths. Repo rules (AGENTS.md / CLAUDE.md) stay enabled.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review skills settings"
            className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {/* 1. Global Default Skill */}
          <section className="space-y-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Global Default Skill
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (defaultSkill.mode === 'auto') return;
                  void runSave({ defaultReviewSkill: { mode: 'auto' } });
                }}
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-left transition disabled:opacity-50 ${
                  defaultSkill.mode === 'auto'
                    ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                }`}
              >
                <Sparkles
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    defaultSkill.mode === 'auto'
                      ? 'text-[var(--rh-accent)]'
                      : 'text-[var(--rh-muted)]'
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-[var(--rh-text)]">
                    Auto
                  </span>
                  <span className="mt-0.5 block text-[10.5px] leading-tight text-[var(--rh-muted)]">
                    Built-in + discovered
                  </span>
                </span>
                {defaultSkill.mode === 'auto' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                )}
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (defaultSkill.mode === 'builtin') return;
                  void runSave({ defaultReviewSkill: { mode: 'builtin' } });
                }}
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-left transition disabled:opacity-50 ${
                  defaultSkill.mode === 'builtin'
                    ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                    : 'border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-text-secondary)] hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]'
                }`}
              >
                <BookOpen
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    defaultSkill.mode === 'builtin'
                      ? 'text-[var(--rh-accent)]'
                      : 'text-[var(--rh-muted)]'
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-[var(--rh-text)]">
                    Built-in Default
                  </span>
                  <span className="mt-0.5 block text-[10.5px] leading-tight text-[var(--rh-muted)]">
                    Default rubric only
                  </span>
                </span>
                {defaultSkill.mode === 'builtin' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                )}
              </button>
            </div>

            {defaultSkill.mode === 'skill' && (
              <div className="space-y-2 rounded-lg border border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <FileCode2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--rh-text)]">
                        {formatSkillLabel(defaultSkill, localSkills)}
                      </div>
                      <div
                        title={defaultSkill.path}
                        className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--rh-muted)]"
                      >
                        {defaultSkill.path}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void runSave({ defaultReviewSkill: { mode: 'auto' } })}
                    className="shrink-0 rounded px-2 py-1 text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
                  >
                    Reset to Auto
                  </button>
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--rh-text-secondary)]">
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={Boolean(defaultSkill.includeBuiltinRubric)}
                    onChange={(e) =>
                      void runSave({
                        defaultReviewSkill: {
                          ...defaultSkill,
                          includeBuiltinRubric: e.target.checked || undefined,
                        },
                      })
                    }
                    className="h-3 w-3 accent-[var(--rh-accent)]"
                  />
                  <span>Also include built-in rubric</span>
                </label>
              </div>
            )}
          </section>

          {/* 2. Per-Repo Overrides */}
          {repoOverrideEntries.length > 0 && (
            <section className="space-y-2 border-t border-[var(--rh-border)] pt-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Per-Repo Overrides
              </div>
              <div className="space-y-1.5">
                {repoOverrideEntries.map(([repoKey, selection]) => {
                  const isLocal = repoKey.startsWith('local:');
                  const displayName = localRepoNamesByKey?.[repoKey] ?? repoKey;
                  const skillLabel = formatSkillLabel(selection, localSkills);
                  return (
                    <div
                      key={repoKey}
                      className="flex items-center justify-between gap-2.5 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        {isLocal ? (
                          <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                        ) : (
                          <GitBranch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              title={repoKey}
                              className="truncate text-xs font-medium text-[var(--rh-text)]"
                            >
                              {displayName}
                            </span>
                            <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rh-text-secondary)]">
                              {skillLabel}
                            </span>
                          </div>
                          {selection.mode === 'skill' && (
                            <div
                              title={selection.path}
                              className="mt-0.5 truncate font-mono text-[10.5px] leading-tight text-[var(--rh-muted)]"
                            >
                              [{selection.source}] {selection.path}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        title="Reset to global default"
                        aria-label={`Clear saved skill for ${displayName}`}
                        onClick={() =>
                          void runSave({
                            repoReviewSkill: { repoKey, skill: null },
                          })
                        }
                        className="shrink-0 rounded p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 3. Local Skill Paths */}
          <section className="space-y-2 border-t border-[var(--rh-border)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Local Skill Paths
              </div>
              <button
                type="button"
                disabled={loading || saving}
                onClick={() => void handleRefresh()}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                <span>Rescan</span>
              </button>
            </div>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddDir();
              }}
            >
              <input
                type="text"
                value={newPath}
                disabled={saving}
                onChange={(e) => setNewPath(e.target.value)}
                placeholder="~/my-skills or ~/team/REVIEW.md"
                aria-label="Add local skill directory or file path"
                className="min-w-0 flex-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={saving || !newPath.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-50"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </form>

            {extraSkillDirs.length > 0 && (
              <div className="space-y-1">
                {extraSkillDirs.map((dir) => (
                  <div
                    key={dir}
                    className="flex items-center justify-between gap-2 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5"
                  >
                    <span className="min-w-0 truncate font-mono text-[11px] text-[var(--rh-text-secondary)]">
                      {dir}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        void runSave({
                          extraSkillDirs: extraSkillDirs.filter((d) => d !== dir),
                        })
                      }
                      aria-label={`Remove ${dir}`}
                      className="shrink-0 rounded p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Discovered Local Skills */}
          <section className="space-y-2 border-t border-[var(--rh-border)] pt-4">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Discovered Local Skills
            </div>

            {localSkills.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--rh-border)] bg-[var(--rh-bg)] px-3 py-4 text-center text-[11px] text-[var(--rh-muted)]">
                No local skills found yet. Add a path above or click Rescan.
              </div>
            ) : (
              <div className="space-y-1.5">
                {relevantLocal.map(renderLocalSkillRow)}

                {otherSkills.length > 0 && (
                  <div className={relevantLocal.length > 0 ? 'pt-1' : ''}>
                    <button
                      type="button"
                      aria-expanded={otherExpanded}
                      onClick={() => setOtherExpanded((v) => !v)}
                      className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text-secondary)]"
                    >
                      <ChevronRight
                        className={`h-3 w-3 shrink-0 transition-transform ${
                          otherExpanded ? 'rotate-90' : ''
                        }`}
                      />
                      <span>Other local skills ({otherSkills.length})</span>
                    </button>
                    {otherExpanded && (
                      <div className="mt-1.5 space-y-1.5">
                        {otherSkills.map(renderLocalSkillRow)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
