import { DEFAULT_CURRENCY } from './currencies';

/**
 * Money arithmetic that refuses to add unlike things.
 *
 * WHY THIS IS NOT INLINE IN THE SALES PAGE.
 *
 * It was, as `priced.reduce((s, r) => s + (r.amount ?? 0), 0)`, and
 * nothing could test it: vitest here runs in a node environment and
 * collects only `src/**\/*.test.ts`, so a `.tsx` page is unreachable
 * from the suite. The one piece of real arithmetic on the page lived
 * in the one place the suite could not see.
 *
 * It printed its result with a hardcoded naira sign while SaleRow has
 * always carried a `currency` the page read nowhere, so a Ghanaian
 * farm's cedis and a Kenyan farm's shillings were added into one
 * figure and labelled naira. ExpenseListMeta, describing the other
 * half of the same ledger, already stated the rule: a farm mixing
 * currencies sees them "side-by-side rather than pretending to add
 * them".
 */

export type AmountInCurrency = {
  amount: number | null;
  currency: string | null;
};

export type CurrencyTotal = {
  currency: string;
  amount: number;
};

/**
 * Sum rows per currency, never across them.
 *
 * A row with no currency is filed under the default rather than
 * dropped: those rows predate the column, and omitting them would
 * understate revenue with nothing on screen to say so.
 *
 * Codes are upper-cased before grouping. Rows written while the
 * amount was a free-text box hold "ngn" as readily as "NGN", and
 * split across two lines they read as broken arithmetic.
 */
export function totalsByCurrency(rows: ReadonlyArray<AmountInCurrency>): CurrencyTotal[] {
  const byCode = new Map<string, number>();

  for (const r of rows) {
    const code = (r.currency ?? DEFAULT_CURRENCY).toUpperCase();
    byCode.set(code, (byCode.get(code) ?? 0) + (r.amount ?? 0));
  }

  return [...byCode.entries()]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => b.amount - a.amount);
}

/**
 * Money, in the currency it was actually recorded in.
 *
 * Falls back to printing the code beside the figure when Intl does
 * not know it. An unrecognised code must still show the farmer their
 * number; silently rendering nothing, or rendering it as naira, is
 * how this went wrong in the first place.
 */
export function formatAmount(amount: number, currency: string | null | undefined): string {
  const code = (currency ?? DEFAULT_CURRENCY).toUpperCase();

  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${code} ${Math.round(amount).toLocaleString()}`;
  }
}
