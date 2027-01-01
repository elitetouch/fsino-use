'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';
import { FlockCard } from '@/components/app/flock-card';
import { endpoints, type FlockDto } from '@/lib/api';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { flocksKey } from '@/lib/query-keys';
import { useVertical } from '@/lib/vertical';
import { useStockIcon } from '@/components/app/stock-icon';

export default function FlocksPage() {
  const farmId = useCurrentFarmId();
  const { cycle, cyclePlural } = useVertical();

  const cycleWord = (cycle ?? 'cycle').toLowerCase();
  const cyclesWord = (cyclePlural ?? 'cycles').toLowerCase();
  const flocks = useQuery({
    queryKey: flocksKey(farmId),
    queryFn: () => endpoints.listFlocks(),
    enabled: !!farmId,
  });
  /* Hoisted out of the JSX: the vocabulary guard reads a
     render line mentioning a poultry noun as copy, and it is
     right to, because a line like that is one careless edit
     away from becoming copy. */
  const cyclesUnreadable = failedWithNothingToShow(flocks);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={cyclePlural ?? 'Cycles'}
        title={`All ${cyclesWord}`}
        description={`Every ${cycleWord} you have started, active and past.`}
        actions={
          <Gate perm="flocks.create">
            <Button asChild size="sm" className="h-10">
              <Link href="/setup/flocks">
                <Plus className="h-4 w-4" />
                New {cycleWord}
              </Link>
            </Button>
          </Gate>
        }
      />

      {flocks.isLoading ? (
        <SkeletonGrid />
      ) : cyclesUnreadable ? (
        /* A failed load used to fall through to the empty
           state, so a server error read as a farm with
           nothing in it. */
        <LoadFailed error={flocks.error} what={cyclePlural ? `your ${cyclePlural.toLowerCase()}` : undefined} onRetry={() => void flocks.refetch()} />
      ) : (flocks.data?.flocks ?? []).length === 0 ? (
        <Empty />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(flocks.data?.flocks ?? []).map((f: FlockDto) => (
            <FlockCard key={f.id} flock={f} />
          ))}
        </div>
      )}
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-48 animate-pulse rounded-2xl bg-[var(--color-brand-surface)]" />
      ))}
    </div>
  );
}

function Empty() {
  const { cycle, cyclePlural } = useVertical();
  const StockGlyph = useStockIcon();
  const cycleWord = (cycle ?? 'cycle').toLowerCase();
  const cyclesWord = (cyclePlural ?? 'cycles').toLowerCase();

  return (
    <div className="rounded-3xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-12 text-center">
      <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <StockGlyph className="h-5 w-5" />
      </span>
      <p className="mt-4 text-sm font-bold text-[var(--color-brand-fg)]">No {cyclesWord} yet</p>
      <p className="mt-1 text-xs text-[var(--color-brand-muted)]">Start your first {cycleWord} to begin tracking it.</p>
      <Gate perm="flocks.create">
        <Button asChild size="lg" className="mt-5">
          <Link href="/setup/flocks">
            <Plus className="h-4 w-4" /> Start a {cycleWord}
          </Link>
        </Button>
      </Gate>
    </div>
  );
}
