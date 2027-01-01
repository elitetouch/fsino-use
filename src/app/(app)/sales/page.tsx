'use client';

import { capitaliseNoun, useVertical } from '@/lib/vertical';
import { useStockIcon } from '@/components/app/stock-icon';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle, Check, Coins, Loader2, Plus, Search, TrendingUp, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { Gate } from '@/lib/access';
import { apiErrorMessage, endpoints, type SaleRow } from '@/lib/api';
import { CURRENCIES, currencySymbol, DEFAULT_CURRENCY } from '@/lib/currencies';
import { fmtDate } from '@/lib/format';
import { formatAmount, totalsByCurrency } from '@/lib/money-totals';
import { cn } from '@/lib/utils';
import { flocksKey, salesKey } from '@/lib/query-keys';
import { scopedCycleId } from '@/lib/scoped-query-param';
import { useCurrentFarmId } from '@/lib/farm-context';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Sales — the money-IN ledger, counterpart to /expenses.
 *
 * Exists because a finance-only member (expenses.* but not
 * flocks.records.*) previously had no way to record revenue at all:
 * sales live inside daily records, and granting those permissions would
 * also let them rewrite feed, mortality and weight data sitting behind
 * a bank-facing report.
 *
 * The page leads with the UNPRICED queue rather than the full ledger,
 * because the job that actually brings finance here is "birds left the
 * pen and nobody recorded what they went for" — which shows up as a
 * ₦0 revenue line and a fake loss on the cycle P&L.
 */
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export default function SalesPage() {
  const { stock, stockPlural, unit } = useVertical();
  const StockGlyph = useStockIcon();
  // Scopes the flocks cache to this farm — without it, switching
  // farms reused the previous farm's cached list.
  const farmId = useCurrentFarmId();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [logOpen, setLogOpen] = useState(false);

  const list = useQuery({
    queryKey: salesKey(farmId, { perPage: 200 }),
    queryFn: () => endpoints.listSales({ per_page: 200 }),
  });
  const salesUnreadable = failedWithNothingToShow(list);

  const rows = useMemo(() => list.data?.sales ?? [], [list.data]);
  const unpriced = useMemo(() => rows.filter((r) => r.needsPricing), [rows]);
  const priced = useMemo(() => rows.filter((r) => !r.needsPricing), [rows]);

  const filteredPriced = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return priced;
    return priced.filter((r) =>
      (r.flockName ?? '').toLowerCase().includes(q)
      || (r.note ?? '').toLowerCase().includes(q)
      || (r.createdByName ?? '').toLowerCase().includes(q));
  }, [priced, search]);

  const totals = useMemo(() => ({
    revenue: totalsByCurrency(priced),
    birdsPriced: priced.reduce((s, r) => s + r.birds, 0),
    birdsUnpriced: unpriced.reduce((s, r) => s + r.birds, 0),
  }), [priced, unpriced]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Sales"
        title="Money-in ledger"
        description={`Every ${stock} sale on this farm. Sales logged without a price show at the top. Pricing them is what completes a cycle's profit figure.`}
        actions={
          <Gate perm="sales.record">
            <Button size="sm" className="h-10" onClick={() => setLogOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Log a sale
            </Button>
          </Gate>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile
          icon={Coins}
          label="Revenue recorded"
          /* One currency reads as before. Several are listed apart,
             because a cedi and a naira do not make a bigger naira. */
          value={
            totals.revenue.length === 0
              ? formatAmount(0, DEFAULT_CURRENCY)
              : totals.revenue.map((t) => formatAmount(t.amount, t.currency)).join('  ·  ')
          }
          tone="bg-emerald-50 text-emerald-800"
        />
        <StatTile icon={StockGlyph} label={`${cap(stockPlural)} priced`} value={num(totals.birdsPriced)} tone="bg-slate-50 text-slate-800" />
        <StatTile
          icon={AlertTriangle}
          label={`${cap(stockPlural)} awaiting a price`}
          value={num(totals.birdsUnpriced)}
          tone={totals.birdsUnpriced > 0 ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-800'}
        />
      </div>

      {/* Unpriced queue — the reason this page exists, so it leads. */}
      {list.isLoading ? (
        <div className="h-40 animate-pulse rounded-xl bg-[var(--color-brand-surface-soft)]" />
      ) : unpriced.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-amber-200 bg-[var(--color-brand-surface)]">
          <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="text-[0.8125rem] font-bold text-amber-900">
                {num(unpriced.length)} {unpriced.length === 1 ? 'sale needs' : 'sales need'} a price
              </p>
              <p className="mt-0.5 text-[0.75rem] leading-relaxed text-amber-900">
                These {stockPlural} left the {unit.toLowerCase()} but no sale amount was recorded, so they count as
                ₦0 revenue and make the cycle look like a loss. Add what they sold for to
                complete the profit figure.
              </p>
            </div>
          </div>
          <ul className="divide-y divide-[var(--color-brand-border)]">
            {unpriced.map((r) => (
              <UnpricedRow key={r.id} row={r} onPriced={() => qc.invalidateQueries({ queryKey: ['sales'] })} />
            ))}
          </ul>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
        <div className="border-b border-[var(--color-brand-border)] p-4">
          <label htmlFor="q" className="mb-1 block text-[0.75rem] font-semibold text-[var(--color-brand-fg)]">
            Search cycle / note / who logged it
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-brand-muted)]" />
            <input
              id="q"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="e.g. BR-5779L"
              className="h-10 w-full rounded-lg border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] pl-9 pr-3 text-[0.84375rem] outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
            />
          </div>
        </div>

        {list.isLoading ? (
          <div className="p-4"><div className="h-40 animate-pulse rounded-lg bg-[var(--color-brand-surface-soft)]" /></div>
        ) : salesUnreadable ? (
          <div className="p-4">
            <LoadFailed error={list.error} what="your sales" onRetry={() => void list.refetch()} />
          </div>
        ) : filteredPriced.length === 0 ? (
          <div className="p-10 text-center">
            <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
              <TrendingUp className="h-4 w-4" />
            </span>
            <p className="mt-3 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
              {priced.length === 0 ? 'No sales recorded yet' : 'No sales match that search'}
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
              {priced.length === 0
                ? `Log a sale when ${stockPlural} leave the farm. Revenue here feeds straight into each cycle’s profit figure.`
                : 'Try a different cycle name or note.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--color-brand-border)]">
            {filteredPriced.map((r) => <PricedRow key={r.id} row={r} />)}
          </ul>
        )}
      </div>

      <LogSaleDialog open={logOpen} onClose={() => setLogOpen(false)} />
    </div>
  );
}

/* ─────────────────────────── helpers ─────────────────────────── */

function num(n: number): string {
  return n.toLocaleString();
}
function StatTile({ icon: Icon, label, value, tone }: {
  icon: React.ElementType; label: string; value: string; tone: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <span className={cn('inline-flex h-10 w-10 items-center justify-center rounded-lg', tone)}>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted)]">{label}</p>
        <p className="truncate text-lg font-bold text-[var(--color-brand-fg)]">{value}</p>
      </div>
    </div>
  );
}

/** A sale with birds but no money — priced inline, no dialog. */
function UnpricedRow({ row, onPriced }: { row: SaleRow; onPriced: () => void }) {
  const { stock, stockPlural } = useVertical();
  const [amount, setAmount] = useState('');
  /**
   * WHICH NUMBER THE FARMER IS TYPING.
   *
   * A farmer selling birds knows the price of a bird. Asking only for
   * a total makes them do the multiplication on the spot, and a
   * mistake there is revenue that is wrong for the rest of the cycle
   * with nothing to show it. So they say which one they mean and the
   * app does the arithmetic, in front of them.
   *
   * Total stays the default because that is what the field used to
   * be, and a farmer who already types totals should not have to
   * change anything.
   */
  const [basis, setBasis] = useState<'total' | 'each'>('total');
  const typed = parseFloat(amount || '') || 0;
  const value = basis === 'each'
    ? Math.round(typed * row.birds * 100) / 100
    : typed;
  const perBird = row.birds > 0 && value > 0 ? value / row.birds : null;

  const price = useMutation({
    mutationFn: () => endpoints.priceSale(row.flockId, row.id, value),
    onSuccess: () => {
      toast.success(`${formatAmount(value, row.currency)} recorded for ${num(row.birds)} ${stockPlural}.`);
      onPriced();
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
          {num(row.birds)} {row.birds === 1 ? stock : stockPlural}
          <span className="ml-2 font-normal text-[var(--color-brand-muted)]">
            {row.flockName ?? 'Unknown cycle'}
          </span>
        </p>
        <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
          {row.recordDate ? fmtDate(row.recordDate) : '—'}
          {row.createdByName ? ` · logged by ${row.createdByName}` : ''}
          {row.source === 'bird_count' ? ' · from daily record' : ''}
          {perBird !== null
            ? basis === 'each'
              ? ` · ${num(row.birds)} × ${formatAmount(typed, row.currency)} = ${formatAmount(value, row.currency)}`
              : ` · ≈ ${formatAmount(perBird, row.currency)} per ${stock}`
            : ''}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="flex h-10 items-center gap-1.5 rounded-lg border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 focus-within:border-[var(--color-brand-primary)] focus-within:ring-2 focus-within:ring-[var(--color-brand-primary)]/20">
          {/* The ROW's currency, not a fixed naira sign. This box
              prices a sale that already exists and already has one. */}
          <span className="text-[0.8125rem] font-semibold text-[var(--color-brand-muted)]">
            {currencySymbol(row.currency ?? DEFAULT_CURRENCY)}
          </span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
            inputMode="decimal"
            placeholder={basis === 'each' ? `Price per ${stock}` : 'Sale amount'}
            aria-label={basis === 'each'
              ? `Price per ${stock}, for ${row.birds} ${stockPlural}`
              : `Total sale amount for ${row.birds} ${stockPlural}`}
            className="w-32 bg-transparent text-[0.84375rem] font-bold tabular-nums outline-none placeholder:font-normal placeholder:text-[var(--color-brand-muted-soft)]"
          />
        </div>
        <div className="flex h-10 shrink-0 overflow-hidden rounded-lg border border-[var(--color-brand-input-border)]">
          {(['total', 'each'] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBasis(b)}
              aria-pressed={basis === b}
              className={cn(
                'px-2.5 text-[0.6875rem] font-bold uppercase tracking-wider transition-colors',
                basis === b
                  ? 'bg-[var(--color-brand-primary)] text-[var(--color-brand-on-primary)]'
                  : 'bg-[var(--color-brand-surface)] text-[var(--color-brand-muted)]',
              )}
            >
              {b === 'total' ? 'Total' : 'Each'}
            </button>
          ))}
        </div>
        <Gate perm="sales.record">
          <Button size="sm" className="h-10" disabled={value <= 0 || price.isPending} onClick={() => price.mutate()}>
            {price.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            Save
          </Button>
        </Gate>
      </div>
    </li>
  );
}

function PricedRow({ row }: { row: SaleRow }) {
  const { stock, stockPlural } = useVertical();
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
          {num(row.birds)} {row.birds === 1 ? stock : stockPlural}
          <span className="ml-2 font-normal text-[var(--color-brand-muted)]">
            {row.flockName ?? 'Unknown cycle'}
          </span>
        </p>
        <p className="mt-0.5 truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
          {row.recordDate ? fmtDate(row.recordDate) : '—'}
          {row.pricePerBird ? ` · ${formatAmount(row.pricePerBird, row.currency)} per ${stock}` : ''}
          {row.createdByName ? ` · ${row.createdByName}` : ''}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {row.source === 'bird_count' && (
          <span className="rounded-full bg-[var(--color-brand-bg)] px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted)]">
            daily record
          </span>
        )}
        <span className="text-[0.875rem] font-bold tabular-nums text-emerald-800">
          {formatAmount(row.amount ?? 0, row.currency)}
        </span>
      </div>
    </li>
  );
}

/** Log a brand-new sale against a cycle. */
function LogSaleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { stock, stockPlural } = useVertical();
  const qc = useQueryClient();
  const farmId = useCurrentFarmId();
  /**
   * Seeded from ?cycle= so a link from a bay or a pond opens
   * the form already pointed at that cycle. The parameter is
   * `cycle`, not `flock`: a greenhouse has no flock, and this
   * one is in the address bar where the grower reads it. Read once rather than
   * driven by the URL: the picker is the grower's to change, and
   * a value that snapped back every render would be a trap.
   */
  const params = useSearchParams();
  const [flockId, setFlockId] = useState(() => params.get('flock') ?? '');
  const [birds, setBirds] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(DEFAULT_CURRENCY);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');

  const flocks = useQuery({
    queryKey: flocksKey(farmId),
    queryFn: () => endpoints.listFlocks({}),
    enabled: open,
  });

  /**
   * The cycle this sale will actually be written against.
   *
   * MATTERS MORE HERE THAN ON A FILTER. A filter with a foreign
   * id shows the wrong list; this posts a sale against another
   * farm's cycle. The server refuses it, but the grower sees a
   * failure they cannot explain, and the one thing they were
   * doing was recording money they had already taken.
   *
   * Scoped at the point of use, and `valid` hangs off it, so
   * the button cannot submit an id this farm does not own.
   */
  const scopedCycle = scopedCycleId(flockId, flocks.data?.flocks);

  const birdsNum = parseInt(birds || '0', 10) || 0;
  const amountNum = parseFloat(amount || '') || 0;
  /**
   * The write waits for the list.
   *
   * A filter may pass an id through while the cycles load: the
   * worst case is one render of the wrong list. A write cannot.
   * Until the farm's cycles are known there is nothing to check
   * the id against, so submitting would post against a cycle
   * nobody has verified belongs here. The server refuses it, but
   * the grower sees a failure they cannot explain while trying
   * to record money they have already taken.
   */
  const valid =
    flocks.isSuccess && scopedCycle !== '' && birdsNum > 0 && amountNum > 0
    && currency.length === 3;

  const create = useMutation({
    mutationFn: () => endpoints.createSale(scopedCycle, {
      birds_delta: birdsNum,
      amount: amountNum,
      currency: currency.toUpperCase(),
      record_date: date,
      ...(note.trim() ? { note: note.trim() } : {}),
    }),
    onSuccess: () => {
      toast.success('Sale recorded.');
      // The flock's running bird count and every financial surface move
      // with this, so refresh them rather than leaving stale numbers on
      // screen behind the dialog.
      qc.invalidateQueries({ queryKey: ['sales'] });
      qc.invalidateQueries({ queryKey: ['flocks'] });
      qc.invalidateQueries({ queryKey: ['flock-finance'] });
      qc.invalidateQueries({ queryKey: ['flock-report'] });
      setBirds(''); setAmount(''); setNote('');
      onClose();
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div aria-hidden className="animate-fade-in absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-fade-up relative z-10 flex max-h-[92vh] w-full flex-col sheet-clip rounded-t-2xl bg-[var(--color-brand-surface)] shadow-[0_30px_80px_-30px_rgba(15,80,30,0.30)] sm:max-w-[520px] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--color-brand-border)] px-5 py-4">
          <div>
            <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">Log a sale</p>
            <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">
              Records the {stockPlural} leaving the cycle and the money they brought in.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 space-y-3 overflow-y-auto px-5 py-5">
          <Field label="Cycle" htmlFor="flock">
            <select
              id="flock"
              value={scopedCycle}
              onChange={(e) => setFlockId(e.target.value)}
              disabled={flocks.isLoading}
              className="h-10 w-full rounded-lg border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 text-[0.84375rem]"
            >
              <option value="">Pick a cycle</option>
              {(flocks.data?.flocks ?? []).map((f) => (
                <option key={f.id} value={f.id}>{f.name} · {f.currentBirds} {stockPlural}</option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label={`${capitaliseNoun(stockPlural)} sold`} htmlFor="birds">
              <TextInput
                id="birds"
                value={birds}
                onChange={(v) => setBirds(v.replace(/[^\d]/g, ''))}
                inputMode="numeric"
              />
            </Field>
            {/* The label no longer says (₦). It used to, while the
                submit hardcoded NGN, so a Ghanaian farm was told to
                type naira and had cedis filed as naira. */}
            <Field label="Total amount" htmlFor="amt">
              <TextInput
                id="amt"
                value={amount}
                onChange={(v) => setAmount(v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
                inputMode="decimal"
              />
            </Field>
          </div>

          <Field label="Currency" htmlFor="cur">
            {/* A picker, not a free-text box, for the reason the
                expenses dialog already gives: "ngn", "NGN " and "NG"
                all pass a size:3 check, and the totals then split one
                currency across several rows and look like broken
                arithmetic. */}
            <select
              id="cur"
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

          {birdsNum > 0 && amountNum > 0 && (
            <p className="text-[0.75rem] text-[var(--color-brand-muted)]">
              That&rsquo;s <strong>{formatAmount(amountNum / birdsNum, currency)}</strong> per {stock}.
            </p>
          )}

          <Field label="Sale date" htmlFor="date">
            <TextInput id="date" type="date" value={date} onChange={setDate} />
          </Field>

          <Field label="Note (optional)" htmlFor="note">
            <TextInput
              id="note"
              value={note}
              onChange={setNote}
              placeholder="e.g. Sold to Ikeja market trader"
              maxLength={200}
            />
          </Field>
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-5 py-4">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Record sale
          </Button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, htmlFor, children }: {
  label: string; htmlFor: string; children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-[0.75rem] font-semibold text-[var(--color-brand-fg)]">
        {label}
      </label>
      {children}
    </div>
  );
}

function TextInput({
  id, value, onChange, inputMode, type, placeholder, maxLength,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  inputMode?: 'numeric' | 'decimal' | 'text';
  type?: string;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <input
      id={id}
      type={type}
      value={value}
      inputMode={inputMode}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-lg border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 text-[0.84375rem] outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
    />
  );
}
