/**
 * Words the server can teach the app without a new release.
 *
 * THE PROBLEM THIS SOLVES. Mishearings are discovered in production
 * and nowhere else. One spoken "gumboro vaccine" has come back as
 * "gongoro Basin" and as "bunguru"; one spoken "lasota" as "lasuta"
 * and "last soda". Each is a one-line addition to a word list, and on
 * the web that reaches farmers the same hour. On a store app the same
 * line means a build, a review and a wait, so the two platforms
 * understand different sentences for a week at a time.
 *
 * So the shipped vocabulary becomes a baseline and the server can add
 * to it. The app works offline on the baseline from the moment it is
 * installed; the overlay arrives when there is signal and is cached
 * like anything else.
 *
 * WHAT IT CAN AND CANNOT DO, and the line is deliberate:
 *
 *   CAN   teach a word: this sound means a vaccination, and the
 *         vaccine is Gumboro.
 *   CANNOT change how the parser reasons. Clause splitting, number
 *         reading, which table is tested first, the rule that money
 *         needs a marker: all of that is code and still ships with a
 *         release. A vocabulary that could change the rules would be
 *         a remote code path into a farm ledger.
 *
 * THESE TERMS ARE AUTHORED BY US, NOT LEARNED FROM A FARMER. That is
 * why a field built from one is NOT flagged for confirmation the way
 * a learned alias is: it is the shipped vocabulary, delivered later.
 * Terms a farmer teaches their own app keep their own path and their
 * own caution, in learning.ts.
 *
 * EVERYTHING ARRIVING HERE IS UNTRUSTED. It comes off the wire, so
 * `sanitiseTerms` is the boundary and is deliberately strict: a token
 * may contain only the characters the normaliser can ever produce, so
 * nothing here can become a pattern, and the matcher uses plain string
 * comparison rather than building a regex from server data.
 */

import type { FieldKind } from './vocabulary';

/** One word the server taught us. */
export interface VocabTerm {
  /** Lowercase, already in the shape `normalise()` produces. */
  readonly token: string;
  /** Which kind of record the word means. */
  readonly kind: FieldKind;
  /**
   * The canonical name, for the kinds that carry one. On a
   * vaccination it becomes the vaccine name, on a treatment the
   * treatment type, which the protocol matcher can then resolve to
   * this flock's own scheduled dose.
   */
  readonly value?: string;
}

/**
 * Every kind a term may claim.
 *
 * Spelled out rather than derived, so adding a kind to the parser is
 * a deliberate decision about whether the server may name it. The
 * compile-time check below keeps this honest if the union changes.
 */
const KINDS: readonly FieldKind[] = [
  'expense', 'produce_sale', 'dead', 'culled', 'sold', 'lost', 'feed',
  'water', 'eggs', 'weight', 'vaccination', 'treatment', 'egg_weight',
  'harvest',
];
const KIND_SET: ReadonlySet<string> = new Set(KINDS);

/** Fails to compile if a kind is added to the union and not here. */
const _allKindsListed: Record<FieldKind, true> = {
  expense: true, produce_sale: true, dead: true, culled: true, sold: true,
  lost: true, feed: true, water: true, eggs: true, weight: true,
  vaccination: true, treatment: true, egg_weight: true, harvest: true,
};
void _allKindsListed;

/**
 * A ceiling on how much vocabulary one response can carry.
 *
 * Not a guess at how many words we will ever have: a bound on how
 * much work a reply can make the phone do on every keystroke, since
 * parsing runs on each one.
 */
const MAX_TERMS = 500;

/** Long enough to be a word, short enough to be one. */
const MIN_TOKEN = 2;
const MAX_TOKEN = 40;

/**
 * The only characters a token may hold.
 *
 * Exactly what survives `normalise()`: lowercase letters, digits and
 * single spaces. A token with anything else could never match a
 * clause anyway, and refusing it here means nothing from the wire can
 * carry a regex metacharacter, a control character or a direction
 * override into the matcher.
 */
const TOKEN_OK = /^[a-z0-9]+(?: [a-z0-9]+)*$/;

/**
 * What a canonical name may hold.
 *
 * Wider than a token, because it is a display name that reaches the
 * record: "Gumboro / Infectious Bursal Disease (intermediate)". Still
 * an allowlist, and still capped.
 */
const VALUE_OK = /^[A-Za-z0-9][A-Za-z0-9 ().,'\-+/]{0,119}$/;

/** Kinds a canonical name means anything for. */
const NAMED_KINDS: ReadonlySet<string> = new Set(['vaccination', 'treatment']);

/**
 * Take what the server sent and return only what is safe to parse
 * with.
 *
 * Silently drops anything malformed rather than throwing. A single
 * bad row in a vocabulary response must not stop a farmer recording
 * mortality, and there is nobody on a phone who could act on the
 * error anyway.
 */
export function sanitiseTerms(input: unknown): VocabTerm[] {
  if (!Array.isArray(input)) return [];

  const out: VocabTerm[] = [];
  const seen = new Set<string>();

  for (const row of input) {
    if (out.length >= MAX_TERMS) break;
    if (typeof row !== 'object' || row === null) continue;

    const raw = (row as { token?: unknown }).token;
    if (typeof raw !== 'string') continue;
    const token = raw.toLowerCase().trim().replace(/\s+/g, ' ');
    if (token.length < MIN_TOKEN || token.length > MAX_TOKEN) continue;
    if (!TOKEN_OK.test(token)) continue;
    if (seen.has(token)) continue;

    const kind = (row as { kind?: unknown }).kind;
    if (typeof kind !== 'string' || !KIND_SET.has(kind)) continue;

    const rawValue = (row as { value?: unknown }).value;
    let value: string | undefined;
    if (NAMED_KINDS.has(kind) && typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (VALUE_OK.test(trimmed)) value = trimmed;
    }

    seen.add(token);
    out.push(value === undefined
      ? { token, kind: kind as FieldKind }
      : { token, kind: kind as FieldKind, value });
  }

  // Longest first, so "last soda" is tried before "soda" and the more
  // specific word wins however the response was ordered.
  return out.sort((a, b) => b.token.length - a.token.length);
}

/**
 * The term this clause contains, or null.
 *
 * Whole words only, by padding both sides and comparing plainly. No
 * regex is built from a token, here or anywhere else.
 */
export function matchOverlay(
  clause: string,
  terms: readonly VocabTerm[] | undefined,
): VocabTerm | null {
  if (!Array.isArray(terms) || terms.length === 0) return null;
  if (typeof clause !== 'string' || clause === '') return null;

  const padded = ` ${clause} `;
  for (const term of terms) {
    if (padded.includes(` ${term.token} `)) return term;
  }
  return null;
}

/**
 * The canonical name this clause names, for a kind that carries one.
 *
 * Used where the shipped tables are read, so a server-taught vaccine
 * reaches the record exactly as a shipped one does, and the protocol
 * matcher can then upgrade it to this flock's own scheduled dose.
 */
export function overlayName(
  clause: string,
  terms: readonly VocabTerm[] | undefined,
  kind: FieldKind,
): string | undefined {
  const hit = matchOverlay(clause, terms);
  if (hit === null || hit.kind !== kind) return undefined;
  return hit.value;
}
