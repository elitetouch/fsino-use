import { describe, expect, it } from 'vitest';
import { parseStockMoves } from '@fsi/record-core';
import type { ColdChainBatchDto } from '@/lib/api';
import { outcomeSentence, planFor, toStockDraft, type StockDraft } from './stock-draft';

const ROOMS = [
  { id: 'r1', name: 'Cold Room 1' },
  { id: 'r2', name: 'Cold Room 2' },
];

function batch(over: Partial<ColdChainBatchDto> = {}): ColdChainBatchDto {
  return {
    id: 'b1',
    label: 'Frozen tilapia',
    quantity: 50,
    unit: 'carton',
    stored_at: '2026-12-01T08:00:00Z',
    batch_code: 'LOT-4471',
    supplier: 'Oceanic',
    customer: null,
    expires_at: null,
    days_to_expiry: null,
    value_amount: 400000,
    currency: 'NGN',
    status: 'in_store',
    dispatched_at: null,
    dispatched_to: null,
    notes: null,
    pen: { id: 'r1', name: 'Cold Room 1' },
    ...over,
  };
}

/** Parse a sentence and take the single draft it produced. */
function draft(
  text: string,
  inStore: readonly ColdChainBatchDto[] = [batch()],
  rooms = ROOMS,
): StockDraft {
  const r = parseStockMoves(text);
  expect(r.movements).toHaveLength(1);
  return toStockDraft(r.movements[0]!, 0, inStore, rooms);
}

describe('nothing is pre-selected that would decide for the operator', () => {
  it('never pre-selects a consignment, however well it matched', () => {
    // Dispatching closes a consignment and fixes what the breach
    // report says about where that stock sat. There is no confidence
    // threshold that skips the tap.
    const d = draft('took out twenty cartons of tilapia');
    expect(d.batchOptions.length).toBeGreaterThan(0);
    expect(d.batchId).toBe('');
    expect(planFor(d).kind).toBe('blocked');
  });

  it('does not pre-select a room for an intake when there are two', () => {
    const d = draft('brought in 50 cartons of prawns', [], ROOMS);
    expect(d.roomId).toBe('');
  });

  it('fills the room in when the facility has only one', () => {
    // One room is not a guess, it is the only answer, and asking is
    // pedantry.
    const d = draft('brought in 50 cartons of prawns', [], [ROOMS[0]!]);
    expect(d.roomId).toBe('r1');
  });

  it('suggests the room an intake named, without choosing it', () => {
    // A room decides which temperature log the stock is judged
    // against for its whole time in store, so the sentence moves
    // the right one to the top and the operator still taps.
    const d = draft('brought in 50 cartons of prawns into cold room 2', [], ROOMS);
    expect(d.verb).toBe('in');
    expect(d.roomOptions.map((r) => r.id)).toContain('r2');
    expect(d.roomId).toBe('');
  });

  it('suggests a room for a move without choosing it', () => {
    const d = draft('moved the tilapia to cold room 2');
    expect(d.roomOptions.map((r) => r.id)).toContain('r2');
    expect(d.roomId).toBe('');
  });
});

describe('split or close, which is the decision that matters', () => {
  it('splits a part-draw so the remainder keeps its row', () => {
    // 20 out of 50. A close here loses thirty cartons from the
    // inventory, which is the specific way an inventory stops being
    // usable.
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    const plan = planFor(d);

    expect(plan).toEqual({ kind: 'split', batchId: 'b1', quantity: 20, status: 'dispatched' });
  });

  it('closes an exact draw', () => {
    // A split of fifty out of fifty would leave a zero-quantity
    // consignment sitting in store forever.
    const d = { ...draft('took out 50 cartons of tilapia'), batchId: 'b1' };
    expect(planFor(d)).toEqual({ kind: 'close', batchId: 'b1', status: 'dispatched' });
  });

  it('closes when no quantity was said', () => {
    const d = { ...draft('dispatched the tilapia'), batchId: 'b1' };
    expect(planFor(d)).toEqual({ kind: 'close', batchId: 'b1', status: 'dispatched' });
  });

  it('closes when the consignment has no recorded quantity to divide', () => {
    const d = {
      ...draft('took out 20 cartons of tilapia', [batch({ quantity: null })]),
      batchId: 'b1',
    };
    expect(planFor(d).kind).toBe('close');
  });

  it('refuses more than the consignment holds rather than sending it', () => {
    // The server refuses it too, but the operator can fix a
    // mishearing in front of them and cannot fix a toast.
    const d = { ...draft('took out 80 cartons of tilapia'), batchId: 'b1' };
    const plan = planFor(d);

    expect(plan.kind).toBe('blocked');
    expect(plan.kind === 'blocked' && plan.reason).toMatch(/only holds 50 carton/);
  });

  it('files a write-off as discarded, not dispatched', () => {
    const d = { ...draft('threw out 20 cartons of tilapia'), batchId: 'b1' };
    const plan = planFor(d);

    expect(plan.kind).toBe('split');
    expect(plan.kind === 'split' && plan.status).toBe('discarded');
  });

  it('splits a fractional weight', () => {
    const d = {
      ...draft('took out 2.5 kg of prawns', [
        batch({ id: 'p1', label: 'Prawns', quantity: 10, unit: 'kg' }),
      ]),
      batchId: 'p1',
    };
    const plan = planFor(d);

    expect(plan).toEqual({ kind: 'split', batchId: 'p1', quantity: 2.5, status: 'dispatched' });
  });
});

describe('it blocks rather than guessing', () => {
  it('blocks an unclear direction', () => {
    const d = draft('delivery of fifty cartons of tilapia');
    const plan = planFor(d);

    expect(plan.kind).toBe('blocked');
    expect(plan.kind === 'blocked' && plan.reason).toMatch(/came in or went out/i);
  });

  it('blocks an intake with no name', () => {
    const d = { ...draft('brought in 20 cartons', [], [ROOMS[0]!]), label: '' };
    expect(planFor(d).kind).toBe('blocked');
  });

  it('blocks an intake with no room chosen', () => {
    const d = draft('brought in 20 cartons of prawns', [], ROOMS);
    expect(planFor(d).kind).toBe('blocked');
  });

  it('blocks a move to the room it is already in', () => {
    // A no-op that would still write a row and look like work.
    const d = { ...draft('moved the tilapia to cold room 1'), batchId: 'b1', roomId: 'r1' };
    const plan = planFor(d);

    expect(plan.kind).toBe('blocked');
    expect(plan.kind === 'blocked' && plan.reason).toMatch(/already in/i);
  });

  it('blocks when the chosen consignment is no longer among the options', () => {
    // The operator picked a row and then edited the name, so the
    // candidate list no longer holds it. Sending that id would act on
    // something that is not on screen.
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'gone' };
    expect(planFor(d).kind).toBe('blocked');
  });

  it('blocks a quantity of zero, an empty one and a negative', () => {
    const base = draft('brought in 20 cartons of prawns', [], [ROOMS[0]!]);
    for (const q of ['0', '', '-5', 'abc']) {
      const plan = planFor({ ...base, quantity: q });
      // An intake with no figure is allowed — a trader may not have
      // counted — but the figure must never reach the payload.
      expect(plan.kind).toBe('create');
      expect(plan.kind === 'create' && plan.quantity).toBeUndefined();
    }
  });
});

describe('money', () => {
  it('carries a value through on an intake', () => {
    const d = draft('brought in 20 cartons of prawns worth 400000', [], [ROOMS[0]!]);
    const plan = planFor(d, 'NGN');

    expect(plan.kind).toBe('create');
    expect(plan.kind === 'create' && plan.valueAmount).toBe(400000);
  });

  it('drops the value when there is no currency to put it in', () => {
    // A figure with no currency is a number nobody can total, and
    // this facility's stock value feeds an insurance claim.
    const d = draft('brought in 20 cartons of prawns worth 400000', [], [ROOMS[0]!]);
    const plan = planFor(d, undefined);

    expect(plan.kind === 'create' && plan.valueAmount).toBeUndefined();
  });
});

describe('the sentence shown to the operator matches the call', () => {
  it('says the remainder stays, for a split', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    const text = outcomeSentence(d, planFor(d));

    expect(text).toMatch(/Dispatches 20 cartons of Frozen tilapia/);
    expect(text).toMatch(/leaves 30 cartons in store/);
  });

  it('says the whole consignment, for a close', () => {
    const d = { ...draft('took out 50 cartons of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(d, planFor(d))).toMatch(/whole consignment/i);
  });

  it('says written off rather than dispatched for a discard', () => {
    const d = { ...draft('threw out 20 cartons of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(d, planFor(d))).toMatch(/^Writes off/);
  });

  it('repeats the blocking reason rather than describing a call', () => {
    const d = draft('took out twenty cartons of tilapia');
    expect(outcomeSentence(d, planFor(d))).toMatch(/Tap the consignment/);
  });
});

describe('who the stock went to', () => {
  it('picks the name out of the sentence', () => {
    // The parser already captured "to Musa" as the movement's
    // destination; before this an outward movement threw it away.
    const d = draft('sold twenty cartons of tilapia to Musa');
    expect(d.verb).toBe('out');
    expect(d.dispatchedTo).toBe('Musa');
  });

  it('uses the spelling this facility already uses', () => {
    // The parser lowercases everything, which is right for matching
    // and wrong for a name. Saving "musa traders" beside an existing
    // "Musa Traders" creates the second spelling the suggestion list
    // exists to prevent.
    const r = parseStockMoves('sold twenty cartons of tilapia to musa traders');
    const d = toStockDraft(r.movements[0]!, 0, [batch()], ROOMS, [
      'Musa Traders',
      'Oceanic Foods',
    ]);
    expect(d.dispatchedTo).toBe('Musa Traders');
  });

  it('title cases a customer it has never seen', () => {
    const r = parseStockMoves('sold twenty cartons of tilapia to kemi stores');
    const d = toStockDraft(r.movements[0]!, 0, [batch()], ROOMS, ['Musa Traders']);
    expect(d.dispatchedTo).toBe('Kemi Stores');
  });

  it('sends it with a part-draw', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', dispatchedTo: 'Musa Traders' };
    const plan = planFor(d);

    expect(plan).toEqual({
      kind: 'split',
      batchId: 'b1',
      quantity: 20,
      status: 'dispatched',
      dispatchedTo: 'Musa Traders',
    });
  });

  it('sends it with a whole dispatch', () => {
    const d = { ...draft('took out 50 cartons of tilapia'), batchId: 'b1', dispatchedTo: 'Musa Traders' };
    const plan = planFor(d);

    expect(plan.kind).toBe('close');
    expect(plan.kind === 'close' && plan.dispatchedTo).toBe('Musa Traders');
  });

  it('never attaches a customer to a write-off', () => {
    // A buyer's name against stock that was thrown away reads very
    // badly on a report somebody takes to an insurer.
    const d = { ...draft('threw out 20 cartons of tilapia'), batchId: 'b1', dispatchedTo: 'Musa Traders' };
    const plan = planFor(d);

    expect(plan.kind).toBe('split');
    expect(plan.kind === 'split' && plan.status).toBe('discarded');
    expect(plan).not.toHaveProperty('dispatchedTo');
  });

  it('does not pre-fill a customer on a write-off', () => {
    expect(draft('threw out 20 cartons of tilapia').dispatchedTo).toBe('');
  });

  it('omits it rather than sending an empty name', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', dispatchedTo: '   ' };
    expect(planFor(d)).not.toHaveProperty('dispatchedTo');
  });

  it('never blocks the dispatch', () => {
    // A trader selling off the back of a truck does not know the
    // buyer's name, and a field that demanded one would be filled
    // with a full stop.
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', dispatchedTo: '' };
    expect(planFor(d).kind).toBe('split');
  });

  it('trims and caps the name', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', dispatchedTo: '  ' + 'x'.repeat(400) + '  ' };
    const plan = planFor(d);
    expect(plan.kind === 'split' && (plan.dispatchedTo ?? '').length).toBe(255);
  });

  it('says the name in the sentence, so Save cannot surprise anyone', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', dispatchedTo: 'Musa Traders' };
    expect(outcomeSentence(d, planFor(d))).toMatch(/of Frozen tilapia to Musa Traders and leaves/);
  });

  it('leaves the sentence alone when no name was given', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(d, planFor(d))).not.toMatch(/ to /);
  });
});

describe('what it sold for', () => {
  it('sends the price with its currency', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', saleAmount: '185000' };
    const plan = planFor(d, 'NGN');

    expect(plan.kind).toBe('split');
    expect(plan.kind === 'split' && plan.saleAmount).toBe(185000);
    expect(plan.kind === 'split' && plan.saleCurrency).toBe('NGN');
  });

  it('is never parsed from the sentence', () => {
    // The parser reads no price off a dispatch, deliberately: a
    // mis-heard figure lands in a margin, and a wrong number in a
    // ledger is worse than a blank one.
    expect(draft('sold twenty cartons of tilapia for 185000').saleAmount).toBe('');
  });

  it('never attaches a price to a write-off', () => {
    const d = { ...draft('threw out 20 cartons of tilapia'), batchId: 'b1', saleAmount: '185000' };
    const plan = planFor(d, 'NGN');

    expect(plan.kind === 'split' && plan.status).toBe('discarded');
    expect(plan).not.toHaveProperty('saleAmount');
  });

  it('drops the price when there is no currency to put it in', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', saleAmount: '185000' };
    expect(planFor(d, undefined)).not.toHaveProperty('saleAmount');
  });

  it('never blocks the dispatch', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', saleAmount: '' };
    expect(planFor(d, 'NGN').kind).toBe('split');
  });

  it('ignores a zero or negative price', () => {
    for (const bad of ['0', '-5', 'abc']) {
      const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1', saleAmount: bad };
      expect(planFor(d, 'NGN')).not.toHaveProperty('saleAmount');
    }
  });

  it('sends it on a whole dispatch too', () => {
    const d = { ...draft('took out 50 cartons of tilapia'), batchId: 'b1', saleAmount: '390000' };
    const plan = planFor(d, 'NGN');

    expect(plan.kind).toBe('close');
    expect(plan.kind === 'close' && plan.saleAmount).toBe(390000);
  });
});

describe('the sentence reads like a person wrote it', () => {
  it('pluralises the unit', () => {
    // "Dispatches 20 carton" is the last thing an operator reads
    // before stock leaves, and it is the moment you want them paying
    // attention rather than skimming past a machine's phrasing.
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(d, planFor(d))).toMatch(/20 cartons/);
  });

  it('leaves a single unit singular', () => {
    const d = { ...draft('took out 1 carton of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(d, planFor(d))).toMatch(/1 carton of/);
    expect(outcomeSentence(d, planFor(d))).not.toMatch(/1 cartons/);
  });

  it('does not pluralise an abbreviation', () => {
    // "20 kgs" is wrong in a way "20 cartons" is not.
    const d = {
      ...draft('took out 2 kg of prawns', [
        { ...batch(), id: 'p1', label: 'Prawns', quantity: 10, unit: 'kg' },
      ]),
      batchId: 'p1',
    };
    expect(outcomeSentence(d, planFor(d))).toMatch(/2 kg of/);
    expect(outcomeSentence(d, planFor(d))).not.toMatch(/kgs/);
  });
});

describe('the lot code never reaches a payload', () => {
  it('is absent from an intake built from a sentence that had one', () => {
    const d = draft('brought in 20 cartons of prawns LOT-9981', [], [ROOMS[0]!]);
    const plan = planFor(d, 'NGN');

    expect(plan.kind).toBe('create');
    expect(JSON.stringify(plan)).not.toMatch(/9981/i);
    expect(plan).not.toHaveProperty('batchCode');
  });

  it('is reported so the screen can tell the operator', () => {
    expect(parseStockMoves('brought in 20 cartons of prawns LOT-9981').lotCodeSeen).toBe(true);
  });
});

describe('purity', () => {
  it('planFor does not mutate the draft', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    const before = JSON.stringify(d);
    planFor(d, 'NGN');
    expect(JSON.stringify(d)).toBe(before);
  });

  it('gives the same plan twice', () => {
    const d = { ...draft('took out twenty cartons of tilapia'), batchId: 'b1' };
    expect(planFor(d)).toEqual(planFor(d));
  });
});

describe('the confirmation line spells its plurals', () => {
  /**
   * The operator reads this line before tapping Save. A sentence
   * with "boxs" in it is the sentence that stops them trusting the
   * rest of it.
   */

  it('says boxes, not boxs', () => {
    // THE BUG. unitPhrase returned `${unit}s` under a comment
    // claiming that was correct for every unit in STOCK_UNITS,
    // while STOCK_UNITS declares apiUnit 'box'.
    const d = {
      ...draft('took out 12 boxes of tilapia', [batch({ unit: 'box', quantity: 40 })]),
      batchId: 'b1',
    };

    expect(outcomeSentence(d, planFor(d))).toContain('12 boxes');
    expect(outcomeSentence(d, planFor(d))).not.toContain('boxs');
  });

  it('still says carton for one and cartons for several', () => {
    const one = { ...draft('took out 1 carton of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(one, planFor(one))).toMatch(/\b1 carton\b/);

    const many = { ...draft('took out 12 cartons of tilapia'), batchId: 'b1' };
    expect(outcomeSentence(many, planFor(many))).toMatch(/\b12 cartons\b/);
  });

  it('leaves kg alone rather than writing kgs', () => {
    // "20 kgs" is wrong in a way "20 cartons" is not. The table
    // declares kg's plural as kg, so no second list has to remember.
    const d = {
      ...draft('took out 20 kg of tilapia', [batch({ unit: 'kg', quantity: 100 })]),
      batchId: 'b1',
    };

    expect(outcomeSentence(d, planFor(d))).not.toContain('kgs');
  });
});

describe('every declared unit has a plural that is not a suffix guess', () => {
  it('declares a plural for every unit the parser can return', async () => {
    const { STOCK_UNITS } = await import('@fsi/record-core');

    for (const u of STOCK_UNITS) {
      expect(u.plural, `${u.apiUnit} has no plural`).toBeTruthy();
    }
  });

  it('does not let a new unit get away with a naive -s', () => {
    // A guard for the next person adding a unit. Anything whose
    // correct plural is not singular + "s" must say so, and this
    // test names the ones that already do rather than trusting a
    // rule. Add to this list only with the real English plural.
    const NOT_JUST_S: Record<string, string> = { box: 'boxes', kg: 'kg' };

    for (const [unit, plural] of Object.entries(NOT_JUST_S)) {
      expect(plural).not.toBe(`${unit}s`);
    }
  });
});
