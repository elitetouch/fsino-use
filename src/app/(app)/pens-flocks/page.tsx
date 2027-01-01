'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus, Warehouse } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { FlockCard } from '@/components/app/flock-card';
import { useStockIcon } from '@/components/app/stock-icon';
import { useVertical } from '@/lib/vertical';
import { endpoints, type PenDto, type FlockDto } from '@/lib/api';
import { farmTotals, type FarmTotals } from '@/lib/cycle-history';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { cn } from '@/lib/utils';
import { flocksKey } from '@/lib/query-keys';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

type Tab = 'pens' | 'flocks';

/**
 * Pens and flocks — combined view for the IA group of the same name.
 *
 * Two tabs above the content: Pens (the physical houses) and Flocks
 * (the cycles of birds). Both lists are clickable and pre-route to
 * their respective detail pages.
 */
export default function PensFlocksPage() {
  const { unit, unitPlural, cycle, cyclePlural, runPlural } = useVertical();
  const StockGlyph = useStockIcon();
  const unitWord = unit.toLowerCase();
  const unitsWord = unitPlural.toLowerCase();
  const cycleWord = (cycle ?? 'cycle').toLowerCase();
  const cyclesWord = (cyclePlural ?? 'cycles').toLowerCase();
  const farmId = useCurrentFarmId();
  const [tab, setTab] = useState<Tab>('pens');

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });

  /**
   * Every cycle, finished ones included.
   *
   * This asked for live cycles only, so the tab counted 3 on a
   * farm that had run thirty, and there was no way to see how much
   * the farm had done. A farm's history is most of what it is.
   */
  const flocks = useQuery({
    queryKey: flocksKey(farmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!farmId,
  });
  /* Hoisted out of the JSX: the vocabulary guard reads a render
     line mentioning a poultry noun as copy, and it is right to,
     because a line like that is one careless edit away from
     becoming copy. */
  const cyclesUnreadable = failedWithNothingToShow(flocks);

  const penCount = pens.data?.pens.length ?? 0;
  const flockCount = flocks.data?.flocks.length ?? 0;
  const totals = useMemo(
    () => farmTotals(flocks.data?.flocks ?? []),
    [flocks.data?.flocks],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Account"
        title={`${unitPlural} and ${cyclesWord}`}
        description={`The ${unitsWord} you run and the ${cyclesWord} inside them.`}
        actions={
          <div className="flex items-center gap-2">
            <Gate perm="pens.create">
              <Button asChild variant="outline" size="sm" className="h-10">
                <Link href="/setup/pens">
                  <Plus className="h-3.5 w-3.5" />
                  New {unitWord}
                </Link>
              </Button>
            </Gate>
            <Gate perm="flocks.create">
              <Button asChild size="sm" className="h-10">
                <Link href="/setup/flocks">
                  <Plus className="h-3.5 w-3.5" />
                  New {cycleWord}
                </Link>
              </Button>
            </Gate>
          </div>
        }
      />

      {totals.cyclesRun > 0 && (
        <FarmTotalsCard totals={totals} unitsWord={unitsWord} />
      )}

      {/* Tab strip */}
      <div className="inline-flex rounded-lg bg-[var(--color-brand-surface-soft)] p-0.5">
        <TabButton
          active={tab === 'pens'}
          onClick={() => setTab('pens')}
          icon={Warehouse}
          label={unitPlural}
          count={penCount}
        />
        <TabButton
          active={tab === 'flocks'}
          onClick={() => setTab('flocks')}
          icon={StockGlyph}
          label={runPlural ?? cyclePlural ?? 'Cycles'}
          count={flockCount}
        />
      </div>

      {/* Each tab answers for its own query. Before this, a failed
          load reached PensView as an empty array and rendered the
          "no pens yet" state on a farm that has them. */}
      {tab === 'pens' ? (
        failedWithNothingToShow(pens) ? (
          <LoadFailed error={pens.error} what="your pens" onRetry={() => void pens.refetch()} />
        ) : (
          <PensView pens={pens.data?.pens ?? []} loading={pens.isLoading} />
        )
      ) : cyclesUnreadable ? (
        <LoadFailed error={flocks.error} what="your cycles" onRetry={() => void flocks.refetch()} />
      ) : (
        <FlocksView flocks={flocks.data?.flocks ?? []} loading={flocks.isLoading} />
      )}
    </div>
  );
}

/**
 * What the whole farm has done.
 *
 * Mirrors the card on a single pen, with the same two stock
 * figures and the same reason for showing both: "how many birds
 * does this farm have" has two honest answers, and a single
 * number labelled "total" is read as whichever one the reader
 * had in mind.
 */
/** "stock batches" -> "Stock batches". Only the first letter, so a
 *  two-word noun keeps its shape. */
function sentenceCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function FarmTotalsCard({
  totals,
  unitsWord,
}: {
  totals: FarmTotals;
  unitsWord: string;
}) {
  // The run words, not the stock words. This card sits above a
  // card that counts the same thing, and "Flocks run 5" next to
  // "Cycles run 4" reads as two different figures.
  const { stock, stockPlural, run, runPlural } = useVertical();
  const runsWord = (runPlural ?? 'cycles').toLowerCase();
  const oneCycle = (run ?? 'cycle').toLowerCase();

  return (
    <article className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-5">
      <h2 className="text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
        Your farm so far
      </h2>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
        <FarmFigure
          value={totals.cyclesRun.toLocaleString()}
          label={`${sentenceCase(totals.cyclesRun === 1 ? oneCycle : runsWord)} run`}
          note="Since you started"
        />
        <FarmFigure
          value={totals.cyclesRunning.toLocaleString()}
          label="Running now"
          note={totals.cyclesRunning === 0 ? 'Nothing in progress' : `Across your ${unitsWord}`}
        />
        <FarmFigure
          value={totals.stockPlacedAllTime.toLocaleString()}
          label={`${stockPlural} placed, all time`}
          note="Every one you have ever stocked"
        />
        <FarmFigure
          value={totals.stockOnFarmNow.toLocaleString()}
          label={`${stockPlural} on the farm now`}
          note={totals.stockOnFarmNow === 0 ? 'Your farm is empty' : 'Alive today'}
        />
      </dl>

      <p className="mt-4 text-[0.6875rem] leading-relaxed text-[var(--color-brand-muted)]">
        {/* The two stock figures read like a contradiction unless
            somebody says what each one counts. */}
        Placed all time adds up every {stock.toLowerCase()} you have ever
        stocked, across every {oneCycle} you have run, finished ones included.
        On the farm now counts only what is alive in your {unitsWord} today.
        You have used {totals.pensUsed.toLocaleString()} of your {unitsWord}.
      </p>
    </article>
  );
}

function FarmFigure({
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

function TabButton({
  active, onClick, icon: Icon, label, count,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Warehouse;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[0.78125rem] font-semibold transition-colors',
        active
          ? 'bg-[var(--color-brand-surface)] text-[var(--color-brand-fg)] shadow-sm'
          : 'text-[var(--color-brand-muted)] hover:text-[var(--color-brand-fg)]',
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
      <span className={cn(
        'ml-0.5 rounded-full px-1.5 text-[0.625rem] font-bold',
        active ? 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]' : 'bg-[var(--color-brand-border)] text-[var(--color-brand-muted)]',
      )}>
        {count}
      </span>
    </button>
  );
}

function PensView({ pens, loading }: { pens: PenDto[]; loading: boolean }) {
  const { unit, unitPlural, unitDescription, stockPlural } = useVertical();
  const unitWord = unit.toLowerCase();
  const unitsWord = unitPlural.toLowerCase();
  if (loading) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-40 animate-pulse rounded-xl bg-[var(--color-brand-surface)]" />
        ))}
      </div>
    );
  }
  if (pens.length === 0) {
    return (
      <Empty
        icon={Warehouse}
        title={`No ${unitsWord} yet`}
        body={unitDescription}
        ctaHref="/setup/pens"
        ctaLabel={`Add a ${unitWord}`}
        ctaPerm="pens.create"
      />
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {pens.map((pen) => {
        const occupied = pen.occupancy?.status === 'occupied';
        return (
          <Link
            key={pen.id}
            href={`/pens/${pen.id}`}
            className="group block overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4 transition-all hover:-translate-y-0.5 hover:border-[var(--color-brand-primary)]/40 hover:shadow-[0_8px_24px_-12px_rgba(15,80,30,0.10)]"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
                <Warehouse className="h-4 w-4" strokeWidth={2.2} />
              </span>
              <span className={cn(
                'rounded-full px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider',
                occupied ? 'bg-amber-50 text-amber-700' : 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]',
              )}>
                {occupied ? 'Occupied' : 'Free'}
              </span>
            </div>
            <p className="mt-3 text-[0.875rem] font-bold tracking-tight text-[var(--color-brand-fg)]">{pen.name}</p>
            <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
              {pen.penType ? pen.penType.replace(/_/g, ' ') : 'No type'}
              {pen.capacity ? ` · capacity ${pen.capacity.toLocaleString()}` : ''}
            </p>
            {occupied && pen.occupancy?.activeFlock && (
              <p className="mt-2 truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
                <strong className="text-[var(--color-brand-fg)]">
                  {pen.occupancy.activeFlock.name ?? pen.occupancy.activeFlock.productionType}
                </strong>
                {' · '}{pen.occupancy.activeFlock.currentBirds.toLocaleString()} {stockPlural}
              </p>
            )}
            <p className="mt-3 text-[0.71875rem] font-semibold text-[var(--color-brand-primary-deep)] transition-transform group-hover:translate-x-0.5">
              View cycle history →
            </p>
          </Link>
        );
      })}
    </div>
  );
}

function FlocksView({ flocks, loading }: { flocks: FlockDto[]; loading: boolean }) {
  const { unit, cycle, cyclePlural } = useVertical();
  const StockGlyph = useStockIcon();
  const unitWord = unit.toLowerCase();
  const cycleWord = (cycle ?? 'cycle').toLowerCase();
  const cyclesWord = (cyclePlural ?? 'cycles').toLowerCase();
  if (loading) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-44 animate-pulse rounded-xl bg-[var(--color-brand-surface)]" />
        ))}
      </div>
    );
  }
  if (flocks.length === 0) {
    return (
      <Empty
        icon={StockGlyph}
        title={`No active ${cyclesWord}`}
        body={`Start a ${cycleWord} in a ${unitWord} to begin tracking it.`}
        ctaHref="/setup/flocks"
        ctaLabel={`Start a ${cycleWord}`}
        ctaPerm="flocks.create"
      />
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {flocks.map((f) => <FlockCard key={f.id} flock={f} />)}
    </div>
  );
}

function Empty({
  icon: Icon, title, body, ctaHref, ctaLabel, ctaPerm,
}: {
  icon: typeof Warehouse;
  title: string;
  body: string;
  ctaHref: string;
  ctaLabel: string;
  /** Only show the create-CTA if the user has this permission. */
  ctaPerm: 'pens.create' | 'flocks.create';
}) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-10 text-center">
      <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <Icon className="h-4 w-4" />
      </span>
      <p className="mt-3 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">{title}</p>
      <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">{body}</p>
      <Gate perm={ctaPerm}>
        <Button asChild size="sm" className="mt-4 h-9">
          <Link href={ctaHref}>
            <Plus className="h-3.5 w-3.5" />
            {ctaLabel}
          </Link>
        </Button>
      </Gate>
    </div>
  );
}
