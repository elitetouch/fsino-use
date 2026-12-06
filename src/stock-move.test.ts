import { describe, expect, it } from 'vitest';
import { MAX_STOCK_INPUT, MAX_STOCK_LABEL, parseStockMoves } from './stock-move';

/** The single movement a sentence produced, for the common case. */
function one(text: string) {
  const r = parseStockMoves(text);
  expect(r.movements).toHaveLength(1);
  return r.movements[0]!;
}

describe('direction', () => {
  it('reads stock coming in', () => {
    const m = one('brought in 50 cartons of tilapia');
    expect(m.verb).toBe('in');
    expect(m.quantity).toBe(50);
    expect(m.unit).toBe('carton');
    expect(m.label).toBe('tilapia');
  });

  it('reads stock going out', () => {
    const m = one('took out twenty cartons of tilapia');
    expect(m.verb).toBe('out');
    expect(m.quantity).toBe(20);
    expect(m.unit).toBe('carton');
    expect(m.label).toBe('tilapia');
  });

  it('reads a write-off as a discard, not a dispatch', () => {
    // "threw out" contains "out". A write-off filed as a sale makes
    // the revenue figure wrong and the loss figure wrong at once.
    const m = one('threw out 3 crates of spoilt tomatoes');
    expect(m.verb).toBe('discard');
  });

  it('reads a move, and does not mistake its "into" for an intake', () => {
    const m = one('moved the tilapia into room two');
    expect(m.verb).toBe('move');
    expect(m.destination).toBe('room two');
  });

  it('carries a stated direction across the following clauses', () => {
    const r = parseStockMoves('took out twenty cartons of tilapia and ten crates of ice');
    expect(r.movements).toHaveLength(2);
    expect(r.movements[0]!.verb).toBe('out');
    expect(r.movements[1]!.verb).toBe('out');
    expect(r.movements[1]!.label).toBe('ice');
    // An inherited direction is flagged, because the operator never
    // said it about this clause.
    expect(r.movements[1]!.confidence).toBe('low');
  });
});

describe('an ambiguous verb is never pointed in a direction we guessed', () => {
  it('leaves a bare delivery unclear', () => {
    const m = one('delivery of fifty cartons of chicken');
    expect(m.verb).toBe('unclear');
    expect(m.quantity).toBe(50);
    expect(m.label).toBe('chicken');
    expect(m.caution).toMatch(/coming in or going out/i);
  });

  it('reads the preposition when the sentence gives one', () => {
    expect(one('delivered 20 cartons to Musa').verb).toBe('out');
    expect(one('delivery of 20 cartons from Oceanic').verb).toBe('in');
  });

  it('keeps the quantity and label on an unclear movement', () => {
    // The point of 'unclear': nothing understood is thrown away, the
    // operator is asked only for what was missing.
    const m = one('supplied 12 crates of catfish');
    expect(m.verb).toBe('unclear');
    expect(m.quantity).toBe(12);
    expect(m.label).toBe('catfish');
  });
});

describe('lot codes are refused, not parsed', () => {
  it('flags a hyphenated code and keeps it out of the label', () => {
    const r = parseStockMoves('took out 20 cartons of tilapia LOT-4471');
    expect(r.lotCodeSeen).toBe(true);
    expect(r.movements[0]!.label).toBe('tilapia');
    expect(r.movements[0]!.label).not.toMatch(/4471/);
  });

  it('flags a fused alphanumeric code', () => {
    const r = parseStockMoves('received 10 boxes BN20240115');
    expect(r.lotCodeSeen).toBe(true);
    expect(r.movements[0]!.label ?? '').not.toMatch(/bn20240115/i);
  });

  it('flags a long bare digit run', () => {
    const r = parseStockMoves('stored 5 cartons 20240115');
    expect(r.lotCodeSeen).toBe(true);
  });

  it('flags the cue word even with no code-shaped token', () => {
    expect(parseStockMoves('dispatched the lot number for tilapia').lotCodeSeen).toBe(true);
  });

  it('does not mistake an ordinary quantity for a code', () => {
    const r = parseStockMoves('brought in 150 cartons of tilapia');
    expect(r.lotCodeSeen).toBe(false);
    expect(r.movements[0]!.quantity).toBe(150);
  });

  it('does not mistake a four-digit year for a code', () => {
    expect(parseStockMoves('stored 20 cartons expiring 2027').lotCodeSeen).toBe(false);
  });

  it('never puts a code in a field that could be saved', () => {
    // sourceText is excluded on purpose: it is the operator's own
    // sentence echoed back for them to check, so of course the code
    // they said is in it. Every field a form would read from — label,
    // destination — must be clean, and there is deliberately no
    // batchCode field for a code to land in. If somebody adds one,
    // this test is what should stop them.
    const r = parseStockMoves('took out 20 cartons of tilapia lot AB/123/45');
    const m = r.movements[0]!;
    expect(m.label).toBe('tilapia');
    expect(m.destination).toBeUndefined();
    expect(m).not.toHaveProperty('batchCode');
    expect(m).not.toHaveProperty('lotCode');

    const saveable = JSON.stringify({ ...m, sourceText: undefined });
    expect(saveable).not.toMatch(/123/);
    expect(saveable).not.toMatch(/\bab\b/i);
  });
});

describe('quantities', () => {
  it('reads a fractional weight without rounding it to death', () => {
    const m = one('took out 2.5 kg of prawns');
    expect(m.quantity).toBe(2.5);
    expect(m.unit).toBe('kg');
  });

  it('prefers the number on the unit over the money figure', () => {
    const m = one('sold 20 cartons of tilapia for 400000');
    expect(m.quantity).toBe(20);
  });

  it('drops a quantity of zero rather than proposing it', () => {
    // A zero reaching the field would close a consignment with no
    // record of what left it.
    const m = one('took out zero cartons of tilapia');
    expect(m.quantity).toBeUndefined();
    expect(m.caution).toMatch(/no quantity/i);
  });

  it('drops an absurd magnitude rather than clamping it', () => {
    const m = one('brought in 99999999 cartons of tilapia');
    expect(m.quantity).toBeUndefined();
  });

  it('reads "50kg" written against its number', () => {
    expect(one('received 50kg of fish').quantity).toBe(50);
    expect(one('received 50kg of fish').unit).toBe('kg');
  });

  it('reads a compound number word', () => {
    expect(one('took out twenty five cartons of tilapia').quantity).toBe(25);
  });

  it('keeps a thousands separator out of the clause split', () => {
    const r = parseStockMoves('brought in 20 cartons worth 400,000');
    expect(r.movements).toHaveLength(1);
    expect(r.movements[0]!.amount).toBe(400000);
  });
});

describe('money', () => {
  it('reads a value against an intake', () => {
    expect(one('brought in 50 cartons of tilapia worth 400000').amount).toBe(400000);
  });

  it('applies the shared multipliers', () => {
    expect(one('received 10 crates valued 450k').amount).toBe(450000);
    expect(one('received 10 crates worth 1.5m').amount).toBe(1500000);
  });

  it('never reads a bare number as money', () => {
    expect(one('brought in 50 cartons of tilapia').amount).toBeUndefined();
  });

  it('does not read a temperature as a valuation', () => {
    // The bug this split the cues for: "at" introduces prices
    // constantly and everything else as well, and an earlier cut put
    // a four-naira valuation on a pallet of vaccine.
    expect(one('brought in 20 cartons of vaccine at 4 degrees').amount).toBeUndefined();
    expect(one('brought in 20 cartons at 5').amount).toBeUndefined();
    expect(one('brought in 20 cartons into room 2').amount).toBeUndefined();
  });

  it('still believes a weak cue when the figure looks like money', () => {
    expect(one('brought in 20 cartons of tilapia at 400000').amount).toBe(400000);
    // A multiplier is itself a money signal: nobody says "at 4k
    // degrees".
    expect(one('brought in 20 cartons of tilapia at 450k').amount).toBe(450000);
  });

  it('believes a strong cue at any figure', () => {
    // "Worth 50" is a cheap consignment, not a temperature.
    expect(one('brought in 20 cartons of ice worth 50').amount).toBe(50);
  });

  it('keeps a rejected money phrase out of the label too', () => {
    expect(one('brought in 20 cartons of vaccine at 4 degrees').label).toBe('vaccine degrees');
  });

  it('does not propose a price on a dispatch, which has nowhere to store one', () => {
    // Better to not read it than to put it in a form field that drops
    // it silently. When close() gains a sale column, this test changes.
    expect(one('sold 20 cartons of tilapia for 400000').amount).toBeUndefined();
  });
});

describe('labels', () => {
  it('strips the filler off both ends', () => {
    expect(one('brought in some of the frozen chicken').label).toBe('frozen chicken');
  });

  it('keeps interior words', () => {
    // "fish from Oceanic" must not become "fish Oceanic".
    expect(one('received 10 cartons of fish from oceanic').label).toBe('fish from oceanic');
  });

  it('names the room on an intake, not just on a move', () => {
    // The sentence already answered "which room"; making the
    // operator pick it from a dropdown afterwards is the kind of
    // thing that gets a fast door abandoned.
    const m = one('brought in 50 cartons of tilapia into cold room 2');
    expect(m.verb).toBe('in');
    expect(m.destination).toBe('cold room 2');
    expect(m.label).toBe('tilapia');
  });

  it('captures nothing for a write-off, which goes nowhere', () => {
    expect(one('threw out 5 cartons of tilapia to musa').destination).toBeUndefined();
  });

  it('keeps the destination out of the label', () => {
    const m = one('moved 10 cartons of tilapia to room two');
    expect(m.label).toBe('tilapia');
    expect(m.destination).toBe('room two');
  });

  it('keeps a trailing phrase out of the label on every verb', () => {
    // Not just the two verbs that capture a destination. A write-off
    // that kept "to musa" in the name scored one word in three
    // against the real consignment and the operator was told nothing
    // matched.
    expect(one('threw out 5 cartons of tilapia to musa').label).toBe('tilapia');
    expect(one('brought in 20 cartons of ice into room 2').label).toBe('ice');
  });

  it('keeps the money figure out of the label', () => {
    expect(one('brought in 20 cartons of tilapia worth 400000').label).toBe('tilapia');
  });

  it('caps the label', () => {
    const m = one(`brought in 5 cartons of ${'a'.repeat(200)}`);
    expect((m.label ?? '').length).toBeLessThanOrEqual(MAX_STOCK_LABEL);
  });

  it('asks for a name when an intake has none', () => {
    const m = one('brought in 20 cartons');
    expect(m.label).toBeUndefined();
    expect(m.caution).toMatch(/type what it is/i);
  });
});

describe('what it refuses to do', () => {
  it('produces nothing from a sentence with no verb, and keeps the words', () => {
    // Offered back as a note rather than discarded. An operator whose
    // sentence vanished learns only that the app is unreliable.
    const r = parseStockMoves('the room is cold today');
    expect(r.movements).toEqual([]);
    expect(r.understoodNothing).toBe(true);
    expect(r.leftover).toBe('the room is cold today');
  });

  it('produces nothing from a bare verb', () => {
    expect(parseStockMoves('dispatched').movements).toEqual([]);
  });

  it('handles an empty and a non-string input without throwing', () => {
    expect(parseStockMoves('').movements).toEqual([]);
    // Callers are typed, but dictation plumbing is not always honest
    // about what it hands over.
    expect(parseStockMoves(undefined as unknown as string).movements).toEqual([]);
    expect(parseStockMoves(null as unknown as string).movements).toEqual([]);
    expect(parseStockMoves(42 as unknown as string).movements).toEqual([]);
  });

  it('caps the input before any regex sees it', () => {
    const huge = `took out 20 cartons of ${'tilapia '.repeat(5000)}`;
    const started = Date.now();
    const r = parseStockMoves(huge);
    expect(Date.now() - started).toBeLessThan(200);
    expect(r.movements[0]!.sourceText.length).toBeLessThanOrEqual(MAX_STOCK_INPUT);
  });

  it.each([
    ['all letters, no digit', 'a'.repeat(5000)],
    ['letters then one digit', `${'a'.repeat(5000)}1`],
    ['separator chain', `${'ab-'.repeat(2000)}cd`],
    ['digit and letter alternating', 'a1'.repeat(2500)],
    ['nothing but separators', '-'.repeat(5000)],
    ['every separator in turn', 'a-1.b_2/'.repeat(1000)],
    ['combining marks', '́'.repeat(5000)],
    ['money cue repeated', 'at 400000 '.repeat(1000)],
  ])('cannot be made expensive with %s', (_name, payload) => {
    // Each of these targets a pattern with real structure in it: the
    // lot-code shapes, the separator alternation, the money cue. The
    // input cap means none of them ever reaches a regex at full
    // length, and every pattern is a flat alternation besides, so
    // there is no backtracking to drive. This bound is generous
    // against a measured worst case of a few milliseconds — it is
    // here to catch a future pattern that reintroduces nesting, not
    // to police the current ones.
    const started = Date.now();
    parseStockMoves(`took out 20 cartons of ${payload}`);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it('is cheap even when every clause is a movement', () => {
    const bomb = Array.from({ length: 5000 }, (_, i) => `out ${i} cartons of fish`).join(' and ');
    const started = Date.now();
    const r = parseStockMoves(bomb);
    expect(Date.now() - started).toBeLessThan(100);
    expect(r.movements.length).toBeLessThanOrEqual(12);
  });

  it('strips everything that is not sentence material', () => {
    // Control characters, bidi overrides, markup and emoji, all
    // answered by one allowlist. The label is a slice of that output,
    // which is what makes it safe in a form field.
    const m = one('brought in 5 cartons of <script>alert(1)</script> tilapia‮\u0000');
    expect(m.label ?? '').not.toMatch(/[<>()‮\u0000]/);
    expect(m.label).toMatch(/tilapia/);
  });

  it('does not let a prototype key through the number lookup', () => {
    // NUMBER_WORDS is a Map, so the prototype chain is unreachable.
    for (const probe of ['__proto__', 'constructor', 'prototype', 'toString']) {
      const r = parseStockMoves(`took out ${probe} cartons of tilapia`);
      expect(r.movements[0]?.quantity).toBeUndefined();
    }
  });

  it('caps the number of clauses', () => {
    const many = Array.from({ length: 200 }, (_, i) => `took out ${i + 1} cartons of fish`).join(
      ' and ',
    );
    const r = parseStockMoves(many);
    expect(r.movements.length).toBeLessThanOrEqual(12);
  });

  it('is pure — the same input twice gives the same result', () => {
    const text = 'took out twenty cartons of tilapia and brought in 5 crates of ice';
    expect(parseStockMoves(text)).toEqual(parseStockMoves(text));
  });
});

describe('units', () => {
  it.each([
    ['20 cartons', 'carton'],
    ['20 crates', 'crate'],
    ['20 bags', 'bag'],
    ['20 sacks', 'bag'],
    ['20 boxes', 'box'],
    ['20 cases', 'case'],
    ['20 pallets', 'pallet'],
    ['20 baskets', 'basket'],
    ['20 drums', 'drum'],
    ['20 tonnes', 'tonne'],
    ['20 vials', 'vial'],
    ['20 doses', 'dose'],
    ['20 ampoules', 'ampoule'],
    ['20 kg', 'kg'],
    ['20 litres', 'litre'],
    ['20 pieces', 'piece'],
  ])('reads %s as %s', (phrase, unit) => {
    expect(one(`took out ${phrase} of tilapia`).unit).toBe(unit);
  });

  it('reads the misheard carton', () => {
    // Observed: recognisers return "cartoon" for "carton" routinely.
    expect(one('took out 20 cartoons of tilapia').unit).toBe('carton');
  });

  it('keeps a vial and a dose apart', () => {
    // A multi-dose vial is one vial and twenty doses. Converting
    // either into the other would invent a figure.
    expect(one('received 10 vials of measles vaccine').unit).toBe('vial');
    expect(one('received 10 doses of measles vaccine').unit).toBe('dose');
  });
});
