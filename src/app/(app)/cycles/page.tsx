'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bird, Search, Plus, ChevronRight, Filter } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/app/page-header';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';
import { endpoints, type FlockDto, type PenDto } from '@/lib/api';
import { formatCycleNumber, numberCyclesByPen, type CycleNumber } from '@/lib/cycle-history';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { cn } from '@/lib/utils';
import { fmtDate } from '@/lib/format';
import { flocksKey } from '@/lib/query-keys';
import { productionLabelFor, useVertical } from '@/lib/vertical';

/**
 * Select cycle — the web equivalent of the mobile "Select pen → Select
 * cycle" pair. We collapse it into one screen with a pen filter so the
 * desktop user can scan everything at once.
 */
export default function CyclesPage() {
  const farmId = useCurrentFarmId();
  const { unitPlural, cycle: cycleNoun } = useVertical();

  const unitsWord = unitPlural.toLowerCase();
  const cycleWord = (cycleNoun ?? 'cycle').toLowerCase();
  const [q, setQ] = useState('');
  const [penId, setPenId] = useState<string>('all');
  // Defaults to 'all' so a farm whose only cycle is finished doesn't
  // land on "No cycles yet" and conclude its data is gone.
  const [status, setStatus] = useState<'all' | 'active' | 'completed'>('all');

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });

  // Includes completed cycles. This page is how a farmer reaches a
  // finished cycle's results and report — with an active-only list,
  // a farm between cycles saw "No cycles yet" and had no route to its
  // own history at all.
  const flocks = useQuery({
    queryKey: flocksKey(farmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!farmId,
  });
  /* Hoisted out of the JSX: the vocabulary guard reads a
     render line mentioning a poultry noun as copy, and it is
     right to, because a line like that is one careless edit
     away from becoming copy. */
  const cyclesUnreadable = failedWithNothingToShow(flocks);

  /*
   * Memoised because `?? []` builds a NEW array every render while the
   * query has no data, and that reference is a dependency of the memo
   * below, so the memo never memoised.
   */
  const all = useMemo(() => flocks.data?.flocks ?? [], [flocks.data?.flocks]);

  /**
   * Numbered from the WHOLE list, before any filtering.
   *
   * The row used to be numbered by its position in the filtered
   * list, so the same cycle read "Cycle 2" under All pens and
   * "Cycle 1" once its pen was picked, and changed again under
   * Running. The number moved while the farmer clicked. It is a
   * name, so it is worked out once from everything the farm has
   * ever run and does not care what is on screen.
   */
  const cycleNumbers = useMemo(() => numberCyclesByPen(all), [all]);

  const activeCount = all.filter((c) => c.archivedAt == null).length;
  const completedCount = all.length - activeCount;

  const cycles: FlockDto[] = all
    .filter((c) => (penId === 'all' ? true : c.penId === penId))
    .filter((c) => (q ? c.breed.toLowerCase().includes(q.toLowerCase()) : true))
    .filter((c) => {
      if (status === 'active') return c.archivedAt == null;
      if (status === 'completed') return c.archivedAt != null;
      return true;
    })
    // Running cycles first — those are the ones needing daily action —
    // then newest-started within each group.
    .sort((a, b) => {
      const aArchived = a.archivedAt != null ? 1 : 0;
      const bArchived = b.archivedAt != null ? 1 : 0;
      if (aArchived !== bArchived) return aArchived - bArchived;
      return (b.startDate ?? '').localeCompare(a.startDate ?? '');
    });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Cycles"
        title="Select a cycle"
        description="Open a cycle to see its results, climate and finances."
        actions={
          <Gate perm="flocks.create">
            <Button asChild size="sm">
              <Link href="/setup/flocks">
                <Plus className="h-3.5 w-3.5" />
                New {cycleWord}
              </Link>
            </Button>
          </Gate>
        }
      />

      {/* Filters bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-brand-muted)]" />
          <Input
            placeholder="Search by breed…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-10 pl-9 text-[0.8125rem]"
          />
        </div>
        <div className="relative sm:w-[220px]">
          <Filter className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-brand-muted)]" />
          <select
            value={penId}
            onChange={(e) => setPenId(e.target.value)}
            className="block h-10 w-full appearance-none rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] pl-9 pr-3 text-[0.8125rem]"
          >
            <option value="all">All {unitsWord}</option>
            {(pens.data?.pens ?? []).map((p: PenDto) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className="relative sm:w-[200px]">
          <Filter className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-brand-muted)]" />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as 'all' | 'active' | 'completed')}
            aria-label="Filter by cycle status"
            className="block h-10 w-full appearance-none rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] pl-9 pr-3 text-[0.8125rem]"
          >
            <option value="all">All cycles ({all.length})</option>
            <option value="active">Running ({activeCount})</option>
            <option value="completed">Completed ({completedCount})</option>
          </select>
        </div>
      </div>

      {/* List */}
      {flocks.isLoading ? (
        <SkeletonList />
      ) : cyclesUnreadable ? (
        /* A failed load used to fall through to the empty
           state, so a server error read as a farm with
           nothing in it. */
        <LoadFailed error={flocks.error} what={cycleNoun ? `your ${cycleNoun.toLowerCase()} list` : undefined} onRetry={() => void flocks.refetch()} />
      ) : cycles.length === 0 ? (
        <Empty filtered={all.length > 0} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
          {cycles.map((c, i) => (
            <CycleRow
              key={c.id}
              cycle={c}
              cycleNumber={cycleNumbers.get(c.id)}
              pens={pens.data?.pens ?? []}
              divider={i < cycles.length - 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CycleRow({
  cycle,
  cycleNumber,
  pens,
  divider,
}: {
  cycle: FlockDto;
  cycleNumber: CycleNumber | undefined;
  pens: PenDto[];
  divider: boolean;
}) {
  const { vertical, stockPlural, run: runNoun } = useVertical();
  const stockPluralWord = stockPlural.toLowerCase();
  const productionLabel = productionLabelFor(vertical, cycle.productionType);
  const pen = pens.find((p) => p.id === cycle.penId);
  const isArchived = cycle.archivedAt != null;
  const days = cycle.ageDays ?? 0;

  // A finished cycle is described by how it ended, not by how old it
  // got. The age label reads as if the cycle were still running.
  const status = isArchived
    ? fmtDate(cycle.archivedAt)
    : days <= 0
      ? 'Just placed'
      : days < 42
        ? `${days} days old`
        : `Cycle complete · ${days}d`;

  return (
    <Link
      href={`/cycles/${cycle.id}`}
      className={cn(
        'group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--color-brand-surface-soft)]',
        divider && 'border-b border-[var(--color-brand-border)]',
      )}
    >
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <Bird className="h-4 w-4" strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.84375rem] font-semibold text-[var(--color-brand-fg)]">
          {formatCycleNumber(runNoun ?? 'Cycle', cycleNumber)} · {cycle.breed}
        </p>
        <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
          {/* Birds still in the pen, not birds placed. Scanning this
              list to see how a cycle is doing is the whole point of
              it, and the placement figure never changes however many
              birds a farmer has lost. Placement stands in only when
              the current count is absent on the wire. */}
          {pen ? `${pen.name} · ` : ''}
          {productionLabel ? <>{productionLabel} ·{' '}</> : null}
          {(cycle.currentBirds ?? cycle.placedBirds).toLocaleString()} {stockPluralWord}
          {/* Age belongs next to the count. Together they are what a
              cycle IS at a glance — how many birds, and how far
              through. Omitted rather than shown as "0 days old" when
              the server has no start date, which would read as a
              flock placed this morning. */}
          {cycle.ageDays != null && ` · ${cycle.ageDays} days old`}
        </p>
      </div>
      <div className="hidden shrink-0 flex-col items-end gap-0.5 sm:flex">
        {isArchived && (
          <span className="text-[0.625rem] font-semibold uppercase tracking-wide text-[var(--color-brand-muted)]">
            Completed
          </span>
        )}
        <span className="text-[0.6875rem] font-semibold text-[var(--color-brand-muted)]">
          {status}
        </span>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-brand-muted-soft)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-brand-primary-deep)]" />
    </Link>
  );
}

function SkeletonList() {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className={cn('h-14 animate-pulse bg-[var(--color-brand-surface-soft)]', i < 3 && 'border-b border-[var(--color-brand-border)]')} />
      ))}
    </div>
  );
}

/**
 * `filtered` means the farm HAS cycles but the current search/pen/status
 * filters exclude them all. Saying "No cycles yet" there tells a farmer
 * their records are gone when they are one dropdown away.
 */
function Empty({ filtered = false }: { filtered?: boolean }) {
  const { cycle: cycleNoun } = useVertical();
  const cycleWord = (cycleNoun ?? 'cycle').toLowerCase();
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-10 text-center">
      <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <Bird className="h-4 w-4" />
      </span>
      <p className="mt-4 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
        {filtered ? 'No cycles match these filters' : 'No cycles yet'}
      </p>
      <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
        {filtered
          ? 'Try clearing the search, pen or status filter.'
          : 'Place a flock to start a new cycle.'}
      </p>
      {!filtered && (
        <Gate perm="flocks.create">
          <Button asChild size="sm" className="mt-4">
            <Link href="/setup/flocks">
              <Plus className="h-3.5 w-3.5" /> New {cycleWord}
            </Link>
          </Button>
        </Gate>
      )}
    </div>
  );
}

