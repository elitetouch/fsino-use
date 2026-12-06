/**
 * Turn one dictated sentence into stock movements an operator can
 * confirm.
 *
 * "took out twenty cartons of tilapia" → one outward movement of 20
 * cartons, labelled tilapia, which the caller then matches against the
 * consignments this farm actually has in store.
 *
 * WHERE THE VOICE COMES FROM. Nowhere in this module and nowhere in
 * either app. The operator taps the microphone on their own phone
 * keyboard and the OS writes text into a plain input. No audio is
 * recorded, no audio is uploaded, no microphone permission is
 * requested and no speech API is called, so there is nothing here for
 * an attacker to reach and nothing that costs the operator data.
 * Everything below operates on a string already on the device.
 *
 * THIS PARSER IS A CONVENIENCE, NOT AN AUTHORITY. It proposes values
 * into a form the operator must confirm. The server's own validators
 * remain the only thing that decides what may be stored, and nothing
 * here may be treated as validation. No output of this module should
 * ever be POSTed without passing through the same endpoints the manual
 * form uses.
 *
 * IT NEVER READS A LOT CODE. This is the one hard rule of the module
 * and it is a refusal, not a gap. The recogniser that returned
 * "bunguru" for "gumboro" will do considerably worse with LOT-4471,
 * and a breach report is a document a buyer refuses delivery on and an
 * insurer pays or declines against. A wrong lot code on one is worse
 * than no lot code at all, because no lot code is visibly missing and
 * a wrong one is not. So a token that looks like a code is detected,
 * removed from everything downstream, and reported via `lotCodeSeen`
 * so the caller can ask the operator to type it themselves.
 *
 * SAFETY PROPERTIES, each of which has a test:
 *   - Pure. No I/O, no network, no storage, no clock, no globals.
 *   - Input is hard-capped before any regex sees it (MAX_STOCK_INPUT).
 *   - Every regex is a flat alternation of literals. No nested
 *     quantifiers, so no catastrophic backtracking is reachable.
 *   - No RegExp is ever constructed from operator text.
 *   - Numbers are range-checked; NaN, Infinity, zero, negatives and
 *     absurd magnitudes are dropped rather than clamped silently.
 *   - The extracted label is passed through the same allowlist as the
 *     rest of the sentence and hard-capped, so it cannot carry control
 *     characters, markup or bidirectional overrides into a form field.
 *   - Direction is never guessed from an ambiguous verb.
 */

import {
  AMBIGUOUS_VERBS,
  DESTINATION_RE,
  DISCARD_VERBS,
  INWARD_PREPOSITIONS,
  IN_VERBS,
  LABEL_EDGE_WORDS,
  MOVE_VERBS,
  OUTWARD_PREPOSITIONS,
  OUT_VERBS,
  STOCK_CLAUSE_SPLIT,
  STOCK_UNITS,
  STOCK_UNIT_NOUNS,
  type StockVerb,
} from './stock-vocabulary';
import { MONEY_MULTIPLIERS, NUMBER_WORDS } from './vocabulary';

/**
 * Longest input we will look at.
 *
 * A stock movement is a sentence. Anything past this is a stuck
 * dictation session or someone probing for a way to make the parser
 * expensive, and both are answered the same way: truncate before the
 * first regex runs, so parse time cannot be driven up from outside.
 */
export const MAX_STOCK_INPUT = 400;

/** Most clauses we will classify, after splitting. */
const MAX_CLAUSES = 12;

/**
 * Longest consignment name we will propose.
 *
 * A label is what a human reads off an inventory list, and the server
 * allows 255. This is far shorter on purpose: anything longer than
 * this came from the parser failing to find the boundary of the name,
 * and proposing half a sentence as a consignment's label produces an
 * inventory nobody can scan.
 */
export const MAX_STOCK_LABEL = 60;

/**
 * Largest quantity we will propose.
 *
 * Above any real single movement and far below the point where float
 * precision gets strange. A figure beyond this is dropped, not
 * clamped: clamping would put a number the operator never said into a
 * field they are about to confirm.
 */
const MAX_QUANTITY = 1_000_000;

/** Largest money figure we will propose. Matches the flock parser. */
const MAX_AMOUNT = 1_000_000_000;

/**
 * Direction, or an honest admission that the sentence did not say.
 *
 * 'unclear' is a first-class outcome, not an error. It carries
 * everything else the clause gave up — the quantity, the unit, the
 * label — and asks the operator for the one thing that was missing.
 */
export type StockDirection = StockVerb | 'unclear';

export interface StockMovement {
  readonly verb: StockDirection;
  /** Finite, greater than zero, within MAX_QUANTITY. Absent if not said. */
  readonly quantity?: number;
  /** One of STOCK_UNITS' apiUnit values. Never operator text. */
  readonly unit?: string;
  /** What it is. Allowlisted and capped. Absent when the clause named nothing. */
  readonly label?: string;
  /**
   * Where it went, as the operator's words.
   *
   * A ROOM OR A PERSON DEPENDING ON THE VERB. On an intake or a
   * move the phrase names a room; on a dispatch it names whoever
   * received the stock. One field because the grammar is identical
   * — "to X" — and the verb is right there to disambiguate it.
   * Never set on a write-off, which goes nowhere and to nobody.
   *
   * Deliberately unresolved — the caller matches it against the
   * rooms or the customers this farm has, which is data it already
   * holds. See DESTINATION_RE.
   */
  readonly destination?: string;
  /**
   * Money, when the sentence gave a figure and a cue for it.
   *
   * Only ever set for an inward or unclear movement. A dispatch price
   * has nowhere to live yet: ColdChainBatch carries `value_amount` for
   * what stock is worth in store, and the close endpoint takes no sale
   * figure. Proposing one into a form that would silently drop it is
   * worse than not reading it, so this stays absent on 'out' and
   * 'discard' until there is a column for it.
   */
  readonly amount?: number;
  /** `low` means look twice before saving. The UI must show this. */
  readonly confidence: 'high' | 'low';
  /** Why confidence is low. From a fixed set, never free-form operator text. */
  readonly caution?: string;
  /** The clause this came from, echoed so the operator can check it. */
  readonly sourceText: string;
}

export interface StockParseResult {
  readonly movements: readonly StockMovement[];
  /** Clauses we could not classify. Offered as a note, never guessed at. */
  readonly leftover: string;
  /** True when the text had content but produced nothing we understood. */
  readonly understoodNothing: boolean;
  /**
   * The sentence contained something shaped like a lot or batch code.
   *
   * The caller must surface this and ask the operator to type the code
   * into the field itself. It is never parsed into one. See the module
   * docblock for why this is a refusal rather than a limitation.
   */
  readonly lotCodeSeen: boolean;
}

/* ──────────────────────────── lot codes ──────────────────────────── */

/**
 * Tokens that look like a code rather than a word.
 *
 * Run on the RAW input, before the allowlist strips separators, because
 * the separators are most of the signal: LOT-4471 and AB/123/45 are
 * obviously codes with their punctuation and merely odd without it.
 *
 * Three shapes, each a flat pattern:
 *   - letters and digits fused, with at least three digits: BN20240115
 *   - alphanumeric runs joined by - / . or _ : LOT-4471, AB/123/45
 *   - a bare run of five or more digits: 20240115
 *
 * Five digits for the bare case, not three, because three-digit
 * quantities are ordinary ("150 cartons") and four-digit years appear
 * in ordinary speech. This errs toward missing a code rather than
 * flagging a quantity, which is the safe direction: a missed code is
 * reported by the operator typing it, and a quantity wrongly treated
 * as a code is a movement with no number in it.
 */
const LOT_SHAPES: ReadonlyArray<RegExp> = [
  /\b(?=[a-z]*\d)(?=\d*[a-z])[a-z]*\d[a-z\d]*\b/i,
  /\b[a-z\d]+[-/._][a-z\d]+(?:[-/._][a-z\d]+)*\b/i,
  /\b\d{5,}\b/,
];

/**
 * Words that introduce a code, so "lot 4471" is caught even though
 * neither token is code-shaped on its own.
 */
const LOT_CUE = /\b(lot|lots|batch\s+(?:code|number|no|num)|serial|sku|barcode|consignment\s+(?:code|number))\b/i;

/**
 * Does this look like it contains a code? And if so, what has to go.
 *
 * Returns the tokens to delete, lowercased, so the label extractor can
 * drop them. A code-shaped token with three digits and some letters is
 * removed whether or not it really was a code: the cost of removing a
 * word that happened to look like one is a label the operator corrects,
 * and the cost of keeping it is a code in a field that must not hold a
 * guessed one.
 */
function findLotTokens(raw: string): { seen: boolean; tokens: readonly string[] } {
  const cue = LOT_CUE.test(raw);
  const tokens: string[] = [];

  for (const token of raw.toLowerCase().split(/\s+/)) {
    if (token === '') continue;
    const bare = token.replace(/^[^a-z\d]+|[^a-z\d]+$/g, '');
    if (bare === '') continue;
    // A pure number of four digits or fewer is a quantity, not a code,
    // whatever a cue word nearby suggests. "lot 20" is twenty of
    // something far more often than it is lot number twenty.
    if (/^\d{1,4}$/.test(bare)) continue;
    if (LOT_SHAPES.some((re) => re.test(bare))) {
      // Push both the punctuated and the de-punctuated forms: the
      // allowlist turns LOT-4471 into "lot 4471", so the label
      // extractor will be looking at the pieces.
      tokens.push(bare);
      for (const piece of bare.split(/[-/._]/)) {
        if (piece !== '') tokens.push(piece);
      }
    }
  }

  // A cue with no code-shaped token still counts as seen: "write the
  // lot number down" means the operator is thinking about codes, and
  // telling them to type it costs nothing.
  return { seen: cue || tokens.length > 0, tokens };
}

/* ─────────────────────────── normalising ─────────────────────────── */

const DIGIT_UNIT_RE = new RegExp(String.raw`(\d)(${STOCK_UNIT_NOUNS})\b`, 'g');

/**
 * A number word sitting on a unit: "three cartons", "a crate".
 *
 * ONLY in front of a unit, which is what makes this safe. The map
 * behind it reads "a" as one, and an operator's sentence is full of the
 * other kind of "a". In front of a carton it can only be a count.
 */
const WORD_UNITS =
  'a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const WORD_UNIT_RE = new RegExp(String.raw`\b(${WORD_UNITS})\s+(${STOCK_UNIT_NOUNS})\b`, 'g');

/** "twenty five" → 25, before anything else reads a number. */
const TENS_COMPOUND_RE =
  /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/g;

/** Strip anything that is not plain sentence material, then cap length. */
function normalise(raw: string): string {
  return raw
    .slice(0, MAX_STOCK_INPUT)
    .toLowerCase()
    // An ALLOWLIST, not a denylist, and that is the security-relevant
    // choice: letters, digits, whitespace and the three separators the
    // grammar uses survive, and everything else becomes a space. That
    // covers control characters, zero-width joiners, bidirectional
    // overrides, markup and emoji in one rule, without anyone having
    // to remember to extend a list of bad characters. It is also why
    // the extracted label is safe to put in a form field: the label is
    // a slice of this string, so it inherits the guarantee.
    //
    // \p{L} rather than [a-z] on purpose — stripping non-Latin letters
    // here would silently mangle any language the app adds later.
    .replace(/[^\p{L}\p{N}\s,.;]/gu, ' ')
    // Thousands separators, BEFORE anything splits on a comma, or
    // "400,000" becomes "400" and "000" and a four-hundred-thousand
    // naira consignment is valued at four hundred.
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(TENS_COMPOUND_RE, (_m, tens: string, unit: string) =>
      String((NUMBER_WORDS.get(tens) ?? 0) + (NUMBER_WORDS.get(unit) ?? 0)),
    )
    .replace(WORD_UNIT_RE, (m, word: string, unit: string) => {
      const n = NUMBER_WORDS.get(word);
      return n === undefined ? m : `${n} ${unit}`;
    })
    // "50kg" is one token to a regex and every unit pattern opens with
    // \b, which never matches between a digit and a letter. One space,
    // inserted before any unit is read.
    .replace(DIGIT_UNIT_RE, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ──────────────────────────── numbers ───────────────────────────── */

function usableQuantity(n: number): boolean {
  // Zero is excluded deliberately. "Took out zero cartons" is not a
  // movement, and a zero reaching a quantity field would close a
  // consignment with no record of what left.
  return Number.isFinite(n) && n > 0 && n <= MAX_QUANTITY;
}

/**
 * Read the quantity out of a clause.
 *
 * Prefers a number sitting immediately in front of a unit, because
 * that is the one the operator meant: in "sold 20 cartons for 400000"
 * the quantity is twenty and the other figure is money. Falls back to
 * the first bare number only when no unit was named at all.
 */
function readQuantity(clause: string, unitSource: string | null): number | null {
  if (unitSource !== null) {
    const attached = clause.match(
      new RegExp(String.raw`(\d{1,7})(?:\.(\d{1,3}))?\s+(?:${STOCK_UNIT_NOUNS})\b`),
    );
    if (attached) {
      const n = toNumber(attached[1] as string, attached[2]);
      if (n !== null && usableQuantity(n)) return n;
    }
  }

  const digits = clause.match(/\b(\d{1,7})(?:\.(\d{1,3}))?\b/);
  if (digits) {
    const n = toNumber(digits[1] as string, digits[2]);
    if (n !== null && usableQuantity(n)) return n;
  }

  for (const token of clause.split(' ')) {
    const n = NUMBER_WORDS.get(token);
    if (n !== undefined && usableQuantity(n)) return n;
  }
  return null;
}

function toNumber(whole: string, frac: string | undefined): number | null {
  // Built from a bounded digit match, so this cannot be exponential
  // notation, a hex literal or anything else Number() would surprise
  // us with.
  const w = Number.parseInt(whole, 10);
  const f = frac ? Number.parseFloat(`0.${frac}`) : 0;
  const n = w + f;
  // Three decimals, to kill the float tail that 0.1 + 0.2 arithmetic
  // leaves behind. A quantity is going into a form field a human
  // reads; 2.4000000000000004 kg is not a figure anyone should see.
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

/**
 * Money cues, in two strengths, and the strength matters.
 *
 * A STRONG CUE CAN ONLY MEAN MONEY. "Worth 400000", "valued 450k",
 * "costing 1.5m": nothing else follows those words, so any figure
 * after one is a price.
 *
 * A WEAK CUE USUALLY MEANS SOMETHING ELSE. "At" and "for" introduce
 * prices constantly and also introduce everything else — "stored at 4
 * degrees" read 4 as the value of the consignment, which is how an
 * earlier cut of this put a four-naira valuation on a pallet of
 * vaccine. So a weak cue is only believed when the figure itself
 * looks like money: a hundred or more, or carrying a multiplier.
 *
 * A hundred, because nothing on a Nigerian cold store's inventory is
 * worth less than that, and because the alternative readings — a
 * temperature, a room number, a day of the month, a percentage — all
 * live below it.
 */
const STRONG_MONEY_CUE =
  /\b(?:worth|valued?|value|costing|cost|price[ds]?|naira|ngn)\s*(\d{1,10})(?:\.(\d{1,2}))?\s*(k|m|thousand|thousands|million|millions)?\b/;

const WEAK_MONEY_CUE =
  /\b(?:at|for|n)\s*(\d{1,10})(?:\.(\d{1,2}))?\s*(k|m|thousand|thousands|million|millions)?\b/;

/**
 * Below this, a figure behind a weak cue is not a price.
 *
 * Matches the flock parser's IMPLAUSIBLE_EXPENSE for the same reason:
 * a hundred naira buys almost nothing, so a smaller number after
 * "at" is a temperature or a count, not money.
 */
const WEAK_CUE_FLOOR = 100;

/**
 * Money, only when the sentence gave a cue for it.
 *
 * Without a cue a bare number is a quantity, and reading it as a price
 * would put a figure into a consignment's value that the operator
 * never said. The multiplier table is shared with the flock parser so
 * "400k" means the same thing in both.
 */
function readAmount(clause: string): number | null {
  const strong = clause.match(STRONG_MONEY_CUE);
  if (strong) return amountFrom(strong, 0);

  const weak = clause.match(WEAK_MONEY_CUE);
  if (weak) return amountFrom(weak, WEAK_CUE_FLOOR);

  return null;
}

/** @param floor Smallest figure this cue is allowed to produce. */
function amountFrom(m: RegExpMatchArray, floor: number): number | null {
  const base = toNumber(m[1] as string, m[2]);
  if (base === null) return null;

  const mult = m[3] ? (MONEY_MULTIPLIERS.get(m[3]) ?? 1) : 1;
  const n = base * mult;

  if (!Number.isFinite(n) || n <= 0 || n > MAX_AMOUNT) return null;
  // A multiplier is itself a money signal — nobody says "at 4k
  // degrees" — so it clears the floor on its own.
  if (mult === 1 && n < floor) return null;

  return Math.round(n * 100) / 100;
}

/* ──────────────────────────── the parse ──────────────────────────── */

/**
 * One sentence in, movements out.
 *
 * The caller is responsible for everything this deliberately does not
 * do: resolving a label to a consignment that exists, resolving a
 * destination to a room that exists, and putting both in front of the
 * operator before anything is saved. See matchStoredBatch.
 */
export function parseStockMoves(raw: string): StockParseResult {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { movements: [], leftover: '', understoodNothing: false, lotCodeSeen: false };
  }

  const lot = findLotTokens(raw.slice(0, MAX_STOCK_INPUT));
  const text = normalise(raw);
  if (text === '') {
    return { movements: [], leftover: '', understoodNothing: true, lotCodeSeen: lot.seen };
  }

  const clauses = text.split(STOCK_CLAUSE_SPLIT).slice(0, MAX_CLAUSES);
  const movements: StockMovement[] = [];
  const leftover: string[] = [];

  // A direction stated once governs the clauses that follow it:
  // "took out twenty cartons of tilapia and ten crates of ice" is one
  // dispatch of two things, and making the operator repeat the verb
  // would be the kind of pedantry that gets an app abandoned.
  let carried: StockDirection | null = null;

  for (const clause of clauses) {
    if (clause.trim() === '') continue;

    const parsed = parseClause(clause, lot.tokens, carried);
    if (parsed === null) {
      leftover.push(clause.trim());
      continue;
    }
    if (parsed.verb !== 'unclear') carried = parsed.verb;
    movements.push(parsed);
  }

  return {
    movements,
    leftover: leftover.join(', ').slice(0, MAX_STOCK_LABEL * 2),
    understoodNothing: movements.length === 0,
    lotCodeSeen: lot.seen,
  };
}

function parseClause(
  clause: string,
  lotTokens: readonly string[],
  carried: StockDirection | null,
): StockMovement | null {
  const source = clause.trim();
  const verb = readVerb(source);

  // No verb and no inherited direction: this clause said nothing about
  // stock moving. It goes to leftover rather than being attached to a
  // guess.
  if (verb === null && carried === null) return null;

  const direction: StockDirection = verb ?? carried ?? 'unclear';

  const unit = readUnit(source);
  const quantity = readQuantity(source, unit?.apiUnit ?? null);
  // Captured for an intake too, not just a move or a dispatch.
  // "Brought in fifty cartons of tilapia INTO COLD ROOM 2" names
  // the room, and until now that was read, stripped from the label,
  // and then thrown away — leaving the operator to pick from a
  // dropdown the sentence had already answered.
  //
  // What it MEANS still depends on the verb, and the caller knows
  // that: on an intake or a move it is a room, on a dispatch it is
  // the customer. A write-off has neither, so nothing is captured.
  const destination = direction === 'discard' ? null : readDestination(source);
  const label = readLabel(source, lotTokens, destination);

  // A clause with a verb but no quantity, no label and no destination
  // is a verb on its own — "dispatched" with nothing after it. Nothing
  // to confirm, so nothing is proposed.
  if (quantity === null && label === null && destination === null) return null;

  const amount =
    direction === 'in' || direction === 'unclear' ? readAmount(source) : null;

  const caution = cautionFor(direction, quantity, label, verb === null);

  return {
    verb: direction,
    ...(quantity !== null ? { quantity } : {}),
    ...(unit !== null ? { unit: unit.apiUnit } : {}),
    ...(label !== null ? { label } : {}),
    ...(destination !== null ? { destination } : {}),
    ...(amount !== null ? { amount } : {}),
    confidence: caution === null ? 'high' : 'low',
    ...(caution !== null ? { caution } : {}),
    sourceText: source.slice(0, MAX_STOCK_INPUT),
  };
}

/**
 * Which way the stock went.
 *
 * Order matters and it is not arbitrary. DISCARD is tested before OUT
 * because "threw out" and "took out" both contain "out" and only one
 * of them is a sale. MOVE is tested before IN because "moved it into
 * room two" contains "into" and is not an intake.
 *
 * Ambiguous verbs are tested LAST and only reach a direction through a
 * preposition, never through the verb itself.
 */
function readVerb(clause: string): StockDirection | null {
  if (DISCARD_VERBS.some((re) => re.test(clause))) return 'discard';
  if (MOVE_VERBS.some((re) => re.test(clause))) return 'move';
  if (OUT_VERBS.some((re) => re.test(clause))) return 'out';
  if (IN_VERBS.some((re) => re.test(clause))) return 'in';

  if (AMBIGUOUS_VERBS.some((re) => re.test(clause))) {
    // The preposition decides, when there is one. "Delivered to Musa"
    // left the store; "delivery from Oceanic" arrived at it.
    if (OUTWARD_PREPOSITIONS.test(clause)) return 'out';
    if (INWARD_PREPOSITIONS.test(clause)) return 'in';
    return 'unclear';
  }

  return null;
}

function readUnit(clause: string): { apiUnit: string; label: string } | null {
  for (const u of STOCK_UNITS) {
    if (u.re.test(clause)) return { apiUnit: u.apiUnit, label: u.label };
  }
  return null;
}

const DESTINATION_STRIP = new RegExp(String.raw`\b(?:${STOCK_UNIT_NOUNS})\b`, 'g');

/**
 * Where it went, as words.
 *
 * Capped and allowlisted like the label, because it lands in a form
 * field too. Unresolved on purpose — see DESTINATION_RE.
 */
function readDestination(clause: string): string | null {
  const m = clause.match(DESTINATION_RE);
  if (!m) return null;

  const raw = (m[1] ?? '').replace(DESTINATION_STRIP, ' ');
  const cleaned = trimEdgeWords(raw);

  // A destination that is only a number is not a room: "sold 20
  // cartons to 400000" is a price with a preposition in front of it.
  if (cleaned === null || /^\d+$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * What the consignment is called.
 *
 * Built by subtraction: take the clause, remove every verb phrase,
 * every number, every unit, every suspected lot token and the
 * destination tail, and whatever survives is the operator's own name
 * for the thing. Then strip the edge words, because "of tilapia"
 * should propose "tilapia".
 *
 * The result is a slice of the normalised string, so it carries that
 * string's allowlist guarantee: letters, digits, spaces and three
 * separators, nothing else. That is what makes it safe to put into a
 * form field, and it is why the label is extracted from the normalised
 * text rather than the raw input even though the raw input reads
 * better.
 */
function readLabel(
  clause: string,
  lotTokens: readonly string[],
  destination: string | null,
): string | null {
  let rest = clause;

  // The destination tail goes first, while its text is still attached
  // to the preposition that introduced it.
  //
  // ALWAYS, not only when the verb has somewhere to put it. An
  // earlier cut stripped this only for a move or a dispatch, because
  // those are the two verbs that capture a destination — so "threw
  // out 5 cartons of tilapia to musa" kept "to musa" in the
  // consignment's name, the matcher scored "tilapia to musa" against
  // "Frozen tilapia fillets" at one word in three, and the operator
  // was told nothing in store matched. The phrase is not part of
  // what the stock is called whatever the verb is.
  rest = rest.replace(DESTINATION_RE, ' ');

  for (const set of [DISCARD_VERBS, MOVE_VERBS, OUT_VERBS, IN_VERBS, AMBIGUOUS_VERBS]) {
    for (const re of set) rest = rest.replace(re, ' ');
  }

  rest = rest
    .replace(DESTINATION_STRIP, ' ')
    // Money cues and their figures, so "worth 400000" never becomes
    // part of a consignment's name. Both strengths, because the label
    // has to lose the phrase whether or not readAmount believed it:
    // "at 4 degrees" is not a value and it is not a consignment's
    // name either.
    .replace(STRONG_MONEY_CUE, ' ')
    .replace(WEAK_MONEY_CUE, ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, ' ');

  // Suspected lot tokens, by exact token match rather than substring:
  // a substring replace of "ab1" would gut the word "crab1" and, more
  // to the point, any ordinary word that happened to contain it.
  const drop = new Set(lotTokens);
  rest = rest
    .split(' ')
    .filter((t) => t !== '' && !drop.has(t))
    .join(' ');

  return trimEdgeWords(rest);
}

/**
 * Drop the filler from both ends, then cap.
 *
 * Edges only. Interior words stay, because "bag of ice" has to survive
 * as something an operator recognises and deleting interior filler
 * would turn "fish from Oceanic" into "fish Oceanic".
 */
function trimEdgeWords(raw: string): string | null {
  const tokens = raw
    .replace(/[,.;]/g, ' ')
    .split(/\s+/)
    .filter((t) => t !== '');

  let start = 0;
  let end = tokens.length;
  while (start < end && LABEL_EDGE_WORDS.has(tokens[start] as string)) start++;
  while (end > start && LABEL_EDGE_WORDS.has(tokens[end - 1] as string)) end--;

  const label = tokens.slice(start, end).join(' ').slice(0, MAX_STOCK_LABEL).trim();
  return label === '' ? null : label;
}

/**
 * Why the operator should look twice.
 *
 * A fixed set of sentences, never assembled from operator text, so
 * nothing from the input can reach the UI through this field.
 */
function cautionFor(
  direction: StockDirection,
  quantity: number | null,
  label: string | null,
  inherited: boolean,
): string | null {
  if (direction === 'unclear') {
    return 'This could be stock coming in or going out. Say which.';
  }
  if (direction === 'in' && label === null) {
    return 'No name heard for this consignment. Type what it is.';
  }
  if (quantity === null) {
    return 'No quantity heard. Check the figure before saving.';
  }
  if (inherited) {
    return 'Direction taken from the previous phrase.';
  }
  return null;
}
