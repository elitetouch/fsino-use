'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  readThemeChoice,
  resolveTheme,
  systemTheme,
  writeThemeChoice,
  type ResolvedTheme,
  type ThemeChoice,
} from '@/lib/theme';

/**
 * System, Light or Dark.
 *
 * THREE OPTIONS, NOT A TOGGLE. A two-state switch forces everyone to
 * make a decision and then holds them to it: a farmer who flips it to
 * dark in a shed at 5am has a dark app at noon in the sun, and the
 * only way back is to remember the switch exists. "System" is the
 * absence of a choice, and it is the right default because the phone
 * already knows.
 *
 * READ AFTER MOUNT, NOT DURING RENDER. The stored choice lives in
 * localStorage, which the server cannot see, so rendering it directly
 * would mismatch the server's markup and React would throw a
 * hydration error. The control therefore starts on 'system' and
 * corrects itself in an effect — one frame, on a settings screen
 * nobody is reading at speed.
 *
 * The theme itself is already correct by this point. The blocking
 * script in layout.tsx stamped it before the first paint; this
 * component only shows which setting produced it.
 */

const OPTIONS: ReadonlyArray<{
  value: ThemeChoice;
  label: string;
  hint: string;
  Icon: typeof Sun;
}> = [
  {
    value: 'system',
    label: 'System',
    hint: 'Follow the phone',
    Icon: Monitor,
  },
  { value: 'light', label: 'Light', hint: 'Always light', Icon: Sun },
  { value: 'dark', label: 'Dark', hint: 'Always dark', Icon: Moon },
];

export function AppearanceChoice() {
  const [choice, setChoice] = useState<ThemeChoice>('system');
  const [resolved, setResolved] = useState<ResolvedTheme>('light');

  useEffect(() => {
    const stored = readThemeChoice();
    setChoice(stored);
    setResolved(resolveTheme(stored));
  }, []);

  // Follow the OS while the viewer is on System. Without this, a
  // phone that switches to dark at sunset leaves the app light until
  // it is reloaded — and the app is a PWA people leave open.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (readThemeChoice() !== 'system') return;
      const next = systemTheme();
      setResolved(next);
      document.documentElement.setAttribute('data-theme', next);
    };

    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  function pick(next: ThemeChoice) {
    setChoice(next);
    setResolved(resolveTheme(next));
    writeThemeChoice(next);
  }

  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="Appearance"
        className="grid grid-cols-3 gap-2"
      >
        {OPTIONS.map(({ value, label, hint, Icon }) => {
          const active = choice === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pick(value)}
              // min-h-11 is 44px, the smallest target a thumb hits
              // reliably.
              className={cn(
                'flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-3 text-center transition',
                active
                  ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-accent)]'
                  : 'border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] hover:border-[var(--color-brand-border-strong)]',
              )}
            >
              <Icon
                className={cn(
                  'h-4 w-4',
                  active
                    ? 'text-[var(--color-brand-primary-deep)]'
                    : 'text-[var(--color-brand-muted)]',
                )}
              />
              <span className="text-[13px] font-semibold text-[var(--color-brand-fg)]">
                {label}
              </span>
              <span className="text-[11px] text-[var(--color-brand-muted)]">{hint}</span>
            </button>
          );
        })}
      </div>

      {/* What System currently resolves to. Without it, somebody on
          System who wants dark has no way to tell whether the setting
          is working or their phone is set to light. */}
      {choice === 'system' && (
        <p className="text-[12px] text-[var(--color-brand-muted)]">
          Your phone is set to {resolved}, so the app is {resolved}.
        </p>
      )}
    </div>
  );
}
