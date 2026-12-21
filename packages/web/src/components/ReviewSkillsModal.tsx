import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import {
  BookOpen,
  Check,
  FolderPlus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import React, { useState } from 'react';
import type { SkillsConfigResponse } from '../lib/api.js';
import {
  normalizeReviewSkill,
  reviewSkillEquals,
} from '../lib/review-skill.js';
import { ReviewSkillSelector } from './ReviewSkillSelector.js';

interface ReviewSkillsModalProps {
  config: SkillsConfigResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onSaveConfig: (patch: {
    defaultReviewSkill?: ReviewSkillSelection;
    discoverLocalContext?: boolean;
    extraSkillDirs?: string[];
  }) => Promise<SkillsConfigResponse>;
  onClose: () => void;
}

export const ReviewSkillsModal: React.FC<ReviewSkillsModalProps> = ({
  config,
  loading,
  error,
  onRefresh,
  onSaveConfig,
  onClose,
}) => {
  const [newPath, setNewPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const defaultSkill = normalizeReviewSkill(config?.defaultReviewSkill);
  const discoverLocalContext = config?.discoverLocalContext ?? true;
  const extraSkillDirs = config?.extraSkillDirs ?? [];
  const localSkills = config?.localSkills ?? [];

  const runSave = async (
    patch: {
      defaultReviewSkill?: ReviewSkillSelection;
      discoverLocalContext?: boolean;
      extraSkillDirs?: string[];
    },
    hint: string,
  ): Promise<boolean> => {
    setSaving(true);
    setActionError(null);
    setSavedHint(null);
    try {
      await onSaveConfig(patch);
      setSavedHint(hint);
      return true;
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to save review skills config.',
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleAddExtraDir = async () => {
    const trimmed = newPath.trim();
    if (!trimmed) return;
    if (extraSkillDirs.includes(trimmed)) {
      setNewPath('');
      return;
    }
    const ok = await runSave(
      { extraSkillDirs: [...extraSkillDirs, trimmed] },
      'Added local skill path',
    );
    if (ok) {
      setNewPath('');
    }
  };

  const handleRemoveExtraDir = async (target: string) => {
    await runSave(
      { extraSkillDirs: extraSkillDirs.filter((d) => d !== target) },
      'Removed local skill path',
    );
  };

  const handleSetDefaultFromRow = async (item: ReviewSkillCatalogItem) => {
    const keepBuiltin =
      defaultSkill.mode === 'skill' &&
      defaultSkill.source === item.source &&
      defaultSkill.path === item.path
        ? Boolean(defaultSkill.includeBuiltinRubric)
        : false;
    await runSave(
      {
        defaultReviewSkill: {
          mode: 'skill',
          source: item.source,
          path: item.path,
          ...(keepBuiltin ? { includeBuiltinRubric: true } : {}),
        },
      },
      `Default set to ${item.label}`,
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
        className="rh-popover-in w-full max-w-2xl rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--rh-border)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BookOpen className="h-4 w-4 shrink-0 text-[var(--rh-accent)]" />
            <div className="min-w-0">
              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
                Review Skills
              </h2>
              <p className="text-[11px] text-[var(--rh-muted)]">
                Configure the default review skill &amp; local skill directories. Repo rules (AGENTS.md / CLAUDE.md) stay enabled.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {savedHint && !saving && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                <Check className="h-3 w-3" />
                {savedHint}
              </span>
            )}
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading || saving}
              title="Rescan local skills"
              aria-label="Rescan local skills"
              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close review skills settings"
              className="rounded-md p-1 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[75vh] space-y-5 overflow-y-auto p-5 text-xs">
          {(error || actionError) && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {actionError ?? error}
            </div>
          )}

          {/* Section 1: Global Default */}
          <section className="space-y-3 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-surface)] p-4">
            <ReviewSkillSelector
              idPrefix="rh-global-skill"
              value={defaultSkill}
              onChange={(next) =>
                void runSave({ defaultReviewSkill: next }, 'Saved default')
              }
              localSkills={localSkills}
              allowRepoSkills={false}
              loading={loading}
              disabled={saving}
            />

            <label className="flex cursor-pointer items-start gap-2 border-t border-[var(--rh-border)] pt-3 text-[11.5px] text-[var(--rh-text-secondary)]">
              <input
                type="checkbox"
                checked={discoverLocalContext}
                disabled={saving}
                onChange={(e) =>
                  void runSave(
                    { discoverLocalContext: e.target.checked },
                    e.target.checked
                      ? 'Enabled local discovery'
                      : 'Disabled local discovery',
                  )
                }
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--rh-accent)]"
              />
              <span>
                <span className="font-medium text-[var(--rh-text)]">
                  Auto-discover local skills &amp; agent MDs
                </span>
                <span className="mt-0.5 block text-[10.5px] text-[var(--rh-muted)]">
                  Scans <code>~/.review-hub/</code>, <code>~/.claude/skills/</code>,{' '}
                  <code>~/.agents/skills/</code>, <code>~/.codex/skills/</code>,{' '}
                  <code>~/.gemini/</code>, and your extra paths below.
                </span>
              </span>
            </label>
          </section>

          {/* Section 2: Extra Local Skill Paths */}
          <section className="space-y-2.5">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Local Skill Paths (<code>extraSkillDirs</code>)
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--rh-muted)]">
                Add directories containing skills (<code>SKILL.md</code> / <code>*.md</code>) or single Markdown skill files.
              </p>
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddExtraDir();
              }}
            >
              <input
                type="text"
                value={newPath}
                disabled={saving}
                onChange={(e) => setNewPath(e.target.value)}
                placeholder="~/my-skills or ~/team/REVIEW.md"
                aria-label="Add local skill directory or file path"
                className="min-w-0 flex-1 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)] focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={saving || !newPath.trim()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--rh-btn-primary-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Add Path</span>
              </button>
            </form>

            {extraSkillDirs.length > 0 ? (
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
                      onClick={() => void handleRemoveExtraDir(dir)}
                      aria-label={`Remove ${dir}`}
                      title="Remove path"
                      className="shrink-0 rounded p-1 text-[var(--rh-muted)] transition hover:bg-rose-500/12 hover:text-rose-600 disabled:opacity-40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-[var(--rh-muted)]">
                No extra local skill paths configured yet.
              </p>
            )}
          </section>

          {/* Section 3: Discovered Local Skills */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Discovered Local Skills ({localSkills.length})
              </h3>
            </div>

            {localSkills.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--rh-border-strong)] bg-[var(--rh-bg)] px-4 py-6 text-center">
                <p className="text-xs font-medium text-[var(--rh-text)]">
                  No local skills detected
                </p>
                <p className="mt-1 text-[11px] text-[var(--rh-muted)]">
                  Add a path above, place custom rules in <code>~/.review-hub/REVIEW.md</code>, or run{' '}
                  <code>review-hub skill --init</code>.
                </p>
              </div>
            ) : (
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {localSkills.map((item) => {
                  const isDefault = reviewSkillEquals(defaultSkill, {
                    mode: 'skill',
                    source: item.source,
                    path: item.path,
                    ...(defaultSkill.mode === 'skill' &&
                    defaultSkill.includeBuiltinRubric
                      ? { includeBuiltinRubric: true }
                      : {}),
                  });
                  return (
                    <div
                      key={item.id}
                      className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 ${
                        isDefault
                          ? 'border-[var(--rh-accent-border)] bg-[var(--rh-accent-soft)]/50'
                          : 'border-[var(--rh-border)] bg-[var(--rh-bg)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11.5px] font-semibold text-[var(--rh-text)]">
                            {item.label}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase ${
                              item.reviewRelevant
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'bg-[var(--rh-surface-2)] text-[var(--rh-muted)]'
                            }`}
                          >
                            {item.reviewRelevant ? 'review' : 'general'}
                          </span>
                          {item.origin && (
                            <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--rh-muted)]">
                              {item.origin}
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[var(--rh-text-secondary)]">
                          {item.path}
                        </div>
                        {item.description && (
                          <p className="line-clamp-2 text-[10.5px] leading-snug text-[var(--rh-muted)]">
                            {item.description}
                          </p>
                        )}
                      </div>

                      {isDefault ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--rh-accent-soft)] px-2 py-1 text-[10.5px] font-medium text-[var(--rh-accent)]">
                          <Check className="h-3 w-3" />
                          Default
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSetDefaultFromRow(item)}
                          className="shrink-0 rounded-md border border-[var(--rh-border)] bg-[var(--rh-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--rh-text-secondary)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)] disabled:opacity-40"
                        >
                          Set Default
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[10.5px] leading-relaxed text-[var(--rh-muted)]">
              Repository skills under <code>.agents/skills</code>, <code>.claude/skills</code>, <code>skills/</code>,{' '}
              <code>REVIEW.md</code>, and <code>.github/review*.md</code> are scanned per PR or local workspace and can be switched right before running a review.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};
