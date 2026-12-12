'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Droplets, Loader2, QrCode, Radio, Thermometer, Waves } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { endpoints, type FlockClimateReadingRow } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * What the sensor in the water has been reading.
 *
 * The pen climate table next door is a poultry instrument: three
 * heater zones, humidity, ammonia in the air, CO2, AQI. None of that
 * is in a pond, and a farmer handed that table reads ten columns to
 * find nothing about their water.
 *
 * So a pond gets its own three columns, which are the three probes a
 * pond unit actually carries. Same decision as the cycle cards: list
 * what belongs here rather than hide what does not.
 *
 * THE API HAS BEEN SENDING THESE SINCE 2026-12-04 AND NOTHING READ
 * THEM. A fish farm with a paired unit had its oxygen readings
 * arriving and going nowhere, which is the same shape of gap as
 * pens.fish_species: built at one end, never joined at the other.
 *
 * Oxygen is the number that matters. A pond does not die of a bad pH
 * overnight; it dies of oxygen falling below what the species can
 * take, usually before dawn, after rotting feed has used it up. So
 * the oxygen column is banded against this pond's own floor, which
 * comes from the species the farmer set, and not against a figure
 * invented here.
 */
export function PondWaterReadings({
  flockId,
  pondSpecies,
  penId,
}: {
  flockId: string;
  /** The species code set on this pond, for the oxygen floor. */
  pondSpecies: string | null;
  /**
   * The pond's own id, so a farm with no unit yet can pair one
   * from here instead of being told to go and find the screen.
   */
  penId?: string | null;
}) {
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ['pond-water-readings', flockId, page],
    queryFn: () => endpoints.listFlockClimateReadings(flockId, {
      per_page: 50,
      page,
    }),
    enabled: !!flockId,
  });

  // The floor for this species, from the same list the species
  // picker uses, so the two screens can never disagree about what
  // counts as dangerous. Cached for the session.
  const species = useQuery({
    queryKey: ['pond-species-options'],
    queryFn: () => endpoints.pondSpecies(),
    staleTime: Infinity,
  });

  const floor = pondSpecies
    ? species.data?.species.find((sp) => sp.code === pondSpecies)?.oxygen_floor_mg_l ?? null
    : null;

  const rows = query.data?.rows ?? [];
  const meta = query.data?.meta;

  // A pond unit may carry only some probes, and a poultry unit
  // carries none. If nothing in the window has a single water
  // reading, say so plainly rather than drawing a table of dashes.
  const hasAnyWaterReading = rows.some(
    (r) => r.doMgL !== null || r.waterTempC !== null || r.waterPh !== null,
  );

  if (query.isLoading) {
    return (
      <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-10 text-center">
        <Loader2 className="mx-auto h-4 w-4 animate-spin text-[var(--color-brand-primary-deep)]" />
      </div>
    );
  }

  if (rows.length === 0 || !hasAnyWaterReading) {
    return (
      <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-8 text-center">
        <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Radio className="h-5 w-5" />
        </span>
        <p className="mt-3 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
          {rows.length === 0
            ? 'No sensor readings yet'
            : 'This unit is not reading the water'}
        </p>
        <p className="mx-auto mt-1 max-w-md text-[0.75rem] leading-relaxed text-[var(--color-brand-muted)]">
          {rows.length === 0
            ? 'Once a unit is paired to this pond, every reading it takes will be listed here.'
            : 'The unit paired to this pond is sending readings, but none of them carry water temperature, oxygen or pH. It may be an air-only unit, or the water probes may not be connected.'}
        </p>

        {/* An empty state that only explains itself is a dead end.
            The pairing screen already exists and already takes its
            nouns from the vertical, so a pond farmer gets the same
            scan-or-type flow a poultry farmer does. Only offered
            where there are no readings at all: a unit that is
            already sending, just without water probes, is a wiring
            job and pairing a second one would not fix it. */}
        {rows.length === 0 && penId && (
          <Button asChild size="sm" className="mt-4">
            <Link href={`/pens/${penId}/pair-device`}>
              <QrCode className="h-3.5 w-3.5" />
              Pair a sensor to this pond
            </Link>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {floor !== null && (
        <p className="rounded-lg bg-[var(--color-brand-surface-soft)] px-3 py-2 text-[0.75rem] leading-relaxed text-[var(--color-brand-fg-soft)]">
          Oxygen is marked red below{' '}
          <strong className="font-bold text-[var(--color-brand-fg)]">{floor} mg/L</strong>, which is
          what the species in this pond needs. Amber is within half a point of it. Low oxygen
          before dawn is what kills a pond, so a run of red overnight is worth acting on.
        </p>
      )}

      <div className="w-full min-w-0 overflow-hidden rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
        <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[560px] table-fixed border-collapse">
            <thead>
              <tr className="bg-[var(--color-brand-surface-soft)] text-left text-[0.65625rem] font-bold uppercase tracking-[0.14em] text-[var(--color-brand-primary-deep)]">
                <th className="w-44 px-3 py-2">When</th>
                <th className="w-28 px-3 py-2">Oxygen</th>
                <th className="w-28 px-3 py-2">Water temp</th>
                <th className="w-20 px-3 py-2">pH</th>
                <th className="w-20 px-3 py-2">Battery</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <WaterRow key={String(r.id)} row={r} floor={floor} />
              ))}
            </tbody>
          </table>
        </div>

        {meta && meta.lastPage > 1 && (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--color-brand-border)] px-4 py-3">
            <p className="text-[0.71875rem] text-[var(--color-brand-muted)]">
              Page {meta.currentPage} of {meta.lastPage}
            </p>
            <div className="inline-flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || query.isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= meta.lastPage || query.isFetching}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function WaterRow({ row, floor }: { row: FlockClimateReadingRow; floor: number | null }) {
  const o2 = row.doMgL;

  /**
   * Null is not zero.
   *
   * Zero dissolved oxygen is a dead pond. A missing probe must never
   * render as one, which is why every cell here checks for null
   * before it formats, and prints a dash instead of a number.
   */
  const o2Tone = o2 === null || floor === null
    ? ''
    : o2 < floor
      ? 'font-bold text-rose-700'
      : o2 < floor + 0.5
        ? 'font-semibold text-amber-800'
        : '';

  return (
    <tr
      className={cn(
        'border-t border-[var(--color-brand-border)] text-[0.75rem]',
        o2 !== null && floor !== null && o2 < floor
          ? 'bg-rose-50/40'
          : 'hover:bg-[var(--color-brand-surface-soft)]',
      )}
    >
      <td className="whitespace-nowrap px-3 py-2 font-mono text-[0.71875rem] text-[var(--color-brand-fg)]">
        {fmtWhen(row.readingAt)}
      </td>
      <td className={cn('px-3 py-2 tabular-nums', o2Tone)}>
        {o2 === null ? '—' : `${o2.toFixed(2)} mg/L`}
      </td>
      <td className="px-3 py-2 tabular-nums">
        {row.waterTempC === null ? '—' : `${row.waterTempC.toFixed(1)} °C`}
      </td>
      <td className="px-3 py-2 tabular-nums">
        {row.waterPh === null ? '—' : row.waterPh.toFixed(1)}
      </td>
      <td className="px-3 py-2 tabular-nums text-[var(--color-brand-muted)]">
        {row.battery.pct}%
      </td>
    </tr>
  );
}

/**
 * Read through Date rather than slicing the string.
 *
 * Nigeria is UTC+1, so a reading taken at 00:30 local arrives as
 * 23:30Z on the previous day. Slicing the ISO string back-dates every
 * overnight reading by one, and overnight is exactly when a pond's
 * oxygen crashes, so the rows that matter most would be the ones
 * filed under the wrong day.
 */
function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Summary tiles for the latest reading, shown above the table. */
export function PondWaterNow({
  flockId,
  pondSpecies,
}: {
  flockId: string;
  pondSpecies: string | null;
}) {
  const query = useQuery({
    queryKey: ['pond-water-readings', flockId, 1],
    queryFn: () => endpoints.listFlockClimateReadings(flockId, { per_page: 50, page: 1 }),
    enabled: !!flockId,
  });

  const species = useQuery({
    queryKey: ['pond-species-options'],
    queryFn: () => endpoints.pondSpecies(),
    staleTime: Infinity,
  });

  const floor = pondSpecies
    ? species.data?.species.find((sp) => sp.code === pondSpecies)?.oxygen_floor_mg_l ?? null
    : null;

  // The most recent row that actually carries a water reading. The
  // newest row may be from an air-only station on the same farm.
  const latest = (query.data?.rows ?? []).find(
    (r) => r.doMgL !== null || r.waterTempC !== null || r.waterPh !== null,
  );

  if (!latest) return null;

  const o2 = latest.doMgL;
  const below = o2 !== null && floor !== null && o2 < floor;

  return (
    <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <div className="flex items-center gap-2">
        <Waves className="h-4 w-4 text-[var(--color-brand-primary-deep)]" />
        <h3 className="text-sm font-semibold">The water right now</h3>
        <span className="ml-auto text-[0.6875rem] text-[var(--color-brand-muted)]">
          {fmtWhen(latest.readingAt)}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Tile
          icon={<Droplets className="h-3.5 w-3.5" />}
          label="Oxygen"
          value={o2 === null ? '—' : `${o2.toFixed(2)} mg/L`}
          note={floor === null ? undefined : `needs ${floor}`}
          danger={below}
        />
        <Tile
          icon={<Thermometer className="h-3.5 w-3.5" />}
          label="Water temp"
          value={latest.waterTempC === null ? '—' : `${latest.waterTempC.toFixed(1)} °C`}
        />
        <Tile
          label="pH"
          value={latest.waterPh === null ? '—' : latest.waterPh.toFixed(1)}
        />
      </div>

      {below && (
        <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[0.75rem] font-semibold leading-relaxed text-rose-800">
          Oxygen is below what this species needs. Stop feeding, and get air or fresh water into
          the pond.
        </p>
      )}
    </div>
  );
}

function Tile({
  icon, label, value, note, danger,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  note?: string;
  danger?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-lg px-2.5 py-2',
        danger ? 'bg-rose-50' : 'bg-[var(--color-brand-surface-soft)]',
      )}
    >
      <p className="flex items-center gap-1 text-[0.625rem] font-bold uppercase tracking-wider text-[var(--color-brand-muted)]">
        {icon}
        {label}
      </p>
      <p
        className={cn(
          'mt-0.5 text-[0.875rem] font-bold tabular-nums',
          danger ? 'text-rose-700' : 'text-[var(--color-brand-fg)]',
        )}
      >
        {value}
      </p>
      {note && (
        <p className="text-[0.625rem] text-[var(--color-brand-muted)]">{note}</p>
      )}
    </div>
  );
}
