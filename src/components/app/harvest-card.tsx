'use client';

import { useQuery } from '@tanstack/react-query';

import { endpoints, type HarvestLineDto, type HarvestReportDto } from '@/lib/api';

/**
 * What this cycle has picked, and where it is heading.
 *
 * WHY A LINE PER UNIT AND NOT ONE NUMBER. A count and a weight do
 * not add up. Pick 40 crates on Monday and 180kg on Tuesday and
 * you have not harvested 220 of anything: a Nigerian tomato crate
 * runs from roughly 25kg to 50kg, so any conversion would be
 * wrong by more than the thing it measures. The server totals the
 * same way, and this screen shows what it is given rather than
 * adding the lines up to look tidier.
 *
 * WHY THE REASONS ARE SHOWN. A forecast that is simply absent
 * reads as a broken screen, and a grower stops trusting the rest
 * of the page. "Needs one more finished cycle" is a fact about
 * their own farm that they can act on.
 */

/** The farmer's words for why there is no forecast yet. */
const NO_FORECAST: Readonly<Record<string, string>> = {
  unknown_unit: 'The picks use units that cannot be totalled together.',
  nothing_picked_yet: 'Nothing picked yet, so there is nothing to project from.',
  cycle_has_not_started: 'This cycle has no planting date yet.',
  not_enough_history:
    'Needs two finished cycles of this crop to project from. Close one more and this fills in.',
};

function cropName(crop: string | null): string {
  if (crop === null || crop.length === 0) return 'this crop';

  return crop.replace(/_/g, ' ');
}

function Line({ line, lead }: { line: HarvestLineDto; lead: boolean }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <span
        className={
          lead
            ? 'text-base font-semibold text-[var(--color-brand-fg)]'
            : 'text-sm text-[var(--color-brand-fg)]'
        }
      >
        {/* Built by the server, which owns the plurals. The app
            once shipped "fishs" by appending an s in the view. */}
        {line.describe}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-[var(--color-brand-muted)]">
        {line.records === 1 ? '1 pick' : `${line.records} picks`}
      </span>
    </li>
  );
}

export function HarvestCard({ flockId }: { flockId: string }) {
  const q = useQuery({
    queryKey: ['harvest-report', flockId],
    queryFn: () => endpoints.getHarvestReport(flockId),
    staleTime: 60_000,
  });

  if (q.isLoading) {
    return (
      <section className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
        <p className="text-sm text-[var(--color-brand-muted)]">Loading the harvest.</p>
      </section>
    );
  }

  if (q.isError) {
    // Loud, not blank. A silent empty card would read as "nothing
    // picked", which is a different and much worse claim.
    return (
      <section className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
        <h2 className="text-sm font-semibold text-[var(--color-brand-fg)]">Harvest</h2>
        <p className="mt-1 text-sm text-[var(--color-brand-muted)]">
          Could not load the harvest just now. This is not a record of zero picks.
        </p>
      </section>
    );
  }

  const data: HarvestReportDto | undefined = q.data;
  if (!data) return null;

  const { totals, forecast } = data;
  const nothingYet = totals.lines.length === 0;

  return (
    <section className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-[var(--color-brand-fg)]">Harvest</h2>
        {data.cycle.day_index !== null ? (
          <span className="text-xs text-[var(--color-brand-muted)]">
            Day {data.cycle.day_index}
          </span>
        ) : null}
      </div>

      {nothingYet ? (
        <p className="mt-2 text-sm text-[var(--color-brand-muted)]">
          Nothing picked yet. Record one from Daily record, in your own words, for
          example &ldquo;harvested 40 crates of {cropName(data.cycle.crop)}&rdquo;.
        </p>
      ) : (
        <>
          <ul className="mt-1 divide-y divide-[var(--color-brand-border)]">
            {totals.lines.map((line, i) => (
              <Line key={`${line.crop ?? ''}|${line.unit}`} line={line} lead={i === 0} />
            ))}
          </ul>

          <p className="mt-2 text-xs text-[var(--color-brand-muted)]">
            {totals.picking_days === 1
              ? 'Picked on 1 day'
              : `Picked on ${totals.picking_days} days`}
            {data.days_to_first_pick !== null
              ? `, first pick ${data.days_to_first_pick} days after planting`
              : ''}
            .
          </p>
        </>
      )}

      {/* The comparison and the forecast, or the reason there is
          not one. Never a blank space where a number should be. */}
      <div className="mt-3 border-t border-[var(--color-brand-border)] pt-3">
        {forecast ? (
          <>
            <p className="text-sm font-medium text-[var(--color-brand-fg)]">
              {forecast.describe}
            </p>
            <p className="mt-1 text-xs text-[var(--color-brand-muted)]">
              Between {forecast.low} and {forecast.high} {forecast.unit}, from{' '}
              {forecast.peers === 1
                ? '1 finished cycle'
                : `${forecast.peers} finished cycles`}{' '}
              of yours measured at the same day.
            </p>
          </>
        ) : (
          <p className="text-xs text-[var(--color-brand-muted)]">
            {NO_FORECAST[data.forecast_unavailable_because ?? ''] ??
              'No projection for this cycle yet.'}
          </p>
        )}
      </div>

      {data.peers.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-[var(--color-brand-fg-soft)]">
            Compare with your finished cycles
          </summary>
          <ul className="mt-2 space-y-1">
            {data.peers.map((p) => (
              <li
                key={p.cycle_id}
                className="flex items-baseline justify-between gap-3 text-xs text-[var(--color-brand-fg-soft)]"
              >
                <span>{p.name ?? 'Earlier cycle'}</span>
                <span className="shrink-0 tabular-nums text-[var(--color-brand-muted)]">
                  {p.picked_by_this_day} by this day, {p.finished_on} in total
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
