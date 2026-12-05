'use client';

import { useState } from 'react';
import { Loader2, Scale } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { readSample } from '@/lib/aquaculture/sample';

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
export function SampleWeighIn({ flockId }: { readonly flockId: string }) {
  const [count, setCount] = useState('');
  const [total, setTotal] = useState('');
  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const read = readSample(count, total);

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
      });
    } catch {
      // The hook has already told the operator. Keep what they typed
      // so they can retry rather than re-measure the bucket.
      return;
    }

    setCount('');
    setTotal('');
    await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
  };

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Scale className="h-4 w-4 text-muted-foreground" />
        Add a weigh-in
      </p>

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
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          That averages{' '}
          <strong className="tabular-nums">{read.sample.averageGrams.toLocaleString()} g</strong> a
          fish. Saved as the average, with the sample kept beside it.
        </p>
      ) : (
        read.reason !== null && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {read.reason}
          </p>
        )
      )}

      <Button onClick={save} disabled={!read.ok || create.isPending} className="h-10 w-full">
        {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save weigh-in
      </Button>
    </div>
  );
}
