'use client';

import { useState } from 'react';
import { Loader2, Utensils } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import {
  BAG_KG,
  readFeed,
  rationVerdict,
  todayISO,
  type FeedUnit,
} from '@/lib/aquaculture/feed-entry';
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
  const today = todayISO();
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<FeedUnit>('kg');
  const [date, setDate] = useState(today);
  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const read = readFeed(amount, unit);
  const isToday = date === today;

  /**
   * Both of these are statements about TODAY, so both switch off the
   * moment the farmer back-dates the entry.
   *
   * fedTodayKg is today's running total and the ration is a
   * percentage of today's biomass. Adding Monday's feed to today's
   * total would be arithmetic about two different days, and judging
   * Monday's feed against today's ration is worse than useless: the
   * fish were smaller on Monday, so the correct amount was smaller
   * too, and we would be telling a farmer who fed correctly that
   * they overfed.
   */
  const projectedToday = isToday ? fedTodayKg + (read.ok ? read.kg : 0) : null;
  const verdict = projectedToday === null ? null : rationVerdict(projectedToday, ration);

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
        ...(isToday ? {} : { record_date: date }),
      });
    } catch {
      // The hook has already said so. Keep what they typed.
      return;
    }

    setAmount('');
    // The date deliberately survives the save. A farmer catching up
    // on a missed Monday usually has the morning and the evening
    // feed to enter, and resetting to today between them is how the
    // second one lands on the wrong day.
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
      {isToday ? (
        <p className="text-xs text-muted-foreground">
          {fedTodayKg > 0
            ? `${fedTodayKg.toLocaleString()} kg already recorded today. This adds to it.`
            : 'Nothing recorded today yet.'}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Recording for an earlier day. Today&rsquo;s total and the suggested amount do not apply
          to it.
        </p>
      )}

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
                  unit === u
                    ? 'bg-[var(--color-brand-primary-fill)] text-[var(--color-brand-on-primary)]'
                    : 'hover:bg-[var(--color-brand-surface-soft)]',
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
      {read.ok && verdict !== null && projectedToday !== null && (
        <p
          className={cn(
            'rounded-lg px-3 py-2 text-sm',
            verdict.tone === 'within' ? 'bg-muted' : 'bg-amber-500/10 text-amber-800',
          )}
        >
          {projectedToday.toLocaleString()} kg for the day. {verdict.text}
        </p>
      )}

      {read.ok && ration === null && isToday && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          Set the species on this pond and we can tell you whether that is the right amount for the
          fish you are holding.
        </p>
      )}

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Day this feed went in</span>
        <Input
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>

      <Button onClick={save} disabled={!read.ok || create.isPending} className="h-11 w-full">
        {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save feed
      </Button>
    </div>
  );
}
