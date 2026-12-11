'use client';

import { useState } from 'react';
import { Loader2, Scale } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { readSample } from '@/lib/aquaculture/sample';
import { todayISO } from '@/lib/aquaculture/feed-entry';

/**
 * Record a netted sample.
 *
 * TWO FIELDS, AND THE AVERAGE IS SHOWN BEFORE SAVE. The farmer enters
 * what they actually did — how many fish, what the bucket weighed —
 * and reads the average back. They never type the average, because
 * typing the average is where the mistake happens: 4.6 kg entered as
 * the weight of one fish is twenty times the truth, and standing
 * biomass, the ration and the oxygen in the water all follow it down.
 *
 * WHAT GETS SAVED. `quantity` is the derived average in grams, which
 * is the same meaning a weight record carries for a bird, so every
 * existing reader of these rows keeps working. The sample goes in the
 * payload as the figure's provenance, and the server re-derives the
 * division and refuses a record where the two disagree — this
 * component runs on a device we do not control, and an out-of-date
 * copy of it is a normal condition for an app that works offline.
 *
 * It rides the same offline outbox as every other record, because a
 * pond bank is exactly where the signal goes.
 */
export function SampleWeighIn({
  flockId,
  existingDates = [],
}: {
  readonly flockId: string;
  /** Dates that already carry a weigh-in, to warn before overwriting one. */
  readonly existingDates?: readonly string[];
}) {
  const today = todayISO();
  const [count, setCount] = useState('');
  const [total, setTotal] = useState('');
  const [date, setDate] = useState(today);
  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const read = readSample(count, total);

  // A second weigh-in on a date that already has one is the specific
  // mistake back-dating invites, and it is worth a word before the
  // save rather than a correction afterwards. Growth is measured
  // between dated points: two on the same day give that interval a
  // length of zero, and feed conversion needs two weigh-ins on
  // DIFFERENT days before it will report at all.
  //
  // Sliced to the day because the DTO types this as a date and the
  // server sends "2026-12-11 00:00:00". Comparing the two as given
  // never matches, which is a silent failure: the warning simply
  // never appears. Caught by driving the form against a pond that
  // already had a weigh-in on the chosen date.
  const duplicateDate = existingDates.some((d) => d.slice(0, 10) === date);

  const save = async () => {
    if (!read.ok) return;

    // Caught, because mutateAsync rejects as well as calling the
    // hook's onError. The toast fires either way, but an uncaught
    // rejection in a React event handler is an error the browser
    // reports and some setups escalate to an error boundary, which
    // would take the whole screen down over a failed save. Found by
    // driving this form in a browser; no test would have shown it.
    try {
      await create.mutateAsync({
        event_type: 'weight',
        quantity: read.sample.averageGrams,
        unit: 'g',
        payload: {
          sample_count: read.sample.count,
          sample_total_kg: read.sample.totalKg,
        },
        // Sent only when it is not today, so an ordinary same-day
        // weigh-in keeps the exact payload it has always sent and
        // the server's own default decides the date.
        ...(date === today ? {} : { record_date: date }),
      });
    } catch {
      // The hook has already told the operator. Keep what they typed
      // so they can retry rather than re-measure the bucket.
      return;
    }

    setCount('');
    setTotal('');
    // The date is deliberately kept. Catching up on a missed week
    // means several weigh-ins against dates near each other, and
    // resetting to today after each one would make the farmer set
    // it again every time.
    await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
  };

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Scale className="h-4 w-4 text-muted-foreground" />
        Add a weigh-in
      </p>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Date weighed</span>
        <Input
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">How many fish</span>
          <Input
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={count}
            onChange={(e) => setCount(e.target.value)}
            placeholder="20"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">
            What they weighed together (kg)
          </span>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            placeholder="4.6"
          />
        </label>
      </div>

      {/* The answer, before it is saved. This line is the whole point
          of the component: the farmer checks it against what they are
          holding. */}
      {read.ok ? (
        <p className="rounded-lg bg-[var(--color-brand-surface-soft)] px-3 py-2 text-sm">
          That averages{' '}
          <strong className="tabular-nums">{read.sample.averageGrams.toLocaleString()} g</strong> a
          fish. Saved as the average, with the sample kept beside it.
        </p>
      ) : (
        read.reason !== null && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">
            {read.reason}
          </p>
        )
      )}

      {duplicateDate && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">
          There is already a weigh-in on this date. Growth is measured between weigh-ins on
          different days, so a second one here will not add to it.
        </p>
      )}

      <Button onClick={save} disabled={!read.ok || create.isPending} className="h-11 w-full">
        {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save weigh-in
      </Button>
    </div>
  );
}
