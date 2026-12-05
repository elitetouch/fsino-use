import { describe, expect, it } from 'vitest';
import { matchRoom, matchStoredBatch, type BatchCandidate } from './batch-match';

const tilapia: BatchCandidate = {
  id: 'b1',
  label: 'Frozen tilapia fillets from Oceanic',
  quantity: 50,
  unit: 'carton',
  pen: { id: 'p1', name: 'Cold Room 1' },
};
const tomatoes: BatchCandidate = {
  id: 'b2',
  label: 'Tomatoes',
  quantity: 30,
  unit: 'crate',
  pen: { id: 'p1', name: 'Cold Room 1' },
};
const catfish: BatchCandidate = {
  id: 'b3',
  label: 'Smoked catfish',
  quantity: 12,
  unit: 'carton',
  pen: { id: 'p2', name: 'Cold Room 2' },
};

const stock = [tilapia, tomatoes, catfish];

describe('matching a spoken label', () => {
  it('finds the consignment by one of its words', () => {
    const r = matchStoredBatch('tilapia', stock);
    expect(r.matches[0]!.batch.id).toBe('b1');
    expect(r.confident).toBe(true);
  });

  it('matches a clipped or pluralised form', () => {
    expect(matchStoredBatch('tomato', stock).matches[0]!.batch.id).toBe('b2');
  });

  it('ignores the words every consignment shares', () => {
    // "frozen" is on half the rows in a cold store. Matching on it
    // would rank everything equally against everything.
    const r = matchStoredBatch('frozen', stock);
    expect(r.matches).toEqual([]);
  });

  it('ignores unit words in the label', () => {
    // The spoken unit is already captured separately; counting it
    // again here would score a consignment on its packaging.
    expect(matchStoredBatch('cartons', stock).matches).toEqual([]);
  });

  it('returns nothing rather than a weak guess', () => {
    expect(matchStoredBatch('generator diesel', stock).matches).toEqual([]);
    expect(matchStoredBatch('', stock).matches).toEqual([]);
    expect(matchStoredBatch(undefined, stock).matches).toEqual([]);
  });

  it('handles an empty candidate list', () => {
    expect(matchStoredBatch('tilapia', []).matches).toEqual([]);
  });

  it('does not throw on a malformed candidate', () => {
    const bad = [{ id: 'x' } as unknown as BatchCandidate, tilapia];
    expect(matchStoredBatch('tilapia', bad).matches[0]!.batch.id).toBe('b1');
  });
});

describe('it never decides for the operator', () => {
  it('is not confident when two consignments share the name', () => {
    // Two rows called the same thing is exactly when the operator has
    // to choose, not be chosen for.
    const twins = [
      { id: 'a', label: 'Tilapia', quantity: 10, unit: 'carton' },
      { id: 'b', label: 'Tilapia', quantity: 20, unit: 'carton' },
    ];
    const r = matchStoredBatch('tilapia', twins);
    expect(r.matches).toHaveLength(2);
    expect(r.confident).toBe(false);
  });

  it('returns a ranked list, not a selection', () => {
    const r = matchStoredBatch('tilapia', stock);
    // The shape itself is the guarantee: there is no `selected` field
    // for a caller to read instead of asking.
    expect(Array.isArray(r.matches)).toBe(true);
    expect(r).not.toHaveProperty('selected');
    expect(r).not.toHaveProperty('batch');
  });

  it('caps the list at five', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `m${i}`,
      label: 'Tilapia',
      quantity: i + 1,
      unit: 'carton',
    }));
    expect(matchStoredBatch('tilapia', many).matches).toHaveLength(5);
  });
});

describe('quantity flags', () => {
  it('flags a part of a consignment as partial', () => {
    // 20 out of 50. Closing the whole row would leave the inventory
    // short by thirty cartons, which is how an inventory stops being
    // usable.
    const m = matchStoredBatch('tilapia', stock, 20, 'carton').matches[0]!;
    expect(m.partial).toBe(true);
    expect(m.exceeds).toBe(false);
  });

  it('does not flag an exact draw as partial', () => {
    const m = matchStoredBatch('tilapia', stock, 50, 'carton').matches[0]!;
    expect(m.partial).toBe(false);
    expect(m.exceeds).toBe(false);
  });

  it('flags more than the consignment holds', () => {
    const m = matchStoredBatch('tilapia', stock, 80, 'carton').matches[0]!;
    expect(m.exceeds).toBe(true);
    expect(m.partial).toBe(false);
  });

  it('will not call it partial when the units disagree', () => {
    // Ten cartons against 300 kg is two counts of the same stock, not
    // a partial draw. Calling it partial offers a split that divides
    // the wrong number.
    const inKg = [{ id: 'k', label: 'Tilapia', quantity: 300, unit: 'kg' }];
    const m = matchStoredBatch('tilapia', inKg, 10, 'carton').matches[0]!;
    expect(m.unitMismatch).toBe(true);
    expect(m.partial).toBe(false);
    expect(m.exceeds).toBe(false);
  });

  it('treats a stored row with no unit as comparable', () => {
    const noUnit = [{ id: 'n', label: 'Tilapia', quantity: 50, unit: null }];
    const m = matchStoredBatch('tilapia', noUnit, 20, 'carton').matches[0]!;
    expect(m.unitMismatch).toBe(false);
    expect(m.partial).toBe(true);
  });

  it('sets no flags when the consignment has no quantity recorded', () => {
    const noQty = [{ id: 'q', label: 'Tilapia', quantity: null, unit: 'carton' }];
    const m = matchStoredBatch('tilapia', noQty, 20, 'carton').matches[0]!;
    expect(m.partial).toBe(false);
    expect(m.exceeds).toBe(false);
  });

  it('ignores a non-finite stored quantity', () => {
    const bad = [{ id: 'b', label: 'Tilapia', quantity: Number.NaN, unit: 'carton' }];
    const m = matchStoredBatch('tilapia', bad, 20, 'carton').matches[0]!;
    expect(m.partial).toBe(false);
  });
});

describe('matching a room', () => {
  const rooms = [
    { id: 'p1', name: 'Cold Room 1' },
    { id: 'p2', name: 'Cold Room 2' },
    { id: 'p3', name: 'Reefer Truck' },
  ];

  it('finds a room by its distinguishing word', () => {
    expect(matchRoom('reefer', rooms).matches[0]!.batch.id).toBe('p3');
  });

  it('is not confident between two numbered rooms', () => {
    // "Cold" and "Room" are noise; the digit is all that separates
    // them, and a move into the wrong room makes every later exposure
    // row point at the wrong temperature log.
    const r = matchRoom('cold room', rooms);
    expect(r.confident).toBe(false);
  });

  it('returns nothing for a room that does not exist', () => {
    expect(matchRoom('warehouse five', rooms).matches).toEqual([]);
    expect(matchRoom(undefined, rooms).matches).toEqual([]);
    expect(matchRoom('reefer', []).matches).toEqual([]);
  });
});

describe('cost', () => {
  it('stays cheap against a large inventory and a long label', () => {
    // A distributor with thousands of consignments in store, and a
    // spoken label long enough to make every comparison work. This
    // runs on the operator's phone on every parse, so it has to be
    // cheap on the hardware that is actually in their hand.
    const many = Array.from({ length: 5000 }, (_, i) => ({
      id: `b${i}`,
      label: `Frozen tilapia fillets batch ${i}`,
      quantity: 50,
      unit: 'carton',
    }));

    const started = Date.now();
    matchStoredBatch('frozen tilapia fillets from oceanic export grade a', many, 20, 'carton');
    expect(Date.now() - started).toBeLessThan(150);
  });
});

describe('purity', () => {
  it('does not mutate the candidates', () => {
    const snapshot = JSON.stringify(stock);
    matchStoredBatch('tilapia', stock, 20, 'carton');
    matchRoom('cold room 1', [{ id: 'p1', name: 'Cold Room 1' }]);
    expect(JSON.stringify(stock)).toBe(snapshot);
  });

  it('gives the same answer twice', () => {
    expect(matchStoredBatch('tilapia', stock, 20, 'carton')).toEqual(
      matchStoredBatch('tilapia', stock, 20, 'carton'),
    );
  });
});
