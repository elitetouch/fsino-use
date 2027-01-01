import { describe, expect, it } from 'vitest';

import { totalsByCurrency } from './money-totals';

/**
 * A naira and a cedi do not make a bigger naira.
 *
 * The sales page summed `amount` across every row and printed the
 * result with a hardcoded naira sign, while SaleRow has carried a
 * `currency` the page read nowhere. ExpenseListMeta, on the other
 * half of the same ledger, already said what the rule is: a farm
 * mixing currencies sees them "side-by-side rather than pretending
 * to add them".
 */

const row = (amount: number | null, currency: string | null) => ({ amount, currency });

describe('page totals, one per currency', () => {
  it('never adds two currencies together', () => {
    // THE BUG. This returned a single 1,500 and called it naira.
    const totals = totalsByCurrency([row(1000, 'NGN'), row(500, 'GHS')]);

    expect(totals).toHaveLength(2);
    expect(totals.find((t) => t.currency === 'NGN')?.amount).toBe(1000);
    expect(totals.find((t) => t.currency === 'GHS')?.amount).toBe(500);
  });

  it('does add within one currency', () => {
    const totals = totalsByCurrency([row(1000, 'NGN'), row(500, 'NGN')]);

    expect(totals).toEqual([{ currency: 'NGN', amount: 1500 }]);
  });

  it('treats a lowercase code as the same currency', () => {
    // Rows written before the picker replaced a free-text box. Split
    // across two lines they look like broken arithmetic.
    expect(totalsByCurrency([row(1000, 'ngn'), row(500, 'NGN')])).toEqual([
      { currency: 'NGN', amount: 1500 },
    ]);
  });

  it('files a row with no currency under the default rather than dropping it', () => {
    // Older rows predate the column. Omitting them would understate
    // revenue silently, which is worse than assuming the farm's
    // default.
    expect(totalsByCurrency([row(1000, null)])).toEqual([{ currency: 'NGN', amount: 1000 }]);
  });

  it('counts an unpriced row as nothing, not as a gap', () => {
    expect(totalsByCurrency([row(null, 'NGN'), row(250, 'NGN')])).toEqual([
      { currency: 'NGN', amount: 250 },
    ]);
  });

  it('has no totals at all for no rows', () => {
    expect(totalsByCurrency([])).toEqual([]);
  });

  it('puts the largest first, so the main currency leads', () => {
    const totals = totalsByCurrency([row(10, 'GHS'), row(9000, 'NGN'), row(400, 'KES')]);

    expect(totals.map((t) => t.currency)).toEqual(['NGN', 'KES', 'GHS']);
  });
});
