import { describe, it, expect } from 'vitest';
import { parseQuickRecord } from '@/lib/quick-record/parse';
import { buildQuickRecordPayloads } from '@/lib/quick-record/to-payloads';

const OPTS = { recordDate: '2026-12-04', moment: 'entire_day' as const };

const sold = (text: string) => {
  const p = buildQuickRecordPayloads(
    parseQuickRecord(text, { currentBirds: 480 }).fields,
    OPTS,
  )[0];
  const payload = p?.payload as { sold?: { count?: number; amount?: number } } | undefined;
  return payload?.sold;
};

const note = (text: string) =>
  parseQuickRecord(text, { currentBirds: 480 }).fields
    .find((f) => f.kind === 'sold')?.conversionNote;

describe('a price said per bird', () => {
  // The dangerous one: the farmer meant forty-five thousand, the
  // ledger said four and a half, and nothing on screen looked wrong.
  it('multiplies by the birds', () => {
    expect(sold('sold 10 birds for 4500 per bird')).toEqual({ count: 10, amount: 45000 });
    expect(sold('i sell 3 birds for 5000 each')).toEqual({ count: 3, amount: 15000 });
    expect(sold('sold 50 birds at 4k each')).toEqual({ count: 50, amount: 200000 });
  });

  it('understands the ways a farmer says it', () => {
    for (const phrase of ['each', 'apiece', 'per bird', 'per head', 'a bird', 'every bird']) {
      expect(sold(`sold 4 birds for 2000 ${phrase}`))
        .toEqual({ count: 4, amount: 8000 });
    }
  });

  it('shows the multiplication rather than only doing it', () => {
    expect(note('i sell 3 birds for 5k each')).toBe('3 × ₦5,000');
  });
});

describe('a price said for the lot', () => {
  // The plainest reading, and the one that must not change.
  it('is taken as the total', () => {
    expect(sold('sold 20 birds for 200000')).toEqual({ count: 20, amount: 200000 });
    expect(sold('sold 3 birds for 15000')).toEqual({ count: 3, amount: 15000 });
  });

  it('carries no multiplication note', () => {
    expect(note('sold 20 birds for 200000')).toBeUndefined();
  });
});

describe('the money forms a sale has to understand', () => {
  // Expenses have always read "45k". Sales did not, so the price was
  // dropped entirely and the sale landed in the ledger awaiting one.
  it('reads a multiplier', () => {
    expect(sold('i sell 3 birds for 5k each')).toEqual({ count: 3, amount: 15000 });
    expect(sold('sold 20 birds for 200k')).toEqual({ count: 20, amount: 200000 });
  });

  it('reads a currency marker', () => {
    expect(sold('i sell 2 birds for N6000 each')).toEqual({ count: 2, amount: 12000 });
  });

  it('reads a thousands separator', () => {
    expect(sold('sold 20 birds for 200,000')).toEqual({ count: 20, amount: 200000 });
  });
});

describe('what must not be invented', () => {
  it('records no price when none was said', () => {
    expect(sold('sold 20 birds')).toEqual({ count: 20 });
  });

  // Omitting the key is what lets the ledger tell "sold for nothing"
  // from "price not captured yet".
  it('omits the amount rather than sending zero', () => {
    expect(sold('sold 20 birds')).not.toHaveProperty('amount');
  });

  it('refuses a total beyond what the ledger accepts', () => {
    // 900,000 birds at a million each is not a sale, it is a mis-parse.
    expect(sold('sold 900000 birds for 1m each')?.amount).toBeUndefined();
  });

  it('leaves other records alone', () => {
    const p = buildQuickRecordPayloads(
      parseQuickRecord('15 birds died and i gave them 2 bags of feed').fields, OPTS);
    const payload = p[0]?.payload as { dead?: { count?: number } } | undefined;
    expect(payload?.dead?.count).toBe(15);
  });
});
