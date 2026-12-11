'use client';

import { useState } from 'react';
import { Loader2, Utensils } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { BAG_KG, readFeed, rationVerdict, type FeedUnit } from '@/lib/aquaculture/feed-entry';
import { cn } from '@/lib/utils';

/**
 * Record feed, on the screen the farmer is already looking at.
 *
 * WHY IT IS HERE AND NOT ONLY IN THE DAILY RECORD FLOW. Feed is the
 * one thing a pond farmer logs every single day, and it was the one
 * thing this screen could not do. The page showed "Fed so far" and a
 * conversion ratio built from feed records while offering an inline
 * form for weigh-ins, which happen every week or two. The daily
 * action was two clicks and a page change away, and the weekly one
 * was right there.
 *
 * IT DOES NOT REQUIRE A SPECIES. The ration guidance does, because a
 * percentage of biomass differs by species, but the feed itself
 * happened whether or not the pond is configured. Refusing the record
 * would leave "Fed so far" reading 0 kg forever and teach the farmer
 * the screen does not work, which is a worse outcome than a figure
 * with no recommendation beside it.
 */
export function PondFeedEntry({
  flockId,
  fedTodayKg,
  ration,
}: {
  readonly flockId: string;
  readonly fedTodayKg: number;
  readonly ration: { low_kg: number; high_kg: number } | null;
}) {
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<FeedUnit>('kg');
  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const read = readFeed(amount, unit);

  // What today would total if this entry saves. The farmer is
  // deciding about the day, not about this one bucket.
  const projectedToday = fedTodayKg + (read.ok ? read.kg : 0);
  const verdict = rationVerdict(projectedToday, ration);

  const save = async () => {
    if (!read.ok) return;

    // Caught for the same reason the weigh-in form catches: an
    // uncaught rejection out of a React event handler can reach an
    // error boundary and take the screen down over a failed save.
    try {
      await create.mutateAsync({
        event_type: 'feed',
        quantity: read.quantity,
        unit: read.unit,
      });
    } catch {
      // The hook has already said so. Keep what they typed.
      return;
    }

    setAmount('');
    await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
  };

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Utensils className="h-4 w-4 text-muted-foreground" />
        Add feed
      </p>

      {/* Today's running total, before anything is typed. A pond is
          usually fed twice a day, and without this the farmer logging
          the evening feed cannot tell whether the morning one went
          in. Logging it twice doubles the figure the conversion ratio
          divides by. */}
      <p className="text-xs text-muted-foreground">
        {fedTodayKg > 0
          ? `${fedTodayKg.toLocaleString()} kg already recorded today. This adds to it.`
          : 'Nothing recorded today yet.'}
      </p>

      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">How much feed</span>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={unit === 'bags' ? '2' : '10'}
          />
        </label>

        <div className="space-y-1">
          <span className="block text-xs font-medium text-muted-foreground">Measured in</span>
          <div className="flex h-10 overflow-hidden rounded-lg border border-input">
            {(['kg', 'bags'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                aria-pressed={unit === u}
                className={cn(
                  'px-4 text-sm transition',
                  unit === u ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                )}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* In bags, show the kilos it becomes. The farmer buys bags and
          the ratio is computed in kilos, so the conversion should not
          be something they discover later from a figure that does not
          match what they entered. */}
      {read.ok && unit === 'bags' && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          Counted as <strong className="tabular-nums">{read.kg.toLocaleString()} kg</strong>, at{' '}
          {BAG_KG} kg a bag.
        </p>
      )}

      {read.reason !== null && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">{read.reason}</p>
      )}

      {/* The ration comparison, which is guidance and not a gate.
          Shown against what the DAY would total, not this entry. */}
      {read.ok && verdict !== null && (
        <p
          className={cn(
            'rounded-lg px-3 py-2 text-sm',
            verdict.tone === 'within' ? 'bg-muted' : 'bg-amber-500/10 text-amber-800',
          )}
        >
          {projectedToday.toLocaleString()} kg for the day. {verdict.text}
        </p>
      )}

      {read.ok && ration === null && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          Set the species on this pond and we can tell you whether that is the right amount for the
          fish you are holding.
        </p>
      )}

      <Button onClick={save} disabled={!read.ok || create.isPending} className="h-11 w-full">
        {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save feed
      </Button>
    </div>
  );
}
