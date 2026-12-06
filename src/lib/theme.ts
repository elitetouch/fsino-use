/**
 * Which theme this device is in, and how it is chosen.
 *
 * THREE SETTINGS, TWO THEMES. The viewer picks System, Light or Dark;
 * what actually renders is only ever light or dark. "System" is not a
 * third appearance, it is the absence of a choice, and keeping that
 * distinction is what lets a farmer who has never opened settings get
 * a dark app at night without anyone having guessed on their behalf.
 *
 * STORED PER DEVICE, not per account. A farmer with a phone in a dark
 * shed and an office laptop wants different answers, and syncing this
 * to their profile would make one of the two wrong. It sits in
 * localStorage beside the other device-local settings.
 *
 * THE RESOLUTION RUNS BEFORE PAINT. `themeScript` below is inlined
 * into <head> and runs synchronously, so the correct theme is stamped
 * on <html> before the first frame. Without that, every dark-mode
 * viewer gets a white flash on every navigation, which is worse than
 * having no dark mode at all — a flash at 5am in a dark room is the
 * thing people actually complain about.
 */

export type ThemeChoice = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

/** Shared with the inline script below. Changing it changes both. */
export const THEME_STORAGE_KEY = 'fsi.theme';

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark';
}

/** What is stored, or 'system' when nothing has been chosen. */
export function readThemeChoice(): ThemeChoice {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeChoice(raw) ? raw : 'system';
  } catch {
    // Private browsing, or site data blocked. Not an error worth
    // surfacing: the viewer simply gets the OS preference.
    return 'system';
  }
}

/**
 * Store the choice and apply it now.
 *
 * Writes 'system' as a removal rather than a value, so a device that
 * has never been touched and one that was explicitly set back to
 * System are the same state. Otherwise "reset to default" would leave
 * a sentinel behind that behaves differently from a fresh install.
 */
export function writeThemeChoice(choice: ThemeChoice): void {
  if (typeof window === 'undefined') return;
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Storage refused. The choice still applies for this session.
  }
  applyTheme(resolveTheme(choice));
}

/** What the OS is asking for right now. */
export function systemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  return choice === 'system' ? systemTheme() : choice;
}

/** Stamp the resolved theme where the stylesheet can see it. */
export function applyTheme(theme: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
}

/**
 * The script that runs before the first paint.
 *
 * Deliberately tiny, deliberately not a module, and deliberately
 * duplicating the two lines of logic above rather than importing
 * them: anything it imported would arrive after the first paint,
 * which is the one thing this exists to prevent. It is wrapped in
 * try/catch because a storage read can throw in private browsing and
 * a thrown error here would leave the page unstyled.
 *
 * Kept as a string so it can be inlined with
 * dangerouslySetInnerHTML — there is no user input anywhere near it.
 */
export const themeScript = `
(function () {
  try {
    var c = null;
    try { c = localStorage.getItem('${THEME_STORAGE_KEY}'); } catch (e) {}
    var dark = c === 'dark' || (c !== 'light' && window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
`;
