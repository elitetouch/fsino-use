'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { StockQuickRecord } from '@/components/cold-chain/stock-quick-record';
import { Gate } from '@/lib/access';
import { endpoints } from '@/lib/api';
import { useCurrentFarmId } from '@/lib/farm-context';
import { DEFAULT_CURRENCY } from '@/lib/currencies';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Quick record for a cold store.
 *
 * ITS OWN ROUTE, NOT A STEP IN A WIZARD, because cold chain has no
 * cycle. The poultry quick record hangs off /cycles/[id]/record, and
 * a cold room is monitored continuously: no placement, no age, no
 * harvest, nothing to hang a daily record on. What an operator does
 * repeatedly here is move stock through a door, so that is what the
 * fast door records.
 *
 * GATED ON pens.update, the same key that already governs moving
 * stock. A second key of its own was considered and left out: this
 * screen writes through the same four endpoints as the form behind
 * the same middleware, so a key here would gate the shortcut without
 * gating the capability, and a rule where a staff member may dispatch
 * fifty cartons through a form but not twenty through a sentence is
 * not one anybody would write down. If the voice door should be
 * switchable per person, the honest place is a permission key added
 * alongside the cold-chain group, and it belongs in the same change
 * as the one that opens that group.
 *
 * It loads the room list and everything in store, because the matcher
 * needs them and because matching client-side over data this operator
 * was already authorised to see is what keeps the voice path from
 * adding any query surface at all. No endpoint here takes operator
 * text.
 */
export default function ColdChainQuickRecordPage() {
  const farmId = useCurrentFarmId();
  const router = useRouter();

  const rooms = useQuery({
    queryKey: ['cold-rooms', farmId],
    queryFn: () => endpoints.listColdRooms(),
    enabled: !!farmId,
  });

  // in_store is the default on this endpoint, which is exactly what
  // the matcher should rank against: a consignment that was
  // dispatched last week must not be offered as something to dispatch
  // again.
  const batches = useQuery({
    queryKey: ['cold-batches', farmId],
    queryFn: () => endpoints.listColdChainBatches(),
    enabled: !!farmId,
  });

  const loading = rooms.isLoading || batches.isLoading;
  const roomList = rooms.data?.rooms ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Cold chain"
        title="Quick record"
        description="Say what moved in one sentence. Check it, then save."
      />

      <Gate
        perm="pens.update"
        fallback={
          <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
            You can see what is in store, but recording a movement needs permission to update
            rooms. Ask the farm owner.
          </p>
        }
      >
        {loading ? (
          <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading what is in store
          </div>
        ) : failedWithNothingToShow(rooms) ? (
          /* "Add a cold room first" on a farm that has several is
             worse than useless: it sends the operator to create a
             duplicate. */
          <LoadFailed
            error={rooms.error}
            what="your cold rooms"
            onRetry={() => { void rooms.refetch(); void batches.refetch(); }}
          />
        ) : roomList.length === 0 ? (
          <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
            Add a cold room first. Stock has to go somewhere, and the room is what its temperature
            record is judged against.
          </p>
        ) : (
          <StockQuickRecord
            rooms={roomList}
            inStore={batches.data?.batches ?? []}
            // Computed server-side across every status, which is the
            // point: a customer whose last delivery was dispatched
            // weeks ago must still be offered, or the next dispatch
            // to them gets a second spelling and neither can be
            // totalled.
            knownCustomers={batches.data?.known.customers ?? []}
            defaultCurrency={batches.data?.summary.currency ?? DEFAULT_CURRENCY}
            onUseForm={() => router.push('/cold-chain/batches')}
          />
        )}
      </Gate>
    </div>
  );
}
