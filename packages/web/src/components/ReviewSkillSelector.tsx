import type {
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
} from '@review-hub/shared';
import { List, RefreshCw, Settings2 } from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import {
  decodeSkillValue,
  encodeSkillValue,
  normalizeReviewSkill,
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
  skills: ReviewSkillCatalogItem[];
  allowRepoSkills?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  onManageSkills?: () => void;
  disabled?: boolean;
}

export const ReviewSkillSelector: React.FC<ReviewSkillSelectorProps> = ({
  idPrefix = 'rh-skill',
  value,
  onChange,
  globalDefault,
  skills,
  allowRepoSkills = true,
  loading = false,
  onRefresh,
  onManageSkills,
  disabled = false,
}) => {
  const normalized = useMemo(() => normalizeReviewSkill(value), [value]);
  const [customSource, setCustomSource] = useState<'repo' | 'local' | null>(null);
  const [draftPath, setDraftPath] = useState('');
  const beforeCustomRef = useRef<ReviewSkillSelection>(normalized);

  const visibleSkills = useMemo(
    () => (allowRepoSkills ? skills : skills.filter((s) => s.source === 'local')),
    [allowRepoSkills, skills],
  );
  const repoSkills = useMemo(
    () => visibleSkills.filter((s) => s.source === 'repo'),
    [visibleSkills],
  );
  const localSkills = useMemo(
    () => visibleSkills.filter((s) => s.source === 'local'),
    [visibleSkills],
  );

  const encoded = encodeSkillValue(normalized);
  const inCatalog =
    normalized.mode !== 'skill' ||
    visibleSkills.some((s) => s.source === normalized.source && s.path === normalized.path);
  const isOverridden =
    globalDefault !== undefined && !reviewSkillEquals(normalized, globalDefault);
  const selectId = `${idPrefix}-select`;

  const commitCustom = (source: 'repo' | 'local') => {
    const trimmed = draftPath.trim();
    if (!trimmed) {
      onChange(beforeCustomRef.current);
      setCustomSource(null);
      return;
    }
    const keepBuiltin =
      normalized.mode === 'skill' && Boolean(normalized.includeBuiltinRubric);
    onChange({
      mode: 'skill',
      source,
      path: trimmed,
      ...(keepBuiltin ? { includeBuiltinRubric: true } : {}),
    });
    setCustomSource(null);
  };

  const cancelCustom = () => {
    onChange(beforeCustomRef.current);
    setCustomSource(null);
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
          {isOverridden && globalDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(normalizeReviewSkill(globalDefault))}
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
        <div className="flex items-center gap-1.5">
          <span className="shrink-0 rounded bg-[var(--rh-surface-2)] px-1.5 py-1 font-mono text-[9.5px] font-semibold uppercase text-[var(--rh-text-secondary)]">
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
            className="min-w-0 flex-1 rounded-md border border-[var(--rh-accent)] bg-[var(--rh-bg)] px-2 py-1 font-mono text-[11px] text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:outline-none"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCustom}
            aria-label="Cancel custom skill path"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] text-[var(--rh-muted)] transition hover:text-[var(--rh-text)]"
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <select
          id={selectId}
          aria-label="Select review skill"
          disabled={disabled}
          value={encoded}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === SKILL_VALUE_CUSTOM_REPO || raw === SKILL_VALUE_CUSTOM_LOCAL) {
              const source = raw === SKILL_VALUE_CUSTOM_REPO ? 'repo' : 'local';
              beforeCustomRef.current = normalized;
              setDraftPath(
                normalized.mode === 'skill' && normalized.source === source
                  ? normalized.path
                  : '',
              );
              setCustomSource(source);
              return;
            }
            const keepBuiltin =
              normalized.mode === 'skill' && Boolean(normalized.includeBuiltinRubric);
            onChange(decodeSkillValue(raw, keepBuiltin));
          }}
          className="w-full rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-xs text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] focus:border-[var(--rh-accent)] focus:outline-none disabled:opacity-50"
        >
          <option value={SKILL_VALUE_AUTO}>Auto (Default + auto-discovered)</option>
          <option value={SKILL_VALUE_BUILTIN}>Built-in Default</option>
          {normalized.mode === 'skill' && !inCatalog && (
            <option value={encoded}>
              [{normalized.source}] {normalized.path}
            </option>
          )}
          {repoSkills.length > 0 && (
            <optgroup label="Repository">
              {repoSkills.map((item) => (
                <option key={`repo:${item.path}`} value={`repo:${item.path}`}>
                  {item.label} ({item.path})
                </option>
              ))}
            </optgroup>
          )}
          {localSkills.length > 0 && (
            <optgroup label="Local">
              {localSkills.map((item) => (
                <option key={`local:${item.path}`} value={`local:${item.path}`}>
                  {item.label} ({item.path})
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Custom">
            <option value={SKILL_VALUE_CUSTOM_REPO}>Custom repo path…</option>
            <option value={SKILL_VALUE_CUSTOM_LOCAL}>Custom local path…</option>
          </optgroup>
        </select>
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
