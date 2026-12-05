/**
 * Which consignment did the operator mean?
 *
 * "took out twenty cartons of tilapia" names a thing, not a row. This
 * module scores that name against the consignments the caller already
 * has in hand and ranks them. It does not pick one.
 *
 * IT NEVER AUTO-SELECTS, and that is the whole design. Dispatching a
 * consignment closes it, writes a dispatch time against it, and fixes
 * what the breach report says about where that stock was. Getting it
 * wrong sends the wrong lot to a customer and leaves the right one
 * marked as gone, and no amount of scoring confidence justifies doing
 * that without a human tap. So the return value is a ranked list plus
 * a boolean saying whether the top entry is clearly ahead, and the
 * caller's job is to put it on screen.
 *
 * IT MATCHES OVER DATA THE CALLER ALREADY HOLDS. The candidates are
 * the rows the inventory list already fetched and the farm context
 * already scoped. Nothing here goes to the network, so the voice path
 * adds no query surface: there is no new endpoint that takes operator
 * text, and therefore nothing for operator text to be injected into.
 * A label is compared to strings in memory and never becomes part of a
 * query, a filter or a URL.
 *
 * Pure: no I/O, no clock, no globals. The caller passes the quantities
 * and the unit; this module does no arithmetic on money and makes no
 * decision about what may be saved.
 */

/**
 * The shape this module needs from a consignment.
 *
 * A structural subset, so the two apps can pass their own DTOs
 * straight in without mapping. Anything else on the row is ignored.
 */
export interface BatchCandidate {
  readonly id: string;
  readonly label: string;
  readonly quantity?: number | null;
  readonly unit?: string | null;
  readonly pen?: { readonly id?: string | null; readonly name?: string | null } | null;
}

export interface BatchMatch<T extends BatchCandidate = BatchCandidate> {
  readonly batch: T;
  /** 0 to 1. A share of the spoken label's words that the row accounts for. */
  readonly score: number;
  /**
   * The spoken quantity is less than this consignment holds.
   *
   * The operator took part of it. Closing the whole row here would
   * leave the inventory short by the remainder, which is the specific
   * way an inventory stops being usable, so the caller must offer the
   * split rather than the close. See the `split` endpoint.
   */
  readonly partial: boolean;
  /** The spoken quantity exceeds what this consignment holds. */
  readonly exceeds: boolean;
  /**
   * The spoken unit and the stored unit disagree.
   *
   * Not an error and not resolved here: ten cartons out of a
   * consignment recorded in kilograms is a real thing an operator
   * says, and the conversion is theirs to know, not ours to invent.
   * Surfaced so the caller can show both and let them decide.
   */
  readonly unitMismatch: boolean;
}

export interface BatchMatchResult<T extends BatchCandidate = BatchCandidate> {
  /** Best first. At most MAX_MATCHES long. */
  readonly matches: readonly BatchMatch<T>[];
  /**
   * The top match is clearly ahead of the rest.
   *
   * A hint for presentation only — whether to pre-highlight the first
   * row. It is NOT permission to skip the confirmation, and a caller
   * that treats it as such has reintroduced the bug this module exists
   * to prevent.
   */
  readonly confident: boolean;
}

/** Longest ranked list we return. Beyond this nobody is reading. */
const MAX_MATCHES = 5;

/**
 * Below this a row is not offered at all.
 *
 * Two fifths of the spoken words have to be accounted for. Lower than
 * this and "tilapia" starts matching a consignment of tomatoes on the
 * strength of one shared letter run; higher and a consignment stored
 * as "frozen tilapia fillets GH export" stops matching the word
 * "tilapia", which is what the operator will actually say.
 */
const FLOOR = 0.4;

/**
 * How far ahead the top has to be to count as confident.
 *
 * A margin, not an absolute: two consignments both scoring 1.0 means
 * the operator has two rows called the same thing, which is exactly
 * when they must choose rather than be chosen for.
 */
const CONFIDENT_SCORE = 0.75;
const CONFIDENT_MARGIN = 0.25;

/**
 * Words that carry no identifying weight.
 *
 * Dropped from both sides before scoring. "Frozen" is on almost every
 * row in a cold store and matching on it would rank every consignment
 * equally against every spoken label.
 */
const NOISE: ReadonlySet<string> = new Set([
  'of', 'the', 'a', 'an', 'and', 'some', 'frozen', 'fresh', 'chilled',
  'cold', 'new', 'old', 'batch', 'lot', 'consignment', 'stock', 'goods',
  'item', 'items', 'box', 'boxes', 'carton', 'cartons', 'crate', 'crates',
  'bag', 'bags', 'sack', 'sacks', 'kg', 'kgs', 'piece', 'pieces',
]);

/** Lowercase, drop punctuation, drop noise. Never builds a RegExp. */
function tokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t !== '' && !NOISE.has(t));
}

/**
 * Score one spoken label against one stored label.
 *
 * The share of the spoken words the row accounts for, so a short
 * spoken label against a long stored one scores well — which is the
 * direction that matters, because an operator says "tilapia" and the
 * row says "frozen tilapia fillets from Oceanic".
 *
 * A word counts when it matches exactly, or when one is a prefix of
 * the other and the shorter is at least four characters. The prefix
 * rule catches the plurals and the clipped forms dictation produces
 * ("tilapi", "tomato" against "tomatoes") without letting three-letter
 * fragments match everything.
 */
function score(spoken: readonly string[], stored: readonly string[]): number {
  if (spoken.length === 0 || stored.length === 0) return 0;

  let hits = 0;
  for (const word of spoken) {
    const found = stored.some((s) => {
      if (s === word) return true;
      const [short, long] = s.length <= word.length ? [s, word] : [word, s];
      return short.length >= 4 && long.startsWith(short);
    });
    if (found) hits++;
  }

  return hits / spoken.length;
}

/**
 * Rank the consignments a spoken label could mean.
 *
 * `spokenQuantity` and `spokenUnit` are compared, not applied: they
 * set the `partial`, `exceeds` and `unitMismatch` flags so the caller
 * can offer the right operation, and nothing here changes a figure.
 */
export function matchStoredBatch<T extends BatchCandidate>(
  spokenLabel: string | undefined,
  candidates: readonly T[],
  spokenQuantity?: number,
  spokenUnit?: string,
): BatchMatchResult<T> {
  if (typeof spokenLabel !== 'string' || spokenLabel.trim() === '' || candidates.length === 0) {
    return { matches: [], confident: false };
  }

  const spoken = tokens(spokenLabel);
  if (spoken.length === 0) return { matches: [], confident: false };

  const scored: BatchMatch<T>[] = [];
  for (const batch of candidates) {
    if (typeof batch?.label !== 'string') continue;

    const s = score(spoken, tokens(batch.label));
    if (s < FLOOR) continue;

    const held = typeof batch.quantity === 'number' && Number.isFinite(batch.quantity)
      ? batch.quantity
      : null;
    const sameUnit =
      typeof spokenUnit !== 'string' ||
      typeof batch.unit !== 'string' ||
      batch.unit === '' ||
      batch.unit === spokenUnit;

    // A quantity comparison only means anything when the units agree.
    // Ten cartons against a consignment of 300 kg is not a partial
    // dispatch of 300 kg; it is two different counts of the same
    // stock, and calling it partial would offer a split that divides
    // the wrong number.
    const comparable =
      typeof spokenQuantity === 'number' && held !== null && sameUnit;

    scored.push({
      batch,
      score: s,
      partial: comparable && (spokenQuantity as number) < held,
      exceeds: comparable && (spokenQuantity as number) > held,
      unitMismatch: !sameUnit,
    });
  }

  // Score first; then, for a tie, the larger consignment. A tie on the
  // name with different quantities is ordered by what is most likely
  // being drawn from, and the operator sees both either way.
  scored.sort((a, b) => b.score - a.score || (b.batch.quantity ?? 0) - (a.batch.quantity ?? 0));

  const matches = scored.slice(0, MAX_MATCHES);
  const top = matches[0];
  const second = matches[1];

  const confident =
    top !== undefined &&
    top.score >= CONFIDENT_SCORE &&
    (second === undefined || top.score - second.score >= CONFIDENT_MARGIN);

  return { matches, confident };
}

/**
 * Which rooms could a spoken destination mean?
 *
 * The same scoring over pen names, for the move verb. Same rule: ranked,
 * never chosen. A move that lands stock in the wrong room makes every
 * later exposure row point at the wrong temperature log, which is the
 * one thing the breach report cannot survive.
 */
export function matchRoom<T extends { readonly id: string; readonly name: string }>(
  spoken: string | undefined,
  rooms: readonly T[],
): BatchMatchResult<T & BatchCandidate> {
  if (typeof spoken !== 'string' || spoken.trim() === '' || rooms.length === 0) {
    return { matches: [], confident: false };
  }

  const words = tokens(spoken);
  if (words.length === 0) return { matches: [], confident: false };

  const scored = rooms
    .filter((r): r is T => typeof r?.name === 'string')
    .map((room) => ({
      batch: { ...room, label: room.name } as T & BatchCandidate,
      score: score(words, tokens(room.name)),
      partial: false,
      exceeds: false,
      unitMismatch: false,
    }))
    .filter((m) => m.score >= FLOOR)
    .sort((a, b) => b.score - a.score);

  const matches = scored.slice(0, MAX_MATCHES);
  const top = matches[0];
  const second = matches[1];

  return {
    matches,
    confident:
      top !== undefined &&
      top.score >= CONFIDENT_SCORE &&
      (second === undefined || top.score - second.score >= CONFIDENT_MARGIN),
  };
}
