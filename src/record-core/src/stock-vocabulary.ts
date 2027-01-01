/**
 * The words a cold-store operator uses, and the units they count in.
 *
 * SEPARATE FROM vocabulary.ts ON PURPOSE. That file is built around a
 * flock: its keywords classify a clause into mortality, feed, eggs,
 * weight. This one is built around a consignment moving through a
 * door, and the two share almost nothing but numbers. Merging them
 * would mean a cold room inheriting a table that knows what a point-of-
 * lay pullet is, and a brooding pen inheriting one that knows what a
 * reefer is, and every reader in both files would then have to ask
 * which vertical it was in before trusting a match.
 *
 * THE THREE RULES THAT GOVERN WHAT GOES IN HERE.
 *
 * 1. A word whose direction is ambiguous is never guessed. "Delivered"
 *    is the whole problem: a supplier delivers TO the store and the
 *    store delivers TO a customer, and the same word means stock
 *    arriving or stock leaving depending on who is speaking. It sits
 *    in AMBIGUOUS_VERBS and produces a movement the operator has to
 *    point in a direction themselves.
 *
 * 2. A unit is only here if a cold store actually counts in it. Adding
 *    one speculatively is not free: every unit here is a word the
 *    label extractor will strip out of the consignment's name, so a
 *    unit nobody uses is a word silently deleted from whatever the
 *    operator was describing.
 *
 * 3. Nothing here is authority. Every match proposes a value into a
 *    form the operator confirms, and the server's validators remain
 *    the only thing that decides what may be stored.
 */

/** What the operator did. */
export type StockVerb = 'in' | 'out' | 'discard' | 'move';

/**
 * Stock arrived.
 *
 * "Offloaded" is read as arriving, which is the warehouse sense: you
 * offload a truck INTO a store. Note that the same word is an
 * excursion cause on the alerting side, where it means the door was
 * open because stock was being handled — the two readings agree about
 * what is happening and disagree about nothing.
 */
export const IN_VERBS: ReadonlyArray<RegExp> = [
  /\b(brought|bring)\s+in\b/,
  /\b(took|take|taken)\s+in\b/,
  /\b(put|putting)\s+(in|into|inside)\b/,
  /\b(came|come|coming)\s+in\b/,
  /\b(received|receive|receiving|recieved)\b/,
  /\b(stored|storing|store)\b/,
  /\b(loaded|loading)\s+(in|into)\b/,
  /\b(offloaded|offloading|off\s*loaded)\b/,
  /\b(arrived|arriving|arrival)\b/,
  /\b(stocked|stocking|restocked|restocking)\b/,
  /\b(added|adding)\b/,
  /\b(intake|incoming)\b/,
];

/** Stock left, intact and on purpose. */
export const OUT_VERBS: ReadonlyArray<RegExp> = [
  /\b(took|take|taken)\s+out\b/,
  /\b(sent|send|sending)\s+out\b/,
  /\b(dispatched|dispatch|dispatching|despatched)\b/,
  /\b(sold|sell|selling)\b/,
  /\b(released|release|releasing)\b/,
  /\b(collected|collecting|collection)\b/,
  /\b(picked|picking)\s+up\b/,
  /\b(gave|give|given|giving)\s+out\b/,
  /\b(removed|removing)\b/,
  /\b(shipped|shipping)\b/,
  /\b(loaded|loading)\s+(out|onto|on\s+the\s+truck)\b/,
  /\b(outgoing|outward)\b/,
];

/**
 * Stock left because it was no longer sellable.
 *
 * Kept apart from OUT because the money goes the other way. A dispatch
 * is revenue and a write-off is loss, and a system that files one as
 * the other produces a profit figure that is wrong in both directions
 * at once.
 */
export const DISCARD_VERBS: ReadonlyArray<RegExp> = [
  /\b(discarded|discard|discarding)\b/,
  /\b(threw|throw|thrown)\s+(away|out)\b/,
  /\b(spoiled|spoilt|spoil|spoiling)\b/,
  /\b(condemned|condemn)\b/,
  /\b(wrote|write|written)\s+off\b/,
  /\b(write\s*off|writeoff)\b/,
  /\b(dumped|dumping|dump)\b/,
  /\b(rotten|rotted|putrid)\b/,
  /\b(expired|expiry)\b/,
  /\b(damaged|damage)\b/,
  /\b(wasted|wastage|waste)\b/,
  /\b(lost|loss)\b/,
];

/** Stock changed room, or went onto a reefer, which is also a unit. */
export const MOVE_VERBS: ReadonlyArray<RegExp> = [
  /\b(moved|move|moving)\b/,
  /\b(transferred|transfer|transferring)\b/,
  /\b(shifted|shift|shifting)\b/,
  /\b(relocated|relocate)\b/,
];

/**
 * Words that genuinely do not say which way the stock went.
 *
 * THIS LIST IS THE POINT OF THE MODULE. A "delivery" is the commonest
 * thing an operator says and the least decidable: a trader at Mile 12
 * saying "delivery of fifty cartons" might be describing a truck that
 * just arrived or one about to leave, and the two readings produce
 * opposite inventory. So the parser reads the preposition if there is
 * one ("delivered TO Musa" is outward, "delivery FROM Oceanic" is
 * inward) and otherwise hands the operator a movement marked
 * 'unclear', carrying the quantity and the label it did understand.
 *
 * Guessing here was the tempting option and it is the one that loses a
 * customer: an operator who finds yesterday's outward delivery sitting
 * in their inventory as stock on hand stops trusting the whole
 * ledger, and they are right to.
 */
export const AMBIGUOUS_VERBS: ReadonlyArray<RegExp> = [
  /\b(delivered|delivery|deliveries|delivering|deliver)\b/,
  /\b(supplied|supply|supplying)\b/,
  /\b(transported|transport)\b/,
  /\b(handled|handling)\b/,
];

/** "delivered to Musa" — outward. */
export const OUTWARD_PREPOSITIONS = /\b(to|for)\s+\p{L}/u;

/** "delivery from Oceanic" — inward. */
export const INWARD_PREPOSITIONS = /\b(from|by)\s+\p{L}/u;

/**
 * Where a move went.
 *
 * Captured as the operator's words and NOT resolved here. The parser
 * has no list of this farm's rooms and must not acquire one: resolving
 * a destination means matching against the farm's own pens, which is
 * data the caller already holds and already had authorised. Doing it
 * in here would mean either passing the farm's layout into a pure
 * function for no gain, or — far worse — building a lookup that goes
 * to the network from inside a parser.
 */
export const DESTINATION_RE = /\b(?:to|into|onto|in\s+to)\s+(.{1,40})$/u;

/**
 * Units a cold store counts in.
 *
 * `apiUnit` is what goes in the request body; `label` is what a chip
 * shows. There is deliberately NO per-unit conversion of any kind: a
 * carton of tilapia and a carton of vaccine vials hold different
 * numbers of different things, and a parser that converted either
 * would be inventing a figure the operator never said. Compare
 * BAG_WEIGHT_NOTE in vocabulary.ts, which is the same decision for
 * feed.
 *
 * `plural` IS DECLARED, NOT DERIVED. A caller that wrote
 * `${unit}s` printed "boxs" to the operator, because English
 * plurals are not a suffix. This codebase has already shipped
 * "fishs" once for the same reason, so the plural lives beside the
 * singular that needs it and no caller builds one.
 *
 * ORDER MATTERS. The first match wins, so the longer and more specific
 * words come before the ones that are substrings of other units in
 * speech. "Cartons" before "cans"; "tonnes" before "tins".
 */
export const STOCK_UNITS: ReadonlyArray<{
  re: RegExp;
  apiUnit: string;
  label: string;
  /** What several are called. 'box' is 'boxes', never 'boxs'. */
  plural: string;
}> = [
  // MISHEARD forms, observed from dictation on Nigerian English:
  // "cartoon" and "carton" are indistinguishable to most recognisers.
  { re: /\b(cartons?|cartoons?|katons?)\b/, apiUnit: 'carton', label: 'carton', plural: 'cartons' },
  { re: /\b(crates?|kreyts?)\b/, apiUnit: 'crate', label: 'crate', plural: 'crates' },
  { re: /\b(pallets?|palettes?)\b/, apiUnit: 'pallet', label: 'pallet', plural: 'pallets' },
  { re: /\b(baskets?)\b/, apiUnit: 'basket', label: 'basket', plural: 'baskets' },
  { re: /\b(bags?|sacks?)\b/, apiUnit: 'bag', label: 'bag', plural: 'bags' },
  { re: /\b(boxes|box)\b/, apiUnit: 'box', label: 'box', plural: 'boxes' },
  { re: /\b(cases?)\b/, apiUnit: 'case', label: 'case', plural: 'cases' },
  { re: /\b(drums?)\b/, apiUnit: 'drum', label: 'drum', plural: 'drums' },
  { re: /\b(tonnes?|tons?|metric\s+tons?)\b/, apiUnit: 'tonne', label: 'tonne', plural: 'tonnes' },
  // Pharmaceutical cold chain. A vial and a dose are not the same
  // thing — a multi-dose vial is one vial and twenty doses — so both
  // are here and neither converts to the other.
  { re: /\b(vials?|viles?)\b/, apiUnit: 'vial', label: 'vial', plural: 'vials' },
  { re: /\b(doses?|dosages?)\b/, apiUnit: 'dose', label: 'dose', plural: 'doses' },
  { re: /\b(ampoules?|ampules?)\b/, apiUnit: 'ampoule', label: 'ampoule', plural: 'ampoules' },
  { re: /\b(kgs?|kilos?|kilogram(?:me)?s?)\b/, apiUnit: 'kg', label: 'kg', plural: 'kg' },
  { re: /\b(litres?|liters?)\b/, apiUnit: 'litre', label: 'litre', plural: 'litres' },
  { re: /\b(pieces?|pcs?|units?)\b/, apiUnit: 'piece', label: 'piece', plural: 'pieces' },
];

/**
 * Every unit word, as one alternation, for the "50kg" repair and for
 * stripping units out of a consignment's name.
 *
 * Written out rather than derived from STOCK_UNITS at runtime: these
 * are the source strings of the patterns above with their anchors
 * removed, and keeping them as a literal means the regex this builds
 * is a constant the engine can compile once, rather than something
 * assembled from an array on every call.
 */
export const STOCK_UNIT_NOUNS =
  'cartons?|cartoons?|katons?|crates?|kreyts?|pallets?|palettes?|baskets?|bags?|sacks?|boxes|box|cases?|drums?|tonnes?|tons?|vials?|viles?|doses?|dosages?|ampoules?|ampules?|kgs?|kilos?|kilogram(?:me)?s?|litres?|liters?|pieces?|pcs?|units?';

/**
 * Words that are never part of what a consignment is called.
 *
 * Stripped from the edges of an extracted label only, never from the
 * middle: "bag of ice" has to survive as something, and deleting
 * interior words would turn "fish from Oceanic" into "fish Oceanic".
 */
export const LABEL_EDGE_WORDS: ReadonlySet<string> = new Set([
  'of', 'the', 'a', 'an', 'some', 'more', 'my', 'our', 'this', 'that',
  'these', 'those', 'all', 'just', 'now', 'today', 'yesterday', 'and',
  'into', 'in', 'to', 'at', 'on', 'for', 'from', 'with', 'by', 'is',
  'was', 'were', 'has', 'have', 'had', 'it', 'them', 'there', 'here',
  'new', 'old', 'fresh', 'left', 'remaining',
  // The words that introduce a code. The code itself is already gone
  // by the time the label is trimmed, and leaving its cue behind
  // produces a consignment called "tilapia lot".
  'lot', 'lots', 'batch', 'code', 'number', 'no', 'serial', 'sku',
]);

/**
 * Clause separators, matching vocabulary.ts so an operator who chains
 * two movements in one breath gets two movements.
 *
 * "for" is NOT a separator, same as the flock parser: "sold 20 cartons
 * for 15000" is one fact.
 */
export const STOCK_CLAUSE_SPLIT = /\s*(?:,|;|\band\b|\bthen\b|\balso\b|\bplus\b|\.(?!\d))\s*/i;
