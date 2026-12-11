'use client';

/**
 * Analytical cards — derived views over the raw event data.
 *
 * Neither card fabricates numbers. When the backend can't compute
 * something (no growth, no target, no peer cycles) it says so
 * explicitly instead of showing a zero or a plausible-looking guess.
 */

import { CalendarClock, Users, TrendingUp, TrendingDown, Minus, Receipt } from 'lucide-react';
import type {
  CostProjectionCardDto,
  HarvestForecastCardDto,
  PeerBenchmarkCardDto,
  PeerComparisonDto,
} from '@/lib/api';
import { cn } from '@/lib/utils';
import { capitaliseNoun, useVertical } from '@/lib/vertical';

/* ─────────────────── Harvest forecast (broilers only) ───────────────── */

export function HarvestForecastCard({ data }: { data?: HarvestForecastCardDto | null }) {
  if (!data || !data.summary) return null;
  const s = data.summary;

  // The "when" line — every branch reads the actual status, we never
  // fall through to "coming soon" text without a value to back it.
  const when = (() => {
    switch (s.status) {
      case 'ready':
        return { headline: 'Ready to harvest', tone: 'good' as const };
      case 'projected':
        return {
          headline: s.projectedMarketAgeDays !== null
            ? `About ${s.daysRemaining} day${s.daysRemaining === 1 ? '' : 's'} to go`
            : 'On the way',
          tone: 'neutral' as const,
        };
      case 'no_growth':
        return { headline: 'Not growing', tone: 'bad' as const };
      case 'insufficient_history':
        return { headline: 'Need another weigh-in', tone: 'neutral' as const };
      case 'no_weight':
        return { headline: 'No weigh-ins yet', tone: 'neutral' as const };
      case 'no_target':
        return { headline: 'No target size', tone: 'neutral' as const };
      case 'beyond_horizon':
        return { headline: 'Growing too slowly', tone: 'bad' as const };
      default:
        return { headline: '—', tone: 'neutral' as const };
    }
  })();

  const toneClass =
    when.tone === 'good' ? 'bg-emerald-100 text-emerald-800'
      : when.tone === 'bad' ? 'bg-rose-100 text-rose-800'
        : 'bg-[var(--color-brand-fg)] text-[var(--color-brand-on-fg)]';

  return (
    <article className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
            <CalendarClock className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
          <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
            Harvest forecast
          </p>
        </div>
        <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-[0.6875rem] font-bold', toneClass)}>
          {when.headline}
        </span>
      </div>

      <p className="mt-2 text-[0.78125rem] leading-snug text-[var(--color-brand-fg-soft)]">
        {s.note || 'Not enough data to project a harvest day yet.'}
      </p>

      {(s.growthRateGPerDay !== null || s.currentWeightG !== null || s.targetWeightG !== null) && (
        <div className="mt-3 grid grid-cols-3 gap-2 text-[0.6875rem]">
          <ForecastStat
            label="Size now"
            value={s.currentWeightG !== null ? `${(s.currentWeightG / 1000).toFixed(2)} kg` : '—'}
          />
          <ForecastStat
            label="Size to sell"
            value={s.targetWeightG !== null ? `${(s.targetWeightG / 1000).toFixed(2)} kg` : '—'}
          />
          <ForecastStat
            label="Gaining"
            value={s.growthRateGPerDay !== null ? `${s.growthRateGPerDay.toFixed(0)} g/day` : '—'}
          />
        </div>
      )}

      {s.projectedMarketAgeDays !== null && s.breedMarketAgeDays !== null && (
        <p className="mt-3 text-[0.6875rem] text-[var(--color-brand-muted)]">
          Projected day {s.projectedMarketAgeDays} · breed standard day {s.breedMarketAgeDays}
        </p>
      )}
    </article>
  );
}

function ForecastStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-[var(--color-brand-surface-soft)]/60 px-2 py-1.5">
      <p className="text-[0.625rem] font-bold uppercase tracking-wider text-[var(--color-brand-muted)]">{label}</p>
      <p className="mt-0.5 text-[0.75rem] font-bold text-[var(--color-brand-fg)]">{value}</p>
    </div>
  );
}

/* ──────────────────────── Peer benchmarking ─────────────────────────── */

export function PeerBenchmarkCard({ data }: { data?: PeerBenchmarkCardDto | null }) {
  // Peers here are the farm's OWN archived cycles (PeerCycleService
  // filters on farm_id), so a fish farm is measured against its own
  // past batches and the comparison is sound. Only the words were
  // poultry's.
  const { stock, breedLabel, cyclePlural } = useVertical();
  const stockWord = stock.toLowerCase();
  if (!data || !data.summary || data.summary.sampleSize === 0) return null;
  const s = data.summary;

  return (
    <article className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
            <Users className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
          <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
            Compared with your past {(cyclePlural ?? 'cycles').toLowerCase()}
          </p>
        </div>
        <span className="shrink-0 rounded-md bg-[var(--color-brand-fg)] px-2 py-0.5 text-[0.6875rem] font-bold text-[var(--color-brand-on-fg)]">
          {s.sampleSize} finished
        </span>
      </div>

      <p className="mt-2 text-[0.78125rem] leading-snug text-[var(--color-brand-fg-soft)]">
        {/* "the median of your last N completed cycles" was asking a
            farmer to know what a median is. The typical one says the
            same thing, and "breed" becomes Species on a fish farm. */}
        Your {stockWord} are <strong className="font-bold text-[var(--color-brand-fg)]">day {s.birdAge}</strong> old.
        {' '}This shows them against the typical figures from your last{' '}
        {s.sampleSize === 1
          ? `finished batch of the same ${breedLabel.toLowerCase()}`
          : `${s.sampleSize} finished batches of the same ${breedLabel.toLowerCase()}`}
        {' '}on this farm, at the same age.
      </p>

      <div className="mt-3 space-y-2">
        <ComparisonRow
          label="FCR"
          current={s.current?.fcr}
          median={s.peerMedian?.fcr}
          comparison={s.comparisons?.fcr}
          format={(v) => v.toFixed(2)}
          peerCount={s.peerMedian?.fcrPeers}
        />
        <ComparisonRow
          label={`${capitaliseNoun(stock)} weight`}
          current={s.current?.avgWeightG != null ? s.current.avgWeightG / 1000 : null}
          median={s.peerMedian?.avgWeightG != null ? s.peerMedian.avgWeightG / 1000 : null}
          comparison={s.comparisons?.weight}
          format={(v) => `${v.toFixed(2)} kg`}
          peerCount={s.peerMedian?.weightPeers}
        />
        <ComparisonRow
          label="Mortality"
          current={s.current?.mortalityPct}
          median={s.peerMedian?.mortalityPct}
          comparison={s.comparisons?.mortality}
          format={(v) => `${v.toFixed(1)}%`}
          peerCount={s.peerMedian?.mortalityPeers}
        />
      </div>

      {data.insights.length > 0 && (
        <p className="mt-3 text-[0.6875rem] leading-snug text-[var(--color-brand-muted)]">
          {data.insights[0]}
        </p>
      )}
    </article>
  );
}

function ComparisonRow({
  label,
  current,
  median,
  comparison,
  format,
  peerCount,
}: {
  label: string;
  current: number | null | undefined;
  median: number | null | undefined;
  comparison: PeerComparisonDto | null | undefined;
  format: (v: number) => string;
  peerCount: number | undefined;
}) {
  const Icon = comparison?.status === 'better' ? TrendingUp
    : comparison?.status === 'worse' ? TrendingDown
      : Minus;
  const iconClass = comparison?.status === 'better' ? 'text-emerald-700'
    : comparison?.status === 'worse' ? 'text-rose-700'
      : 'text-[var(--color-brand-muted)]';

  const empty = current == null || median == null;

  return (
    <div className="flex items-center justify-between gap-3 rounded-md bg-[var(--color-brand-surface-soft)]/60 px-3 py-2">
      <div className="min-w-0">
        <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-muted)]">
          {label}
        </p>
        {empty ? (
          <p className="mt-0.5 text-[0.6875rem] text-[var(--color-brand-muted)]">
            {current == null ? 'Not enough current data' : `No peer readings at day ${peerCount ?? 0}`}
          </p>
        ) : (
          <p className="mt-0.5 text-[0.75rem] text-[var(--color-brand-fg)]">
            You <strong className="font-bold">{format(current!)}</strong> · median {format(median!)} <span className="text-[var(--color-brand-muted)]">({peerCount ?? 0} peer{peerCount === 1 ? '' : 's'})</span>
          </p>
        )}
      </div>
      {!empty && comparison && (
        <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--color-brand-surface)] px-2 py-1 text-[0.6875rem] font-bold', iconClass)}>
          <Icon className="h-3 w-3" strokeWidth={2.5} />
          {comparison.deltaPct > 0 ? '+' : ''}{comparison.deltaPct.toFixed(1)}%
        </span>
      )}
    </div>
  );
}

/* ──────────────────────── Cost projection ───────────────────────────── */

/**
 * Cost projection — sum of ledger + placement cost with a straight-
 * line burn-per-day projection to end-of-cycle. Every branch here
 * mirrors a specific `status` from the backend projector; we never
 * invent a number when the projector said it couldn't compute one.
 */
export function CostProjectionCard({ data }: { data?: CostProjectionCardDto | null }) {
  const { stock } = useVertical();
  if (!data || !data.summary) return null;
  const s = data.summary;

  return (
    <article className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
            <Receipt className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
          <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
            Cost projection
          </p>
        </div>
        <CostStatusPill status={s.status} />
      </div>

      <p className="mt-2 text-[0.78125rem] leading-snug text-[var(--color-brand-fg-soft)]">
        {s.note || 'Log some costs and this will fill in.'}
      </p>

      {/* Per-currency totals — always honest, always shown when the
          ledger has anything in it (even if we can't project a total). */}
      {s.totalsByCurrency.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {s.totalsByCurrency.map((t) => (
            <span
              key={t.currency}
              className="rounded-md bg-[var(--color-brand-accent)] px-2.5 py-1 text-[0.71875rem] font-bold text-[var(--color-brand-primary-deep)]"
            >
              {t.currency} {formatMoney(t.spent)}
            </span>
          ))}
        </div>
      )}

      {/* Stats grid — only render tiles for figures the backend
          actually produced. `s.projectedTotal === null` means the
          projector refused, so the tile stays gone rather than
          showing "—". */}
      {(s.burnPerDay !== null || s.projectedTotal !== null || s.currentPerBird !== null) && s.primaryCurrency && (
        <div className="mt-3 grid grid-cols-3 gap-2 text-[0.6875rem]">
          <CostStat
            label="Spent each day"
            value={s.burnPerDay !== null ? `${s.primaryCurrency} ${formatMoney(s.burnPerDay)}` : '—'}
          />
          <CostStat
            label={`Each ${stock} so far`}
            value={s.currentPerBird !== null ? `${s.primaryCurrency} ${formatMoney(s.currentPerBird)}` : '—'}
          />
          <CostStat
            label={`Each ${stock} by harvest`}
            value={s.projectedPerBird !== null ? `${s.primaryCurrency} ${formatMoney(s.projectedPerBird)}` : '—'}
          />
        </div>
      )}

      {s.projectedTotal !== null && s.primaryCurrency && s.expectedCycleDays !== null && (
        <p className="mt-3 text-[0.6875rem] text-[var(--color-brand-muted)]">
          At this rate the whole batch will have cost{' '}
          <strong className="text-[var(--color-brand-fg)]">
            {s.primaryCurrency} {formatMoney(s.projectedTotal)}
          </strong>{' '}by day {s.expectedCycleDays}.
        </p>
      )}
    </article>
  );
}

function CostStatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    projected: { label: 'On track', cls: 'bg-[var(--color-brand-fg)] text-[var(--color-brand-on-fg)]' },
    burn_only: { label: 'Layer, no target', cls: 'bg-[var(--color-brand-fg)] text-[var(--color-brand-on-fg)]' },
    cycle_end: { label: 'End of cycle', cls: 'bg-emerald-100 text-emerald-800' },
    too_early: { label: 'Too early', cls: 'bg-amber-50 text-amber-800' },
    mixed_currency: { label: 'Mixed currency', cls: 'bg-amber-50 text-amber-800' },
    no_data: { label: 'No data', cls: 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]' },
  };
  const conf = map[status] ?? map.no_data;
  return (
    <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-[0.6875rem] font-bold', conf.cls)}>
      {conf.label}
    </span>
  );
}

function CostStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-[var(--color-brand-surface-soft)]/60 px-2 py-1.5">
      <p className="text-[0.625rem] font-bold uppercase tracking-wider text-[var(--color-brand-muted)]">{label}</p>
      <p className="mt-0.5 text-[0.75rem] font-bold text-[var(--color-brand-fg)]">{value}</p>
    </div>
  );
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat('en-NG', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}
