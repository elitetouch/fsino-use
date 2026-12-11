'use client';

import { useState } from 'react';
import { Loader2, Skull } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { todayISO } from '@/lib/aquaculture/feed-entry';
import { readDeaths } from '@/lib/aquaculture/mortality';

/**
 * Record fish that died.
 *
 * WHY THE POND NEEDED THIS AND DID NOT HAVE IT. Every figure on
 * this screen is multiplied by a fish count, and that count was
 * whatever was stocked. Standing biomass is count times average
 * weight; the day's ration is a percentage of that biomass. So a
 * pond that lost fish was being told to feed the ones that died.
 *
 * The screen already admitted this, in a caveat under the biomass:
 * "fish that died were never counted, so the real number is lower
 * and the biomass with it." That was true because nothing on the
 * pond screen could record a death. A fish farmer could reach the
 * poultry wizard on another page and answer a step called "Bird
 * count", which is both hidden and the wrong words.
 *
 * It errs the dangerous way, too. Overstating the count overstates
 * the ration, and uneaten feed sinks and rots, and rotting feed is
 * what takes the oxygen out of the water overnight. The error
 * feeds the accident.
 *
 * THIS WILL STILL UNDERCOUNT, AND SAYS SO. A dead bird is picked
 * up; a dead fish sinks, or is eaten, and most are never seen. What
 * a farmer counts is the floaters after a bad night. That is worth
 * recording, because it is the difference between a count that is
 * wrong by a little and one that is wrong by everything, but it is
 * not a true mortality figure and the copy does not pretend it is.
 * The honest reckoning still comes at harvest, when the fish are
 * counted out of the water and the batch reconciles.
 */
export function PondMortalityEntry({
  flockId,
  believedInPond,
}: {
  readonly flockId: string;
  /** What the app currently thinks is in the water, for the ceiling. */
  readonly believedInPond: number | null;
}) {
  const today = todayISO();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState('');
  const [date, setDate] = useState(today);
  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const read = readDeaths(count, believedInPond);

  const save = async () => {
    if (!read.ok) return;

    try {
      await create.mutateAsync({
        event_type: 'mortality',
        birds_delta: read.count,
        ...(date === today ? {} : { record_date: date }),
      });
    } catch {
      // The hook has already surfaced the message. Keep what was
      // typed so a failed save can be retried rather than recounted.
      return;
    }

    setCount('');
    setOpen(false);
    await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
    await qc.invalidateQueries({ queryKey: ['pond-records', flockId] });
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--color-brand-input-border)] px-3 py-2.5 text-sm transition hover:bg-[var(--color-brand-surface-soft)]"
      >
        <Skull className="h-4 w-4" />
        Record fish that died
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Skull className="h-4 w-4" />
        Fish that died
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-xs font-medium">How many</span>
          <Input
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={count}
            onChange={(e) => setCount(e.target.value)}
            placeholder="12"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium">Day they were found</span>
          <Input
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>

      {read.ok ? (
        <p className="rounded-lg bg-[var(--color-brand-surface-soft)] px-3 py-2 text-sm">
          Leaves{' '}
          <strong className="tabular-nums">
            {read.remaining === null ? 'fewer' : read.remaining.toLocaleString()}
          </strong>{' '}
          believed in the pond. Count what you took out of the water. Fish that sank were never
          seen, so the real loss is higher.
        </p>
      ) : (
        read.reason !== null && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">
            {read.reason}
          </p>
        )
      )}

      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setOpen(false)} className="h-11">
          Cancel
        </Button>
        <Button onClick={save} disabled={!read.ok || create.isPending} className="h-11 flex-1">
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Save
        </Button>
      </div>
    </div>
  );
}
