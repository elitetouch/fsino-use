'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Loader2, Trash2 } from 'lucide-react';
import { endpoints, type DailyRecordDto } from '@/lib/api';
import { VoidDailyRecordDialog } from '@/components/record/void-daily-record-dialog';
import { Gate } from '@/lib/access';

/**
 * What has been recorded on this pond, and a way to take back a
 * mistake.
 *
 * THE POND SCREEN HAD NO UNDO. Feed, treatment and a weigh-in can
 * each be saved from this page in one tap, and none of them could
 * be corrected from it. A farmer who typed 80 kg instead of 8 had
 * silently moved the feed conversion ratio and the cost per fish,
 * with no way back except the cycle wizard on another screen.
 *
 * That matters more here than the one-tap convenience it pays for.
 * A wrong feed figure does not announce itself: it lands inside a
 * total, and the only symptom is a conversion ratio that looks
 * slightly off months later, by which time nobody remembers which
 * day was wrong.
 *
 * VOID, NOT DELETE. The backend soft-deletes with a reason and an
 * actor, so the row survives for the CSV a bank or co-op reviewer
 * reads, and drops out of every total. The rules are the server's,
 * not this component's: an owner or manager can void any row at any
 * time, and staff only their own, within ten minutes. The button is
 * shown either way, because a refusal that explains itself teaches
 * the rule better than a hidden control.
 */

/** The event kinds that can be recorded against a pond. */
const POND_EVENTS = new Set(['feed', 'treatment', 'weight', 'mortality', 'water']);

export function PondRecentEntries({
  flockId,
  readOnly = false,
}: {
  readonly flockId: string;
  /**
   * The batch is finished, so the list is history and the Void
   * button must go.
   *
   * The API refuses to void a record on a closed cycle
   * (farmsupport-innovation/fsino#161): changing one afterwards
   * would make the report disagree with the close-out figures
   * frozen beside it. Leaving the button up would walk a farmer
   * into that refusal.
   */
  readonly readOnly?: boolean;
}) {
  const [voiding, setVoiding] = useState<DailyRecordDto | null>(null);
  const qc = useQueryClient();

  const records = useQuery({
    queryKey: ['pond-records', flockId],
    queryFn: () => endpoints.listDailyRecords(flockId),
    enabled: flockId !== '',
  });

  // Voided rows never arrive: the server's soft-delete scope filters
  // them out of this list already.
  // Sorted by the day each record BELONGS to, not the moment it was
  // typed. The server orders by occurred_at, which is right for an
  // audit log and wrong for a farmer: back-dating three days of
  // catch-up entries in one sitting produces a list that reads
  // 7th, 8th, 10th, 3rd, 9th. Ties fall back to occurred_at so two
  // entries on one day keep a stable order.
  const rows = (records.data?.records ?? [])
    .filter((r) => POND_EVENTS.has(r.eventType))
    .sort((a, b) => {
      const d = dayOf(b.recordDate).localeCompare(dayOf(a.recordDate));
      return d !== 0 ? d : b.occurredAt.localeCompare(a.occurredAt);
    });

  if (records.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading entries
      </p>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <History className="h-4 w-4" />
          Recent entries
        </p>
        <p className="text-sm">Nothing recorded on this pond yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <History className="h-4 w-4" />
        Recent entries
      </p>

      <ul className="divide-y divide-[var(--color-brand-input-border)]">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="text-sm">
                <span className="tabular-nums">{dayOf(r.recordDate)}</span>
                {'  '}
                <span className="font-medium">{labelFor(r)}</span>
              </p>
              {r.createdByUser?.name && (
                <p className="text-xs">by {r.createdByUser.name}</p>
              )}
            </div>

            {/* Correction rows are frozen, matching the wizard: voiding
                one would rewrite history rather than undo an entry.

                There is no separate "delete records" permission. The
                real gate is the server's role rule (owner or manager
                any time, staff only their own and only within ten
                minutes); "can change a record" is the nearest client
                permission and keeps the button away from view-only
                staff. */}
            {r.correctionOfId == null && !readOnly && (
              <Gate perm="flocks.records.update">
                <button
                  type="button"
                  onClick={() => setVoiding(r)}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--color-brand-input-border)] px-2.5 py-1.5 text-xs transition hover:bg-[var(--color-brand-surface-soft)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Void
                </button>
              </Gate>
            )}
          </li>
        ))}
      </ul>

      <VoidDailyRecordDialog
        flockId={flockId}
        record={voiding}
        open={voiding !== null}
        onClose={() => setVoiding(null)}
        onVoided={async () => {
          setVoiding(null);
          // Both caches move: the list loses the row, and every figure
          // on this screen is recomputed without it.
          await Promise.all([
            qc.invalidateQueries({ queryKey: ['pond-records', flockId] }),
            qc.invalidateQueries({ queryKey: ['pond-biomass'] }),
          ]);
        }}
      />
    </div>
  );
}

/**
 * The day a record belongs to, as the farmer entered it.
 *
 * NOT A SLICE OF THE STRING. record_date is a date column holding
 * local midnight, and it serialises as "2026-12-07T23:00:00Z" for a
 * record the farmer filed on the 8th, because Nigeria is UTC+1.
 * Slicing those first ten characters shows every single record one
 * day early, which is both wrong and quietly so: the figure is
 * right, the date beside it is not, and nobody doubts a date.
 *
 * Read through Date, so the offset in the string is applied and the
 * day comes back in the reader's own zone, which for the farms this
 * serves is the zone the record was written in.
 */
function dayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);

  const pad = (n: number) => String(n).padStart(2, '0');

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A quantity the server sent as a decimal string.
 *
 * "180.000" formatted with toLocaleString stays "180.000", because
 * that method on a string does nothing. The farmer reads their
 * 180 g weigh-in as 180.000 g.
 */
function num(v: number | string | null): string | null {
  if (v === null) return null;
  const n = typeof v === 'number' ? v : Number(v);

  return Number.isFinite(n) ? n.toLocaleString() : null;
}

/**
 * One line describing what was recorded.
 *
 * Written per event kind rather than printing quantity and unit,
 * because the same two columns mean different things: 8 kg of feed
 * and a 230 g average fish are both a number and a unit, and only
 * the event type says which is which.
 */
function labelFor(r: DailyRecordDto): string {
  const qty = num(r.quantity);

  switch (r.eventType) {
    case 'feed':
      return qty === null ? 'Feed' : `${qty} ${r.unit ?? 'kg'} of feed`;
    case 'weight':
      return qty === null ? 'Weigh-in' : `Weigh-in, ${qty} g average`;
    case 'treatment': {
      const what = typeof r.itemType === 'string' && r.itemType !== '' ? r.itemType : 'Treatment';
      return what.replace(/_/g, ' ');
    }
    case 'mortality':
      return qty === null ? 'Deaths' : `${qty} dead`;
    case 'water':
      return 'Water quality';
    default:
      return r.eventType.replace(/_/g, ' ');
  }
}
