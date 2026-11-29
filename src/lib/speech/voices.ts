/**
 * Choosing a voice that cannot cost a farmer anything.
 *
 * THE WHOLE POINT IS THE `localService` FLAG. Every voice the browser
 * offers says whether it runs on the device or on someone's server,
 * and the server ones are indistinguishable at the call site: the
 * same API, the same code, silently streaming over a connection the
 * farmer is paying for and may not have. So nothing here ever speaks
 * through a remote voice. Not as a preference, as a rule — if the
 * only voices on a phone are remote ones, the app stays quiet and
 * shows the text instead.
 *
 * That is the mirror of the dictation hook, which has to warn that
 * Chrome streams the farmer's AUDIO to Google to transcribe it.
 * Talking back is the cheap direction, and it stays cheap only if
 * this rule holds.
 *
 * There is no Nigerian Pidgin voice. Not on Android, not on iOS, not
 * anywhere — Pidgin has no voice to install. What makes speaking it
 * work at all is that its words are mostly English words, so an
 * English voice reading Pidgin text is understood. Which English
 * voice therefore matters more than usual, and the order below runs
 * from the accents a Nigerian farmer hears every day outwards.
 */

/**
 * Accent preference, best first.
 *
 * en-NG is a per-device download (Settings → Install voice data) and
 * is usually absent, so the list degrades through the other African
 * Englishes before reaching the ones that will sound foreign.
 */
const ACCENTS: readonly string[] = [
  'en-ng', // Nigeria
  'en-gh', // Ghana
  'en-ke', // Kenya
  'en-za', // South Africa
  'en-gb', // closest of the rest to the English in Nigerian schools
  'en-ie',
  'en-us',
  'en-au',
  'en-in',
];

/** What a voice has to look like for us to use it. */
export interface Voice {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

/**
 * The best on-device English voice, or null to stay silent.
 *
 * Takes the list rather than reading it from the browser so the
 * choice is testable without a speech engine.
 */
export function pickVoice<T extends Voice>(voices: readonly T[]): T | null {
  if (!Array.isArray(voices)) return null;

  // RULE, not preference: a remote voice is never a candidate.
  const local = voices.filter(
    (v) => v && v.localService === true && typeof v.lang === 'string'
      && v.lang.toLowerCase().startsWith('en'),
  );
  if (local.length === 0) return null;

  for (const accent of ACCENTS) {
    const hit = local.find((v) => v.lang.toLowerCase().replace('_', '-') === accent);
    if (hit) return hit;
  }

  // Some engines report a bare "en". Better than nothing, and still
  // on the device.
  return local[0] ?? null;
}

/**
 * Does this phone already sound Nigerian?
 *
 * Used for a one-time hint pointing at the voice-data download, which
 * is a few megabytes and the single biggest improvement available to
 * how this feature sounds. Never nagged more than once.
 */
export function hasNigerianVoice(voices: readonly Voice[]): boolean {
  return Array.isArray(voices)
    && voices.some((v) => v?.localService === true
      && typeof v.lang === 'string'
      && v.lang.toLowerCase().replace('_', '-') === 'en-ng');
}
