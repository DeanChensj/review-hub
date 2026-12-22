import React from 'react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS: Array<{ label: string; keys: string[] }> = [
  { label: 'Next / Prev PR', keys: ['j', 'k'] },
  { label: 'Focus Inbox Search', keys: ['/'] },
  { label: 'Run AI Review', keys: ['r'] },
  { label: 'Switch Tabs (Report / Files / Conversation)', keys: ['1', '2', '3'] },
  { label: 'Focus AI Chat Bar', keys: ['c'] },
  { label: 'Star Deep Dive', keys: ['s'] },
  { label: 'Focus Diff', keys: ['d'] },
  { label: 'Save draft / Send chat', keys: ['⌘ / Ctrl + ↵'] },
  { label: 'Close modal', keys: ['Esc'] },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
    onClick={onClose}
  >
    <div
      className="rh-popover-in w-80 rounded-xl border border-[var(--rh-border-strong)] bg-[var(--rh-elevated)] p-4 text-xs shadow-[var(--rh-shadow-modal)]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between border-b border-[var(--rh-border)] pb-2">
        <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--rh-text)]">
          Keyboard Shortcuts
        </span>
        <kbd className="rh-kbd">?</kbd>
      </div>
      <ul className="space-y-2 text-[var(--rh-muted)]">
        {SHORTCUTS.map((item) => (
          <li key={item.label} className="flex items-center justify-between">
            <span>{item.label}</span>
            <span className="flex items-center gap-1">
              {item.keys.map((key) => (
                <kbd key={key} className="rh-kbd">
                  {key}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  </div>
);
