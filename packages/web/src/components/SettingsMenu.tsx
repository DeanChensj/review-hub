import {
  BarChart3,
  BookOpen,
  ExternalLink,
  Keyboard,
  Monitor,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { HealthResponse } from '../lib/api.js';
import { APP_VERSION } from '../lib/version.js';

export type ThemePreference = 'light' | 'dark' | 'system';

interface SettingsMenuProps {
  themePreference: ThemePreference;
  onChangeThemePreference: (pref: ThemePreference) => void;
  health: HealthResponse | null;
  sseState: 'connecting' | 'connected' | 'disconnected';
  onOpenShortcuts: () => void;
  onOpenStats?: () => void;
  onOpenReviewSkills?: () => void;
  defaultSkillLabel?: string;
  isDemo?: boolean;
}

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

export const SettingsMenu: React.FC<SettingsMenuProps> = ({
  themePreference,
  onChangeThemePreference,
  health,
  sseState,
  onOpenShortcuts,
  onOpenStats,
  onOpenReviewSkills,
  defaultSkillLabel = 'Auto',
  isDemo = false,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const version = health?.version ?? APP_VERSION;
  const harnesses = health?.harnesses ?? [];
  const attentionReason =
    !isDemo && health
      ? !health.auth.authenticated
        ? 'GitHub is not signed in'
        : harnesses.length > 0 && harnesses.every((h) => !h.available)
          ? 'No AI engine available'
          : harnesses.some((h) => !h.available && h.authenticated === false)
            ? 'An AI engine needs sign-in'
            : null
      : null;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          attentionReason
            ? `Settings & About — ${attentionReason}`
            : 'Settings & About'
        }
        aria-label={
          attentionReason
            ? `Settings & About (${attentionReason})`
            : 'Settings & About'
        }
        aria-expanded={open}
        className={`relative inline-flex h-7 w-7 items-center justify-center rounded-md transition ${
          open
            ? 'bg-[var(--rh-accent-soft)] text-[var(--rh-accent)]'
            : 'text-[var(--rh-muted)] hover:bg-[var(--rh-surface-hover)] hover:text-[var(--rh-text)]'
        }`}
      >
        <Settings className="h-4 w-4" />
        {attentionReason && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500 ring-1 ring-[var(--rh-surface)]"
          />
        )}
      </button>

      {open && (
        <div className="rh-popover-in absolute right-0 top-full z-50 mt-1.5 w-80 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-3.5 text-xs shadow-[var(--rh-shadow-popover)]">
          {/* 1. Appearance */}
          <div>
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Appearance
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--rh-border)] bg-[var(--rh-bg)] p-0.5">
              {THEME_OPTIONS.map(({ id, label, Icon }) => {
                const active = themePreference === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChangeThemePreference(id)}
                    className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'bg-[var(--rh-surface)] text-[var(--rh-text)] shadow-xs'
                        : 'text-[var(--rh-muted)] hover:text-[var(--rh-text)]'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="my-3 border-t border-[var(--rh-border)]" />

          {/* 2. Environment & Account */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
              Environment
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--rh-muted)]">GitHub</span>
              <span className="font-mono text-[11px] text-[var(--rh-text)]">
                {health?.auth.authenticated
                  ? `@${health.auth.username}`
                  : 'Not signed in'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--rh-muted)]">Live stream</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--rh-text)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    sseState === 'connected'
                      ? 'bg-emerald-500'
                      : sseState === 'disconnected'
                        ? 'bg-amber-500'
                        : 'bg-[var(--rh-muted)]'
                  }`}
                />
                {sseState === 'connected'
                  ? 'Connected'
                  : sseState === 'disconnected'
                    ? 'Reconnecting'
                    : 'Connecting...'}
              </span>
            </div>
          </div>

          {/* 3. Detected Engines */}
          {harnesses.length > 0 && (
            <>
              <div className="my-3 border-t border-[var(--rh-border)]" />
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--rh-muted)]">
                  Engines
                </div>
                <div className="space-y-1.5">
                  {harnesses.map((h) => {
                    const needsAuth = !h.available && h.authenticated === false;
                    return (
                      <div
                        key={h.id}
                        title={
                          h.reason ??
                          (h.available ? h.version ?? 'available' : 'unavailable')
                        }
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              h.available
                                ? 'bg-emerald-500'
                                : needsAuth
                                  ? 'bg-amber-500'
                                  : 'bg-[var(--rh-muted)]'
                            }`}
                          />
                          <span className="font-mono font-medium text-[var(--rh-text)]">
                            {h.id}
                          </span>
                        </span>
                        <span className="truncate font-mono text-[10px] tabular-nums text-[var(--rh-muted)]">
                          {h.available
                            ? h.version ?? 'available'
                            : needsAuth
                              ? 'not signed in'
                              : 'unavailable'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="my-3 border-t border-[var(--rh-border)]" />

          {/* 4. Review Skills, Stats, Shortcuts & About */}
          <div className="space-y-1.5">
            {onOpenReviewSkills && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenReviewSkills();
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)]"
              >
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                  Review Skills
                </span>
                <span className="max-w-[120px] truncate rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)]">
                  {defaultSkillLabel}
                </span>
              </button>
            )}
            {onOpenStats && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenStats();
                }}
                className="flex w-full items-center justify-between rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <BarChart3 className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                  Precision Stats
                </span>
                <span className="rounded bg-[var(--rh-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--rh-muted)]">
                  Local
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenShortcuts();
              }}
              className="flex w-full items-center justify-between rounded-md border border-[var(--rh-border)] bg-[var(--rh-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rh-text)] transition hover:border-[var(--rh-border-strong)] hover:bg-[var(--rh-surface-hover)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="h-3.5 w-3.5 text-[var(--rh-muted)]" />
                Keyboard Shortcuts
              </span>
              <kbd className="rh-kbd">?</kbd>
            </button>

            <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--rh-muted)]">
              <span className="font-mono tabular-nums">Review Hub v{version}</span>
              <a
                href="https://github.com/DeanChensj/review-hub"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 transition hover:text-[var(--rh-accent)]"
              >
                <span>GitHub</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
