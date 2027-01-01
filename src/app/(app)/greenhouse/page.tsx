'use client';

import Link from 'next/link';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Droplets,
  Leaf,
  Loader2,
  Minus,
  Plug,
  Receipt,
  Sprout,
  ThermometerSun,
  TrendingDown,
  TrendingUp,
  Wind,
} from 'lucide-react';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { useVertical } from '@/lib/vertical';
import {
  endpoints,
  type CropCycleDto,
  type HarvestReportDto,
  type PenClimateDto,
} from '@/lib/api';
import {
  assessTemperature,
  assessVpd,
  isDaytime,
  severityRank,
  comparePeers,
  summariseYield,
  type BandVerdict,
  type PeerComparison,
  type YieldSummary,
} from '@/lib/greenhouse';
import { readHumidityPct, readCo2Ppm, readTempC } from '@/lib/climate-readings';
import { cn } from '@/lib/utils';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * The greenhouse dashboard.
 *
 * SHAPED FOR ONE QUESTION — "does anything need me right now" — the
 * same way the cold room index is. A grower opens this on their phone
 * between other jobs, not to browse. So bays sort worst first, the
 * verdict is a sentence rather than a number, and the reading that
 * decides the verdict is the biggest thing on the card.
 *
 * WHY THE WARMEST ZONE, NOT THE AVERAGE. A PENKEEP reports three
 * probes. Averaging them hides the thing that matters: if one end of
 * the bay is at 34°C the tomatoes at that end are setting no fruit,
 * and an average of 29°C across the house says everything is fine.
 * Heat damage is local, so the worst probe is the honest one.
 */

/**
 * How often this OVERVIEW re-asks. Five minutes, not one.
 *
 * This page fans out 1 + 2N queries: the cycle list, then a climate
 * query and a harvest query per bay. At a 60s interval a ten-bay
 * greenhouse sent ten climate requests every minute for as long as
 * the tab stayed open, which on a farm laptop is the working day.
 * That is six hundred requests an hour, on a metered connection, to
 * redraw a temperature that moves over hours.
 *
 * The 30s poll on the pen climate PAGE is a different question and
 * stays: that screen is open because someone is watching one bay.
 * An overview is open because someone glanced at it.
 *
 * Nothing urgent depends on this cadence. A heat or humidity problem
 * reaches the grower through the alerts feed, which the rule engine
 * drives, and a recorded harvest now invalidates these keys outright
 * (see use-daily-record.ts), so the figures are correct the moment
 * they change rather than up to a poll later. The interval is only a
 * safety net for a change made on another device.
 */
const POLL_MS = 300_000;

export default function GreenhouseDashboardPage() {
  const farmId = useCurrentFarmId();
  const { vertical, unit, unitPlural, isLoading: verticalLoading } = useVertical();

  const cycles = useQuery({
    queryKey: ['crop-cycles', farmId],
    queryFn: () => endpoints.listCropCycles(),
    enabled: !!farmId && vertical === 'greenhouse',
    refetchInterval: POLL_MS,
  });

  const list: CropCycleDto[] = cycles.data?.cycles ?? [];

  // One climate query per bay. They are independent, so a bay whose
  // PENKEEP is unreachable does not hold up the rest of the page.
  const climates = useQueries({
    queries: list.map((c) => ({
      queryKey: ['pen-climate', c.bay.id],
      queryFn: () => endpoints.getPenClimate(c.bay.id as string),
      enabled: !!c.bay.id,
      refetchInterval: POLL_MS,
      // 404 means no PENKEEP paired, which is a state to render rather
      // than an error to retry at.
      retry: false,
    })),
  });

  /**
   * One harvest query per cycle, alongside the climate ones.
   *
   * WHY THE DASHBOARD ASKS AT ALL. A grower does not run a tunnel
   * to hold it at 26°C, they run it to get tomatoes out of it,
   * and the picking was only ever visible one level down on the
   * cycle page. Climate alone makes this a thermostat with a logo
   * on it.
   *
   * Independent of the climate queries on purpose: a bay whose
   * PENKEEP is unreachable still shows what it has produced, and
   * a bay with no picks still shows its temperature.
   */
  const harvests = useQueries({
    queries: list.map((c) => ({
      queryKey: ['harvest-report', c.id],
      queryFn: () => endpoints.getHarvestReport(c.id),
      enabled: !!c.id && c.is_crop,
      staleTime: POLL_MS,
      // No interval. A harvest report changes when someone records a
      // pick, and that now invalidates this key.
      retry: false,
    })),
  });

  const rows = list.map((cycle, i) => {
    const climate = climates[i]?.data as PenClimateDto | undefined;
    const loading = climates[i]?.isLoading ?? false;
    const harvestQuery = harvests[i];
    const harvest = harvestQuery?.data as HarvestReportDto | undefined;

    /**
     * A cycle on a leftover poultry production type has no crop
     * and so no picking to speak of. It is shown rather than
     * hidden, with nothing crop-shaped invented for it.
     */
    const yields: YieldSummary | null = !cycle.is_crop
      ? null
      : harvestQuery?.isLoading
        ? null
        : summariseYield(harvest ?? null, cycle);

    /**
     * This cycle against the last one of the same crop at the
     * same age. Null where the units differ or there is no
     * closed cycle to compare with, and the card then says
     * nothing rather than something invented.
     */
    const versusLast: PeerComparison | null = !cycle.is_crop
      ? null
      : comparePeers(harvest ?? null, cycle.crop_label);

    const reading =
      climate?.stations?.find((s) => s.current !== null)?.current ?? null;

    /**
     * The warmest probe, counting only probes that reported.
     *
     * Math.max over the three raw zone values hid a dead zone behind
     * a live one, which is harmless, but returned 0 when all three
     * were dead, which is not: the page drew 0 C as the house
     * temperature. readTempC drops a non-finite or out-of-range zone;
     * an empty list is null rather than Math.max's -Infinity.
     *
     * Note that readTempC passes a literal 0, because 0 C is a real
     * temperature even though it would be an extraordinary one in a
     * Nigerian tunnel. If the probes turn out to send 0 as their own
     * no-reading sentinel, that belongs in readTempC with the rest,
     * not as a special case here.
     */
    const zoneTemps =
      reading === null
        ? []
        : [
            readTempC(reading.zones.left.current),
            readTempC(reading.zones.middle.current),
            readTempC(reading.zones.right.current),
          ].filter((t): t is number => t !== null);
    const temp = zoneTemps.length === 0 ? null : Math.max(...zoneTemps);

    /**
     * `?? null` cannot catch this on its own. The API types both of
     * these as non-nullable numbers, so a probe that has not reported
     * arrives as 0, `??` passes it straight through, and the page
     * rendered "Humidity 0%" and "CO2 0 ppm" as measurements. The VPD
     * below was then computed from the 0 and the grower was told to
     * damp down or shade. See src/lib/climate-readings.ts.
     */
    const humidity = readHumidityPct(reading?.humidity.value);
    const co2 = readCo2Ppm(reading?.airQuality.co2Ppm, reading?.airQuality.status);

    const band: BandVerdict | null =
      temp === null ? null : assessTemperature(temp, cycle);

    const vpd =
      temp === null || humidity === null
        ? null
        : assessVpd(temp, humidity, cycle.crop);

    return {
      cycle,
      temp,
      humidity,
      co2,
      band,
      vpd,
      loading,
      hasDevice: !!climate,
      yields,
      versusLast,
      yieldLoading: harvestQuery?.isLoading ?? false,
    };
  });

  /**
   * Heat first, then a bay that is holding an unpicked crop.
   *
   * Climate stays the primary key because heat damage is
   * happening now and a late pick is not. But overdue breaks the
   * tie, so a bay sitting past its window with nothing recorded
   * cannot end up below four bays that are all simply fine.
   */
  const sorted = [...rows].sort((a, b) => {
    const byBand =
      severityRank(a.band?.status ?? null) - severityRank(b.band?.status ?? null);
    if (byBand !== 0) return byBand;

    return Number(b.yields?.overdue ?? false) - Number(a.yields?.overdue ?? false);
  });

  const needingAttention = rows.filter(
    (r) =>
      r.band?.status === 'critical' ||
      r.band?.status === 'high' ||
      r.yields?.overdue === true,
  ).length;

  if (verticalLoading || cycles.isLoading) {
    if (failedWithNothingToShow(cycles)) {
    // A failed load used to render "0 of 0 bays need you" and an
    // empty grid, which reads as a greenhouse with nothing growing.
    return (
      <div className="space-y-5">
        <LoadFailed error={cycles.error} what="your bays" onRetry={() => void cycles.refetch()} />
      </div>
    );
  }

  return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--color-brand-primary)]" />
      </div>
    );
  }

  return (
    <div className="pb-10">
      <header>
        <h1
          className="font-extrabold tracking-tight text-[var(--color-brand-fg)]"
          style={{ fontSize: 'var(--text-h1)' }}
        >
          Your greenhouse
        </h1>
        <p
          className="mt-1.5 text-[var(--color-brand-muted)]"
          style={{ fontSize: 'var(--text-lead)' }}
        >
          {list.length === 0
            ? `No crops placed yet.`
            : needingAttention === 0
              ? `${list.length} ${list.length === 1 ? unit.toLowerCase() : unitPlural.toLowerCase()} growing, all within band.`
              : `${needingAttention} of ${list.length} ${unitPlural.toLowerCase()} need you.`}{' '}
          <span className="text-xs">
            ({isDaytime() ? 'day' : 'night'} bands in force)
          </span>
        </p>
      </header>

      {list.length === 0 && (
        <div className="mt-8 rounded-2xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface-soft)]/60 p-8 text-center">
          <Sprout className="mx-auto h-8 w-8 text-[var(--color-brand-primary)]" />
          <p className="mt-3 text-sm font-bold text-[var(--color-brand-fg)]">
            Nothing growing yet
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--color-brand-muted)]">
            Place a crop in a {unit.toLowerCase()} and this page starts
            watching its climate against what that crop actually needs.
          </p>
          <Link
            href="/setup/crops"
            className="mt-4 inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-input)] bg-[var(--color-brand-primary)] px-5 text-sm font-bold text-[var(--color-brand-on-primary)]"
          >
            Place a crop <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      )}

      <div className="mt-7 grid gap-4 lg:grid-cols-2">
        {sorted.map((row) => (
          <BayCard key={row.cycle.id} row={row} unit={unit} />
        ))}
      </div>
    </div>
  );
}

type Row = {
  cycle: CropCycleDto;
  temp: number | null;
  humidity: number | null;
  co2: number | null;
  band: BandVerdict | null;
  vpd: ReturnType<typeof assessVpd> | null;
  loading: boolean;
  hasDevice: boolean;
  yields: YieldSummary | null;
  versusLast: PeerComparison | null;
  yieldLoading: boolean;
};

/**
 * Semantic colour, deliberately separate from the brand green.
 *
 * Everything on this page would otherwise be green, which is exactly
 * when a grower stops reading it. "In band" is neutral rather than
 * green for the same reason — the page should be quiet when nothing is
 * wrong, and loud only when something is.
 */
const TONE: Record<BandVerdict['status'], { bg: string; fg: string; dot: string }> = {
  critical: { bg: 'bg-[var(--color-state-danger-bg)]', fg: 'text-[var(--color-state-danger-fg)]', dot: 'bg-[var(--color-state-dot-critical)]' },
  high: { bg: 'bg-[var(--color-state-warning-bg)]', fg: 'text-[var(--color-state-warning-fg)]', dot: 'bg-[var(--color-state-dot-warning)]' },
  low: { bg: 'bg-[var(--color-state-info-bg)]', fg: 'text-[var(--color-state-info-fg)]', dot: 'bg-[var(--color-state-dot-info)]' },
  ok: {
    bg: 'bg-[var(--color-brand-surface-soft)]',
    fg: 'text-[var(--color-brand-muted)]',
    dot: 'bg-[var(--color-brand-primary)]',
  },
};

function BayCard({ row, unit }: { row: Row; unit: string }) {
  const { cycle, temp, humidity, co2, band, vpd, loading, hasDevice } = row;
  const tone = band ? TONE[band.status] : null;

  return (
    <article
      className={cn(
        'rounded-2xl border bg-[var(--color-brand-surface)] p-5',
        band?.status === 'critical'
          ? 'border-[#DC2626]'
          : 'border-[var(--color-brand-border)]',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold text-[var(--color-brand-fg)]">
            {cycle.bay.name ?? `Unassigned ${unit.toLowerCase()}`}
          </h2>
          <p className="mt-0.5 truncate text-xs text-[var(--color-brand-muted)]">
            <Leaf className="mr-1 inline h-3 w-3" />
            {cycle.crop_label}
            {cycle.variety ? ` · ${cycle.variety}` : ''} · {cycle.code}
          </p>
        </div>
        {cycle.days_to_harvest !== null && (
          <div className="shrink-0 text-right">
            <p className="text-sm font-bold tabular-nums text-[var(--color-brand-fg)]">
              {cycle.days_to_harvest < 0
                ? `${Math.abs(cycle.days_to_harvest)}d over`
                : `${cycle.days_to_harvest}d`}
            </p>
            <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">
              {cycle.days_to_harvest < 0 ? 'past window' : 'to harvest'}
            </p>
          </div>
        )}
      </div>

      {loading && (
        <div className="mt-5 flex h-20 items-center justify-center">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--color-brand-primary)]" />
        </div>
      )}

      {!loading && !hasDevice && (
        <div className="mt-5 rounded-xl bg-[var(--color-brand-surface-soft)] px-4 py-3">
          <p className="flex items-center gap-2 text-xs font-semibold text-[var(--color-brand-fg)]">
            <Plug className="h-3.5 w-3.5" /> No sensor in this {unit.toLowerCase()}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--color-brand-muted)]">
            The crop and its band are recorded, but nothing is measuring
            against them yet.
          </p>
          <Link
            href={`/pens/${cycle.bay.id}/pair-device`}
            className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-[var(--color-brand-primary-deep)]"
          >
            Pair a PENKEEP <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      )}

      {!loading && hasDevice && temp !== null && band && tone && (
        <>
          <div className="mt-5 flex items-end gap-4">
            <div>
              <p className="flex items-baseline gap-1 font-extrabold tabular-nums text-[var(--color-brand-fg)]">
                <span style={{ fontSize: '2.25rem', lineHeight: 1 }}>
                  {temp.toFixed(1)}
                </span>
                <span className="text-base">°C</span>
              </p>
              <p className="mt-1 text-[0.6875rem] text-[var(--color-brand-muted)]">
                warmest probe
              </p>
            </div>
            <span
              className={cn(
                'mb-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold',
                tone.bg,
                tone.fg,
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
              {band.headline}
            </span>
          </div>

          {band.status === 'critical' && (
            <p className="mt-3 flex gap-2 rounded-xl bg-[var(--color-state-danger-bg)] px-3 py-2.5 text-xs leading-relaxed text-[var(--color-state-danger-fg)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{band.note}</span>
            </p>
          )}

          {band.status !== 'critical' && (
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-brand-muted)]">
              {band.note}
            </p>
          )}

          <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--color-brand-border)] pt-4">
            <Metric
              icon={<Droplets className="h-3.5 w-3.5" />}
              label="Humidity"
              value={humidity === null ? '—' : `${humidity.toFixed(0)}%`}
            />
            <Metric
              icon={<ThermometerSun className="h-3.5 w-3.5" />}
              label="VPD"
              value={
                vpd === null || vpd.level === 'not_applicable'
                  ? '—'
                  : `${vpd.kpa.toFixed(2)} kPa`
              }
              tone={
                vpd?.level === 'too_dry' || vpd?.level === 'too_humid'
                  ? 'warn'
                  : undefined
              }
            />
            <Metric
              icon={<Wind className="h-3.5 w-3.5" />}
              label="CO₂"
              value={co2 === null ? '—' : `${co2.toFixed(0)} ppm`}
            />
          </dl>

          {vpd && vpd.level !== 'good' && (
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--color-brand-muted)]">
              <strong className="font-bold text-[var(--color-brand-fg)]">
                {vpd.label}:
              </strong>{' '}
              {vpd.note}
            </p>
          )}
        </>
      )}

      {!loading && hasDevice && temp === null && (
        <p className="mt-5 rounded-xl bg-[var(--color-brand-surface-soft)] px-4 py-3 text-xs text-[var(--color-brand-muted)]">
          A PENKEEP is paired but has not sent a reading yet.
        </p>
      )}

      <YieldSection row={row} />
    </article>
  );
}

/**
 * What the bay has given back.
 *
 * Deliberately below the climate and deliberately quieter: the
 * page's first question is still "does anything need me right
 * now", and a yield figure is almost never the answer to that.
 * It is here because a grower who opens this page twice a day
 * should not have to open four cycle pages to learn what their
 * house produced this week.
 */
function YieldSection({ row }: { row: Row }) {
  const { cycle, yields, versusLast, yieldLoading } = row;
  /**
   * The noun comes from the vertical, never from this file.
   * Greenhouse declares plant/plants, and a word spelled into a
   * view is how the wrong vertical's vocabulary gets on screen.
   */
  const { stockPlural } = useVertical();

  if (!cycle.is_crop) return null;

  return (
    <div className="mt-4 border-t border-[var(--color-brand-border)] pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--color-brand-muted)]">
          <Sprout className="h-3 w-3" /> Picked
        </p>
        {cycle.plants_placed > 0 && (
          <p className="text-[0.6875rem] tabular-nums text-[var(--color-brand-muted)]">
            {cycle.plants_now.toLocaleString()} of{' '}
            {cycle.plants_placed.toLocaleString()} {stockPlural.toLowerCase()}
          </p>
        )}
      </div>

      {yieldLoading && (
        <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">
          Loading the picking.
        </p>
      )}

      {!yieldLoading && yields && (
        <>
          {yields.picked === null ? (
            <p
              className={cn(
                'mt-1.5 text-xs leading-relaxed',
                yields.overdue
                  ? 'text-[var(--color-state-warning-fg)]'
                  : 'text-[var(--color-brand-muted)]',
              )}
            >
              {yields.overdue && (
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
              )}
              {yields.outlook}
            </p>
          ) : (
            <>
              <p className="mt-1 text-base font-bold text-[var(--color-brand-fg)]">
                {yields.picked}
                {yields.cadence !== null && (
                  <span className="ml-2 text-xs font-normal text-[var(--color-brand-muted)]">
                    {yields.cadence}
                  </span>
                )}
              </p>

              {/* A count and a weight never add up, so a second
                  unit gets its own line rather than a sum. */}
              {yields.alsoPicked.map((also) => (
                <p key={also} className="text-sm text-[var(--color-brand-fg)]">
                  {also}
                </p>
              ))}

              {/* Against the last cycle of this crop at the same
                  age, which is the comparison a grower actually
                  makes. Absent where the units differ, because a
                  kilo and a crate are two numbers, not a
                  comparison. */}
              {versusLast !== null && (
                <p
                  className={cn(
                    'mt-1.5 flex items-center gap-1.5 text-xs font-semibold',
                    versusLast.direction === 'ahead'
                      ? 'text-[var(--color-brand-primary-deep)]'
                      : versusLast.direction === 'behind'
                        ? 'text-[var(--color-state-warning-fg)]'
                        : 'text-[var(--color-brand-muted)]',
                  )}
                >
                  {versusLast.direction === 'ahead' ? (
                    <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                  ) : versusLast.direction === 'behind' ? (
                    <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Minus className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {versusLast.sentence}
                </p>
              )}

              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-brand-muted)]">
                {yields.outlook}
              </p>
            </>
          )}
        </>
      )}

      {/*
        GATED BY THE SAME PERMISSIONS THE RECORDING SCREENS USE.
        The farm can grant a field worker the right to log a pick
        without the right to see or enter money, which is a thing
        the product sells. Ungated buttons would hand that worker
        two links that fail at the server, and a button that
        always fails reads as a broken app rather than a
        permission they do not have.
      */}
      <div className="mt-3 flex flex-wrap gap-2">
        <Gate perm="flocks.records.create">
        <Link
          href={`/cycles/${cycle.id}/record`}
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-input)] bg-[var(--color-brand-primary)] px-3 text-xs font-bold text-[var(--color-brand-on-primary)]"
        >
          Record a pick
        </Link>
        </Gate>
        {/* Money in and money out, reachable from the bay they
            belong to. Both ledgers existed and neither was
            linked from here, so a grower logging the cost of
            netting had to find the farm menu and then pick the
            right cycle out of a list. */}
        <Gate perm="expenses.record">
        <Link
          href={`/expenses?cycle=${cycle.id}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-input)] border border-[var(--color-brand-border)] px-3 text-xs font-bold text-[var(--color-brand-fg)]"
        >
          <Receipt className="h-3.5 w-3.5" /> Log a cost
        </Link>
        </Gate>
        <Gate perm="sales.record">
        <Link
          href={`/sales?cycle=${cycle.id}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-input)] border border-[var(--color-brand-border)] px-3 text-xs font-bold text-[var(--color-brand-fg)]"
        >
          <Banknote className="h-3.5 w-3.5" /> Record a sale
        </Link>
        </Gate>
        <Link
          href={`/cycles/${cycle.id}`}
          className="inline-flex h-9 items-center gap-1 rounded-[var(--radius-input)] border border-[var(--color-brand-border)] px-3 text-xs font-bold text-[var(--color-brand-fg)]"
        >
          This cycle <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: 'warn';
}) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-[0.6875rem] text-[var(--color-brand-muted)]">
        {icon}
        {label}
      </dt>
      <dd
        className={cn(
          'mt-0.5 text-sm font-bold tabular-nums',
          tone === 'warn' ? 'text-[var(--color-state-warning-fg)]' : 'text-[var(--color-brand-fg)]',
        )}
      >
        {value}
      </dd>
    </div>
  );
}
