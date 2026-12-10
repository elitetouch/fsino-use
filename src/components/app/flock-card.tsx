'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { FlockDto } from '@/lib/api';
import { cn } from '@/lib/utils';
import { capitaliseNoun, useVertical } from '@/lib/vertical';
import { useStockIcon } from '@/components/app/stock-icon';

/**
 * Active flock summary card — used in the dashboard grid + flocks list.
 *
 * Computes cycle progress from age vs production-type baseline:
 *   broiler      → 42 days
 *   cockerel     → 112 days  (16 weeks, middle of the 12-20 week trade)
 *   layer        → 72 weeks → 504 days
 *   dual_purpose → 120 days
 *
 * Cockerel is deliberately not 42: a male layer chick takes roughly
 * three times as long to reach sale weight as a broiler, so sharing the
 * broiler baseline would show every cockerel batch as 200%+ complete
 * within its first month.
 */
const CYCLE_BASELINES: Record<FlockDto['productionType'], number> = {
  broiler: 42,
  cockerel: 112,
  layer: 504,
  dual_purpose: 120,
};

export function FlockCard({ flock, className }: { flock: FlockDto; className?: string }) {
  const { stockPlural, cycle, usesTokens } = useVertical();
  const StockGlyph = useStockIcon();

  // THE PROGRESS BAR IS A POULTRY WINDOW AND NOTHING ELSE.
  //
  // CYCLE_BASELINES is keyed on production_type, which is 'broiler'
  // for every batch the setup wizard never asked about — so every
  // pond, bay and plot. A 90-day catfish batch therefore read
  // "Day 90/42", a full bar, and no days to go, on the card the
  // farmer sees first.
  //
  // Off poultry there is no published window to count down to, so
  // the card shows the day count and stops. An honest number with
  // nothing beside it beats a confident bar measuring the wrong
  // thing.
  const hasWindow = usesTokens;
  const baseline = CYCLE_BASELINES[flock.productionType] ?? 42;
  const age = flock.ageDays ?? 0;
  const pct = Math.min(100, Math.max(0, Math.round((age / baseline) * 100)));
  const remaining = Math.max(0, baseline - age);
  const birds = flock.currentBirds ?? flock.placedBirds ?? 0;

  return (
    <Link
      // /cycles/{id}, not /flocks/{id}. There is no /flocks/[id] route —
      // the cycle detail page has always lived under /cycles, which is
      // where the cycles list links. This card was the one place still
      // pointing at the old path, so every flock on /pens-flocks and
      // /flocks opened a 404.
      href={`/cycles/${flock.id}`}
      className={cn(
        'group block overflow-hidden rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] transition-all duration-300 hover:-translate-y-0.5 hover:border-[var(--color-brand-primary)]/40 hover:shadow-[0_20px_50px_-25px_rgba(15,80,30,0.20)]',
        className,
      )}
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
              <StockGlyph className="h-4 w-4" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
                {flock.breed}
              </p>
              {hasWindow && (
                <p className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted)]">
                  {labelForProduction(flock.productionType)}
                </p>
              )}
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-brand-muted-soft)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-brand-primary-deep)]" />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label={capitaliseNoun(stockPlural)} value={birds.toLocaleString()} />
          <Stat label="Day" value={hasWindow ? `${age}/${baseline}` : String(age)} />
        </div>

        {hasWindow && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[0.625rem] font-semibold text-[var(--color-brand-muted)]">
            <span>{cycle ?? 'Cycle'}</span>
            <span>{pct}%</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--color-brand-accent)]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[var(--color-brand-primary)] to-[var(--color-brand-primary-deep)] transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
          {remaining > 0 && (
            <p className="mt-1.5 text-[0.625rem] text-[var(--color-brand-muted)]">
              {remaining} days to go
            </p>
          )}
        </div>
        )}
      </div>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[0.625rem] font-bold uppercase tracking-[0.14em] text-[var(--color-brand-muted-soft)]">{label}</p>
      <p className="mt-0.5 text-[0.875rem] font-bold text-[var(--color-brand-fg)]">{value}</p>
    </div>
  );
}

function labelForProduction(t: FlockDto['productionType']): string {
  return t === 'broiler' ? 'Broiler' : t === 'layer' ? 'Layer' : 'Dual-purpose';
}
