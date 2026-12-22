import type { InboxScope } from '@review-hub/shared';
import { FolderGit2, Plus, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef } from 'react';
import type { InboxLocalTarget } from '../lib/api.js';
import {
  buildLoadedRepoCountMap,
  type InboxRepoOption,
  shouldShowWatchedRepoZeroCount,
} from '../lib/inbox-view.js';

interface SourcesMenuProps {
  open: boolean;
  onToggleOpen: (next: boolean) => void;
  prRefInput: string;
  onChangePrRefInput: (v: string) => void;
  inputRefKind: 'pr' | 'repo' | 'local' | null;
  resolvingRef: boolean;
  refError: string | null;
  onClearRefError: () => void;
  onSubmit: () => void;
  watchedRepos: string[];
  onRemoveWatchedRepo: (slug: string) => Promise<void>;
  repoOptions: InboxRepoOption[];
  scope: InboxScope;
  loading: boolean;
  pinnedLocalTargets: InboxLocalTarget[];
  onRemoveLocalRepo?: (target: InboxLocalTarget) => Promise<void>;
}

export const SourcesMenu: React.FC<SourcesMenuProps> = ({
  open,
  onToggleOpen,
  prRefInput,
  onChangePrRefInput,
  inputRefKind,
  resolvingRef,
  refError,
  onClearRefError,
  onSubmit,
  watchedRepos,
  onRemoveWatchedRepo,
  repoOptions,
  scope,
  loading,
  pinnedLocalTargets,
  onRemoveLocalRepo,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const loadedRepoCountBySlug = useMemo(
    () => buildLoadedRepoCountMap(repoOptions),
    [repoOptions],
  );
  const showWatchedZeroCount = shouldShowWatchedRepoZeroCount(scope, loading);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        rootRef.current &&
        e.target instanceof Node &&
        !rootRef.current.contains(e.target)
      ) {
        onToggleOpen(false);
        onClearRefError();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggleOpen(false);
        onClearRefError();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onToggleOpen, onClearRefError]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => {
          onClearRefError();
          onToggleOpen(!open);
        }}
        title="Sources: open PR, watch repo, or manage local paths"
        aria-label="Open PR or manage sources"
        aria-expanded={open}
        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
          open
            ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
            : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
        }`}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open && (
        <div className="rh-popover-in absolute right-0 top-full z-50 mt-1.5 w-80 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3 text-xs shadow-[var(--rh-shadow-popover)]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (resolvingRef || !prRefInput.trim()) return;
              onSubmit();
            }}
          >
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Open PR, watch repo, or add local path
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={prRefInput}
                autoFocus
                onChange={(e) => {
                  onChangePrRefInput(e.target.value);
                  if (refError) onClearRefError();
                }}
                placeholder="PR URL, owner/repo, or /path/to/repo"
                className="min-w-0 flex-1 rounded-md border border-[var(--rh-border-strong)] bg-[var(--rh-surface)] px-2.5 py-1 text-xs text-[var(--rh-text)] placeholder:text-[var(--rh-muted)] focus:border-[var(--rh-accent)]"
              />
              <button
                type="submit"
                disabled={resolvingRef || !prRefInput.trim()}
                className="shrink-0 rounded-md bg-[var(--rh-btn-primary-bg)] px-2.5 py-1 text-xs font-medium text-[var(--rh-btn-primary-text)] transition hover:bg-[var(--rh-btn-primary-hover)] disabled:opacity-40"
              >
                {inputRefKind === 'repo'
                  ? 'Watch'
                  : inputRefKind === 'local'
                    ? 'Add'
                    : 'Open'}
              </button>
            </div>
            {refError && (
              <p
                role="alert"
                className="mt-1.5 break-words text-[11px] leading-snug text-rose-500"
              >
                {refError}
              </p>
            )}
          </form>

          {watchedRepos.length > 0 && (
            <div className="mt-3 border-t border-[var(--rh-border)] pt-2.5">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Watched repos ({watchedRepos.length})
              </div>
              <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                {watchedRepos.map((slug) => {
                  const loadedCount =
                    loadedRepoCountBySlug.get(slug.toLowerCase()) ?? 0;
                  return (
                    <div
                      key={slug}
                      className="flex items-center justify-between gap-2 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px]"
                    >
                      <span
                        className="min-w-0 truncate font-mono text-[var(--rh-text-secondary)]"
                        title={`Watching ${slug}`}
                      >
                        {slug}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {showWatchedZeroCount && loadedCount === 0 && (
                          <span
                            title="0 open PRs in current inbox"
                            className="font-mono text-[10px] tabular-nums text-[var(--rh-muted)]/75"
                          >
                            0
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void onRemoveWatchedRepo(slug)}
                          aria-label={`Unwatch ${slug}`}
                          title={`Stop watching ${slug}`}
                          className="rounded p-0.5 text-[var(--rh-muted)] transition hover:text-rose-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {pinnedLocalTargets.length > 0 && (
            <div className="mt-3 border-t border-[var(--rh-border)] pt-2.5">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                Local workspaces ({pinnedLocalTargets.length})
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                {pinnedLocalTargets.map((target) => (
                  <div
                    key={target.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2 py-1 text-[11px]"
                  >
                    <span
                      className="flex min-w-0 items-center gap-1.5 text-[var(--rh-text-secondary)]"
                      title={target.repoPath}
                    >
                      <FolderGit2 className="h-3 w-3 shrink-0 text-[var(--rh-muted)]" />
                      <span className="truncate font-mono">{target.repoName}</span>
                    </span>
                    {onRemoveLocalRepo && (
                      <button
                        type="button"
                        onClick={() => void onRemoveLocalRepo(target)}
                        aria-label={`Remove local workspace ${target.repoName}`}
                        title={`Remove ${target.repoPath}`}
                        className="shrink-0 rounded p-0.5 text-[var(--rh-muted)] transition hover:text-rose-500"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
