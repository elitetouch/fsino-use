'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Calendar, MapPin, Plus, CheckCircle2, FileText,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CyclePicker } from '@/components/app/cycle-picker';
import { CycleCardsGrid } from '@/components/app/cycle-cards-grid';
import { HarvestCard } from '@/components/app/harvest-card';
import { CycleWindowBanner } from '@/components/app/cycle-window-banner';
import { PenClimateWithHistory } from '@/components/app/pen-climate';
import { CycleFinanceTab } from '@/components/app/cycle-finance-tab';
import { CycleCloseOutActions } from '@/components/app/cycle-close-out';
import {
  endpoints,
  type FlockDto, type PenDto,
} from '@/lib/api';
import { formatCycleNumber, numberCyclesByPen } from '@/lib/cycle-history';
import { Gate } from '@/lib/access';
import { useCurrentFarmId } from '@/lib/farm-context';
import { readUser } from '@/lib/auth';
import { writeLastCycle } from '@/lib/last-cycle';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { flocksKey } from '@/lib/query-keys';
import { capitaliseNoun, useVertical } from '@/lib/vertical';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

type Tab = 'results' | 'climate' | 'finance';

/**
 * Cycle results — the live dashboard for one selected cycle (flock).
 *
 * Layout:
 *   - Dark green header strip with back link, picker, and tabs
 *     (Cycle results / Pen climate / Finance) mirroring the mobile bar.
 *   - Below the strip: cycle metadata row + 6-card grid in 2 columns
 *     on lg.
 *
 * Backend-data cards that don't yet have a feed render empty states so
 * the layout stays world-class while real numbers are wired in.
 */
export default function CycleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { unit: unitNoun, cycle: cycleNoun, run: runNoun } = useVertical();
  const unitWord = unitNoun.toLowerCase();
  const cycleWord = (cycleNoun ?? 'cycle').toLowerCase();
  const farmId = useCurrentFarmId();
  const router = useRouter();
  // ?tab=climate|results|finance lets the dashboard link straight to
  // the Pen climate tab. Falls back to 'results' for any unknown or
  // missing value.
  const search = useSearchParams();
  const initialTab: Tab = (() => {
    const v = search?.get('tab');
    return v === 'climate' || v === 'finance' ? v : 'results';
  })();
  const [tab, setTab] = useState<Tab>(initialTab);

  const flocks = useQuery({
    // Archived cycles are included deliberately: this page has to be
    // able to open a COMPLETED cycle, and an active-only list would
    // make it 404 on a cold load. Previously this shared a cache key
    // with /reports (which does include archived), so whether an
    // archived cycle rendered depended on which page you'd visited
    // first — the same URL worked or 404'd by navigation history.
    queryKey: flocksKey(farmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!farmId,
  });
  /* Hoisted out of the JSX: the vocabulary guard reads a render
     line mentioning a poultry noun as copy, and it is right to,
     because a line like that is one careless edit away from
     becoming copy. */
  const cyclesUnreadable = failedWithNothingToShow(flocks);

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });

  const cycle = (flocks.data?.flocks ?? []).find((f) => f.id === id);
  const pen: PenDto | undefined = (pens.data?.pens ?? []).find((p) => p.id === cycle?.penId);
  /*
   * Memoised because `?? []` builds a NEW array every render while the
   * query has no data, and that reference is a dependency of the memo
   * below, so the memo never memoised.
   */
  const allCycles: FlockDto[] = useMemo(() => flocks.data?.flocks ?? [], [flocks.data?.flocks]);

  /**
   * "Cycle 3 (2026)": the third batch placed in THIS pen, started
   * in 2026.
   *
   * This used to be the cycle's position in the farm-wide list,
   * across every pen, in whatever order the API returned. A pen's
   * first ever batch could read "Cycle 7" because six batches had
   * been placed in other houses. One rule now, shared with the
   * cycles list and the pen page, so the three agree.
   */
  const cycleLabel = useMemo(
    () => formatCycleNumber(runNoun ?? 'Cycle', numberCyclesByPen(allCycles).get(id)),
    [allCycles, id, runNoun],
  );

  // Remember the last cycle this user opened on this farm so the
  // dashboard can land them back here next time. Only write once we've
  // confirmed the cycle actually belongs to the active farm's flocks —
  // otherwise a deep-link to an archived/foreign id would poison the
  // memory and pin the user to a cycle that errors on read.
  useEffect(() => {
    if (!farmId || !cycle) return;
    const user = readUser();
    if (!user?.id) return;
    writeLastCycle(farmId, user.id, cycle.id);
  }, [farmId, cycle]);

  // Farm switched to one whose flocks don't include this cycle id —
  // e.g. the user was viewing a farm-A cycle and picked farm B in the
  // topbar. Bounce back to /cycles for the newly-selected farm rather
  // than render an empty picker + "not attached to a pen" placeholder.
  useEffect(() => {
    if (!farmId) return;
    if (flocks.isLoading || !flocks.data) return;
    if (!cycle) router.replace('/cycles');
  }, [farmId, flocks.isLoading, flocks.data, cycle, router]);

  return (
    <div className="space-y-5">
      {/* Header strip — the dark-green "Cycle results" bar from mobile.
          NOTE: no `overflow-hidden` here. The CyclePicker dropdown is
          absolutely-positioned and drops down PAST the section edge;
          a clipping ancestor (overflow-hidden) would chop the menu
          to an invisible sliver of white space. `rounded-xl` alone
          still clips the background fill via border-radius — we only
          lose decorative-overflow clipping, of which there is none. */}
      <section className="rounded-xl bg-[var(--color-brand-primary-dark)] text-[var(--color-brand-on-primary)] shadow-[0_10px_30px_-15px_rgba(15,80,30,0.40)]">
        <div className="px-4 py-3 sm:px-5">
          <div className="flex items-center justify-between gap-3">
            <Link
              href="/cycles"
              aria-label="All cycles"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-white/10 hover:bg-white/15"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <p className="text-[0.875rem] font-bold tracking-tight">Cycle results</p>
            <div aria-hidden className="h-8 w-8" />
          </div>

          <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
            <CyclePicker
              cycles={allCycles}
              pens={pens.data?.pens ?? []}
              currentCycleId={id}
            />
            {/* Tab strip */}
            <div className="flex rounded-md bg-black/15 p-0.5">
              {[
                { key: 'results',  label: 'Cycle results' },
                { key: 'climate',  label: `${unitNoun} climate` },
                { key: 'finance',  label: 'Finance' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key as Tab)}
                  className={cn(
                    'rounded-[5px] px-3 py-1.5 text-[0.71875rem] font-semibold transition-colors',
                    tab === t.key
                      ? 'bg-[var(--color-brand-surface)] text-[var(--color-brand-primary-dark)]'
                      : 'text-white/85 hover:text-white',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Body */}
      {flocks.isLoading ? (
        <CardSkeleton />
      ) : cyclesUnreadable ? (
        /* NOT <NotFound />. A failed load told the farmer this cycle
           does not exist, which is a different and more alarming
           claim than "could not load it". */
        <LoadFailed error={flocks.error} what="this cycle" onRetry={() => void flocks.refetch()} />
      ) : !cycle ? (
        <NotFound />
      ) : tab === 'climate' ? (
        pen ? (
          <PenClimateWithHistory penId={pen.id} penName={pen.name} flockId={cycle.id} />
        ) : (
          <PlaceholderTab
            title={`${capitaliseNoun(unitWord)} climate`}
            body={`This ${cycleWord} isn't attached to a ${unitWord} yet.`}
          />
        )
      ) : tab === 'finance' ? (
        <CycleFinanceTab flockId={cycle.id} />
      ) : (
        <ResultsTab cycle={cycle} pen={pen} cycleLabel={cycleLabel} />
      )}

      {/*
        The primary action, reachable without scrolling.
        
        "Add record" lived at the BOTTOM of this page, below every
        card, so on a phone the one thing a farmer opens this screen to
        do was several swipes away — and the cards above it are a
        report, which is read occasionally, where logging is daily.
        
        Phone only: from sm up the inline card is already on screen
        with everything else, and a bar there would cover content for
        no gain. Hidden on a closed or expired cycle for the same
        reason the inline card is — the backend refuses the write, so
        offering it walks the farmer into an error.
      */}
      {cycle && !cycle.archivedAt && cycle.writeWindow?.state !== 'locked' && (
        <Gate perm="flocks.records.create">
          <div
            className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface-85)] px-4 py-3 backdrop-blur-lg sm:hidden"
            style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <Button asChild size="block" className="h-12">
              <Link href={`/cycles/${cycle.id}/record`}>
                <Plus className="h-4 w-4" />
                Add record
              </Link>
            </Button>
          </div>
          {/* Clears the bar so the last card is never hidden under it. */}
          <div aria-hidden className="h-20 sm:hidden" />
        </Gate>
      )}
    </div>
  );
}

function ResultsTab({
  cycle,
  pen,
  cycleLabel,
}: {
  cycle: FlockDto;
  pen?: PenDto;
  cycleLabel: string;
}) {
  const {
    stockPlural,
    stockDrinksWater,
    hasVaccination,
    hasFeed,
    hasHarvest,
    cycle: cycleNoun,
    vertical,
  } = useVertical();

  /**
   * The list promises what the wizard will actually ask.
   *
   * It read "Log feed, water, mortality and vaccines for this
   * cycle" on every vertical. A pond gets neither of the last two:
   * the water step is gated on stockDrinksWater, and fish here
   * follow no vaccination programme. Naming them sends the farmer
   * into a wizard looking for steps that are not there, and the
   * pond-specific ones they do get go unmentioned.
   *
   * Built from the same flags the wizard gates on, so the sentence
   * cannot drift away from the steps again.
   */
  const cycleNounLower = (cycleNoun ?? 'cycle').toLowerCase();

  const recordKinds = [
    // 'feed' used to sit here unconditionally, so a grower was
    // promised a feed step on tomatoes. Harvest is what replaces it.
    ...(hasFeed ? ['feed'] : []),
    ...(hasHarvest ? ['harvest'] : []),
    ...(stockDrinksWater ? ['water'] : []),
    'mortality',
    ...(hasVaccination ? ['vaccines'] : []),
  ];
  const recordKindList = recordKinds.length > 1
    ? `${recordKinds.slice(0, -1).join(', ')} and ${recordKinds[recordKinds.length - 1]}`
    : recordKinds[0];

  const completedDate = cycle.validUntil ?? cycle.startDate;

  // A cycle is closed once the backend stamps archived_at — via
  // Complete cycle, End early, or the nightly auto-archive.
  const isArchived = cycle.archivedAt != null;

  // Paid-window state. A missing writeWindow means an older API build —
  // treat that as writable rather than locking someone out on deploy skew.
  const writeWindow = cycle.writeWindow;
  const isLocked = writeWindow?.state === 'locked';

  return (
    <>
      {/* Cycle meta row */}
      <article className="flex flex-col gap-3 rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
            <Calendar className="h-4 w-4" strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">{cycleLabel}</p>
            {/*
              Birds still in the pen, and how old they are, on the
              first line of the screen.
              
              Both already appear on the breed card, but that sits
              below the dates and the close-out buttons — so on a phone
              the two figures a farmer opens a cycle to check were
              under a scroll, behind information that changes once a
              cycle.
            */}
            <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
              {(cycle.currentBirds ?? cycle.placedBirds).toLocaleString()} {stockPlural.toLowerCase()}
              {cycle.ageDays != null && (
                <span className="font-semibold text-[var(--color-brand-muted)]">
                  {' · '}{cycle.ageDays} days old
                </span>
              )}
            </p>
            <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
              Started {fmtDate(cycle.startDate)}
              {completedDate && completedDate !== cycle.startDate ? ` · ends ${fmtDate(completedDate)}` : ''}
              {pen && (
                <>
                  {' · '}<MapPin className="inline h-3 w-3" /> {pen.name}
                </>
              )}
            </p>
          </div>
        </div>
        {/* A closed cycle is a finished record, not a live one. Offering
            "Complete cycle" on something already complete is nonsense,
            and "End early" would 404 against an archived flock — so the
            only action left is reading the report. */}
        {isArchived ? (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-brand-bg)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--color-brand-muted)]">
              <CheckCircle2 className="h-3 w-3" />
              {cycle.outcome === 'terminated' ? 'Ended early' : 'Completed'}
            </span>
            <Button asChild size="sm" className="h-9">
              <Link href={`/reports?cycle=${cycle.id}`}>
                <FileText className="h-3.5 w-3.5" />
                View full report
              </Link>
            </Button>
          </div>
        ) : (
          <div className="self-start sm:self-auto">
            {/* One close-out implementation, shared with the Ponds
                screen. The buttons, the sheet and the mutation used
                to live here, which meant a fish farmer could only
                finish a batch by coming to this poultry page. */}
            <CycleCloseOutActions
              cycle={cycle}
              unitName={pen?.name}
              label={cycleLabel}
            />
          </div>
        )}
      </article>

      {/* Directly under the header, above every card: a farmer must meet
          the deadline before they start working, not after. Renders
          nothing while the cycle is inside its window. */}
      <CycleWindowBanner flockId={cycle.id} window={writeWindow} />

      <CycleCardsGrid cycle={cycle} penId={pen?.id} />

      {/* Harvest, comparison and forecast, for the verticals that
          pick a crop. The server refuses a harvest on a farm that
          keeps animals, so there is nothing for this card to show
          on poultry or aquaculture and it is not rendered. */}
      {vertical === 'greenhouse' || vertical === 'irrigation' ? (
        <HarvestCard flockId={cycle.id} />
      ) : null}

      {/* Quick-add row — hidden on a closed OR expired cycle. The backend
          rejects writes in both cases, so showing the button would only
          walk the farmer into an error. For the expired case the banner
          above carries the reason and the renew button, which is the
          whole point: a refusal with no way out just stops the farm
          logging instead of paying. */}
      {!isArchived && !isLocked && (
      <section className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-4">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">Add today&rsquo;s record</p>
            <p className="text-[0.71875rem] text-[var(--color-brand-muted)]">
              Log {recordKindList} for this {cycleNounLower}.
            </p>
          </div>
          <Gate perm="flocks.records.create">
            <Button asChild size="sm">
              <Link href={`/cycles/${cycle.id}/record`}>
                <Plus className="h-3.5 w-3.5" />
                Add record
              </Link>
            </Button>
          </Gate>
        </div>
      </section>
      )}
    </>
  );
}

function PlaceholderTab({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-10 text-center">
      <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">{title}: coming soon</p>
      <p className="mx-auto mt-1 max-w-md text-[0.75rem] text-[var(--color-brand-muted)]">{body}</p>
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-40 animate-pulse rounded-xl bg-[var(--color-brand-surface)]" />
      ))}
    </div>
  );
}


/**
 * Close-out bottom sheet — two modes:
 *   - complete   → captures final bird count + avg weight so the P&L
 *                  reflects the true sale-day snapshot even if the last
 *                  weigh-in was earlier.
 *   - terminate  → reason picker + freeform notes. Reason categories
 *                  become filterable analytics later.
 * Both modes archive the flock and free the pen server-side.
 */

function NotFound() {
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-10 text-center">
      <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">Cycle not found</p>
      <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
        It may have been archived. Pick another cycle.
      </p>
      <Button asChild size="sm" className="mt-4">
        <Link href="/cycles">Back to cycles</Link>
      </Button>
    </div>
  );
}


