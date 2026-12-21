import type { ReviewSkillSelection } from '@review-hub/shared';
import { BookOpen, FolderPlus, Trash2, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { SkillsResponse } from '../lib/api.js';
import { normalizeReviewSkill } from '../lib/review-skill.js';
import { ReviewSkillSelector } from './ReviewSkillSelector.js';

interface ReviewSkillsModalProps {
  skillsConfig: SkillsResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSaveConfig: (patch: {
    defaultReviewSkill?: ReviewSkillSelection;
    extraSkillDirs?: string[];
  }) => Promise<SkillsResponse>;
  onClose: () => void;
}

export const ReviewSkillsModal: React.FC<ReviewSkillsModalProps> = ({
  skillsConfig,
  loading,
  onRefresh,
  onSaveConfig,
  onClose,
}) => {
  const [newPath, setNewPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const defaultSkill = normalizeReviewSkill(skillsConfig?.defaultReviewSkill);
  const extraSkillDirs = skillsConfig?.extraSkillDirs ?? [];
  const localSkills = (skillsConfig?.skills ?? []).filter((s) => s.source === 'local');

  const runSave = async (patch: {
    defaultReviewSkill?: ReviewSkillSelection;
    extraSkillDirs?: string[];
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review Skills Settings"
        className="rh-popover-in w-full max-w-lg rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--rh-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--rh-accent)]" />
            <div>
              <h2 className="text-[13.5px] font-semibold text-[var(--rh-text)]">
                Review Skills
              </h2>
              <p className="text-[11px] text-[var(--rh-muted)]">
                Default skill &amp; extra local paths. Repo rules (AGENTS.md / CLAUDE.md) stay enabled.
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

        <div className="space-y-4 p-5 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <ReviewSkillSelector
            idPrefix="rh-global-skill"
            value={defaultSkill}
            onChange={(next) => void runSave({ defaultReviewSkill: next })}
            skills={localSkills}
            allowRepoSkills={false}
            loading={loading}
            onRefresh={() => void onRefresh()}
            disabled={saving}
          />

          <div className="space-y-2 border-t border-[var(--rh-border)] pt-4">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Local Skill Paths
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
          </div>
        </div>
      </div>
    </div>
  );
};
