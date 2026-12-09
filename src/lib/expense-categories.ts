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
 * Only the first row changes by vertical. Feed is feed and wages are
 * wages whatever is in the unit, so the rest are shared, and keeping
 * them in one place means the next category added appears in both
 * screens instead of one.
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
 * The category keys, in display order.
 *
 * Taken from a call with a placeholder label because the keys do not
 * depend on the vertical, only the first one's wording does, and the
 * dropdowns need the order before a hook has resolved.
 */
export const EXPENSE_CATEGORY_KEYS = Object.keys(
  expenseCategoryLabels(''),
) as ExpenseCategory[];
