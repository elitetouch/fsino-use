import type { ExpenseCategory } from '@/lib/api';

/**
 * Expense category labels, in the farm's own words.
 *
 * WHY THIS FILE EXISTS. This map was written twice, in the expenses
 * ledger and in a cycle's finance tab, and both copies opened with
 * "Birds / DOC placement". DOC is day-old chick. A fish farmer
 * filing the cost of fingerlings had to post it under birds; a cold
 * store filing an intake had nowhere honest to put it.
 *
 * Wages are wages whatever is in the unit, so most rows are shared.
 * Feed and vaccine are NOT: the line above used to claim "feed is
 * feed", and on the strength of it a greenhouse was offered both
 * when filing the cost of netting. A tomato eats nothing and is
 * vaccinated against nothing.
 *
 * Labels and offerings are deliberately separate. This map still
 * names every category, because a row already filed under `feed`
 * has to render somewhere; `expenseCategoryKeysFor` decides which
 * ones a farm is OFFERED. Hiding a key from the picker must never
 * blank out a row the farm has already saved.
 */
export function expenseCategoryLabels(
  stockPurchaseLabel: string,
): Record<ExpenseCategory, string> {
  return {
    birds: stockPurchaseLabel,
    feed: 'Feed',
    vaccine: 'Vaccine',
    treatment: 'Treatment / Drugs',
    fuel: 'Fuel / Generator',
    utilities: 'Utilities',
    repairs: 'Repairs',
    wages: 'Wages',
    equipment: 'Equipment',
    transport: 'Transport',
    other: 'Other',
  };
}

/**
 * Every category key, in display order.
 *
 * Still used for rendering and for tests. For a picker use
 * `expenseCategoryKeysFor` instead, so a grower is not offered feed.
 */
export const EXPENSE_CATEGORY_KEYS = Object.keys(
  expenseCategoryLabels(''),
) as ExpenseCategory[];

/**
 * The categories this farm may FILE against, in display order.
 *
 * Takes the capabilities rather than the vertical name so a new
 * vertical gets the right list from its own declaration instead of
 * needing a case added here.
 */
export function expenseCategoryKeysFor(caps: {
  hasFeed: boolean;
  hasVaccination: boolean;
}): ExpenseCategory[] {
  return EXPENSE_CATEGORY_KEYS.filter((k) => {
    if (k === 'feed') return caps.hasFeed;
    if (k === 'vaccine') return caps.hasVaccination;
    return true;
  });
}
