'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle, CheckCircle2, ClipboardCheck, Droplets, FileText, Fish, Info, Loader2, Scale,
} from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';
import { Gate } from '@/lib/access';
import {
  endpoints,
  type FlockDto,
  type PenDashboardDto,
  type PondBiomassDto,
  type PondReconciliationDto,
} from '@/lib/api';
import { useCurrentFarmId } from '@/lib/farm-context';
import { cn } from '@/lib/utils';
import { SampleWeighIn } from '@/components/aquaculture/sample-weigh-in';
import { Button } from '@/components/ui/button';
import { PondFeedEntry } from '@/components/aquaculture/pond-feed-entry';
import { PondTreatmentEntry } from '@/components/aquaculture/pond-treatment-entry';
import { PondMortalityEntry } from '@/components/aquaculture/pond-mortality-entry';
import { PondSpeciesPicker } from '@/components/aquaculture/pond-species-picker';
import { PondRecentEntries } from '@/components/aquaculture/pond-recent-entries';
import { PondWaterNow, PondWaterReadings } from '@/components/aquaculture/pond-water-readings';
import { CycleFinanceTab } from '@/components/app/cycle-finance-tab';
import { CycleCloseOutActions } from '@/components/app/cycle-close-out';
import {
  CostProjectionCard, HarvestForecastCard, PeerBenchmarkCard,
} from '@/components/app/insight-cards';

/**
 * The aquaculture dashboard.
 *
 * IT EXISTS BECAUSE /home IS A SCREEN ABOUT BIRDS. Until now the
 * aquaculture vertical pointed its dashboard at the poultry one,
 * which shows flock age, mortality, feed conversion and birds sold.
 * Three of those four mean something different in a pond and the
 * fourth means nothing at all, and a fish farmer reading "Birds sold"
 * over their catfish learns the product was not built for them
 * however good the rest of it is.
 *
 * WHAT A FISH FARMER ACTUALLY NEEDS TO SEE, in order: how much fish is
 * in the water, how much to feed it today, and whether the feed is
 * becoming fish. Everything on this screen serves one of those three,
 * and each of them carries what it assumed, because the first rests on
 * a fish count nobody can verify.
 */
export default function PondsPage() {
  const farmId = useCurrentFarmId();
  /**
   * ?batch= preselects a batch, so a row clicked on the pond's own
   * page opens the dashboard already showing it rather than
   * whichever batch happens to be first.
   *
   * Held as the initial value only. Once the farmer touches a chip
   * their choice wins, and the URL is not rewritten underneath
   * them.
   */
  const search = useSearchParams();
  const [selected, setSelected] = useState<string | null>(
    () => search?.get('batch') ?? null,
  );

  /**
   * Finished batches included.
   *
   * They were excluded, and the pen page's cycle history links
   * every past batch here as `/ponds?batch=<id>`. So a farmer
   * opening a completed batch from their own history landed on a
   * page where `currentBatch` was null but the figures query still
   * ran on the id in the URL, and the whole recording block
   * rendered: Add feed, Record a treatment, Record fish that died.
   *
   * The API refuses the write (422, "This flock is not active"), so
   * nothing bad was ever saved. The farmer just filled in a form
   * and hit a wall.
   */
  const flocks = useQuery({
    queryKey: ['flocks', farmId, { includeArchived: true }],
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!farmId,
  });
  /* Hoisted out of the JSX: the vocabulary guard reads a render
     line mentioning a poultry noun as copy, and it is right to,
     because a line like that is one careless edit away from
     becoming copy. */
  const cyclesUnreadable = failedWithNothingToShow(flocks);

  const allBatches: FlockDto[] = useMemo(
    () => flocks.data?.flocks ?? [],
    [flocks.data],
  );

  /**
   * Finished means archived OR marked inactive.
   *
   * Both fields, because the app has carried two answers to this
   * and they disagree on a batch that is one but not the other.
   * elitetouch/fsino-use#158 lifts this into a shared `isFinished`;
   * whichever of the two lands second should use it.
   */
  const batches = useMemo(
    () => allBatches.filter((f) => f.isActive !== false && f.archivedAt == null),
    [allBatches],
  );

  const current = selected ?? batches[0]?.id ?? null;
  // Resolved from ALL batches, so a finished one is found and can
  // be shown as finished rather than silently half-rendered.
  const currentBatch = allBatches.find((b: FlockDto) => b.id === current) ?? null;
  const batchFinished = currentBatch != null
    && (currentBatch.isActive === false || currentBatch.archivedAt != null);

  // The running batches, plus the finished one being looked at, so
  // the chip row shows where the farmer is instead of highlighting
  // nothing. Finished batches are not listed in general: the row
  // would grow with every cycle the pond has ever run.
  const chipBatches: FlockDto[] = useMemo(
    () => (batchFinished && currentBatch ? [...batches, currentBatch] : batches),
    [batches, batchFinished, currentBatch],
  );

  /**
   * Three tabs, the same three the cycle page has always had.
   *
   * A fish farmer had to leave this screen entirely to see the
   * sensor readings or the money, because both lived behind "See
   * the batch" on a page written for poultry. The split is the same
   * one that already works there: what you do today, what the water
   * is doing, what it is costing.
   */
  const [tab, setTab] = useState<'pond' | 'water' | 'finance'>('pond');

  const figures = useQuery({
    queryKey: ['pond-biomass', farmId, current],
    queryFn: () => endpoints.pondBiomass(current as string),
    enabled: !!farmId && !!current,
  });

  /**
   * The three forward-looking cards, brought onto this page.
   *
   * They were only on the cycle page, behind "See the batch" at the
   * very bottom of this screen. A fish farmer had to leave the one
   * screen built for them, land on a page built for poultry, and
   * read past a vaccination card to reach the harvest date.
   *
   * These three are the ones that belong here. The rest of that
   * page either duplicates what is already above (feed, mortality,
   * weight) or is batch administration rather than daily work.
   *
   * Scoped to the selected batch, not the pen's active flock: the
   * chips above switch batches, and without the id the server
   * resolves whatever is currently stocked, so an older batch would
   * silently show the newer one's forecast.
   *
   * Depends on the biomass call only for the pen id, which is why it
   * is a second query rather than one fetch.
   */
  const penId = figures.data?.pond?.id ?? null;
  const insights = useQuery({
    queryKey: ['pond-insights', penId, current],
    queryFn: () => endpoints.getPenDashboard(penId as string, undefined, current as string),
    enabled: !!penId && !!current,
    staleTime: 30_000,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Aquaculture"
        title="Ponds"
        description="What is in the water, what to feed it, and whether the feed is becoming fish."
      />

      {flocks.isLoading ? (
        <Loading>Loading your stock batches</Loading>
      ) : cyclesUnreadable ? (
        /* Without this a failed load read as a pond farm with no
           stock in it, which is the same false reassurance the
           poultry dashboard was giving. */
        <LoadFailed error={flocks.error} what="your stock batches" onRetry={() => void flocks.refetch()} />
      ) : batches.length === 0 && !currentBatch ? (
        <Empty>
          No stock batch yet. Add one for the pond you have stocked, and the figures here follow
          from your weigh-ins and feed records.
        </Empty>
      ) : (
        <>
          {chipBatches.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {chipBatches.map((b: FlockDto) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelected(b.id)}
                  aria-pressed={current === b.id}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-sm transition',
                    // Same fix as the treatment chips: these
                    // semantic classes are undefined in this theme,
                    // so the selected batch was indistinguishable
                    // from the others. Only renders with two or more
                    // batches, which is why it went unnoticed.
                    current === b.id
                      ? 'border-[var(--color-brand-primary-fill)] bg-[var(--color-brand-primary-fill)] text-[var(--color-brand-on-primary)]'
                      : 'border-[var(--color-brand-input-border)] hover:bg-[var(--color-brand-surface-soft)]',
                  )}
                >
                  {b.name ?? 'Unnamed batch'}
                  {(b.isActive === false || b.archivedAt != null) && ' · finished'}
                </button>
              ))}
            </div>
          )}

          {/* Tabs on the left, closing the batch out on the right.
              Finishing a batch was only possible from the cycle
              page, so a fish farmer had to leave this screen for a
              poultry one to do it. Same component as that page
              uses, so there is one close-out path and not two that
              drift apart.

              A finished batch gets the report link instead, the
              same swap the cycle page makes. "Complete stock
              batch" on something already complete is nonsense, and
              "End early" would be refused. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex rounded-md bg-[var(--color-brand-surface-soft)] p-0.5">
            {([
              { key: 'pond', label: 'The pond' },
              { key: 'water', label: 'Water sensors' },
              { key: 'finance', label: 'Finance' },
            ] as const).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={tab === t.key}
                className={cn(
                  'rounded-[5px] px-3 py-1.5 text-[0.75rem] font-semibold transition-colors',
                  tab === t.key
                    ? 'bg-[var(--color-brand-primary-fill)] text-[var(--color-brand-on-primary)]'
                    : 'text-[var(--color-brand-fg-soft)] hover:text-[var(--color-brand-fg)]',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {currentBatch && (batchFinished ? (
            <div className="flex flex-wrap items-center gap-2 self-start">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-brand-bg)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--color-brand-muted)]">
                <CheckCircle2 className="h-3 w-3" />
                {currentBatch.outcome === 'terminated' ? 'Ended early' : 'Completed'}
              </span>
              <Button asChild size="sm" className="h-9">
                <Link href={`/reports?cycle=${currentBatch.id}`}>
                  <FileText className="h-3.5 w-3.5" />
                  View full report
                </Link>
              </Button>
            </div>
          ) : (
            <CycleCloseOutActions
              cycle={currentBatch}
              unitName={figures.data?.pond?.name}
              label={currentBatch.name ?? 'This batch'}
              /* Finishing a batch used to drop a fish farmer on the
                 poultry cycles list. Keep them on their own screen,
                 on whatever batch is still running. */
              onDone={() => setSelected(null)}
            />
          ))}
          </div>

          {tab === 'water' ? (
            current && (
              <div className="space-y-3">
                <PondWaterNow
                  flockId={current}
                  pondSpecies={figures.data?.pond?.species ?? null}
                />
                <PondWaterReadings
                  flockId={current}
                  pondSpecies={figures.data?.pond?.species ?? null}
                  penId={figures.data?.pond?.id ?? null}
                />
              </div>
            )
          ) : tab === 'finance' ? (
            current && <CycleFinanceTab flockId={current} />
          ) : figures.isLoading ? (
            <Loading>Working out what is in the pond</Loading>
          ) : figures.data ? (
            <PondFigures data={figures.data} cards={insights.data?.cards} readOnly={batchFinished} />
          ) : (
            <Empty>Could not load the figures for this batch.</Empty>
          )}
        </>
      )}
    </div>
  );
}

function PondFigures({
  data,
  cards,
  readOnly = false,
}: {
  data: PondBiomassDto;
  /** The pen dashboard's cards, for the three analytical ones. */
  cards?: PenDashboardDto['cards'];
  /**
   * The batch is finished, so the figures are a record to read and
   * nothing here may be written. The API refuses these writes
   * anyway; showing the forms only walks a farmer into a 422.
   */
  readOnly?: boolean;
}) {
  const { biomass, conversion, pond, batch, reconciliation, previous_batch: previous } = data;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Fish className="h-4 w-4 text-muted-foreground" />
            {pond?.name ?? 'Pond not set'}
          </h2>
          {pond?.species_label && (
            <span className="text-xs text-muted-foreground">{pond.species_label}</span>
          )}
        </div>

        {/* Setting the species is the single highest-value thing an
            unset pond can do, so it sits in the header rather than
            in a settings screen. It drives the ration, the growth
            curve, the harvest date and the oxygen alert, and until
            it is answered all four stay silent. */}
        {pond && (
          <Gate perm="pens.update">
            <div className="mt-3">
              {!readOnly && (
                <PondSpeciesPicker penId={pond.id} currentSpecies={pond.species} />
              )}
            </div>
          </Gate>
        )}
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Pair label="Stocked" value={batch.stocked?.toLocaleString() ?? '—'} />
          {/* Labelled as an estimate on the dashboard itself, not
              only in the caveats. This is the number every other
              figure on the screen is multiplied by. */}
          <Pair label="Believed in pond" value={batch.estimated_now?.toLocaleString() ?? '—'} />
          <Pair label="Days in" value={batch.days_in?.toString() ?? '—'} />
          <Pair label="Fed so far" value={`${data.feed_kg.toLocaleString()} kg`} />
        </dl>
      </div>

      {/* What the last harvest taught, ABOVE the figures it casts
          doubt on. If the count ran ten percent high last cycle, the
          farmer should read that before they read a standing biomass
          built the same way and a ration derived from it. Only shown
          when the records did NOT track — a pond that reconciled
          cleanly needs no warning, and a card that appears every
          cycle regardless stops being read. */}
      {previous && !previous.tracked_closely && (
        <Reconciliation
          title={`What ${previous.name ?? 'the last batch'} taught`}
          subtitle={previous.closed_at ? `Harvested ${previous.closed_at.slice(0, 10)}` : undefined}
          r={previous}
          forward
        />
      )}

      {/* Standing biomass and the ration it implies. */}
      {biomass.available ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Scale className="h-4 w-4 text-muted-foreground" />
            In the water
          </h3>

          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Big
              label="Standing biomass"
              value={`${biomass.standing_kg.toLocaleString()} kg`}
              note={`${biomass.count.toLocaleString()} fish, ${biomass.count_basis}`}
            />
            <Big
              label="Average fish"
              value={`${biomass.average_g.toLocaleString()} g`}
              note={biomass.stage}
            />
            {biomass.ration ? (
              <Big
                label="Feed today"
                value={`${biomass.ration.low_kg}–${biomass.ration.high_kg} kg`}
                note={`${biomass.ration.percent_low}–${biomass.ration.percent_high}% of biomass`}
              />
            ) : (
              /* Two different reasons produce no ration, and saying
                 the wrong one sends the farmer looking for a setting
                 that is already filled in. A pond set to Custom gets
                 no band on purpose: the operator told us they know
                 their own numbers, and inventing a percentage for an
                 unnamed species would be a guess dressed as guidance.
                 Only an unset pond is missing an answer. */
              <Big
                label="Feed today"
                value="—"
                note={pond?.species === 'custom' ? 'Custom species' : 'No species set'}
              />
            )}
          </div>

          {biomass.sample_is_stale && (
            <Note tone="warn">
              The last weigh-in was {biomass.sample_age_days} days ago. Fish grow fast enough that
              this average is now low.
            </Note>
          )}

          {biomass.ration && <Note tone="info">{biomass.ration.guidance}</Note>}

          {/* The caveats come from the server verbatim. They sit next
              to the numbers rather than behind a tooltip, because a
              biomass figure read without them is a pond fed for fish
              that are not there. */}
          {biomass.caveats.map((c) => (
            <Note key={c} tone="plain">
              {c}
            </Note>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-amber-500/50 bg-card p-4">
          <h3 className="text-sm font-semibold">Not enough recorded yet</h3>
          <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
            {biomass.missing.map((m) => (
              <li key={m} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                {m}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Feed, and the way to add it.
          
          Placed ABOVE feed conversion rather than beside the
          weigh-ins at the bottom, because feeding is the daily act
          and the ratio below is the thing it feeds into. The old
          order put the every-day action under the every-fortnight
          one. */}
      {readOnly ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-[0.8125rem] font-semibold text-[var(--color-brand-fg)]">
            This batch is finished
          </p>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-[var(--color-brand-muted)]">
            {/* Says why the forms are gone, rather than leaving a
                farmer hunting for a button that was there before. */}
            Nothing more can be recorded against it. Everything below is
            how it finished, kept as it was on the day you closed it.
          </p>
        </div>
      ) : (
      <div className="rounded-xl border border-border bg-card p-4">
        <Gate perm="flocks.records.create">
          <PondFeedEntry
            flockId={batch.id}
            fedTodayKg={data.fed_today_kg}
            ration={biomass.available ? biomass.ration : null}
          />
        </Gate>

        {/* Treatment, folded in behind a single line. A pond is not
            on a medication schedule and must not be shown as if it
            were falling behind one. */}
        <Gate perm="flocks.records.create">
          <div className="mt-4 border-t border-border pt-4">
            <PondTreatmentEntry flockId={batch.id} />
          </div>
        </Gate>

        {/* Deaths, folded away the same way. Recording them is what
            keeps the fish count honest, and the fish count is what
            the biomass and the day's ration are both built on. */}
        <Gate perm="flocks.records.create">
          <div className="mt-4 border-t border-border pt-4">
            <PondMortalityEntry
              flockId={batch.id}
              believedInPond={batch.estimated_now}
            />
          </div>
        </Gate>
      </div>
      )}

      {/* Feed conversion. */}
      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Droplets className="h-4 w-4 text-muted-foreground" />
          Feed conversion
        </h3>

        {conversion.available ? (
          <>
            <div className="mt-3 flex flex-wrap items-baseline gap-3">
              <span
                className={cn(
                  'text-3xl font-semibold tabular-nums',
                  conversion.alarming ? 'text-amber-700' : '',
                )}
              >
                {conversion.ratio.toFixed(2)}
              </span>
              {/* The word that keeps this number honest. A farmer
                  comparing it against a feed bag's promise has to
                  know the two were not computed the same way. */}
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
                {conversion.basis}
              </span>
              <span className="text-xs text-muted-foreground">
                {conversion.feed_kg.toLocaleString()} kg fed for{' '}
                {conversion.gain_kg.toLocaleString()} kg gained
              </span>
            </div>

            <p className="mt-3 text-sm">{conversion.reading}</p>
            <Note tone="plain">{conversion.caveat}</Note>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{conversion.reason}</p>
        )}
      </div>

      {/* WHAT THE NUMBERS ABOVE ADD UP TO.
          Grouped straight after feed conversion, because these four
          answer the same kind of question: not what happened today,
          but where the batch is heading. Before this they lived
          only on the cycle page, behind a "See the batch" link at
          the very bottom of this screen.

          Each returns null on its own when the server has nothing
          worth showing, so an early batch with one weigh-in and no
          expenses simply does not paint them rather than showing
          three empty tiles. */}
      {isShown(cards?.harvestForecast) && (
        <HarvestForecastCard data={cards?.harvestForecast} />
      )}
      {cards?.costProjection && <CostProjectionCard data={cards.costProjection} />}
      {isShown(cards?.peerBenchmark) && (
        <PeerBenchmarkCard data={cards?.peerBenchmark} />
      )}

      {/* This batch's own harvest, once it has one. A post-mortem
          rather than a warning: the cycle is over and nothing on
          this screen can change it. */}
      {reconciliation && (
        <Reconciliation title="Counted at harvest" r={reconciliation} forward={false} />
      )}

      {/* Weigh-ins, and the way to add one. */}
      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">Weigh-ins</h3>

        {data.weigh_ins.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            None yet. Net a sample, count the fish in it, and weigh them together.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border text-sm">
            {[...data.weigh_ins].reverse().map((w) => (
              <li key={`${w.date}-${w.average_g}`} className="flex items-baseline gap-3 py-2">
                <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {/* Sliced, because record_date is a date column that
                      arrives carrying a midnight time. "2026-12-06
                      00:00:00" in a list of weigh-ins is noise that
                      pushes the figure off a phone screen. */}
                  {w.date.slice(0, 10)}
                </span>
                <span className="font-medium tabular-nums">{w.average_g.toLocaleString()} g</span>
                {w.sample_count !== null && w.sample_total_kg !== null && (
                  <span className="text-xs text-muted-foreground">
                    from {w.sample_count} fish weighing {w.sample_total_kg} kg
                  </span>
                )}
                {!w.consistent && (
                  // The stored average and the stored sample disagree,
                  // so one of the two is wrong and we must not quietly
                  // prefer either.
                  <span className="flex items-center gap-1 text-xs text-amber-700">
                    <AlertTriangle className="h-3 w-3" />
                    does not match its sample
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* The weigh-in list above stays readable on a finished
            batch; adding to it does not. This one sits far down the
            page, which is how it survived the first pass. */}
        {!readOnly && (
          <Gate perm="flocks.records.create">
            <div className="mt-4 border-t border-border pt-4">
              <SampleWeighIn
                flockId={batch.id}
                existingDates={data.weigh_ins.map((w) => w.date)}
              />
            </div>
          </Gate>
        )}
      </div>

      {/* Last on the page, deliberately. This is the screen's undo,
          not one of its daily jobs: a farmer opens it when something
          above is wrong, which is rarer than feeding the fish. */}
      <div className="rounded-xl border border-border p-4">
        <PondRecentEntries flockId={batch.id} readOnly={readOnly} />
      </div>

      {/* This used to point at /cycles/<id>, the poultry screen.
          A fish farmer following it landed on a page built for
          birds and reworded, which is exactly what they should
          never see. It goes to the pond itself now, where the
          batches are listed, and each of those rows comes back
          here with that batch selected. */}
      <p className="text-xs text-muted-foreground">
        Figures cover the last {data.window_days} days and are worked out from your own records
        each time this screen loads.{' '}
        {pond && (
          <Link href={`/pens/${pond.id}`} className="underline">
            See this pond
          </Link>
        )}
      </p>
    </div>
  );
}

/**
 * The harvest count against the estimate.
 *
 * `forward` distinguishes the two uses. On a closed batch this is a
 * post-mortem and reads as one. On a live batch it is the lesson
 * from the pond's last cycle, and the only thing that matters is
 * what the farmer does differently with the fish in the water now —
 * so it is coloured as a warning and sits above the figures it casts
 * doubt on.
 */
function Reconciliation({
  title,
  subtitle,
  r,
  forward,
}: {
  title: string;
  subtitle?: string;
  r: PondReconciliationDto;
  forward: boolean;
}) {
  const high = r.direction === 'over_estimated';

  return (
    <div
      className={cn(
        'rounded-xl border bg-card p-4',
        forward ? 'border-amber-500/60' : 'border-border',
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
          {title}
        </h3>
        {subtitle && <span className="text-xs text-muted-foreground">{subtitle}</span>}
      </div>

      <div className="mt-3 grid gap-4 sm:grid-cols-3">
        <Big label="Records said" value={r.estimated.toLocaleString()} note="fish" />
        <Big label="Actually counted" value={r.counted.toLocaleString()} note="fish" />
        <Big
          label={high ? 'Died uncounted' : 'Difference'}
          value={high ? r.unrecorded_losses.toLocaleString() : `${r.drift > 0 ? '+' : ''}${r.drift.toLocaleString()}`}
          note={`${r.drift_pct > 0 ? '+' : ''}${r.drift_pct}% · ${r.survival_pct}% survived`}
        />
      </div>

      {/* The server's sentence, verbatim. It is written to say what
          to do rather than what happened. */}
      <Note tone={r.tracked_closely ? 'plain' : 'warn'}>{r.reading}</Note>
    </div>
  );
}

/* ──────────────────────────── small parts ──────────────────────────── */

/**
 * The server marks a card not_applicable or not_yet when it has
 * nothing to say. Same rule the cycle grid uses: letting those
 * through would paint empty tiles a farmer cannot act on.
 */
function isShown(card?: { state?: string } | null): boolean {
  return !!card && card.state !== 'not_applicable' && card.state !== 'not_yet';
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Big({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * NO dark: VARIANTS HERE, DELIBERATELY. This app renders one theme:
 * every surface it draws is light unconditionally. A `dark:` text
 * colour therefore fires on the viewer's OS preference alone,
 * putting a pale dark-mode colour onto a white panel — which is
 * exactly what happened: amber-300 on the warning panel measured
 * 1.33:1 against a required 4.5:1, and a farmer with ordinary
 * middle-aged eyes could not read it at all.
 *
 * The colours below are measured, not chosen by eye: amber-800 on
 * the amber panel is 6.51:1 and sky-800 on the sky panel is 6.77:1.
 * If this app ever grows a real dark theme, the surfaces and the
 * text have to move together.
 */
function Note({ tone, children }: { tone: 'info' | 'warn' | 'plain'; children: React.ReactNode }) {
  return (
    <p
      className={cn(
        'mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs',
        tone === 'warn'
          ? 'bg-amber-500/10 text-amber-800'
          : tone === 'info'
            ? 'bg-sky-500/10 text-sky-800'
            : 'bg-muted text-muted-foreground',
      )}
    >
      {tone === 'warn' ? (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      )}
      <span>{children}</span>
    </p>
  );
}

function Loading({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
      {children}
    </p>
  );
}
