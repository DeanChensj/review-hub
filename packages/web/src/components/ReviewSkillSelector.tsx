import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FolderOpen,
  GitBranch,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTO_REVIEW_SKILL,
  formatAutoSkillSummary,
  formatSkillLabel,
  normalizeReviewSkill,
  partitionReviewSkills,
  reviewSkillEquals,
} from '../lib/review-skill.js';

interface ReviewSkillSelectorProps {
  idPrefix?: string;
  value: ReviewSkillSelection;
  onChange: (next: ReviewSkillSelection) => void;
  globalDefault?: ReviewSkillSelection;
  savedRepoSkill?: ReviewSkillSelection;
  repoLabel?: string | null;
  onSaveForRepo?: (next: ReviewSkillSelection) => Promise<void> | void;
  onClearRepoSkill?: () => Promise<void> | void;
  onSetGlobalDefault?: (next: ReviewSkillSelection) => Promise<void> | void;
  skills: ReviewSkillCatalogItem[];
  allowRepoSkills?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  onManageSkills?: () => void;
  disabled?: boolean;
}

const SOURCE_BADGE_CLASS = {
  repo: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  local: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
} as const;

const SOURCE_ICON_CLASS = {
  repo: 'text-emerald-600 dark:text-emerald-400',
  local: 'text-sky-600 dark:text-sky-400',
} as const;

export const ReviewSkillSelector: React.FC<ReviewSkillSelectorProps> = ({
  idPrefix = 'rh-skill',
  value,
  onChange,
  globalDefault,
  savedRepoSkill,
  repoLabel = null,
  onSaveForRepo,
  onClearRepoSkill,
  onSetGlobalDefault,
  skills,
  allowRepoSkills = true,
  loading = false,
  onRefresh,
  onManageSkills,
  disabled = false,
}) => {
  const normalized = useMemo(() => normalizeReviewSkill(value), [value]);
  const [open, setOpen] = useState(false);
  const [otherExpanded, setOtherExpanded] = useState(false);
  const [savingDefault, setSavingDefault] = useState(false);
  const [customSource, setCustomSource] = useState<'repo' | 'local' | null>(null);
  const [draftPath, setDraftPath] = useState('');
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);

  const visibleSkills = useMemo(
    () => (allowRepoSkills ? skills : skills.filter((s) => s.source === 'local')),
    [allowRepoSkills, skills],
  );
  const { relevantRepo, relevantLocal, otherSkills } = useMemo(
    () => partitionReviewSkills(skills, allowRepoSkills),
    [skills, allowRepoSkills],
  );
  const autoSummary = useMemo(
    () => formatAutoSkillSummary(visibleSkills),
    [visibleSkills],
  );

  const otherSkillsRef = useRef(otherSkills);
  otherSkillsRef.current = otherSkills;
  const normalizedRef = useRef(normalized);
  normalizedRef.current = normalized;

  const inCatalog =
    normalized.mode !== 'skill' ||
    visibleSkills.some(
      (s) => s.source === normalized.source && s.path === normalized.path,
    );
  const effectiveDefault =
    savedRepoSkill !== undefined
      ? normalizeReviewSkill(savedRepoSkill)
      : globalDefault !== undefined
        ? normalizeReviewSkill(globalDefault)
        : undefined;
  const hasPrOverride =
    effectiveDefault !== undefined && !reviewSkillEquals(normalized, effectiveDefault);
  const isUsingSavedRepo = !hasPrOverride && savedRepoSkill !== undefined;
  const canSaveForRepo = hasPrOverride && Boolean(onSaveForRepo) && Boolean(repoLabel);
  const canSetGlobalDefault =
    hasPrOverride &&
    !canSaveForRepo &&
    Boolean(onSetGlobalDefault) &&
    (normalized.mode !== 'skill' || normalized.source === 'local');
  const selectId = `${idPrefix}-select`;
  const keepBuiltin =
    normalized.mode === 'skill' && Boolean(normalized.includeBuiltinRubric);

  useEffect(() => {
    if (open) {
      const current = normalizedRef.current;
      const isSelectedOther =
        current.mode === 'skill' &&
        otherSkillsRef.current.some(
          (s) => s.source === current.source && s.path === current.path,
        );
      setOtherExpanded(isSelectedOther);
    }
  }, [open]);

  useEffect(() => {
    if (disabled || customSource) {
      setOpen(false);
    }
  }, [disabled, customSource]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const container = listboxRef.current;
        if (!container) return;
        const options = Array.from(
          container.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'),
        );
        if (options.length === 0) return;
        e.preventDefault();
        const activeIdx = options.indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1) % options.length
            : (activeIdx <= 0 ? options.length - 1 : activeIdx - 1);
        options[nextIdx]?.focus();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const handleSaveGlobalDefault = async () => {
    if (!onSetGlobalDefault || savingDefault) return;
    setSavingDefault(true);
    try {
      await onSetGlobalDefault(normalized);
    } finally {
      setSavingDefault(false);
    }
  };

  const handleSaveForRepo = async () => {
    if (!onSaveForRepo || savingDefault) return;
    setSavingDefault(true);
    try {
      await onSaveForRepo(normalized);
    } finally {
      setSavingDefault(false);
    }
  };

  const handleClearRepoSkill = async () => {
    if (!onClearRepoSkill || savingDefault) return;
    setSavingDefault(true);
    try {
      await onClearRepoSkill();
    } finally {
      setSavingDefault(false);
    }
  };

  const selectOption = (next: ReviewSkillSelection) => {
    if (!reviewSkillEquals(next, normalized)) {
      onChange(next);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  const enterCustomMode = (source: 'repo' | 'local') => {
    setOpen(false);
    setDraftPath(
      normalized.mode === 'skill' && normalized.source === source
        ? normalized.path
        : '',
    );
    setCustomSource(source);
  };

  const commitCustom = (source: 'repo' | 'local') => {
    const trimmed = draftPath.trim();
    if (!trimmed) {
      setCustomSource(null);
      return;
    }
    const next: ReviewSkillSelection = {
      mode: 'skill',
      source,
      path: trimmed,
      ...(keepBuiltin ? { includeBuiltinRubric: true } : {}),
    };
    if (!reviewSkillEquals(next, normalized)) {
      onChange(next);
    }
    setCustomSource(null);
  };

  const cancelCustom = () => {
    setCustomSource(null);
  };

  const renderSkillOption = (
    item: ReviewSkillCatalogItem,
    opts?: { showSourceBadge?: boolean },
  ) => {
    const active =
      normalized.mode === 'skill' &&
      normalized.source === item.source &&
      normalized.path === item.path;
    return (
      <button
        key={`${item.source}:${item.path}`}
        type="button"
        role="option"
        aria-selected={active}
        onClick={() =>
          selectOption({
            mode: 'skill',
            source: item.source,
            path: item.path,
            ...(keepBuiltin ? { includeBuiltinRubric: true } : {}),
          })
        }
        className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)] ${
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
            {opts?.showSourceBadge ? (
              <span
                className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold uppercase ${SOURCE_BADGE_CLASS[item.source]}`}
              >
                {item.source}
              </span>
            ) : (
              !item.reviewRelevant && (
                <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1 py-0.5 text-[9px] font-medium uppercase tracking-wide text-[var(--rh-muted)]">
                  other
                </span>
              )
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

  return (
    <div className="group/skill">
      <div className="mb-1 flex items-center justify-between gap-2">
        <label
          htmlFor={selectId}
          className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]"
        >
          Review Skill
        </label>
        <div className="flex items-center gap-1">
          {canSaveForRepo && onSaveForRepo && (
            <button
              type="button"
              disabled={disabled || savingDefault}
              onClick={() => void handleSaveForRepo()}
              title={`Save for all PRs in ${repoLabel}`}
              className="rounded px-1 text-[10px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
            >
              Save for repo
            </button>
          )}
          {canSetGlobalDefault && onSetGlobalDefault && (
            <button
              type="button"
              disabled={disabled || savingDefault}
              onClick={() => void handleSaveGlobalDefault()}
              title="Save as global default review skill"
              className="rounded px-1 text-[10px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
            >
              Set default
            </button>
          )}
          {hasPrOverride && effectiveDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(effectiveDefault)}
              title={
                savedRepoSkill
                  ? `Reset to saved skill for ${repoLabel ?? 'this repo'}`
                  : 'Reset to global default'
              }
              className="rounded px-1 text-[10px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
            >
              Reset
            </button>
          )}
          {isUsingSavedRepo && (
            <>
              <span
                title={
                  repoLabel
                    ? `Saved for ${repoLabel}`
                    : 'Saved for this repo'
                }
                className="rounded bg-emerald-500/12 px-1 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-emerald-700 dark:text-emerald-300"
              >
                Repo
              </span>
              {onClearRepoSkill && (
                <button
                  type="button"
                  disabled={disabled || savingDefault}
                  onClick={() => void handleClearRepoSkill()}
                  title={`Clear saved skill for ${repoLabel ?? 'this repo'} and use global default`}
                  className="rounded px-1 text-[10px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
                >
                  Reset
                </button>
              )}
            </>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || disabled}
              title="Rescan skills"
              aria-label="Rescan review skills"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          {onManageSkills && (
            <button
              type="button"
              onClick={onManageSkills}
              disabled={disabled}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-medium text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)] disabled:opacity-40"
            >
              <Settings2 className="h-2.5 w-2.5" />
              <span>Manage</span>
            </button>
          )}
        </div>
      </div>

      {customSource ? (
        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--rh-accent)] bg-[var(--rh-bg)] px-2 py-1 ring-2 ring-[var(--rh-accent-soft)]">
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${SOURCE_BADGE_CLASS[customSource]}`}
          >
            {customSource}
          </span>
          <input
            id={selectId}
            type="text"
            value={draftPath}
            autoFocus
            disabled={disabled}
            onChange={(e) => setDraftPath(e.target.value)}
            onBlur={() => commitCustom(customSource)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                commitCustom(customSource);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancelCustom();
              }
            }}
            placeholder={
              customSource === 'repo'
                ? '.claude/skills/my-review/SKILL.md'
                : '~/skills/review/SKILL.md'
            }
            className="min-w-0 flex-1 bg-transparent py-0.5 font-mono text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:outline-none"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commitCustom(customSource)}
            aria-label="Apply custom skill path"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)]"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCustom}
            aria-label="Cancel custom skill path"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative" ref={dropdownRef}>
          <button
            ref={triggerRef}
            id={selectId}
            type="button"
            disabled={disabled}
            aria-label="Select review skill"
            aria-haspopup="listbox"
            aria-expanded={open}
            title={normalized.mode === 'skill' ? normalized.path : undefined}
            onClick={() => setOpen((v) => !v)}
            className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
              open
                ? 'border-[var(--rh-accent-border)] bg-[var(--rh-surface)] ring-2 ring-[var(--rh-accent-soft)]'
                : 'border-[var(--rh-border)] bg-[var(--rh-bg)] hover:border-[var(--rh-border-strong)]'
            }`}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {normalized.mode === 'auto' ? (
                <>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-[var(--rh-text)]">Auto</span>
                    <span className="ml-1 font-normal text-[var(--rh-muted)]">
                      · Default + discovered
                    </span>
                  </span>
                </>
              ) : normalized.mode === 'builtin' ? (
                <>
                  <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)]" />
                  <span className="min-w-0 truncate font-medium text-[var(--rh-text)]">
                    Built-in Default
                  </span>
                </>
              ) : (
                <>
                  {normalized.source === 'repo' ? (
                    <GitBranch
                      className={`h-3.5 w-3.5 shrink-0 ${SOURCE_ICON_CLASS.repo}`}
                    />
                  ) : (
                    <FolderOpen
                      className={`h-3.5 w-3.5 shrink-0 ${SOURCE_ICON_CLASS.local}`}
                    />
                  )}
                  <span className="min-w-0 truncate font-medium text-[var(--rh-text)]">
                    {formatSkillLabel(normalized, visibleSkills)}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${SOURCE_BADGE_CLASS[normalized.source]}`}
                  >
                    {normalized.source}
                  </span>
                </>
              )}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-[var(--rh-muted)] transition-transform ${
                open ? 'rotate-180' : ''
              }`}
            />
          </button>

          {open && (
            <div
              ref={listboxRef}
              role="listbox"
              aria-label="Review skill options"
              className="rh-popover-in absolute left-0 right-0 top-full z-50 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-1.5 shadow-[var(--rh-shadow-popover)]"
            >
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="option"
                  aria-selected={normalized.mode === 'auto'}
                  onClick={() => selectOption(AUTO_REVIEW_SKILL)}
                  className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)] ${
                    normalized.mode === 'auto'
                      ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-text)]'
                      : 'text-[var(--rh-text-secondary)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
                  }`}
                >
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-[var(--rh-text)]">
                      Auto
                    </span>
                    <span
                      title={autoSummary}
                      className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--rh-muted)]"
                    >
                      {autoSummary}
                    </span>
                  </span>
                  {normalized.mode === 'auto' && (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  )}
                </button>

                <button
                  type="button"
                  role="option"
                  aria-selected={normalized.mode === 'builtin'}
                  onClick={() => selectOption({ mode: 'builtin' })}
                  className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)] ${
                    normalized.mode === 'builtin'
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
                  {normalized.mode === 'builtin' && (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  )}
                </button>
              </div>

              {normalized.mode === 'skill' && !inCatalog && (
                <>
                  <div className="my-1.5 border-t border-[var(--rh-border)]" />
                  <button
                    type="button"
                    role="option"
                    aria-selected="true"
                    onClick={() => selectOption(normalized)}
                    className="flex w-full items-start gap-2 rounded-lg bg-[var(--rh-accent-soft)] px-2 py-1.5 text-left text-[var(--rh-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)]"
                  >
                    <FileCode2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium">
                          {formatSkillLabel(normalized, visibleSkills)}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${SOURCE_BADGE_CLASS[normalized.source]}`}
                        >
                          {normalized.source}
                        </span>
                      </span>
                      <span
                        title={normalized.path}
                        className="mt-0.5 block truncate font-mono text-[10.5px] leading-tight text-[var(--rh-muted)]"
                      >
                        {normalized.path}
                      </span>
                    </span>
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rh-accent)]" />
                  </button>
                </>
              )}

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
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[10.5px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text-secondary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)]"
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

              <div className="my-1.5 border-t border-[var(--rh-border)]" />
              <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Custom
              </div>
              <div className="space-y-0.5">
                {allowRepoSkills && (
                  <button
                    type="button"
                    role="option"
                    aria-selected="false"
                    onClick={() => enterCustomMode('repo')}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)]"
                  >
                    <GitBranch className={`h-3.5 w-3.5 shrink-0 ${SOURCE_ICON_CLASS.repo}`} />
                    <span>Custom repo path…</span>
                  </button>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  onClick={() => enterCustomMode('local')}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--rh-text-secondary)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent)]"
                >
                  <FolderOpen className={`h-3.5 w-3.5 shrink-0 ${SOURCE_ICON_CLASS.local}`} />
                  <span>Custom local path…</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {normalized.mode === 'skill' && !open && !customSource && (
        <div
          title={normalized.path}
          className="mt-1 truncate px-0.5 font-mono text-[10px] text-[var(--rh-muted)]"
        >
          {normalized.path}
        </div>
      )}

      {normalized.mode === 'skill' && !customSource && (
        <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--rh-text-secondary)]">
          <input
            type="checkbox"
            disabled={disabled}
            checked={Boolean(normalized.includeBuiltinRubric)}
            onChange={(e) =>
              onChange({
                ...normalized,
                includeBuiltinRubric: e.target.checked || undefined,
              })
            }
            className="h-3 w-3 accent-[var(--rh-accent)]"
          />
          <span>Also include built-in rubric</span>
        </label>
      )}
    </div>
  );
};
