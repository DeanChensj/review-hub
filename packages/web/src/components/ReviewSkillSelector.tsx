import type {
  RepoSkillScanSource,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import { List, RefreshCw, Settings2 } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  decodeSkillSelectValue,
  encodeSkillSelectValue,
  isRepoSkillMissingFromCatalog,
  normalizeReviewSkill,
  partitionCatalogSkills,
  reviewSkillEquals,
  SKILL_VALUE_AUTO,
  SKILL_VALUE_BUILTIN,
  SKILL_VALUE_CUSTOM_LOCAL,
  SKILL_VALUE_CUSTOM_REPO,
} from '../lib/review-skill.js';

interface ReviewSkillSelectorProps {
  idPrefix?: string;
  value: ReviewSkillSelection;
  onChange: (next: ReviewSkillSelection) => void;
  globalDefault?: ReviewSkillSelection;
  localSkills: ReviewSkillCatalogItem[];
  repoSkills?: ReviewSkillCatalogItem[];
  repoScanSource?: RepoSkillScanSource;
  allowRepoSkills?: boolean;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onManageSkills?: () => void;
  disabled?: boolean;
  compact?: boolean;
}

export const ReviewSkillSelector: React.FC<ReviewSkillSelectorProps> = ({
  idPrefix = 'rh-review-skill',
  value,
  onChange,
  globalDefault,
  localSkills,
  repoSkills = [],
  repoScanSource = 'none',
  allowRepoSkills = true,
  loading = false,
  error = null,
  onRefresh,
  onManageSkills,
  disabled = false,
  compact = false,
}) => {
  const normalizedValue = useMemo(() => normalizeReviewSkill(value), [value]);
  const [customSource, setCustomSource] = useState<'repo' | 'local' | null>(null);
  const [draftPath, setDraftPath] = useState('');
  const beforeCustomRef = useRef<ReviewSkillSelection>(normalizedValue);

  useEffect(() => {
    if (!customSource) {
      setDraftPath(normalizedValue.mode === 'skill' ? normalizedValue.path : '');
    }
  }, [normalizedValue, customSource]);

  const encodedValue = encodeSkillSelectValue(normalizedValue);
  const allCatalog = useMemo(
    () => (allowRepoSkills ? [...repoSkills, ...localSkills] : localSkills),
    [allowRepoSkills, repoSkills, localSkills],
  );
  const selectedItem = useMemo(
    () =>
      normalizedValue.mode === 'skill'
        ? allCatalog.find(
            (item) =>
              item.source === normalizedValue.source &&
              item.path === normalizedValue.path,
          ) ?? null
        : null,
    [allCatalog, normalizedValue],
  );
  const inCatalog =
    normalizedValue.mode !== 'skill' ||
    allCatalog.some(
      (item) =>
        item.source === normalizedValue.source &&
        item.path === normalizedValue.path,
    );

  const repoGroups = useMemo(
    () => partitionCatalogSkills(allowRepoSkills ? repoSkills : []),
    [allowRepoSkills, repoSkills],
  );
  const localGroups = useMemo(
    () => partitionCatalogSkills(localSkills),
    [localSkills],
  );

  const isOverriddenFromGlobal =
    globalDefault !== undefined &&
    !reviewSkillEquals(normalizedValue, globalDefault);
  const missingRepoSkill =
    allowRepoSkills &&
    isRepoSkillMissingFromCatalog(normalizedValue, repoSkills, repoScanSource);

  const commitCustomPath = (source: 'repo' | 'local') => {
    const trimmed = draftPath.trim();
    if (!trimmed) {
      onChange(beforeCustomRef.current);
      setCustomSource(null);
      return;
    }
    const includeBuiltinRubric =
      normalizedValue.mode === 'skill'
        ? Boolean(normalizedValue.includeBuiltinRubric)
        : false;
    onChange({
      mode: 'skill',
      source,
      path: trimmed,
      ...(includeBuiltinRubric ? { includeBuiltinRubric: true } : {}),
    });
    setCustomSource(null);
  };

  const cancelCustom = () => {
    onChange(beforeCustomRef.current);
    setDraftPath(
      beforeCustomRef.current.mode === 'skill'
        ? beforeCustomRef.current.path
        : '',
    );
    setCustomSource(null);
  };

  const selectId = `${idPrefix}-select`;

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
          {isOverriddenFromGlobal && globalDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(normalizeReviewSkill(globalDefault))}
              title="Reset to global default review skill"
              className="rounded px-1 text-[10px] font-medium text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40"
            >
              Reset
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || disabled}
              title="Rescan local and repository skills"
              aria-label="Rescan review skills"
              className={`inline-flex h-5 w-5 items-center justify-center rounded text-[var(--rh-muted)] transition hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)] disabled:opacity-40 ${
                loading
                  ? 'opacity-100'
                  : 'opacity-70 group-hover/skill:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          {onManageSkills && (
            <button
              type="button"
              onClick={onManageSkills}
              disabled={disabled}
              title="Manage global default skill & local skill paths"
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-medium text-[var(--rh-accent)] transition hover:bg-[var(--rh-accent-soft)] disabled:opacity-40"
            >
              <Settings2 className="h-2.5 w-2.5" />
              <span>Manage</span>
            </button>
          )}
        </div>
      </div>

      {customSource ? (
        <div className="flex items-center gap-1.5">
          <span
            className={`shrink-0 rounded px-1.5 py-1 font-mono text-[9.5px] font-semibold uppercase ${
              customSource === 'repo'
                ? 'bg-[var(--rh-surface-2)] text-[var(--rh-text-secondary)]'
                : 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
            }`}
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
            onBlur={() => commitCustomPath(customSource)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                commitCustomPath(customSource);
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
            aria-label={`Custom ${customSource} review skill path`}
            className="min-w-0 flex-1 rounded-md border border-[var(--rh-accent)] bg-[var(--rh-bg)] px-2 py-1 font-mono text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:outline-none"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCustom}
            title="Cancel and return to skill list"
            aria-label="Cancel custom skill path"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] transition hover:border-[var(--rh-border-strong)] hover:text-[var(--rh-text)]"
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <select
          id={selectId}
          aria-label="Select review skill"
          disabled={disabled}
          value={encodedValue}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === SKILL_VALUE_CUSTOM_REPO) {
              beforeCustomRef.current = normalizedValue;
              setDraftPath(
                normalizedValue.mode === 'skill' &&
                  normalizedValue.source === 'repo'
                  ? normalizedValue.path
                  : '',
              );
              setCustomSource('repo');
              return;
            }
            if (raw === SKILL_VALUE_CUSTOM_LOCAL) {
              beforeCustomRef.current = normalizedValue;
              setDraftPath(
                normalizedValue.mode === 'skill' &&
                  normalizedValue.source === 'local'
                  ? normalizedValue.path
                  : '',
              );
              setCustomSource('local');
              return;
            }
            const keepBuiltin =
              normalizedValue.mode === 'skill'
                ? Boolean(normalizedValue.includeBuiltinRubric)
                : false;
            onChange(decodeSkillSelectValue(raw, keepBuiltin));
          }}
          className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-xs text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] focus:border-[var(--rh-accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value={SKILL_VALUE_AUTO}>Auto (Default + auto-discovered)</option>
          <option value={SKILL_VALUE_BUILTIN}>Built-in Default (review-hub-default)</option>

          {normalizedValue.mode === 'skill' && !inCatalog && (
            <option value={encodedValue}>
              [{normalizedValue.source}] {normalizedValue.path}
            </option>
          )}

          {repoGroups.reviewMatched.length > 0 && (
            <optgroup label="Repository Skills">
              {repoGroups.reviewMatched.map((item) => (
                <option key={item.id} value={`repo:${item.path}`}>
                  {item.label} ({item.path})
                </option>
              ))}
            </optgroup>
          )}
          {repoGroups.other.length > 0 && (
            <optgroup label="Repository · Other Skills">
              {repoGroups.other.map((item) => (
                <option key={item.id} value={`repo:${item.path}`}>
                  {item.label} ({item.path})
                </option>
              ))}
            </optgroup>
          )}

          {localGroups.reviewMatched.length > 0 && (
            <optgroup label="Local Skills">
              {localGroups.reviewMatched.map((item) => (
                <option key={item.id} value={`local:${item.path}`}>
                  {item.label} ({item.origin ?? 'local'})
                </option>
              ))}
            </optgroup>
          )}
          {localGroups.other.length > 0 && (
            <optgroup label="Local · Other Skills">
              {localGroups.other.map((item) => (
                <option key={item.id} value={`local:${item.path}`}>
                  {item.label} ({item.origin ?? 'local'})
                </option>
              ))}
            </optgroup>
          )}

          <optgroup label="Custom Path">
            <option value={SKILL_VALUE_CUSTOM_REPO}>Custom repo path…</option>
            <option value={SKILL_VALUE_CUSTOM_LOCAL}>Custom local path…</option>
          </optgroup>
        </select>
      )}

      {normalizedValue.mode === 'skill' && !customSource && (
        <div className="mt-1.5 space-y-1.5">
          <div className="flex items-start gap-1.5 text-[10.5px] leading-snug text-[var(--rh-muted)]">
            <span
              className={`mt-0.5 shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                normalizedValue.source === 'local'
                  ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                  : 'bg-[var(--rh-surface-2)] text-[var(--rh-text-secondary)]'
              }`}
            >
              {normalizedValue.source}
            </span>
            <span className="min-w-0 break-all font-mono text-[10px] text-[var(--rh-text-secondary)]">
              {normalizedValue.path}
            </span>
          </div>
          {!compact && selectedItem?.description && (
            <p className="line-clamp-2 text-[10.5px] leading-snug text-[var(--rh-muted)]">
              {selectedItem.description}
            </p>
          )}
          <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--rh-text-secondary)]">
            <input
              type="checkbox"
              disabled={disabled}
              checked={Boolean(normalizedValue.includeBuiltinRubric)}
              onChange={(e) =>
                onChange({
                  ...normalizedValue,
                  includeBuiltinRubric: e.target.checked || undefined,
                })
              }
              className="h-3 w-3 accent-[var(--rh-accent)]"
            />
            <span>Also include built-in default rubric</span>
          </label>
          {missingRepoSkill && (
            <div className="text-[10px] leading-snug text-amber-600 dark:text-amber-400">
              Not found in scanned repo skills — verify the path before running.
            </div>
          )}
        </div>
      )}

      {loading && localSkills.length === 0 && repoSkills.length === 0 && (
        <div className="mt-1 text-[10px] text-[var(--rh-muted)]">
          Scanning skills…
        </div>
      )}

      {error && (
        <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-amber-600 dark:text-amber-400">
          <span className="truncate" title={error}>
            {error}
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 font-medium underline hover:opacity-80"
            >
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
};
