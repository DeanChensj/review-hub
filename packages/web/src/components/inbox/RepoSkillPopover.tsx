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
  GitBranch,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchSkills, type SkillsTarget } from '../../lib/api.js';
import {
  formatSkillLabel,
  mergeLocalSkillsIntoCatalog,
  normalizeReviewSkill,
  partitionReviewSkills,
  reviewSkillEquals,
} from '../../lib/review-skill.js';

export interface RepoSkillPickerTarget {
  repoKey: string;
  repoLabel: string;
  skillsTarget: SkillsTarget;
  anchorRect: { top: number; left: number; right: number; bottom: number };
}

interface RepoSkillPopoverProps {
  target: RepoSkillPickerTarget;
  currentSelection?: ReviewSkillSelection;
  globalDefault: ReviewSkillSelection;
  localSkillsFallback: ReviewSkillCatalogItem[];
  onSelect: (
    repoKey: string,
    repoLabel: string,
    skill: ReviewSkillSelection | null,
  ) => Promise<void>;
  onClose: () => void;
}

const POPOVER_WIDTH = 288;
const POPOVER_EST_HEIGHT = 320;

const SOURCE_BADGE_CLASS = {
  repo: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  local: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
} as const;

const SOURCE_ICON_CLASS = {
  repo: 'text-emerald-600 dark:text-emerald-400',
  local: 'text-sky-600 dark:text-sky-400',
} as const;

export const RepoSkillPopover: React.FC<RepoSkillPopoverProps> = ({
  target,
  currentSelection,
  globalDefault,
  localSkillsFallback,
  onSelect,
  onClose,
}) => {
  const [skills, setSkills] = useState<ReviewSkillCatalogItem[]>(localSkillsFallback);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [otherExpanded, setOtherExpanded] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const normalizedCurrent = useMemo(
    () => (currentSelection ? normalizeReviewSkill(currentSelection) : undefined),
    [currentSelection],
  );
  const normalizedGlobal = useMemo(
    () => normalizeReviewSkill(globalDefault),
    [globalDefault],
  );
  const { relevantRepo, relevantLocal, otherSkills } = useMemo(
    () => partitionReviewSkills(skills, true),
    [skills],
  );

  const localSkillsFallbackRef = useRef(localSkillsFallback);
  localSkillsFallbackRef.current = localSkillsFallback;

  const skillsTargetKind = target.skillsTarget.kind;
  const skillsOwner =
    target.skillsTarget.kind === 'pr' ? target.skillsTarget.owner : '';
  const skillsRepo =
    target.skillsTarget.kind === 'pr' ? target.skillsTarget.repo : '';
  const skillsNumber =
    target.skillsTarget.kind === 'pr' ? target.skillsTarget.number : 0;
  const skillsWorkspaceId =
    target.skillsTarget.kind === 'local' ? target.skillsTarget.workspaceId : '';

  useEffect(() => {
    setSkills(localSkillsFallbackRef.current);
  }, [target.repoKey]);

  useEffect(() => {
    setSkills((prev) => mergeLocalSkillsIntoCatalog(prev, localSkillsFallback));
  }, [localSkillsFallback]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const reqTarget: SkillsTarget =
      skillsTargetKind === 'pr'
        ? { kind: 'pr', owner: skillsOwner, repo: skillsRepo, number: skillsNumber }
        : { kind: 'local', workspaceId: skillsWorkspaceId };
    fetchSkills(reqTarget)
      .then((res) => {
        if (!active) return;
        setSkills(res.skills);
      })
      .catch(() => {
        // Keep fallback local skills if repo scan fails
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    target.repoKey,
    skillsTargetKind,
    skillsOwner,
    skillsRepo,
    skillsNumber,
    skillsWorkspaceId,
  ]);

  useEffect(() => {
    const matchesOther =
      normalizedCurrent?.mode === 'skill' &&
      otherSkills.some(
        (s) =>
          s.source === normalizedCurrent.source &&
          s.path === normalizedCurrent.path,
      );
    if (matchesOther) {
      setOtherExpanded(true);
    }
  }, [normalizedCurrent, otherSkills]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const positionStyle = useMemo<React.CSSProperties>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const left = Math.max(8, Math.min(target.anchorRect.left, vw - POPOVER_WIDTH - 8));
    if (target.anchorRect.bottom + POPOVER_EST_HEIGHT > vh && target.anchorRect.top > 180) {
      return {
        left,
        bottom: Math.max(8, vh - target.anchorRect.top + 6),
      };
    }
    return {
      left,
      top: Math.max(8, Math.min(target.anchorRect.bottom + 6, vh - 120)),
    };
  }, [target.anchorRect]);

  const choose = async (next: ReviewSkillSelection | null, closeAfter = true) => {
    if (saving) return;
    if (next === null && normalizedCurrent === undefined) {
      if (closeAfter) onClose();
      return;
    }
    if (
      next !== null &&
      normalizedCurrent !== undefined &&
      reviewSkillEquals(next, normalizedCurrent)
    ) {
      if (closeAfter) onClose();
      return;
    }
    setSaving(true);
    try {
      await onSelect(target.repoKey, target.repoLabel, next);
      if (closeAfter) onClose();
    } finally {
      setSaving(false);
    }
  };

  const renderSkillOption = (
    item: ReviewSkillCatalogItem,
    opts?: { showSourceBadge?: boolean },
  ) => {
    const active =
      normalizedCurrent?.mode === 'skill' &&
      normalizedCurrent.source === item.source &&
      normalizedCurrent.path === item.path;
    const keepBuiltin =
      normalizedCurrent?.mode === 'skill' &&
      Boolean(normalizedCurrent.includeBuiltinRubric);
    return (
      <button
        key={`${item.source}:${item.path}`}
        type="button"
        disabled={saving}
        onClick={() =>
          void choose({
            mode: 'skill',
            source: item.source,
            path: item.path,
            ...(keepBuiltin ? { includeBuiltinRubric: true } : {}),
          })
        }
        className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition disabled:opacity-50 ${
          active
            ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
            : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
        }`}
      >
        <FileCode2
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            active ? 'text-[var(--rh-accent)]' : SOURCE_ICON_CLASS[item.source]
          }`}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-[var(--rh-text)]">
              {item.label}
            </span>
            {opts?.showSourceBadge && (
              <span
                className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold uppercase ${SOURCE_BADGE_CLASS[item.source]}`}
              >
                {item.source}
              </span>
            )}
          </span>
          <span
            title={item.path}
            className="mt-0.5 block truncate font-mono text-[10.5px] leading-tight text-[var(--rh-muted)]"
          >
            {item.path}
          </span>
        </span>
        {active && (
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
        )}
      </button>
    );
  };

  const isLocalRepo = target.skillsTarget.kind === 'local';
  const usingGlobal = normalizedCurrent === undefined;
  const globalLabel = formatSkillLabel(normalizedGlobal, skills);

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`Review skill for ${target.repoLabel}`}
      style={positionStyle}
      onClick={(e) => e.stopPropagation()}
      className="rh-popover-in fixed z-50 flex max-h-[min(420px,calc(100vh-16px))] w-72 flex-col rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] shadow-[var(--rh-shadow-popover)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--rh-border)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {isLocalRepo ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : (
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}
          <span
            title={target.repoLabel}
            className="truncate font-mono text-[11px] font-semibold text-[var(--rh-text)]"
          >
            {target.repoLabel}
          </span>
          {loading && (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--rh-muted)]" />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close repo skill picker"
          className="shrink-0 rounded p-0.5 text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 text-xs">
        <div className="space-y-0.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void choose(null)}
            className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition disabled:opacity-50 ${
              usingGlobal
                ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
            }`}
          >
            <Sparkles
              className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                usingGlobal ? 'text-[var(--rh-accent)]' : 'text-[var(--rh-muted)]'
              }`}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-[var(--rh-text)]">
                Use global default
              </span>
              <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--rh-muted)]">
                Global: {globalLabel}
              </span>
            </span>
            {usingGlobal && (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
            )}
          </button>

          {normalizedGlobal.mode !== 'auto' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void choose({ mode: 'auto' })}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition disabled:opacity-50 ${
                normalizedCurrent && reviewSkillEquals(normalizedCurrent, { mode: 'auto' })
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-[var(--rh-text)]">
                  Auto
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--rh-muted)]">
                  Built-in + auto-discovered skills
                </span>
              </span>
              {normalizedCurrent?.mode === 'auto' && (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
              )}
            </button>
          )}

          {normalizedGlobal.mode !== 'builtin' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void choose({ mode: 'builtin' })}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition disabled:opacity-50 ${
                normalizedCurrent?.mode === 'builtin'
                  ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                  : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
              }`}
            >
              <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-[var(--rh-text)]">
                  Built-in Default
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--rh-muted)]">
                  Review Hub default rubric only
                </span>
              </span>
              {normalizedCurrent?.mode === 'builtin' && (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
              )}
            </button>
          )}
        </div>

        {relevantRepo.length > 0 && (
          <>
            <div className="my-1.5 border-t border-[var(--rh-border)]" />
            <div className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              <GitBranch className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              <span>Repository</span>
            </div>
            <div className="space-y-0.5">
              {relevantRepo.map((item) => renderSkillOption(item))}
            </div>
          </>
        )}

        {relevantLocal.length > 0 && (
          <>
            <div className="my-1.5 border-t border-[var(--rh-border)]" />
            <div className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              <FolderOpen className="h-3 w-3 text-sky-600 dark:text-sky-400" />
              <span>Local</span>
            </div>
            <div className="space-y-0.5">
              {relevantLocal.map((item) => renderSkillOption(item))}
            </div>
          </>
        )}

        {otherSkills.length > 0 && (
          <>
            <div className="my-1.5 border-t border-[var(--rh-border)]" />
            <button
              type="button"
              aria-expanded={otherExpanded}
              onClick={() => setOtherExpanded((v) => !v)}
              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text-secondary)]"
            >
              <ChevronRight
                className={`h-3 w-3 shrink-0 transition-transform ${
                  otherExpanded ? 'rotate-90' : ''
                }`}
              />
              <span>Other skills ({otherSkills.length})</span>
            </button>
            {otherExpanded && (
              <div className="mt-0.5 space-y-0.5">
                {otherSkills.map((item) =>
                  renderSkillOption(item, { showSourceBadge: true }),
                )}
              </div>
            )}
          </>
        )}
      </div>

      {normalizedCurrent?.mode === 'skill' && (
        <div className="shrink-0 border-t border-[var(--rh-border)] px-3 py-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--rh-text-secondary)]">
            <input
              type="checkbox"
              disabled={saving}
              checked={Boolean(normalizedCurrent.includeBuiltinRubric)}
              onChange={(e) =>
                void choose(
                  {
                    ...normalizedCurrent,
                    includeBuiltinRubric: e.target.checked || undefined,
                  },
                  false,
                )
              }
              className="h-3 w-3 accent-[var(--rh-accent)]"
            />
            <span>Also include built-in rubric</span>
          </label>
        </div>
      )}
    </div>
  );
};
