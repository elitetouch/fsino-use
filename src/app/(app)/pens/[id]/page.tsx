'use client';

import { use, useMemo } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Warehouse, ChevronRight, Plus, Check, Lock, History,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { endpoints, type FlockDto, type PenDto } from '@/lib/api';
import {
  formatCycleNumber, numberCyclesByPen, penTotals,
  type CycleNumber, type StockTotals,
} from '@/lib/cycle-history';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { productionLabelFor, useVertical } from '@/lib/vertical';
import { useStockIcon } from '@/components/app/stock-icon';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Pen detail — shows the pen's metadata + its full cycle history.
 *
 * Mirrors the mobile "Select pen → Select cycle" flow but on one
 * screen: header card (pen name, type, capacity, status), then the
 * cycles list with the active cycle first followed by completed ones,
 * ordered newest-to-oldest. Each row is a link to the cycle's results
 * page so the user can drill in.
 *
 * If a pen has no cycles yet, we show a "Place a flock here" prompt
 * that pre-routes to /setup/flocks (the inline pen creator already
 * means they won't be making a new pen just to place a flock).
 */
export default function PenDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const farmId = useCurrentFarmId();
  const { unit, unitPlural, cycle: cycleNoun } = useVertical();
  const unitsWord = unitPlural.toLowerCase();
  const cycleWord = (cycleNoun ?? 'cycle').toLowerCase();

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });

  // Full pen history (active + archived) ordered active-first by the
  // backend.
  const history = useQuery({
    queryKey: ['flocks', 'pen', id, 'history'],
    queryFn: () => endpoints.listFlocks({ pen_id: id, includeArchived: true }),
    enabled: !!farmId && !!id,
  });

  const pen: PenDto | undefined = pens.data?.pens.find((p) => p.id === id);
  // Memoised because four hooks below depend on it. Without this
  // the `?? []` builds a fresh array on every render and every one
  // of them recomputes.
  const cycles: FlockDto[] = useMemo(
    () => history.data?.flocks ?? [],
    [history.data?.flocks],
  );

  const active = useMemo(
    () => cycles.find((c) => c.isActive !== false && !c.archivedAt),
    [cycles],
  );
  const past = useMemo(
    () => cycles.filter((c) => c.archivedAt || c.isActive === false),
    [cycles],
  );

  // Same numbering the cycles list and the cycle page use. This
  // screen used to count backwards from the list length, so every
  // row shifted when a cycle was added or archived.
  const cycleNumbers = useMemo(() => numberCyclesByPen(cycles), [cycles]);
  const totals = useMemo(() => penTotals(cycles, id), [cycles, id]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={unitPlural}
        title={pen ? pen.name : unit}
        description={
          pen
            ? `${pen.penType ? pen.penType.replace(/_/g, ' ') : 'No type'}${pen.capacity ? ` · capacity ${pen.capacity.toLocaleString()}` : ''}`
            : 'Loading…'
        }
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/pens">
                <ArrowLeft className="h-3.5 w-3.5" />
                All {unitsWord}
              </Link>
            </Button>
            {!active && pen && (
              <Gate perm="flocks.create">
                <Button asChild size="sm" className="h-9">
                  <Link href="/setup/flocks">
                    <Plus className="h-3.5 w-3.5" />
                    New {cycleWord}
                  </Link>
                </Button>
              </Gate>
            )}
          </div>
        }
      />

      {/* Pen status card */}
      {pen && <PenStatusCard pen={pen} active={active} />}

      {totals.cyclesRun > 0 && (
        <PenHistoryCard totals={totals} />
      )}

      {/* Active cycle */}
      {active && (
        <section>
          <h2 className="mb-2 text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
            Active cycle
          </h2>
          <CycleRow cycle={active} cycleNumber={cycleNumbers.get(active.id)} />
        </section>
      )}

      {/* History */}
      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
          <History className="h-3.5 w-3.5" />
          Cycle history
          {past.length > 0 && (
            <span className="ml-1 rounded-full bg-[var(--color-brand-surface-soft)] px-1.5 text-[0.625rem] font-bold text-[var(--color-brand-muted)]">
              {past.length}
            </span>
          )}
        </h2>

        {history.isLoading ? (
          <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className={cn('h-14 animate-pulse bg-[var(--color-brand-surface-soft)]', i < 2 && 'border-b border-[var(--color-brand-border)]')} />
            ))}
          </div>
        ) : failedWithNothingToShow(history) ? (
          <LoadFailed
            error={history.error}
            what="this pen's past cycles"
            onRetry={() => void history.refetch()}
          />
        ) : past.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-8 text-center">
            <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">No completed cycles yet</p>
            <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
              Once a cycle here is archived it&rsquo;ll show up below, newest first.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
            {past.map((c, i) => (
              <CycleRow
                key={c.id}
                cycle={c}
                cycleNumber={cycleNumbers.get(c.id)}
                divider={i < past.length - 1}
                completed
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * What this pen has done over its life.
 *
 * Two stock figures, both labelled, never one called "total". A
 * farmer asking how many birds a house has holds two different
 * questions at once: everything it has ever raised, and what is
 * standing in it this morning. Printing one number under the word
 * "total" guarantees half of them read it as the other.
 */
function PenHistoryCard({ totals }: { totals: StockTotals }) {
  // `stock` is the vertical's own singular. Do not build one by
  // dropping an "s" from the plural: this app has already shipped
  // "fishs" to a live pond doing that, and "fish".replace(/s$/)
  // gives "fih".
  const { unit, stock, stockPlural } = useVertical();
  // The generic word ("pen", "pond"), never the unit's name.
  // Lowercasing a proper name gave "everything ever put in this
  // house a".
  const unitWord = unit.toLowerCase();
  const stockWord = stock.toLowerCase();

  return (
    <article className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-5">
      <h2 className="text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
        This {unit.toLowerCase()} so far
      </h2>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4">
        <Figure
          value={totals.cyclesRun.toLocaleString()}
          label={totals.cyclesRun === 1 ? 'Cycle run' : 'Cycles run'}
          note={
            totals.cyclesRunning > 0
              ? `${totals.cyclesRunning} running now`
              : 'None running now'
          }
        />
        <Figure
          value={totals.stockPlacedAllTime.toLocaleString()}
          label={`${stockPlural} placed, all time`}
          note={`Everything ever put in this ${unitWord}`}
        />
        <Figure
          value={totals.stockOnFarmNow.toLocaleString()}
          label={`${stockPlural} here now`}
          note={
            totals.stockOnFarmNow === 0
              ? `This ${unitWord} is empty`
              : `Alive in this ${unitWord} today`
          }
        />
      </dl>

      <p className="mt-4 text-[0.6875rem] leading-relaxed text-[var(--color-brand-muted)]">
        {/* Spelled out, because the two stock figures look like a
            contradiction to anyone who has not been told they
            answer different questions. */}
        Placed all time counts every {stockWord} you have ever put in this{' '}
        {unitWord}, across every cycle, finished ones included. Here now
        counts only what is alive in it today.
      </p>
    </article>
  );
}

function Figure({
  value,
  label,
  note,
}: {
  value: string;
  label: string;
  note: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted)]">
        {label}
      </dt>
      <dd className="mt-0.5 text-[1.375rem] font-bold leading-none tabular-nums text-[var(--color-brand-fg)]">
        {value}
      </dd>
      <p className="mt-1 text-[0.6875rem] leading-snug text-[var(--color-brand-muted)]">
        {note}
      </p>
    </div>
  );
}

function PenStatusCard({ active }: { pen: PenDto; active?: FlockDto }) {
  const { unit, stockPlural, cycle } = useVertical();
  const occupied = !!active;
  return (
    <article className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-5">
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Warehouse className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.625rem] font-bold uppercase tracking-wider',
            occupied
              ? 'bg-amber-50 text-amber-700'
              : 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]',
          )}
        >
          {occupied ? <Lock className="h-3 w-3" /> : <Check className="h-3 w-3" />}
          {occupied ? 'Occupied' : 'Free'}
        </span>
      </div>

      {active ? (
        <p className="mt-4 text-[0.8125rem] text-[var(--color-brand-muted)]">
          Currently housing{' '}
          <strong className="text-[var(--color-brand-fg)]">
            {active.breed} · {active.placedBirds.toLocaleString()} {stockPlural}
          </strong>
          {', '}day {active.ageDays ?? 0} of cycle.
        </p>
      ) : (
        <p className="mt-4 text-[0.8125rem] text-[var(--color-brand-muted)]">
          This {unit.toLowerCase()} is free. Start a {(cycle ?? 'cycle').toLowerCase()} to begin tracking it here.
        </p>
      )}
    </article>
  );
}

function CycleRow({
  cycle,
  cycleNumber,
  divider = false,
  completed = false,
}: {
  cycle: FlockDto;
  cycleNumber: CycleNumber | undefined;
  divider?: boolean;
  completed?: boolean;
}) {
  const { vertical, stockPlural, run: runNoun } = useVertical();
  const StockGlyph = useStockIcon();
  const productionLabel = productionLabelFor(vertical, cycle.productionType);
  const completedDate = cycle.archivedAt ?? cycle.validUntil;
  const birds = cycle.currentBirds ?? cycle.placedBirds;

  /**
   * Where a batch row goes.
   *
   * Everywhere else this is the cycle page, and for poultry it
   * still is. A pond goes to the Ponds dashboard with that batch
   * selected, because the cycle page is the poultry screen and
   * sending a fish farmer there was the whole complaint: they
   * landed on a page built for birds, reworded, instead of the one
   * built for water.
   *
   * The Ponds screen reads ?batch= and selects it, so the chips at
   * the top stay in step with the row that was clicked.
   */
  const href = vertical === 'aquaculture'
    ? `/ponds?batch=${cycle.id}`
    : `/cycles/${cycle.id}`;

  return (
    <Link
      href={href}
      className={cn(
        'group flex items-center gap-3 transition-colors',
        completed
          ? cn('px-4 py-3 hover:bg-[var(--color-brand-surface-soft)]', divider && 'border-b border-[var(--color-brand-border)]')
          : 'rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-4 py-3.5 hover:border-[var(--color-brand-primary)]/40 hover:shadow-[0_8px_24px_-12px_rgba(15,80,30,0.10)]',
      )}
    >
      <span className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
        completed
          ? 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]'
          : 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]',
      )}>
        <StockGlyph className="h-4 w-4" strokeWidth={2.2} />
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.84375rem] font-semibold text-[var(--color-brand-fg)]">
          {formatCycleNumber(runNoun ?? 'Cycle', cycleNumber)} · {cycle.breed}
        </p>
        <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
          {productionLabel ? `${productionLabel} · ` : ''}{birds.toLocaleString()} {stockPlural}
        </p>
      </div>

      <div className="hidden text-right sm:block">
        {completed ? (
          <>
            <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted-soft)]">
              Completed
            </p>
            <p className="text-[0.78125rem] text-[var(--color-brand-fg-soft)]">{fmtDate(completedDate)}</p>
          </>
        ) : (
          <>
            <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">
              Day {cycle.ageDays ?? 0}
            </p>
            <p className="text-[0.78125rem] text-[var(--color-brand-fg-soft)]">started {fmtDate(cycle.startDate)}</p>
          </>
        )}
      </div>

      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-brand-muted-soft)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-brand-primary-deep)]" />
    </Link>
  );
}

