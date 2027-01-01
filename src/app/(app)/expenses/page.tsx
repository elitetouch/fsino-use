'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Plus, Receipt, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { Gate } from '@/lib/access';
import {
  apiErrorMessage, endpoints,
  type ExpenseCategory, type ExpenseDto, type FlockDto,
} from '@/lib/api';
import { cn } from '@/lib/utils';
import { farmScopedKey, flocksKey } from '@/lib/query-keys';
import { scopedCycleId } from '@/lib/scoped-query-param';
import { useCurrentFarmId } from '@/lib/farm-context';
import { useVertical } from '@/lib/vertical';
import {
  expenseCategoryLabels,
  EXPENSE_CATEGORY_KEYS,
  expenseCategoryKeysFor,
} from '@/lib/expense-categories';
import { CURRENCIES, DEFAULT_CURRENCY } from '@/lib/currencies';
import { LoadFailed } from '@/components/app/load-failed';
import { todayOnFarm } from '@/lib/format';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Expenses ledger — the finance-only surface.
 *
 * A staff member invited with ONLY `expenses.view` + `expenses.record`
 * can reach this page but nothing else operational — no daily records,
 * no dashboard, no setup. That's the "financial staff" role by
 * composition rather than a new hard-coded role.
 *
 * Every write goes through a single mutation → toast → cache
 * invalidation flow so the page never falls out of sync with the
 * server. Void takes a mandatory reason (same audit-trail pattern as
 * daily records) and the row stays in the ledger struck through.
 */

/**
 * Every key, for anything that must render a category it was not
 * offered. The PICKERS below take their list from
 * expenseCategoryKeysFor, so a grower is never offered feed.
 */
const CATEGORY_KEYS = EXPENSE_CATEGORY_KEYS;

export default function ExpensesPage() {
  const { hasCycles, cyclePlural, stockPurchaseLabel, hasFeed, hasVaccination } =
    useVertical();
  const offeredCategories = expenseCategoryKeysFor({ hasFeed, hasVaccination });
  const CATEGORY_LABELS = expenseCategoryLabels(stockPurchaseLabel);
  // Scopes the flocks cache to this farm — without it, switching
  // farms reused the previous farm's cached list.
  const farmId = useCurrentFarmId();
  /**
   * Seeded from ?cycle= so a link from a bay or a pond lands on
   * that cycle's costs rather than the whole farm's.
   *
   * The parameter is `cycle`, not `flock`. A greenhouse has no
   * flock and neither does a fish farm, and this one is in the
   * address bar where the grower reads it.
   *
   * Read once into state rather than driven by the URL, because
   * the filter is the grower's to change from here and a URL
   * that kept overriding them would be a trap: pick a different
   * cycle, see it snap back.
   */
  const params = useSearchParams();
  const [filterCycleId, setFilterFlockId] = useState<string>(
    () => params.get('cycle') ?? '',
  );
  const [filterCategory, setFilterCategory] = useState<ExpenseCategory | ''>('');
  const [addOpen, setAddOpen] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseDto | null>(null);

  const flocks = useQuery({
    queryKey: flocksKey(farmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    // A cold store has none, and neither the filter nor the add form
    // asks for one — so don't spend a request fetching an empty list.
    enabled: hasCycles,
  });

  /**
   * The filter the screen actually uses: the grower's choice,
   * but only once it is known to belong to this farm.
   *
   * Scoped at the point of use rather than corrected in state,
   * so there is no render where the query has already gone out
   * with a cycle from another farm attached to it.
   */
  /**
   * DISABLED IS NOT LOADING. A cold store has no cycles, so the
   * query above never runs and `data` stays undefined forever.
   * Undefined means "not loaded yet" to the scoper, which lets
   * any id in the URL straight through on exactly the vertical
   * that can never own one. An explicit empty list is the
   * truthful answer there: this farm has no cycles.
   */
  const scopedCycle = scopedCycleId(
    filterCycleId,
    hasCycles ? flocks.data?.flocks : [],
  );

  const expenses = useQuery({
    queryKey: farmScopedKey('expenses', farmId, {
      flockId: scopedCycle,
      category: filterCategory,
    }),
    queryFn: () => endpoints.listExpenses({
      ...(scopedCycle ? { flock_id: scopedCycle } : {}),
      ...(filterCategory ? { category: filterCategory } : {}),
      per_page: 50,
    }),
  });
  const expensesUnreadable = failedWithNothingToShow(expenses);

  const rows = expenses.data?.expenses ?? [];
  // `meta?`, not `meta`. The optional chain stops at `data`, so a
  // response or a restored cache entry that carries rows but no meta
  // threw here and took the whole screen to the error boundary. The
  // query cache is persisted now, which means one bad shape on disk
  // outlives the reload that would otherwise have cleared it.
  const totals = expenses.data?.meta?.pageTotals ?? [];

  // Vendors already recorded, offered back on the next entry so the
  // same supplier is spelled the same way twice. Drawn from the page's
  // own list, so a category filter narrows it — that is a feature when
  // you are adding another feed invoice, and harmless otherwise.
  const knownVendors = useMemo(
    () =>
      Array.from(
        new Set(
          (expenses.data?.expenses ?? [])
            .map((e) => e.vendor)
            .filter((v): v is string => !!v && v.trim() !== ''),
        ),
      ).sort(),
    [expenses.data],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Expenses"
        title="Money-out ledger"
        description="Log every cost: feed, drugs, fuel, wages, repairs. The reports and cost projection read from this ledger."
        actions={
          <Gate perm="expenses.record">
            <Button size="sm" className="h-10" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add expense
            </Button>
          </Gate>
        }
      />

      {totals.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
          <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-muted)]">
            Page total{totals.length > 1 ? 's' : ''}
          </p>
          {totals.map((t) => (
            <span
              key={t.currency}
              className="rounded-md bg-[var(--color-brand-accent)] px-2.5 py-1 text-[0.8125rem] font-bold text-[var(--color-brand-primary-deep)]"
            >
              {formatAmount(t.amount, t.currency)}
            </span>
          ))}
          <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">
            {rows.length} entr{rows.length === 1 ? 'y' : 'ies'} · voided rows excluded
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-3">
        {/* A cold store has no cycles to filter by — the category
            filter beside this one is the only one that applies. */}
        {hasCycles && (
        <select
          value={scopedCycle}
          onChange={(e) => setFilterFlockId(e.target.value)}
          className="h-9 rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.78125rem]"
        >
          <option value="">All {(cyclePlural ?? 'cycles').toLowerCase()}</option>
          {(flocks.data?.flocks ?? []).map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>
        )}
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value as ExpenseCategory | '')}
          className="h-9 rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.78125rem]"
        >
          <option value="">All categories</option>
          {offeredCategories.map((k) => (
            <option key={k} value={k}>{CATEGORY_LABELS[k]}</option>
          ))}
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
        {expenses.isLoading ? (
          <div className="flex items-center justify-center p-10 text-[0.8125rem] text-[var(--color-brand-muted)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading expenses…
          </div>
        ) : expensesUnreadable ? (
          <LoadFailed error={expenses.error} what="your costs" onRetry={() => void expenses.refetch()} />
        ) : rows.length === 0 ? (
          <div className="p-10 text-center">
            <Receipt className="mx-auto h-8 w-8 text-[var(--color-brand-muted)]" />
            <p className="mt-3 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
              No expenses logged yet
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
              Add costs like feed purchases, vaccines, drugs and fuel so the reports show the true margin.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--color-brand-border)]">
            {rows.map((r) => (
              <ExpenseRow
                key={r.id}
                expense={r}
                onVoid={() => setVoiding(r)}
              />
            ))}
          </ul>
        )}
      </div>

      {addOpen && (
        <AddExpenseDialog
          onClose={() => setAddOpen(false)}
          flocks={flocks.data?.flocks ?? []}
          knownVendors={knownVendors}
        />
      )}

      {voiding && (
        <VoidExpenseDialog
          expense={voiding}
          onClose={() => setVoiding(null)}
        />
      )}
    </div>
  );
}

function ExpenseRow({
  expense,
  onVoid,
}: {
  expense: ExpenseDto;
  onVoid: () => void;
}) {
  const voided = expense.voidedAt !== null;
  const { cycle, stockPurchaseLabel } = useVertical();
  const CATEGORY_LABELS = expenseCategoryLabels(stockPurchaseLabel);

  return (
    <li className="grid gap-2 px-4 py-3 sm:grid-cols-[auto_1fr_auto_auto] sm:items-center sm:gap-4 sm:px-5">
      <div>
        <span className={cn(
          'inline-block rounded-md px-2 py-0.5 text-[0.6875rem] font-bold uppercase tracking-wider',
          voided
            ? 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)] line-through'
            : 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]',
        )}>
          {CATEGORY_LABELS[expense.category]}
        </span>
      </div>
      <div className="min-w-0">
        <p className={cn(
          'text-[0.84375rem] font-bold text-[var(--color-brand-fg)]',
          voided && 'text-[var(--color-brand-muted)] line-through',
        )}>
          {expense.description ?? expense.vendor ?? '—'}
        </p>
        <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
          {/* A row with no cycle is a farm-wide cost, not a row whose
              cycle we failed to load, and the fallback is named in the
              farm's own word: "Unknown flock" over a cold store's
              ledger reads like a bug in their books. */}
          {expense.flockId === null
            ? 'Farm-wide'
            : expense.flockName ?? `Unknown ${(cycle ?? 'cycle').toLowerCase()}`} · {expense.expenseDate}
          {expense.vendor && expense.description ? ` · ${expense.vendor}` : ''}
          {expense.createdByName ? ` · by ${expense.createdByName}` : ''}
          {voided ? ` · voided (${expense.voidReason ?? 'no reason given'})` : ''}
        </p>
      </div>
      <div className="text-right">
        <p className={cn(
          'text-[0.875rem] font-bold text-[var(--color-brand-fg)]',
          voided && 'text-[var(--color-brand-muted)] line-through',
        )}>
          {formatAmount(expense.amount, expense.currency)}
        </p>
      </div>
      <Gate perm="expenses.record">
        {!voided && (
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-rose-700 hover:bg-rose-50"
            onClick={onVoid}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Void
          </Button>
        )}
      </Gate>
    </li>
  );
}

function AddExpenseDialog({
  onClose,
  flocks,
  knownVendors,
}: {
  onClose: () => void;
  flocks: FlockDto[];
  /** Vendors already used on this farm, for the suggestion list. */
  knownVendors: string[];
}) {
  const { hasCycles, cycle, stockPurchaseLabel, hasFeed, hasVaccination } =
    useVertical();
  const offeredCategories = expenseCategoryKeysFor({ hasFeed, hasVaccination });
  const CATEGORY_LABELS = expenseCategoryLabels(stockPurchaseLabel);
  const qc = useQueryClient();
  const [flockId, setFlockId] = useState<string>(hasCycles ? flocks[0]?.id ?? '' : '');
  /**
   * Defaults to the first category this farm is actually offered.
   *
   * It used to default to 'feed' outright. Once feed stopped being
   * offered to a greenhouse, a <select> whose value matches no
   * option displays the first one instead while the state still
   * says 'feed', so a grower filing the cost of netting would have
   * seen "Seedlings / planting" selected and filed it under Feed.
   * A picker must never disagree with the value it will submit.
   */
  const [category, setCategory] = useState<ExpenseCategory>(
    () => expenseCategoryKeysFor({ hasFeed, hasVaccination })[0] ?? 'other',
  );
  const [amount, setAmount] = useState<string>('');
  const [currency, setCurrency] = useState<string>(DEFAULT_CURRENCY);
  const [date, setDate] = useState<string>(() => todayOnFarm());
  const [vendor, setVendor] = useState<string>('');
  const [description, setDescription] = useState<string>('');

  const amountNum = Number(amount);
  // A farm with no cycles has nothing to pick, so requiring a flock here
  // left the Save button permanently disabled on a cold store.
  const canSubmit =
    (!hasCycles || flockId !== '') && amountNum > 0 && date !== '' && currency.length === 3;

  const create = useMutation({
    mutationFn: () => endpoints.createExpense({
      // Sent only where there is a cycle to charge the cost to; the
      // server then attaches it to the current farm instead.
      ...(hasCycles && flockId !== '' ? { flock_id: flockId } : {}),
      category,
      amount: amountNum,
      currency: currency.toUpperCase(),
      expense_date: date,
      vendor: vendor.trim() || undefined,
      description: description.trim() || undefined,
    }),
    onSuccess: () => {
      toast.success('Expense logged.');
      qc.invalidateQueries({ queryKey: ['expenses'] });
      onClose();
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not save the expense.')),
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-t-2xl bg-[var(--color-brand-surface)] shadow-2xl sm:rounded-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--color-brand-border)] px-4 py-3 sm:px-5">
          <div>
            <p className="text-[0.65625rem] font-bold uppercase tracking-[0.16em] text-[var(--color-brand-primary-deep)]">
              New expense
            </p>
            <h2 className="mt-0.5 text-[1rem] font-bold tracking-tight text-[var(--color-brand-fg)]">
              Log a cost
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-3 p-4 sm:p-5">
          {/* Hidden outright on a vertical with no cycles rather than
              left empty: a cold store has no flocks, and an unfillable
              required field is the bug this replaces. The cost attaches
              to the farm instead. */}
          {hasCycles && (
          <Field label={`${cycle ?? 'Cycle'} (required)`}>
            <select
              value={flockId}
              onChange={(e) => setFlockId(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
            >
              <option value="">Select a {(cycle ?? 'cycle').toLowerCase()}…</option>
              {flocks.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </Field>
          )}

          <Field label="Category">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
            >
              {offeredCategories.map((k) => (
                <option key={k} value={k}>{CATEGORY_LABELS[k]}</option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label="Amount">
                <input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  min={0}
                  step="0.01"
                  className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
                />
              </Field>
            </div>
            <Field label="Currency">
              {/* Was a free-text 3-character box. "ngn", "NGN " and
                  "NG" all pass a size:3 check, and the totals above
                  then split one currency across several rows and look
                  like broken arithmetic. */}
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} · {c.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Date">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
            />
          </Field>

          <Field label="Vendor (optional)">
            {/* Still free text — a farm's vendors cannot be
                enumerated — but the spelling used last time is one
                keystroke away, which is what keeps spend groupable by
                vendor. */}
            <input
              type="text"
              value={vendor}
              onChange={(e) => setVendor(e.target.value.slice(0, 120))}
              placeholder="e.g. Olam, Hipro Vet"
              list="known-vendors"
              className="h-10 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 text-[0.8125rem]"
            />
            {knownVendors.length > 0 && (
              <datalist id="known-vendors">
                {knownVendors.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            )}
          </Field>

          <Field label="Description (optional)">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
              placeholder="e.g. 10 bags of starter mash"
              rows={2}
              className="w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2 py-1.5 text-[0.8125rem]"
            />
          </Field>
        </div>

        <footer className="flex flex-col gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)]/50 p-4 sm:flex-row-reverse sm:items-center sm:justify-start sm:p-5">
          <Button
            size="sm"
            onClick={() => create.mutate()}
            disabled={!canSubmit || create.isPending}
          >
            {create.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save expense
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </footer>
      </div>
    </div>
  );
}

function VoidExpenseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseDto;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState<string>('');

  const canSubmit = reason.trim().length >= 3 && reason.length <= 500;

  const voidIt = useMutation({
    mutationFn: () => endpoints.voidExpense(expense.id, reason.trim()),
    onSuccess: () => {
      toast.success('Expense voided. It stays in the ledger for audit but no longer counts.');
      qc.invalidateQueries({ queryKey: ['expenses'] });
      onClose();
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not void the expense.')),
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-t-2xl bg-[var(--color-brand-surface)] shadow-2xl sm:rounded-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--color-brand-border)] px-4 py-3 sm:px-5">
          <div>
            <p className="text-[0.65625rem] font-bold uppercase tracking-[0.16em] text-rose-700">
              Void expense
            </p>
            <h2 className="mt-0.5 text-[1rem] font-bold tracking-tight text-[var(--color-brand-fg)]">
              Remove this expense from totals?
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-3 p-4 sm:p-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
            <p className="text-[0.78125rem] font-bold text-amber-900">The row stays in the ledger</p>
            <p className="mt-1 text-[0.75rem] leading-relaxed text-amber-900">
              Voiding is not a delete. The entry stays with your reason so a bank or co-op can trust the audit trail. It just stops counting in totals and cost projection.
            </p>
          </div>

          <div>
            <label className="block text-[0.65625rem] font-bold uppercase tracking-[0.14em] text-[var(--color-brand-muted)]">
              Reason (required)
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 500))}
              rows={3}
              placeholder="e.g. Duplicate entry: the same feed purchase was logged twice."
              className="mt-1 w-full rounded-md border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 py-2 text-[0.8125rem]"
            />
            <p className={cn('mt-1 text-[0.6875rem]', canSubmit ? 'text-[var(--color-brand-muted)]' : 'text-amber-800')}>
              At least 3 characters. {reason.length}/500
            </p>
          </div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)]/50 p-4 sm:flex-row-reverse sm:items-center sm:justify-start sm:p-5">
          <Button
            size="sm"
            onClick={() => voidIt.mutate()}
            disabled={!canSubmit || voidIt.isPending}
            className="bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-600/30"
          >
            {voidIt.isPending
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
              : <Trash2 className="h-3.5 w-3.5" />}
            Void expense
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </footer>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-[0.65625rem] font-bold uppercase tracking-[0.14em] text-[var(--color-brand-muted)]">
        {label}
      </label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function formatAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}
