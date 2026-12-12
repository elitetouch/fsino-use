'use client';

import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';

import { currentIosContext, installSteps } from '@/lib/ios-install';

const DISMISS_KEY = 'fsm.iosInstall.dismissedAt';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60_000; // 7 days

/**
 * "Add to Home Screen" hint for any iOS browser that has not installed
 * the app yet. iOS has no native install prompt API, so we show a soft
 * instructional toast.
 *
 * Why this matters:
 *   - NOTIFICATIONS. iOS delivers web push only to a site on the Home
 *     Screen, whatever the browser, because they all run on WebKit. A
 *     farmer in a tab cannot receive an alert at all.
 *   - Offline. iOS evicts non-installed-site storage after 7 days of
 *     inactivity. Installed, storage is persistent.
 *
 * This used to show ONLY to Safari, by excluding CriOS, FxiOS and
 * EdgiOS. The reasoning was sound, since Chrome's share menu is not
 * Safari's and Safari's instructions would have been wrong there, but
 * the effect was that a Chrome-on-iPhone farmer never saw any hint,
 * could not receive notifications, and had no way to find out why.
 * Every iOS browser gets the hint now, each with instructions for its
 * own menu.
 *
 * Behaviour:
 *   - Any iOS browser, not already installed.
 *   - Shows after 8 seconds, so the page can be read first.
 *   - Dismiss persists for 7 days in localStorage.
 */
export function IosInstallPrompt() {
  const [visible, setVisible] = useState(false);
  const [steps, setSteps] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ios = currentIosContext();
    if (!ios.needsInstall) return;

    setSteps(installSteps(ios.browser));

    let dismissedAt = 0;
    try {
      dismissedAt = parseInt(window.localStorage.getItem(DISMISS_KEY) ?? '0', 10);
    } catch {
      /* ignore */
    }
    if (dismissedAt && Date.now() - dismissedAt < DISMISS_TTL_MS) return;

    const timer = setTimeout(() => setVisible(true), 8000);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Install Farm Support Innovation"
      className="animate-fade-up fixed inset-x-4 bottom-4 z-[55] mx-auto max-w-md rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4 shadow-[0_20px_60px_-20px_rgba(15,80,30,0.30)]"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Plus className="h-5 w-5" strokeWidth={2.4} />
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-[var(--color-brand-fg)]">
            Turn on alerts for this iPhone
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--color-brand-muted)]">
            {/* Notifications first. It is the reason most farmers need to
                install, and the one thing a tab can never do. */}
            Alerts about your farm can only reach an iPhone from the Home
            Screen app. {steps} It works offline too, and keeps your records
            safe.
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={dismiss}
          className="-mr-1 -mt-1 inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
