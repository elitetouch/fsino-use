/**
 * Turn one dictated sentence into daily-record fields the farmer can
 * confirm.
 *
 * WHERE THE VOICE COMES FROM. Nowhere in this module, and nowhere in
 * this app. The farmer taps the microphone on their own phone keyboard
 * and the OS writes text into a plain input. That means no audio is
 * recorded, no audio is uploaded, no microphone permission is requested
 * and no speech API is called — there is simply nothing here for an
 * attacker to reach, and nothing that costs the farmer data. Everything
 * below operates on a string that is already on the device.
 *
 * THIS PARSER IS A CONVENIENCE, NOT AN AUTHORITY. It only ever proposes
 * values into a form the farmer must confirm, and the backend's
 * CreateFlockEventRequest validators remain the only thing that decides
 * what is allowed to be stored. Nothing here may be treated as
 * validation, and no output of this module should ever be POSTed without
 * passing through the same endpoints the wizard uses.
 *
 * SAFETY PROPERTIES, each of which has a test:
 *   - Pure. No I/O, no network, no storage, no clock, no globals.
 *   - Input is hard-capped before any regex sees it (MAX_INPUT).
 *   - Every regex is a flat alternation of literals. No nesting of
 *     quantifiers, so no catastrophic backtracking is reachable.
 *   - No RegExp is ever constructed from farmer text.
 *   - Numbers are range-checked and integer-coerced; NaN, Infinity and
 *     absurd magnitudes are dropped rather than clamped silently.
 *   - Lookups of farmer-supplied keys go through a Map, never a plain
 *     object, so the prototype chain is unreachable.
 */

import {
  BIRD_WORDS,
  CLAUSE_SPLIT,
  EGG_SIZES,
  FEED_BRANDS,
  NON_BRAND_WORDS,
  BUY_VERBS,
  EXPENSE_CATEGORIES,
  CROPS,
  FEED_AMBIGUOUS_CROPS,
  HARVEST_VERBS,
  PRODUCE_ITEMS,
  SALE_VERBS,
  MONEY_MULTIPLIERS,
  PAY_VERBS,
  PER_BIRD,
  MAX_MONEY,
  FEED_TYPES,
  KEYWORDS,
  MOMENT_WORDS,
  NUMBER_WORDS,
  REQUIRES_BIRD_SUBJECT,
  TREATMENT_TYPES,
  UNITS,
  VACCINES,
  type FieldKind,
  type UnitSpec,
} from './vocabulary';
import { POULTRY_VOCABULARY, type RecordVocabulary } from './enabled-kinds';
import { matchProtocol, reasonForTarget, type ProtocolMatch } from './protocol';
import { matchOverlay, overlayName, type VocabTerm } from './overlay';
import type { FlockScheduleItemDto } from './types';

/**
 * Longest input we will look at.
 *
 * A dictated farm record is a sentence. Anything past this is either a
 * stuck dictation session or someone probing for a way to make the
 * parser expensive, and both are answered the same way — we truncate
 * before the first regex runs, so parse time cannot be driven up from
 * outside.
 */
export const MAX_INPUT = 500;

/** Most clauses we will classify, after splitting. */
const MAX_CLAUSES = 24;

/**
 * Largest count we will propose for anything.
 *
 * Chosen to sit above any real single-day figure for a Nigerian poultry
 * house and far below the point where integer precision gets strange.
 * A number beyond this is not clamped — it is dropped, because clamping
 * would put a figure the farmer never said into a field they are about
 * to confirm.
 */
const MAX_VALUE = 1_000_000;

/**
 * Below this, an expense is more likely a mis-heard "45k" than a real
 * price. Nigerian naira: a hundred buys almost nothing on a farm.
 */
const IMPLAUSIBLE_EXPENSE = 100;

export interface ParsedField {
  readonly kind: FieldKind;
  /** Always a finite, non-negative number within MAX_VALUE. */
  readonly value: number;
  /** What the API expects in `unit`, when the kind carries one. */
  readonly unit?: string;
  /** Money attached to a sale, when the sentence gave one. */
  readonly amount?: number;
  /**
   * `low` means the farmer should look twice before saving. The UI must
   * visually distinguish these; it must not silently drop them.
   */
  readonly confidence: 'high' | 'low';
  /** Why confidence is low, shown under the chip. Never free-form user text. */
  readonly caution?: string;
  /** The clause this came from, echoed on the chip so the farmer can check. */
  readonly sourceText: string;
  /** Set when a container count was converted, e.g. crates to eggs. */
  readonly conversionNote?: string;
  /**
   * Kind-specific extras the wizard steps also capture: which ration,
   * which vaccine, which egg size. Absent when the sentence did not say.
   */
  readonly detail?: {
    /** feed — starter / grower / finisher / layer. */
    readonly feedType?: string;
    /** feed — the stored brand value, e.g. 'top_feeds'. */
    readonly feedBrand?: string;
    /** feed — the brand's display name, for the chip. */
    readonly feedBrandLabel?: string;
    /**
     * feed — the farmer named a brand we could not match. Set only
     * when `feedBrand` is absent, and it means "leave this empty"
     * rather than "fill it in from last time": carry-forward must not
     * answer a question the farmer has already answered.
     */
    readonly brandStated?: boolean;
    /**
     * vaccination / treatment — the protocol row this resolved to.
     *
     * Written into the record's payload so a later reader can tell
     * which scheduled dose a entry was, without re-running a fuzzy
     * name match over it.
     */
    readonly protocolItemId?: string;
    /** vaccination / treatment — what the protocol says to give. */
    readonly protocolDosage?: string;
    /** vaccination / treatment — true when today is inside its window. */
    readonly protocolDue?: boolean;
    /** treatment — the wizard's own reason label, from the protocol. */
    readonly treatmentReason?: string;
    /** expense — which of the backend's categories the money went to. */
    readonly expenseCategory?: string;
    /** expense — how much was bought, e.g. 3 for "3 bags of feed". */
    readonly goodsQty?: number;
    /** expense — the unit bought, singular, e.g. 'bag'. */
    readonly goodsUnit?: string;
    /** produce_sale — the allowlisted item, e.g. 'eggs'. */
    readonly produceItem?: string;
    /** produce_sale — what to call it on the chip. */
    readonly produceLabel?: string;
    /**
     * Keys in this detail that were carried over from the farmer's last
     * record rather than heard in this sentence. The UI must mark these
     * — an inherited brand the farmer cannot see is how weeks of
     * records get attributed to a brand they stopped buying.
     */
    readonly inherited?: readonly string[];
    /** vaccination — correctly spelled, whatever was heard. */
    readonly vaccineName?: string;
    /** treatment — antibiotic / dewormer / vitamin / coccidiostat. */
    readonly treatmentType?: string;
    /** eggs — small / medium / jumbo. */
    readonly eggSize?: string;
    /**
     * harvest and produce_sale — what was picked.
     *
     * The slug is what the server stores as item_type and what
     * totals are grouped by, so a grower's tomatoes and their
     * cucumbers never land in one figure. The label is only ever
     * shown.
     */
    readonly cropSlug?: string;
    readonly cropLabel?: string;
  };
}

/**
 * Something understood, then declined because this flock cannot have
 * it.
 *
 * Surfaced rather than dropped. A farmer who says "3 crates" and sees
 * nothing happen learns only that the app is unreliable; one who is
 * told broilers do not lay eggs learns something true about their own
 * records, and stops trying.
 */
export interface RejectedField {
  readonly kind: FieldKind;
  readonly reason: string;
  readonly sourceText: string;
}

export interface ParseResult {
  readonly fields: readonly ParsedField[];
  readonly rejected: readonly RejectedField[];
  /** Clauses we could not classify. Offered as a note, never guessed at. */
  readonly leftover: string;
  readonly moment: 'morning' | 'evening' | 'entire_day';
  /** True when the text had content but produced nothing we understood. */
  readonly understoodNothing: boolean;
}

/**
 * Optional flock context. This is the advantage a general-purpose farm
 * ledger does not have: we know how many birds are in the pen, so we can
 * flag a mortality figure that exceeds the flock instead of cheerfully
 * proposing it.
 */
export interface ParseContext {
  readonly currentBirds?: number;
  /**
   * What this flock is for.
   *
   * The wizard only shows the eggs step to layer and mixed flocks, so
   * quick record has to respect the same rule — otherwise saying "3
   * crates" in a broiler cycle writes an egg harvest for birds that
   * do not lay, and the farmer's production figures are quietly wrong
   * in a way nothing on the dashboard would explain.
   */
  readonly productionType?: 'broiler' | 'layer' | 'mixed';
  /**
   * This farmer's learned aliases, token → kind.
   *
   * Consulted only AFTER the shipped vocabulary has failed, so a
   * learned word can never shadow or override a known one, and a field
   * produced from one is always low-confidence. See learning.ts for
   * why that stays true however long the alias has existed.
   */
  readonly aliases?: ReadonlyMap<string, FieldKind>;
  /**
   * This flock's own vaccination and treatment protocol.
   *
   * The farm's real vocabulary, and it outranks the shipped tables
   * wherever it matches: a row the farmer is actually scheduled to
   * give is a better reading of "I gave them vitamin" than a generic
   * word, and writing the row's own name is what lets the dashboard
   * tick the dose off. Absent on the landing-page demo and whenever
   * the schedule has not loaded, in which case nothing here changes.
   */
  readonly schedule?: readonly FlockScheduleItemDto[];
  /** Today, as YYYY-MM-DD, for deciding what was due. */
  readonly today?: string;
  /**
   * Words the server taught the app since it was built.
   *
   * The shipped vocabulary is a baseline and this adds to it, so a
   * mishearing found on a Tuesday does not wait for a release to be
   * understood. Authored by us, not learned from a farmer, so a field
   * built from one is not flagged the way a learned alias is: it is
   * the shipped vocabulary, delivered later. See overlay.ts for what
   * it deliberately cannot do.
   */
  readonly extraTerms?: readonly VocabTerm[];
  /**
   * The nouns this farm uses, for any message the parser writes.
   *
   * Defaults to poultry, which is what every caller got before this
   * existed. Without it the over-count caution read "More than the
   * 480 birds currently in this pen" to a fish farm with ponds.
   */
  readonly vocabulary?: RecordVocabulary;
}

/**
 * The unit nouns `normalise` works around, as one alternation.
 *
 * Spelled out rather than taken from UNITS because the money
 * multipliers live in the same shape: "45k" is forty-five thousand and
 * "1.5m" is one and a half million, and neither k nor m is a unit, so
 * neither may be touched. Bare "l" for litres is left out for the same
 * reason in reverse: it would split any code that ends in one.
 */
const UNIT_NOUNS =
  'kgs?|kilograms?|kilogrammes?|kilos?|grammes?|grams?|millilitres?|milliliters?|ml|litres?|liters?|lbs?|pounds?|bags?|sacks?|packs?|crates?|trays?|pieces?|pcs?|eggs?|g';

/** "50kg" → "50 kg", so a unit written against its number is still a unit. */
const DIGIT_UNIT_RE = new RegExp(String.raw`(\d)(${UNIT_NOUNS})\b`, 'g');

/**
 * A number word sitting on a unit: "three bags", "a crate".
 *
 * ONLY in front of a unit, which is what makes this safe. The map
 * behind it reads "a" as one, and a farmer's sentence is full of the
 * other kind of "a" — converting them all would turn "gave them a
 * drink" into a number. In front of a bag it can only be a count.
 *
 * "hundred" is left out: "two hundred bags" would become "2 100 bags",
 * which is worse than the two bags it reads as today.
 */
const WORD_UNITS =
  'a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const WORD_UNIT_RE = new RegExp(String.raw`\b(${WORD_UNITS})\s+(${UNIT_NOUNS})\b`, 'g');

/**
 * "twenty five" → 25, before anything else reads a number.
 *
 * Generic rather than unit-bound, because the halves are unambiguous
 * together: no sentence means "twenty" and "five" as two separate
 * figures. It also repairs the money path on the way through, where
 * "twenty five thousand" was reading as twenty.
 */
const TENS_COMPOUND_RE =
  /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s+(one|two|three|four|five|six|seven|eight|nine)\b/g;

/** Strip anything that is not plain sentence material, then cap length. */
function normalise(raw: string): string {
  return raw
    .slice(0, MAX_INPUT)
    .toLowerCase()
    // An ALLOWLIST, not a denylist, and that is the security-relevant
    // choice: letters, digits, whitespace and the three separators the
    // grammar uses survive; everything else becomes a space. That covers
    // control characters, zero-width joiners, bidirectional overrides,
    // markup and emoji in one rule, without anyone having to remember to
    // extend a list of bad characters.
    //
    // \p{L} rather than [a-z] on purpose — stripping non-Latin letters
    // here would silently mangle any language the app adds later.
    .replace(/[^\p{L}\p{N}\s,.;]/gu, ' ')
    // Thousands separators, BEFORE anything splits on a comma.
    //
    // CLAUSE_SPLIT treats "," as a separator, so "45,000" would be cut
    // into "45" and "000" and a forty-five-thousand-naira expense
    // would be recorded as forty five. Only a comma sitting between a
    // digit and exactly three more digits is removed, so "2 bags, 3
    // birds" is untouched.
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    // DICTATION WRITES SMALL NUMBERS AS WORDS. "bought three bags of
    // feed for 45000" is the same sentence as "bought 3 bags", and it
    // was losing the three entirely: the quantity reader needs digits,
    // so the ledger row said ₦45,000 and nothing about what it bought.
    // Worse, with no buying verb — "three bags of feed for 45000" —
    // the only digits in the clause were the price, and the feed
    // record came out as FORTY-FIVE THOUSAND BAGS, a number that
    // reaches FCR.
    //
    // Both halves are repaired here, where every reader sees the same
    // text, rather than in each reader separately.
    .replace(TENS_COMPOUND_RE, (_m, tens: string, unit: string) =>
      String((NUMBER_WORDS.get(tens) ?? 0) + (NUMBER_WORDS.get(unit) ?? 0)),
    )
    .replace(WORD_UNIT_RE, (m, word: string, unit: string) => {
      const n = NUMBER_WORDS.get(word);
      return n === undefined ? m : `${n} ${unit}`;
    })
    // "50kg" is one token to a regex, and every unit pattern in
    // UNITS opens with \b, which never matches between a digit and a
    // letter because both are word characters. So "50kg of feed"
    // matched no unit and parsed to NOTHING, while "50 kg of feed"
    // worked — a difference no farmer can see and none should have
    // to. One space, inserted before any unit is read.
    .replace(DIGIT_UNIT_RE, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Read a number out of a clause: digits first, then a number word.
 *
 * Returns null rather than a default. A clause with a keyword and no
 * number is not a record — "the birds died" without a count must go to
 * the wizard, not save a zero or a one.
 */
function readNumber(clause: string): number | null {
  const digits = clause.match(/\b(\d{1,7})(?:\.(\d{1,3}))?\b/);
  if (digits) {
    // Built from a bounded digit match, so this cannot be exponential
    // notation, a hex literal or anything else Number() would surprise
    // us with.
    const whole = Number.parseInt(digits[1] as string, 10);
    const frac = digits[2] ? Number.parseFloat(`0.${digits[2]}`) : 0;
    const n = whole + frac;
    return isUsable(n) ? n : null;
  }

  for (const token of clause.split(' ')) {
    const n = NUMBER_WORDS.get(token);
    if (n !== undefined && isUsable(n)) return n;
  }
  return null;
}

/** The single gate every number passes before it can reach a field. */
function isUsable(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= MAX_VALUE;
}

/**
 * The date the protocol is read against.
 *
 * Passed in by the caller so a parse is reproducible; the clock is
 * only a fallback for callers that hold no date, and with no schedule
 * loaded it is never consulted at all.
 */
function today(ctx: ParseContext): string {
  if (ctx.today !== undefined) return ctx.today;

  /*
   * The fallback is the farm's day, not UTC's.
   *
   * This was `new Date().toISOString().slice(0, 10)`, which converts
   * to UTC first and so returns yesterday between midnight and 01:00
   * in Lagos. Only a caller that passes no `today` ever reaches it,
   * which is why it survived, but a protocol read against the wrong
   * day ticks off the wrong dose.
   *
   * The zone is written out here rather than imported because
   * record-core ships standalone, vendored into the landing site with
   * no path aliases. It must stay in step with FARM_TIME_ZONE in
   * src/lib/format.ts, which itself must stay in step with
   * 'timezone' in the backend's config/app.php.
   */
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * The protocol row for a clause, in two passes.
 *
 * THE SECOND PASS IS WHAT MAKES THE MISHEARD LISTS WORTH KEEPING. A
 * farmer saying "gumboro vaccine" got back "bunguru", which no
 * protocol name resembles, so the first pass finds nothing. The
 * shipped vocabulary does know that word, because it was added the
 * day it was observed, and it answers "Gumboro (IBD)" — which the
 * protocol DOES recognise. So the canonical name goes back through
 * the matcher, and a mangled sentence still lands on the scheduled
 * dose rather than on a generic label.
 *
 * The same path carries "vitamin" to "Glucose + Multivitamin
 * (anti-stress)" when the sentence named no protocol word at all.
 */
function protocolFor(
  clause: string,
  known: string | undefined,
  ctx: ParseContext,
): ProtocolMatch | null {
  const direct = matchProtocol(clause, ctx.schedule, today(ctx));
  if (direct !== null || known === undefined) return direct;
  return matchProtocol(known, ctx.schedule, today(ctx));
}

/** The protocol row carried onto the field, for the chip and the payload. */
function protocolDetail(m: ProtocolMatch | null) {
  if (m === null) return {};
  return {
    protocolItemId: m.id,
    protocolDue: m.due,
    ...(m.dosage ? { protocolDosage: m.dosage } : {}),
  };
}

/**
 * What the farmer is asked to look at before saving a health record.
 *
 * Three things are worth stopping for, and nothing else is. A name we
 * could not place, because a vaccine guessed at is worse than a
 * vaccine asked about. A dose that is already recorded, because the
 * second one is either a real second dose or a double entry and only
 * the farmer knows which. And a dose given EARLY, which is a real
 * decision; given late is ordinary farming and gets no warning.
 */
function cautionFor(
  m: ProtocolMatch | null,
  name: string | undefined,
  label: string,
): string | undefined {
  if (!name) return `${label} not recognised. Pick it before saving`;
  if (m === null) return undefined;
  if (m.done) return 'Already recorded for this cycle. This adds another dose';
  if (m.daysFromToday > 0) {
    const d = m.daysFromToday;
    return `Not due for ${d} more day${d === 1 ? '' : 's'}. Check before saving`;
  }
  return undefined;
}

/** Money following "for" — "sold 20 birds for 15000". */
/**
 * A money amount, in the forms a Nigerian farmer actually says.
 *
 * Handles "45000", "45,000" (already de-comma'd above), "45k",
 * "45 thousand", "1.5m", and a spelled single number with a
 * multiplier ("five thousand").
 *
 * WHAT IT REFUSES, and why that is the point. "two fifty" is 250 to
 * one farmer and 2.50 to another, and a wrong amount does not look
 * wrong — it quietly moves the margin. Anything this function cannot
 * read unambiguously returns undefined, and the composer then asks
 * rather than guesses. A missed amount costs one tap; an invented one
 * costs the books.
 */
function readMoney(clause: string): number | undefined {
  // Candidates in order of how certainly they are money.
  //
  // 1. MARKED. A multiplier ("45k") or a currency ("N45000") says
  //    money outright, wherever it sits in the sentence.
  // 2. AFTER A PAYING VERB. "paid 250000", "paid workers 30000" —
  //    the thing you pay is an amount; nothing else fits.
  // 3. IN THE PRICE SLOT. "...for 45000".
  //
  // Nothing else counts. A bare number with no marker and no verb to
  // anchor it is a quantity — "bought 10 bags of feed" is ten bags,
  // and reading it as ten naira posts a quantity to the ledger as a
  // price. The landing-page demo, which runs this parser live, is
  // where that showed.
  const marked =
    /\b(\d{1,12}(?:\.\d{1,2})?)\s*(k|thousand|thousands|m|million|millions)\b/.exec(clause)
    ?? /\b(?:n|ngn|naira)\s*(\d{1,12}(?:\.\d{1,2})?)\b/.exec(clause);
  if (marked) return scale(marked[1], marked[2]);

  // A spelled number with a multiplier: "five thousand".
  const spelled = /\b([a-z]+)\s+(thousand|thousands|million|millions)\b/.exec(clause);
  if (spelled) {
    const base = NUMBER_WORDS.get(spelled[1] as string);
    if (base !== undefined) return scale(String(base), spelled[2]);
  }

  if (PAY_VERBS.test(clause)) {
    const afterVerb = clause.slice(clause.search(PAY_VERBS));
    const n = /\b(\d{1,12}(?:\.\d{1,2})?)\b/.exec(afterVerb);
    if (n) return scale(n[1], undefined);
  }

  const priced = /\bfor\s+(?:n|ngn|naira)?\s*(\d{1,12}(?:\.\d{1,2})?)\b/.exec(clause);
  if (priced) return scale(priced[1], undefined);

  return undefined;
}

/** A matched number and optional multiplier, bounded to real money. */
function scale(raw: string | undefined, multiplierWord: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return undefined;
  const multiplier = multiplierWord ? (MONEY_MULTIPLIERS.get(multiplierWord) ?? 1) : 1;
  const amount = Math.round(value * multiplier * 100) / 100;
  return amount > 0 && amount <= MAX_MONEY ? amount : undefined;
}

/** The category the money went to, defaulting to `other`. */
function readExpenseCategory(clause: string): string {
  for (const { re, value } of EXPENSE_CATEGORIES) {
    if (re.test(clause)) return value;
  }
  return 'other';
}

/**
 * A brand that is confident enough to print, or null.
 *
 * Consulted only for feed and for the unknown category, so a named
 * product cannot stamp a brand on a wage or a repair. An uncertain
 * match ("chicken feed" read as Chikun) is worth a question on a feed
 * record, where the brand is the point, and not worth printing on a
 * cost row where it is a label.
 */
function readExpenseBrand(clause: string, category: string) {
  if (category !== 'feed' && category !== 'other') return null;
  const brand = readBrand(clause);
  return brand !== null && !brand.uncertain ? brand : null;
}

/**
 * The category, after a named brand has had its say.
 *
 * "Bought 2 bags of New Hope for 25000" says feed without using the
 * word, and landed under Other with a "could not tell what this was
 * for" caution. Nobody buys a bag of a poultry feed brand and means
 * anything else, so a confident brand decides an otherwise unknown
 * row. It can only ever move `other` — a clause that named fuel or
 * wages keeps what it named.
 */
function expenseCategoryOf(clause: string): string {
  const stated = readExpenseCategory(clause);
  if (stated !== 'other') return stated;
  return readExpenseBrand(clause, stated) === null ? stated : 'feed';
}

/**
 * Money said about birds leaving the pen, per bird or in total.
 *
 * TWO THINGS WERE WRONG HERE, and the second one was worse than the
 * first because it was silent.
 *
 * "Sold 3 birds for 5k each" captured NO price. This read digits
 * only, so the "k" that every Nigerian farmer uses for a thousand
 * made the whole amount invisible, and the sale landed in the
 * money-in ledger as a row awaiting a price. Expenses have always
 * understood "45k"; sales did not.
 *
 * "Sold 10 birds for 4500 per bird" recorded four thousand five
 * hundred naira. The farmer meant forty-five thousand. Nothing on
 * screen was obviously wrong: the number they said was the number
 * they saw, and the cycle's revenue was out by a factor of ten.
 *
 * So the amount now goes through the same money reader as every
 * other figure, and a per-bird phrase multiplies it by the count.
 */
function readAmount(
  clause: string,
  count: number,
): { total: number; perBird?: number } | undefined {
  const money = readMoney(clause);
  if (money === undefined) return undefined;

  if (!PER_BIRD.test(clause)) {
    return money <= MAX_MONEY ? { total: money } : undefined;
  }

  // "Each" with no believable count is a sentence we have misread,
  // and multiplying by a wrong count invents revenue.
  if (!Number.isFinite(count) || count <= 0) return { total: money };

  const total = Math.round(money * count * 100) / 100;
  if (total <= 0 || total > MAX_MONEY) return undefined;

  return { total, perBird: money };
}

/** "3 × ₦5,000", so the multiplication is shown and not just done. */
function perBirdNote(count: number, perBird: number): string {
  return `${count} × ₦${perBird.toLocaleString('en-NG')}`;
}

function readUnit(clause: string): UnitSpec | null {
  for (const { re, spec } of UNITS) {
    if (re.test(clause)) return spec;
  }
  return null;
}

/**
 * What was bought, as a quantity and a unit: the "3 bags" in
 * "3 bags of feed for 45000".
 *
 * An expense row is filed by amount and category, so the goods the
 * money bought were being dropped on the floor. The ledger then shows
 * a FEED chip, ₦45,000, and an empty description, which is strictly
 * less than the farmer said and less than the manual form captures.
 *
 * THE NUMBER MUST TOUCH THE UNIT. `readNumber` takes the first number
 * in the clause, which for an expense is the quantity sometimes and
 * the price other times ("spent 45000 on feed"), and a price filed as
 * a quantity would read "45000 bags". Requiring the unit word to
 * follow the digits immediately is what separates them: a price is
 * written "for 45000" or "45000 naira", and naira is not a unit here.
 *
 * Returns the parts, never a built string, so the caller decides what
 * reaches the API.
 */
function readGoodsQuantity(clause: string): { qty: number; label: string } | null {
  for (const { re, spec } of UNITS) {
    // The unit table's own pattern, anchored to digits before it.
    const body = re.source.replace(/^\\b|\\b$/g, '');
    const m = clause.match(new RegExp(String.raw`\b(\d{1,6}(?:\.\d{1,2})?)\s*${body}`));
    if (!m) continue;
    const qty = Number.parseFloat(m[1] as string);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    return { qty, label: spec.label };
  }
  return null;
}

/** First match from a {re, value} table, or undefined. */
function readFrom(
  clause: string,
  table: ReadonlyArray<{ re: RegExp; value: string }>,
): string | undefined {
  for (const { re, value } of table) {
    if (re.test(clause)) return value;
  }
  return undefined;
}

/** First brand whose pattern matches, preserving table order. */
function readBrand(
  clause: string,
): { value: string; label: string; uncertain: boolean } | null {
  for (const { re, value, label, uncertain } of FEED_BRANDS) {
    if (re.test(clause)) return { value, label, uncertain: uncertain === true };
  }
  return null;
}

/**
 * Did the farmer name a brand, even one we do not recognise?
 *
 * Only consulted when `readBrand` found nothing, and it exists to stop
 * the carry-forward layer from answering a question the farmer already
 * answered. "5 bags of finisher new hope feed" matched no brand in the
 * table, so the previous record's brand was filled in and the chip read
 * "Vital Feed · brand kept from your last record" — the app quietly
 * replacing a brand the farmer had just typed with a different one.
 *
 * A blank is recoverable and a wrong brand is not, so a name we cannot
 * place must leave the field empty rather than inherited.
 *
 * Looks at the one or two words directly in front of "feed", which is
 * where a brand goes in every phrasing we have seen. Anything that is
 * ordinary speech is listed in NON_BRAND_WORDS; a word that is not is
 * treated as a name.
 */
function statesUnrecognisedBrand(clause: string): boolean {
  const m = /\b([a-z]+)(?:\s+([a-z]+))?\s+feeds?\b/.exec(clause);
  if (m === null) return false;
  const words = [m[1], m[2]].filter((w): w is string => typeof w === 'string');
  return words.some((w) => !NON_BRAND_WORDS.has(w));
}

/**
 * "2 bags of 25kg" — the one case where a bag becomes kilograms.
 *
 * We refuse to guess a bag weight (see BAG_WEIGHT_NOTE), but when the
 * farmer states it themselves there is nothing left to guess. Returns
 * the total kilograms, or null when the clause is not that shape.
 */
function readBagsTimesWeight(clause: string): number | null {
  const m = clause.match(
    /\b(\d{1,4})\s*(?:bags?|sacks?)\s*(?:of|at|x|times)?\s*(\d{1,4})\s*(?:kgs?|kilos?|kilogram(?:me)?s?)\b/,
  );
  if (!m) return null;
  const bags = Number.parseInt(m[1] as string, 10);
  const each = Number.parseInt(m[2] as string, 10);
  const total = bags * each;
  return isUsable(total) && total > 0 ? total : null;
}

/**
 * Distance, in words, between a misheard cull word and the nearest
 * bird word.
 *
 * WHY THIS EXISTS. "culled birds" is two adjacent words, so however
 * badly it is heard the pieces stay next to each other — "coil bed",
 * "coiled bed", "called the bed", "calling bed". A real sentence that
 * happens to contain both does not: "I called the vet about 3 birds"
 * puts five words between them.
 *
 * The bird subject alone was not enough to tell those apart, and that
 * sentence would otherwise have proposed culling three birds. Nearness
 * is what separates a mangled phrase from a coincidence.
 */
const MAX_CULL_GAP = 3;

function misheardCullIsAdjacent(clause: string): boolean {
  const words = clause.split(' ');
  const cullAt: number[] = [];
  const birdAt: number[] = [];

  words.forEach((word, i) => {
    if (/^(coil(?:ed|s)?|call(?:ed|ing)s?)$/.test(word)) cullAt.push(i);
    if (BIRD_WORDS.test(word)) birdAt.push(i);
  });

  return cullAt.some((c) => birdAt.some((b) => Math.abs(b - c) <= MAX_CULL_GAP));
}

/**
 * Did the farmer say they PAID for something, and how much?
 *
 * Both halves are required. A buy verb with no amount is not an
 * expense — "I bought feed" is a fact about the store, not a figure
 * for the books, and inventing a zero would put a meaningless row in
 * the ledger. An amount with no buy verb is not an expense either:
 * "sold 50 birds for 200000" is money coming in.
 *
 * Checked BEFORE the keyword table, because every expense clause also
 * names the thing bought — "bought 10 bags of feed for 45000" matches
 * `feed`, and classified that way it becomes feed the birds never
 * ate, which is the FCR wrong for the rest of the cycle.
 */
function isExpenseClause(clause: string): boolean {
  return BUY_VERBS.test(clause) && readMoney(clause) !== undefined;
}

/**
 * Did the farmer sell something that is not a bird?
 *
 * Three things have to line up: a sale verb, a non-bird item, and a
 * price. All three, because each one alone is something else —
 * "collected 3 crates" is an egg record, "sold 50 birds for 200000" is
 * a bird sale that moves stock, and "3 crates" is a count.
 *
 * Checked before the keyword table, which would otherwise see "sold"
 * and move birds out of a pen the eggs came from.
 */
function isProduceSaleClause(clause: string): boolean {
  if (!SALE_VERBS.test(clause)) return false;
  // A bird word means stock is moving; that is the `sold` kind's job.
  if (BIRD_WORDS.test(clause)) return false;

  /**
   * A CROP IS A SALEABLE ITEM, which it was not until now.
   *
   * The item had to come from PRODUCE_ITEMS, which is eggs,
   * manure, spent litter and empty sacks. A crop is none of
   * those, so "sold 12 baskets of pepper for 60000" failed here
   * and fell through to the `sold` kind, meaning BIRDS SOLD: a
   * greenhouse recorded twelve head of livestock leaving, and the
   * sixty thousand naira was dropped on the floor, because the
   * bird-sale kind has no money field to put it in.
   *
   * Wrong kind, wrong stock movement, and the revenue gone. On a
   * farm that keeps no animals.
   */
  if (readCrop(clause) !== null) return readMoney(clause) !== undefined;

  if (!PRODUCE_ITEMS.some(({ re }) => re.test(clause))) return false;
  return readMoney(clause) !== undefined;
}

/** The crop named in this clause, or null. */
function readCrop(clause: string): { slug: string; label: string } | null {
  for (const { re, slug, label } of CROPS) {
    if (re.test(clause)) return { slug, label };
  }

  return null;
}

/**
 * Did the farmer pick something off a plant?
 *
 * A CROP NAME IS REQUIRED, not merely a picking verb. That is the
 * whole safety of this kind. "Harvested 40 crates" on a layer farm
 * is an egg collection and must stay one, so the verb alone can
 * never reach here; only naming a crop does.
 *
 * It follows that a sentence saying "collected 40 crates of
 * tomatoes" is a harvest too, through the crop rather than the
 * verb, which is why the crop test comes first and the verb list
 * does not need to carry "collected".
 *
 * Picking and selling are different days and often different
 * quantities, so "sold 40 crates of tomatoes for 120000" must be
 * revenue and not also a pick, or the yield doubles.
 *
 * What actually guarantees that is the ORDER in classifyClause,
 * which takes a produce sale first. The money check below is a
 * backstop for a future reorder and nothing more: removing it
 * leaves every test green, which is the honest measure of how
 * much work it is doing today. It stays because it costs one
 * comparison and the ordering it depends on is three calls away.
 */
function isHarvestClause(clause: string): boolean {
  const crop = readCrop(clause);
  if (crop === null) return false;

  /**
   * A crop that is also the feed needs the farmer to say they
   * picked it.
   *
   * "2 bags of maize" on a poultry farm is feed, and reading it
   * as a harvest did not merely mislabel it: enabledKinds
   * declines a harvest on poultry, so the feed record was refused
   * outright with a "not tracked" reason rather than saved. Every
   * existing farm is poultry, so this was the most expensive
   * thing the crop vocabulary broke.
   *
   * An explicit picking verb settles it. "Harvested 20 bags of
   * maize" is a harvest; "2 bags of maize" is feed, exactly as it
   * was before crops existed.
   */
  if (FEED_AMBIGUOUS_CROPS.has(crop.slug) && !HARVEST_VERBS.test(clause)) {
    return false;
  }

  // A price makes it a sale, which isProduceSaleClause took first.
  if (SALE_VERBS.test(clause) && readMoney(clause) !== undefined) return false;

  // Either a picking verb, or a container word with a crop in the
  // same clause. The second is what catches "40 crates of tomatoes"
  // said with no verb at all, which is how a busy grower talks.
  return HARVEST_VERBS.test(clause) || CONTAINER_OR_WEIGHT.test(clause);
}

/**
 * The containers and weights a harvest is counted in.
 *
 * Kept narrow and separate from the general unit table: this one
 * decides whether a bare "40 crates of tomatoes" is a record at
 * all, so a loose word here would start inventing harvests.
 */
const CONTAINER_OR_WEIGHT =
  /\b(crates?|baskets?|bags?|sacks?|bunch(?:es)?|pieces?|pcs|kg|kgs|kilo(?:s|gram(?:me)?s?)?)\b/;

/** The produce item named, or null. */
function readProduceItem(clause: string): { value: string; label: string } | null {
  for (const { re, value, label } of PRODUCE_ITEMS) {
    if (re.test(clause)) return { value, label };
  }
  return null;
}

function classifyClause(clause: string): FieldKind | null {
  // Produce BEFORE expense. "sold spent litter for 2500" contains
  // "spent", which is a buy verb, so the expense test would claim it
  // and file revenue as a cost — the sign of the money reversed.
  // A produce sale needs a SALE verb, which no expense sentence has,
  // so taking it first cannot steal a genuine purchase.
  if (isProduceSaleClause(clause)) return 'produce_sale';
  if (isExpenseClause(clause)) return 'expense';

  // A harvest BEFORE the keyword table, which is where the eggs
  // rule lives. The eggs keyword matches "crates" and consults no
  // noun, so without this "harvested 40 crates of tomatoes" is
  // filed as 1,200 eggs: any crate, times thirty. That was shipped
  // and is the bug this kind exists to end.
  //
  // After expense, so "bought 3 bags of fertiliser for 45000"
  // stays a cost rather than becoming a harvest of fertiliser.
  if (isHarvestClause(clause)) return 'harvest';

  // VACCINES is the single source of truth for what counts as a
  // vaccination, checked before the keyword table rather than
  // duplicated into it. The misheard forms ("la so", "gum borrow")
  // live there, and a keyword list that had to be kept in step with
  // them would silently fall behind the first time someone added a
  // mishearing — which is exactly what happened before this check.
  if (VACCINES.some(({ re }) => re.test(clause))) return 'vaccination';

  for (const { kind, re } of KEYWORDS) {
    if (!re.test(clause)) continue;
    // Generic words only count when the clause also names a bird.
    if (REQUIRES_BIRD_SUBJECT.has(kind) && !BIRD_WORDS.test(clause)) continue;
    // A cull inferred from an ordinary word needs the bird word NEXT
    // to it, not merely somewhere in the sentence. See the note on
    // misheardCullIsAdjacent — without this, "I called the vet about
    // 3 birds" proposes culling three birds.
    if (kind === 'culled' && !/\bcull/.test(clause) && !misheardCullIsAdjacent(clause)) {
      continue;
    }
    return kind;
  }
  return null;
}

/**
 * Last resort: this farmer's own learned words.
 *
 * Runs only once the shipped vocabulary has found nothing, so learning
 * can add understanding but never take any away or reinterpret a word
 * the app already knows.
 */
function classifyByAlias(
  clause: string,
  aliases: ReadonlyMap<string, FieldKind> | undefined,
): FieldKind | null {
  if (!aliases || aliases.size === 0) return null;
  for (const token of clause.split(' ')) {
    const kind = aliases.get(token);
    if (kind !== undefined) return kind;
  }
  return null;
}

function readMoment(text: string): 'morning' | 'evening' | 'entire_day' {
  for (const { re, moment } of MOMENT_WORDS) {
    if (re.test(text)) return moment;
  }
  return 'entire_day';
}

/**
 * Build one field from one clause, or return null if the clause does not
 * carry a complete, believable fact.
 */
function buildField(
  clause: string,
  kind: FieldKind,
  ctx: ParseContext,
): ParsedField | null {
  // A vaccination is the one kind that is a complete record WITHOUT a
  // number. "Gave Lasota" is the whole fact — the dose is optional and
  // most farmers never say it. Requiring a count here would reject the
  // commonest health entry on a Nigerian poultry farm.
  if (kind === 'vaccination') {
    // THE FARM'S OWN PROTOCOL FIRST. "Lasota" from the shipped table
    // is a word; "Newcastle Disease Booster (Lasota)" is the dose this
    // flock is scheduled to receive, and only the second one lets the
    // dashboard mark it given.
    const known = readFrom(clause, VACCINES)
      ?? overlayName(clause, ctx.extraTerms, 'vaccination');
    const scheduled = protocolFor(clause, known, ctx);
    const vaccineName = scheduled?.name ?? known;
    const dose = readNumber(clause);
    const doseUnit = readUnit(clause);
    return {
      kind,
      // Dose in ml when stated; 0 means "not stated" and the payload
      // builder omits the quantity entirely rather than claiming zero.
      value: dose !== null && doseUnit?.apiUnit === 'ml' ? dose : 0,
      unit: doseUnit?.apiUnit === 'ml' ? 'ml' : undefined,
      confidence: vaccineName ? 'high' : 'low',
      caution: cautionFor(scheduled, vaccineName, 'Vaccine'),
      sourceText: clause,
      detail: vaccineName
        ? { vaccineName, ...protocolDetail(scheduled) }
        : undefined,
    };
  }

  // Treatment, like vaccination, is a fact without a count: "treated
  // for coccidiosis" names no number and is still a record. Handled
  // here rather than down the numeric path so both forms resolve
  // against the protocol in one place.
  if (kind === 'treatment') {
    const known = readFrom(clause, TREATMENT_TYPES)
      ?? overlayName(clause, ctx.extraTerms, 'treatment');
    const scheduled = protocolFor(clause, known, ctx);
    const treatmentType = scheduled?.name ?? known;
    const birds = readNumber(clause);
    const caution = cautionFor(scheduled, treatmentType, 'Treatment');
    // The wizard makes the reason a required field and quick record
    // never captured one, so every spoken treatment reached the
    // medical record with nothing to say why. The protocol knows.
    const reason = reasonForTarget(scheduled?.diseaseTarget);
    return {
      kind,
      // A number in a treatment clause is the birds affected.
      value: birds !== null && isUsable(birds) ? birds : 0,
      confidence: treatmentType && caution === undefined ? 'high' : 'low',
      caution,
      sourceText: clause,
      detail: treatmentType
        ? {
            treatmentType,
            ...protocolDetail(scheduled),
            ...(reason ? { treatmentReason: reason } : {}),
          }
        : undefined,
    };
  }

  // A produce sale is money too, and for the same reason must not go
  // through readNumber — "sold 3 crates of eggs for 9000" would be
  // filed as a three-naira sale.
  if (kind === 'produce_sale') {
    const amount = readMoney(clause);
    if (amount === undefined) return null;

    /**
     * THE CROP IS READ FIRST, AND IT HAS TO BE.
     *
     * readProduceItem only knows eggs, manure, spent litter and
     * empty sacks, and the eggs entry matches the word "crates".
     * So "sold 40 crates of tomatoes for 120000" came back as an
     * EGG SALE: the grower's tomato money landed on their egg
     * revenue line, where it reads as a perfectly ordinary good
     * week of laying.
     *
     * A named crop settles what was sold before the crate is
     * allowed to speak for it. The server stores the crop as
     * item_type, which is what keeps tomato revenue and cucumber
     * revenue on separate lines instead of merged under "other".
     */
    const crop = readCrop(clause);
    const item = crop !== null
      ? { value: 'other', label: crop.label }
      : readProduceItem(clause);
    if (item === null) return null;

    const tiny = amount < IMPLAUSIBLE_EXPENSE;
    return {
      kind,
      value: amount,
      confidence: tiny ? 'low' : 'high',
      caution: tiny ? 'That is a very small amount. Check it before saving' : undefined,
      sourceText: clause,
      detail: crop !== null
        ? {
            produceItem: item.value,
            produceLabel: item.label,
            cropSlug: crop.slug,
            cropLabel: crop.label,
          }
        : { produceItem: item.value, produceLabel: item.label },
    };
  }

  /**
   * A harvest: a quantity, the container it was picked into, and
   * the crop.
   *
   * The unit is NOT optional here and the field is dropped without
   * one, which is stricter than any other kind. Forty could be
   * crates or kilograms and the two differ by more than a factor
   * of twenty, so a harvest whose unit nobody knows cannot be
   * totalled, compared or forecast. The server refuses one for the
   * same reason; dropping it here means the farmer sees nothing
   * rather than a chip that will fail to save.
   *
   * No crate-to-eggs conversion, obviously, and none to kilograms
   * either: a Nigerian tomato crate runs from about 25kg to about
   * 50kg depending on the crate and the packer, so a converted
   * figure would be wrong by more than the thing it measures.
   */
  if (kind === 'harvest') {
    const crop = readCrop(clause);
    if (crop === null) return null;

    const qty = readNumber(clause);
    if (qty === null || !isUsable(qty) || qty <= 0) return null;

    const container = clause.match(CONTAINER_OR_WEIGHT);
    if (container === null) return null;

    return {
      kind,
      value: qty,
      unit: container[0],
      confidence: 'high',
      sourceText: clause,
      detail: { cropSlug: crop.slug, cropLabel: crop.label },
    };
  }

  // MONEY, built before readNumber().
  //
  // readNumber takes the first number in the clause, and in
  // "bought 10 bags of feed for 45000" that is ten — so the generic
  // path would file a forty-five-thousand-naira spend as ten naira.
  // An expense is the one kind whose value is not a count.
  if (kind === 'expense') {
    const amount = readMoney(clause);
    // isExpenseClause already proved an amount is readable; this is
    // the belt to that brace, and it must never invent a zero.
    if (amount === undefined) return null;

    const category = expenseCategoryOf(clause);
    const goods = readGoodsQuantity(clause);
    // The brand goes to the ledger's vendor field, the same box a
    // farmer fills in by hand on the Add expense form.
    const namedBrand = readExpenseBrand(clause, category);

    // A suspiciously small amount is almost always a mis-heard "45k".
    // Warned, not blocked: a farmer really can buy a 50-naira bulb,
    // and refusing them would be worse than asking.
    const tiny = amount < IMPLAUSIBLE_EXPENSE;

    return {
      kind,
      value: amount,
      confidence: category === 'other' || tiny ? 'low' : 'high',
      caution: tiny
        ? 'That is a very small amount. Check it before saving'
        : category === 'other'
          ? 'Could not tell what this was for, so it goes under Other'
          : undefined,
      sourceText: clause,
      detail: {
        expenseCategory: category,
        // Optional on purpose: "spent 45000 on feed" names no goods,
        // and an absent quantity is better than an invented one.
        ...(goods ? { goodsQty: goods.qty, goodsUnit: goods.label } : {}),
        ...(namedBrand
          ? { feedBrand: namedBrand.value, feedBrandLabel: namedBrand.label }
          : {}),
      },
    };
  }

  const raw = readNumber(clause);
  if (raw === null) return null;

  // "egg weight 60 grams" contains the word "egg", which the unit
  // table matches before it reaches grams — so the chip read "60 eggs"
  // for a weight. An egg weight is always grams; nothing else is
  // plausible for a single egg.
  if (kind === 'egg_weight') {
    return {
      kind,
      value: raw,
      unit: 'g',
      confidence: 'high',
      sourceText: clause,
    };
  }

  const unitSpec = readUnit(clause);
  let value = raw;
  let conversionNote: string | undefined;

  // "2 bags of 25kg" — the farmer stated the bag weight, so kilograms
  // are theirs rather than ours.
  if (kind === 'feed') {
    const kg = readBagsTimesWeight(clause);
    if (kg !== null) {
      return {
        kind,
        value: kg,
        unit: 'kg',
        confidence: 'high',
        sourceText: clause,
        conversionNote: `${clause.match(/\d{1,4}/)?.[0] ?? ''} bags at the weight you said`,
        detail: { feedType: readFrom(clause, FEED_TYPES) },
      };
    }
  }

  // Container to base unit, e.g. 3 crates to 90 eggs. Only done where
  // the vocabulary says a conversion exists, and always surfaced.
  if (unitSpec?.perUnit != null && unitSpec.perUnit !== 1) {
    const converted = raw * unitSpec.perUnit;
    if (!isUsable(converted)) return null;
    value = converted;
    const unitWord = raw === 1 ? unitSpec.label : unitSpec.plural;
    conversionNote = `${raw} ${unitWord} = ${converted}`;
  }

  // Head counts are whole birds. A fractional bird is a mis-parse, not a
  // value to round.
  const isHeadCount =
    kind === 'dead' || kind === 'culled' || kind === 'sold' || kind === 'lost';
  if (isHeadCount && !Number.isInteger(value)) return null;
  if (kind === 'eggs' && !Number.isInteger(value)) return null;

  // Zero is a real answer for eggs ("collected no eggs") but not for a
  // death or a bag of feed — there, zero means the sentence was not
  // actually a record.
  if (value === 0 && kind !== 'eggs') return null;

  let confidence: 'high' | 'low' = 'high';
  let caution: string | undefined;

  // The context check a general-purpose ledger cannot do. We know the
  // flock size, so a loss bigger than the flock is certainly wrong.
  if (isHeadCount && typeof ctx.currentBirds === 'number' && ctx.currentBirds >= 0) {
    if (value > ctx.currentBirds) {
      confidence = 'low';
      const v = ctx.vocabulary ?? POULTRY_VOCABULARY;
      caution = `More than the ${ctx.currentBirds} ${v.stockPlural} currently in this ${v.unit}`;
    } else if (ctx.currentBirds > 0 && value / ctx.currentBirds > 0.1) {
      confidence = 'low';
      caution = 'Unusually high for one day. Check before saving';
    }
  }

  // A cull recovered from a misheard word is always confirmed, even
  // when the count looks ordinary. "called", "coil" and "calling" are
  // all ordinary English, so a clause that reached `culled` without
  // actually containing "cull" was recovered by inference — and an
  // inferred cull removes birds from the flock. The farmer sees it.
  if (kind === 'culled' && !/\bcull/.test(clause)) {
    confidence = 'low';
    caution = caution ?? 'Heard this as culling. Check the count before saving';
  }

  // A number with no unit where a unit is expected is a guess.
  if ((kind === 'feed' || kind === 'water' || kind === 'weight') && !unitSpec) {
    confidence = 'low';
    caution = 'No unit heard. Confirm the unit before saving';
  }

  // A sale's price, which may have been said per bird. Read here so
  // the multiplication can be SHOWN as well as done: a farmer who
  // said "5k each" should see the total they are about to save.
  const sale = kind === 'sold' ? readAmount(clause, value) : undefined;
  if (sale?.perBird !== undefined) {
    conversionNote = perBirdNote(value, sale.perBird);
  }

  // Kind-specific extras, so "two bags of starter feed" keeps the
  // ration and "30 medium eggs" keeps the size.
  const brand = kind === 'feed' ? readBrand(clause) : null;
  if (brand?.uncertain) {
    confidence = 'low';
    caution = caution ?? `Heard brand "${brand.label}". Confirm it before saving`;
  }

  // A brand was named and we could not place it. Recorded so the
  // carry-forward layer leaves the field alone instead of substituting
  // the last record's brand, and so the farmer is told rather than
  // left to notice.
  const brandStated = kind === 'feed' && brand === null && statesUnrecognisedBrand(clause);
  if (brandStated) {
    caution = caution ?? 'Brand not recognised. Pick it in the wizard before saving';
  }

  const detail = {
    feedType: kind === 'feed' ? readFrom(clause, FEED_TYPES) : undefined,
    feedBrand: brand?.value,
    feedBrandLabel: brand?.label,
    brandStated: brandStated ? true : undefined,
    eggSize: kind === 'eggs' ? readFrom(clause, EGG_SIZES) : undefined,
  };
  const hasDetail = Object.values(detail).some((v) => v !== undefined);

  return {
    kind,
    value,
    unit: unitSpec?.apiUnit,
    amount: sale?.total,
    confidence,
    caution,
    sourceText: clause,
    conversionNote,
    detail: hasDetail ? detail : undefined,
  };
}

/**
 * Parse a dictated sentence into confirmable fields.
 *
 * Never throws. A parser that throws on strange input would take the
 * record screen down with it, and strange input is exactly what
 * dictation produces.
 */
export function parseQuickRecord(
  input: string,
  ctx: ParseContext = {},
): ParseResult {
  if (typeof input !== 'string') {
    return { fields: [], rejected: [], leftover: '', moment: 'entire_day', understoodNothing: false };
  }

  const text = normalise(input);
  if (text === '') {
    return { fields: [], rejected: [], leftover: '', moment: 'entire_day', understoodNothing: false };
  }

  const moment = readMoment(text);
  const clauses = text.split(CLAUSE_SPLIT).slice(0, MAX_CLAUSES);

  const fields: ParsedField[] = [];
  const rejected: RejectedField[] = [];
  const unmatched: string[] = [];
  // One field per kind. If a farmer says "10 died and 5 died", the
  // second clause is almost certainly a correction or a repeat from
  // dictation, and silently summing them into 15 deaths would be the
  // worst possible guess.
  const seen = new Set<FieldKind>();
  // MONEY IS THE EXCEPTION, and it has to be. "Bought 3 bags of feed
  // for 45000 and bought fuel for 15000" is two different costs, not
  // one cost said twice, and one-per-kind kept the feed and pushed the
  // fuel out of the ledger and into the leftover note. Deduped per
  // category instead, so a genuine repeat of the same category is
  // still read as a repeat.
  const spent = new Set<string>();
  /**
   * A HARVEST IS THE SECOND EXCEPTION, FOR THE SAME REASON.
   *
   * "Harvested 40 crates of tomatoes and 12 baskets of pepper" is
   * two different pickings, exactly as feed for 45,000 and fuel
   * for 15,000 is two different costs. One-per-kind kept the
   * tomatoes and pushed the pepper into the leftover note, which
   * is a whole crop missing from the cycle's yield. A grower with
   * mixed beds says that sentence every picking day.
   *
   * Deduped per CROP rather than per clause, so "40 crates of
   * tomatoes and 50 crates of tomatoes" is still read as one
   * record. That is the original rule's whole point: a second
   * clause naming the same thing is a correction or a dictation
   * repeat, and summing them would be the worst available guess.
   */
  const picked = new Set<string>();

  for (const clause of clauses) {
    const trimmed = clause.trim();
    if (trimmed === '') continue;

    const known = classifyClause(trimmed)
      // The server's own additions rank with the shipped tables,
      // because that is what they are. Consulted after them so a
      // later word can never shadow one already understood.
      ?? matchOverlay(trimmed, ctx.extraTerms)?.kind
      ?? null;
    // THE PROTOCOL IS VOCABULARY TOO. "Gave them oxytet" names no word
    // the shipped tables know, and it is a treatment this flock is
    // scheduled to receive. Consulted after the shipped vocabulary so
    // a protocol name can never steal a sentence that was already
    // understood, and before learned aliases because the farm's own
    // protocol is stronger evidence than a word taught in passing.
    const scheduled = known === null
      ? matchProtocol(trimmed, ctx.schedule, today(ctx))?.kind ?? null
      : null;
    const learned = known === null && scheduled === null
      ? classifyByAlias(trimmed, ctx.aliases)
      : null;
    const kind = known ?? scheduled ?? learned;
    if (kind === null) {
      unmatched.push(trimmed);
      continue;
    }

    const category = kind === 'expense' ? expenseCategoryOf(trimmed) : null;
    const crop = kind === 'harvest' ? readCrop(trimmed)?.slug ?? null : null;

    const alreadyRead = category !== null
      ? spent.has(category)
      : crop !== null
        ? picked.has(crop)
        : seen.has(kind);

    if (alreadyRead) {
      unmatched.push(trimmed);
      continue;
    }

    // Broilers do not lay. The wizard shows the eggs step only to
    // layer and mixed flocks, and quick record has to hold the same
    // line — an egg harvest recorded against meat birds is a number
    // nothing on the dashboard could ever explain.
    if (
      ctx.productionType === 'broiler' &&
      (kind === 'eggs' || kind === 'egg_weight')
    ) {
      rejected.push({
        kind,
        reason: 'This is a broiler cycle, so there are no eggs to record.',
        sourceText: trimmed,
      });
      continue;
    }

    let effective = kind;
    let built = buildField(trimmed, kind, ctx);
    if (built === null) {
      // THE VOCABULARY CLAIMED IT AND THEN MADE NOTHING OF IT.
      // "Gave them stress pack" reads as feed, because a pack is a
      // container, and feed with no number is not a record — so the
      // sentence fell through to the note while the protocol had a
      // row called "Glucose + Multivitamin (anti-stress)" whose alt
      // name is exactly what was said. The protocol gets the clause
      // rather than the farmer losing it.
      const second = kind === 'treatment' || kind === 'vaccination'
        ? null
        : matchProtocol(trimmed, ctx.schedule, today(ctx))?.kind ?? null;
      const rebuilt = second === null || seen.has(second)
        ? null
        : buildField(trimmed, second, ctx);
      if (rebuilt === null || second === null) {
        unmatched.push(trimmed);
        continue;
      }
      effective = second;
      built = rebuilt;
    }

    // A field recognised only through a learned word is ALWAYS flagged,
    // no matter how long the alias has existed or how often it has been
    // right. The farmer taught the app a word; they stay the one who
    // confirms what it produces.
    const field: ParsedField =
      learned === null
        ? built
        : {
            ...built,
            confidence: 'low',
            // Provenance OVERRIDES any other caution rather than
            // deferring to it. "No unit heard" is useful; "this came
            // from a word you taught the app" is the only thing the
            // farmer cannot work out for themselves, and it is the
            // explanation for every surprising entry a learned alias
            // will ever produce.
            caution: 'Understood from a word you taught this app. Check it',
          };

    if (category !== null) spent.add(category);
    else if (crop !== null) picked.add(crop);
    else seen.add(effective);
    fields.push(field);
  }

  return {
    fields,
    rejected,
    leftover: unmatched.join(', '),
    moment,
    // A rejection IS understanding — the app knew what was said and
    // declined it. Saying "that didn't include a number we
    // recognised" on top of "broilers don't lay eggs" would be two
    // messages contradicting each other.
    understoodNothing: fields.length === 0 && rejected.length === 0,
  };
}
