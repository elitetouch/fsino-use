'use client';

import { Sprout, CalendarCheck } from 'lucide-react';
import { Card, CardHeader } from '@/components/app/cycle-cards';
import { useVertical } from '@/lib/vertical';
import type { HarvestReportDto } from '@/lib/api';

/**
 * What a crop has yielded so far.
 *
 * WHY THIS EXISTS. A greenhouse cycle had no card of its own. It fell
 * through to the poultry set and was shown feed consumption, bird
 * weight, birds sold and a vaccination record, so the one number a
 * grower actually comes to the page for, how much has been picked,
 * was the only one missing.
 *
 * Totals are rendered per (crop, unit) line exactly as the API
 * returns them, never summed. Forty crates and twelve kilos do not
 * make fifty-two of anything.
 */
export function HarvestYieldCard({
  data,
  onEdit,
}: {
  data?: HarvestReportDto | null;
  onEdit?: () => void;
}) {
  const { cycle: cycleNoun } = useVertical();
  const lines = data?.totals.lines ?? [];
  const headline = data?.totals.headline ?? null;
  const pickingDays = data?.totals.picking_days ?? 0;
  const noun = (cycleNoun ?? 'cycle').toLowerCase();

  return (
    <Card>
      <CardHeader
        icon={Sprout}
        title="Harvest so far"
        rightSlot={
          headline ? (
            <span className="shrink-0 rounded-md bg-[var(--color-brand-fg)] px-2 py-0.5 text-[0.6875rem] font-bold text-[var(--color-brand-on-fg)]">
              {headline.describe}
            </span>
          ) : undefined
        }
      />

      <p className="mt-2 text-[0.78125rem] leading-snug text-[var(--color-brand-fg-soft)]">
        {lines.length === 0 ? (
          `Nothing picked from this ${noun} yet. Record a pick and the running total appears here.`
        ) : (
          <>
            Picked on{' '}
            <strong className="font-bold text-[var(--color-brand-primary-deep)]">
              {pickingDays} {pickingDays === 1 ? 'day' : 'days'}
            </strong>{' '}
            so far.
          </>
        )}
      </p>

      {lines.length > 0 && (
        <ul className="mt-4 space-y-2">
          {lines.map((l) => (
            <li
              /* crop AND unit: the same crop picked by weight and by
                 count is two lines, and keying on crop alone collapsed
                 them into one. */
              key={`${l.crop ?? 'crop'}-${l.unit}`}
              className="flex items-baseline justify-between gap-3 text-[0.78125rem]"
            >
              <span className="min-w-0 truncate text-[var(--color-brand-fg-soft)]">
                {l.crop ?? 'Crop'}
              </span>
              <span className="shrink-0 font-bold tabular-nums text-[var(--color-brand-fg)]">
                {l.describe}
              </span>
            </li>
          ))}
        </ul>
      )}

      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          className="mt-4 text-[0.75rem] font-bold text-[var(--color-brand-primary-deep)] underline-offset-2 hover:underline"
        >
          Record a pick
        </button>
      )}
    </Card>
  );
}

/**
 * When the first pick landed, and how that compares with the grower's
 * own previous runs of the same crop.
 *
 * Renders nothing at all until there IS a first pick. An empty
 * "days to first pick" tile invites a grower to read a zero as a
 * measurement.
 */
export function DaysToFirstPickCard({ data }: { data?: HarvestReportDto | null }) {
  const days = data?.days_to_first_pick ?? null;
  if (days === null) return null;

  return (
    <Card>
      <CardHeader
        icon={CalendarCheck}
        title="Days to first pick"
        rightSlot={
          <span className="shrink-0 rounded-md bg-[var(--color-brand-fg)] px-2 py-0.5 text-[0.6875rem] font-bold text-[var(--color-brand-on-fg)]">
            {days}
          </span>
        }
      />
      <p className="mt-2 text-[0.78125rem] leading-snug text-[var(--color-brand-fg-soft)]">
        The first pick came{' '}
        <strong className="font-bold text-[var(--color-brand-primary-deep)]">
          {days} {days === 1 ? 'day' : 'days'}
        </strong>{' '}
        after planting.
      </p>
    </Card>
  );
}
