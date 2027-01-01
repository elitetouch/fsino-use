'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Warehouse, Wallet, TrendingUp, Plus, ClipboardList,
  ArrowRight, Sparkles, CheckCircle2, Pencil, Thermometer, History,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { StatCard } from '@/components/app/stat-card';
import { CyclePicker } from '@/components/app/cycle-picker';
import { CycleCardsGrid } from '@/components/app/cycle-cards-grid';
import { CycleWindowBanner } from '@/components/app/cycle-window-banner';
import { AlertsFeed } from '@/components/app/alerts-feed';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';
import { endpoints, type FarmDto, type FlockDto, type PenDto } from '@/lib/api';
import { Gate } from '@/lib/access';
import { useHydrated } from '@/lib/use-hydrated';
import { readUser } from '@/lib/auth';
import { readCurrentFarmId, useCurrentFarmId, writeCurrentFarmId } from '@/lib/farm-context';
import { readLastCycle, writeLastCycle } from '@/lib/last-cycle';
import { flocksKey } from '@/lib/query-keys';
import { useVertical } from '@/lib/vertical';
import { useStockIcon } from '@/components/app/stock-icon';

/**
 * Dashboard — cycle-aware.
 *
 * The mobile design organises everything around the current cycle. The
 * web translates that by leading the page with a cycle picker, then
 * showing the same cycle-results cards. Farm-level stats sit underneath
 * for quick context.
 *
 * If the farm has no cycles yet, we show a friendly onboarding nudge
 * instead of empty cards.
 */
export default function HomePage() {
  const hydrated = useHydrated();
  const router = useRouter();
  // Hydration-gated: localStorage does not exist on the server, so
  // rendering from it on the first client pass is a text mismatch —
  // React #418, which throws the server markup away and re-runs the
  // tree. Offline, that recovery is what turned a working page into
  // "a client-side exception has occurred".
  const __hydrated = useHydrated();
  const user = __hydrated ? readUser() : null;

  // /home is poultry's dashboard and irrigation lands here too, since
  // it has no dashboard of its own yet. The structural answer is that
  // irrigation gets one; until then, nothing on this screen should be
  // telling a plot grower about their birds.
  const { stockPlural, unit, unitPlural } = useVertical();
  const StockGlyph = useStockIcon();

  const farms = useQuery({ queryKey: ['farms'], queryFn: () => endpoints.listFarms() });

  useEffect(() => {
    if (!farms.data) return;
    const list = farms.data.farms;
    const first = list[0];
    if (!first) {
      router.replace('/setup/farm');
      return;
    }

    const current = readCurrentFarmId();
    // Repair a stored farm that is no longer one of theirs.
    //
    // Only the `!current` case used to be handled, so an id left over
    // from a membership that had been removed kept being sent as
    // X-Farm-ID for every query — the farmer saw empty screens with
    // no way to correct it except finding the switcher themselves,
    // while usePermissions had already quietly fallen back to the
    // first farm. The two disagreed about which farm they were on.
    const stillTheirs = current !== null && list.some((f) => f.id === current);
    if (!stillTheirs) writeCurrentFarmId(first.id);
  }, [farms.data, router]);

  // Reactive read — re-renders when localStorage flips so the
  // pens/flocks queries below actually fire after first-login
  // bootstrapping (the effect above writes the id; without this
  // hook the component never re-renders and `enabled` stays false).
  const currentFarmId = useCurrentFarmId();
  const farm: FarmDto | undefined =
    farms.data?.farms.find((f) => f.id === currentFarmId) ?? farms.data?.farms[0];


  const pens = useQuery({
    queryKey: ['pens', currentFarmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!currentFarmId,
  });

  const flocks = useQuery({
    queryKey: flocksKey(currentFarmId),
    queryFn: () => endpoints.listFlocks(),
    enabled: !!currentFarmId,
  });

  // Does this farm have CLOSED cycles?
  //
  // Deliberately a separate query rather than adding includeArchived to
  // the one above: `flocks` feeds the cycle switcher, total active birds
  // and the "Across N cycles" tile, all of which mean ACTIVE cycles.
  // Folding archived rows into it would inflate every one of them.
  //
  // Only fires once we know there is no active cycle, so a farm that is
  // mid-cycle — the normal case — never pays for the extra request.
  /*
   * Always fetched, not only when there is no active cycle.
   *
   * The cycle picker numbers each pen's cycles, and numbering needs
   * the finished ones: leave them out and a pen on its third flock
   * calls that flock "Cycle 1", renaming a batch the farmer already
   * has written down. This was feeding the picker the active-only
   * list above.
   *
   * Same query key as the cycle and reports pages, so React Query
   * serves all three from one cache entry.
   */
  const history = useQuery({
    queryKey: flocksKey(currentFarmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!currentFarmId,
  });
  const completedCount = (history.data?.flocks ?? []).filter((f) => f.archivedAt != null).length;

  // Hydration-safe read of the per-staff, per-farm last-visited cycle.
  // Starts null on the server, syncs once on mount when localStorage
  // is available. The (userId, farmId) tuple is the cache key so two
  // staff on the same farm — or the same staff on two farms — never
  // share memory.
  const [lastCycleId, setLastCycleId] = useState<string | null>(null);
  useEffect(() => {
    if (!currentFarmId || !user?.id) return;
    setLastCycleId(readLastCycle(currentFarmId, user.id));
  }, [currentFarmId, user?.id]);

  // Pick the current cycle. Order of preference:
  //   1. Last-visited (validated against the active flocks list — an
  //      archived/deleted id silently falls through so we never pin
  //      the dashboard to a cycle the server will refuse to load).
  //   2. Most-recently-placed flock — the sensible default for a
  //      first-visit user or anyone whose last cycle was archived.
  const cycle = useMemo<FlockDto | undefined>(() => {
    const items = flocks.data?.flocks ?? [];
    if (items.length === 0) return undefined;
    if (lastCycleId) {
      const remembered = items.find((f) => f.id === lastCycleId);
      if (remembered) return remembered;
    }
    return items.slice().sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))[0];
  }, [flocks.data, lastCycleId]);

  // If the remembered id no longer points at an active flock, purge
  // it so subsequent loads stop trying. (Also covers the case where
  // the user archived their last cycle from another device.)
  useEffect(() => {
    if (!currentFarmId || !user?.id || !lastCycleId) return;
    const items = flocks.data?.flocks ?? [];
    if (items.length > 0 && !items.some((f) => f.id === lastCycleId)) {
      writeLastCycle(currentFarmId, user.id, null);
      setLastCycleId(null);
    }
  }, [flocks.data, lastCycleId, currentFarmId, user?.id]);

  // Mirror the home-page selection into the last-cycle memory. This
  // covers the case where the user uses the CyclePicker on the home
  // page itself — the picker pushes to /cycles/[id] which records the
  // visit, but we also want the *default* the home page resolved on
  // first paint to be sticky if the user lingers and reloads.
  useEffect(() => {
    if (!currentFarmId || !user?.id || !cycle?.id) return;
    writeLastCycle(currentFarmId, user.id, cycle.id);
  }, [currentFarmId, user?.id, cycle?.id]);

  /*
   * DID THE FARM FAIL TO LOAD, OR IS IT GENUINELY EMPTY?
   *
   * Every figure below reads `?? []`, so before this the two were
   * indistinguishable: a 500 or a 403 on an archived farm rendered
   * "Active birds: 0 · Across 0 cycles" and then invited a farmer
   * with two and a half thousand birds to place their first flock.
   *
   * A query that errored but still holds cached data keeps showing
   * it: that is what the offline cache is for, and swapping real
   * figures for a warning on every blipped refetch would be its own
   * bug. Only no-data-and-failed is a lie worth interrupting for.
   */
  const farmUnreadable = failedWithNothingToShow(flocks) || failedWithNothingToShow(pens);

  const totalBirds = (flocks.data?.flocks ?? []).reduce(
    (s, f) => s + (f.currentBirds ?? f.placedBirds ?? 0),
    0,
  );
  const freePens = (pens.data?.pens ?? []).filter((p: PenDto) => p.occupancy?.status !== 'occupied').length;

  // Feed the "Avg FCR" and "Cost so far" stat cards with real numbers
  // for the currently-selected cycle. We reuse the report-summary
  // endpoint (which already computes FCR, placement cost and expenses
  // in one place) so those two tiles can never disagree with what the
  // Reports page shows for the same cycle. Enabled only when a cycle
  // is picked; the tiles render "—" during load / no-cycle.
  const cycleSummary = useQuery({
    queryKey: ['flock-report-summary', cycle?.id],
    queryFn: () => cycle ? endpoints.getFlockReportSummary(cycle.id) : Promise.resolve(null),
    enabled: !!cycle?.id,
  });

  const avgFcr = cycleSummary.data?.summary?.fcr ?? null;
  const costSoFar = cycleSummary.data?.summary?.totalCost ?? null;
  const costCurrency = cycleSummary.data?.flock?.currency ?? 'NGN';

  const fmtMoney = (n: number, ccy: string): string => {
    try {
      return new Intl.NumberFormat('en-NG', { style: 'currency', currency: ccy, maximumFractionDigits: 0 }).format(n);
    } catch {
      return `${ccy} ${Math.round(n).toLocaleString()}`;
    }
  };

  return (
    <div className="space-y-5">
      {/* Greeting + cycle picker */}
      <section className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-[var(--color-brand-primary-deep)]">
            {/* Clock-dependent, so held until after hydration. These
                pages are statically prerendered: the greeting and date
                baked into the HTML are whenever the BUILD ran, and
                rendering the real ones over them is React error #418 —
                a hydration mismatch that throws the server markup away
                and re-runs the tree, which on a page with no data
                escalates into "Application error". */}
            {hydrated ? `${pickGreeting()} · ${todayLabel()}` : '\u00a0'}
          </p>
          <h1 className="mt-1 text-[1.25rem] font-bold tracking-tight text-[var(--color-brand-fg)] sm:text-[1.375rem]">
            {user?.name?.split(' ')[0] ?? 'Welcome'}
            {farm ? ` · ${farm.name}` : ''}
          </h1>
        </div>
        {(flocks.data?.flocks ?? []).length > 0 && (
          <CyclePicker
            cycles={history.data?.flocks ?? flocks.data?.flocks ?? []}
            pens={pens.data?.pens ?? []}
            currentCycleId={cycle?.id}
          />
        )}
      </section>

      {/* Today's record CTA — front-and-centre so consistent daily logging
          is one tap away. Only renders when there's an active cycle to
          log against. Adapts to "Edit" copy when today already has at
          least one record. */}
      {cycle && (
        <Gate perm="flocks.records.create">
          <TodayRecordCTA cycle={cycle} />
        </Gate>
      )}

      {/* Early-warning alerts — silent when zero, so the dashboard stays
          calm on days with nothing wrong. Poll runs on a 60s interval
          server-side while the rule engine ticks hourly, which keeps
          the badge fresh without hammering the API. */}
      <AlertsFeed />

      {farmUnreadable && (
        <LoadFailed
          error={flocks.error ?? pens.error}
          what="this farm"
          onRetry={() => { void flocks.refetch(); void pens.refetch(); }}
        />
      )}

      {/* Stat row. Hidden when the farm could not be read, because
          every tile in it would read zero. */}
      {!farmUnreadable && (
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={StockGlyph} label={`Active ${stockPlural}`} value={totalBirds.toLocaleString()}
                  sub={`Across ${flocks.data?.flocks.length ?? 0} cycles`} tone="mint" />
        <StatCard icon={Warehouse}  label={unitPlural}   value={pens.data?.pens.length ?? 0}
                  sub={`${freePens} free for placement`} tone="sky" />
        <StatCard icon={TrendingUp} label="Avg FCR"
                  value={avgFcr !== null ? avgFcr.toFixed(2) : '—'}
                  sub={avgFcr !== null ? `Feed ÷ weight gain × ${stockPlural}` : 'Log feed + 2 weigh-ins'} tone="amber" />
        <StatCard icon={Wallet}     label="Cost so far"
                  value={costSoFar !== null && costSoFar > 0 ? fmtMoney(costSoFar, costCurrency) : '—'}
                  sub={costSoFar !== null && costSoFar > 0 ? 'Placement + operating' : 'Updates as you log expenses'} tone="rose" />
      </section>
      )}

      {/* Cycle results — same cards as /cycles/[id] */}
      {cycle ? (
        <>
          <PageHeader
            eyebrow="Current cycle"
            title={`Cycle results · ${cycle.breed}`}
            description={`${(cycle.ageDays ?? 0)} days old · ${cycle.placedBirds.toLocaleString()} ${stockPlural} placed`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {/* Pen climate shortcut — only useful when the cycle has
                    a pen attached (the climate page reads live PENKEEP
                    data via pen id). Hidden otherwise so we don't lead
                    the user to an "isn't attached to a pen" placeholder. */}
                {cycle.penId && (
                  <Button asChild variant="outline" size="sm" className="h-9">
                    <Link href={`/cycles/${cycle.id}?tab=climate`}>
                      <Thermometer className="h-3.5 w-3.5" />
                      {unit} climate
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm" className="h-9">
                  <Link href={`/cycles/${cycle.id}`}>
                    Open cycle
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            }
          />

          {/* The dashboard is the first screen most farmers open, so the
              deadline belongs here rather than only on the cycle page —
              ahead of the two quick-add buttons below that would
              otherwise walk them into a refusal. Renders nothing while
              the cycle is inside its window. */}
          <CycleWindowBanner flockId={cycle.id} window={cycle.writeWindow} />

          <CycleCardsGrid cycle={cycle} penId={cycle.penId ?? undefined} />

        </>
      ) : farmUnreadable ? null : (
        /* Only shown when the farm really is empty. On a failed load
           this told a farmer with a running cycle to start their
           first one. */
        <EmptyCycleNudge completedCount={completedCount} />
      )}

      {/* Quick add */}
      <section className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="flex-1">
            <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
              Daily logs, FCR &amp; cost analytics coming next
            </p>
            <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
              Feed, water, vaccines, mortality. Log in seconds, watch your margins grow.
            </p>
          </div>
          {/* "Log" needs an active cycle to land on — without one, the
              empty-state CTA above already invites them to place a flock,
              so we just hide this row's button. */}
          {cycle && (
            <Gate perm="flocks.records.create">
              <Button asChild size="sm" variant="outline">
                <Link href={`/cycles/${cycle.id}/record`}>
                  <ClipboardList className="h-3.5 w-3.5" />
                  Log
                </Link>
              </Button>
            </Gate>
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * Today's-record hero card — the dashboard's most-clicked button.
 *
 * Goal: zero friction for the daily logging habit. The card is the
 * first thing under the greeting; the right-side button is full-width
 * on mobile; status copy reflects whether anything's been logged today
 * so the user instantly knows whether they're adding or topping-up.
 *
 * Data: reads the per-month calendar query for the active cycle and
 * checks whether today's date has any records. Defensive `.slice(0,10)`
 * on the response date in case any legacy/cached calendar payload
 * carries a time component.
 */
function TodayRecordCTA({ cycle }: { cycle: FlockDto }) {
  const hydrated = useHydrated();
  const today = todayYmd();
  const month = today.slice(0, 7);
  const calendar = useQuery({
    queryKey: ['daily-record-calendar', cycle.id, month],
    queryFn: () => endpoints.getDailyRecordCalendar(cycle.id, month),
    staleTime: 30_000,
    enabled: !!cycle.id,
  });

  const todayEntry = calendar.data?.days.find(
    (d) => d.date.slice(0, 10) === today,
  );
  const todayRecordCount = todayEntry?.recordCount ?? 0;
  const todayHasRecord = todayRecordCount > 0;

  return (
    <section
      className={
        'flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5 ' +
        (todayHasRecord
          ? 'border-[var(--color-brand-primary)]/30 bg-[var(--color-brand-accent)]/40'
          : 'border-[var(--color-brand-primary)] bg-gradient-to-r from-[var(--color-brand-primary)] to-[var(--color-brand-primary-deep)] text-white shadow-[0_10px_30px_-15px_rgba(15,80,30,0.40)]')
      }
    >
      <span
        className={
          'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ' +
          (todayHasRecord
            ? 'bg-[var(--color-brand-primary)] text-[var(--color-brand-on-primary)]'
            : 'bg-white/20 text-white')
        }
      >
        {todayHasRecord
          ? <CheckCircle2 className="h-4.5 w-4.5" strokeWidth={2.4} />
          : <ClipboardList className="h-4.5 w-4.5" strokeWidth={2.4} />}
      </span>

      <div className="min-w-0 flex-1">
        <p
          className={
            'text-[0.65625rem] font-bold uppercase tracking-[0.16em] ' +
            (todayHasRecord ? 'text-[var(--color-brand-primary-deep)]' : 'text-white/80')
          }
        >
          Today&rsquo;s record
        </p>
        <p
          className={
            'mt-0.5 text-[0.875rem] font-bold tracking-tight ' +
            (todayHasRecord ? 'text-[var(--color-brand-fg)]' : 'text-white')
          }
        >
          {hydrated ? todayFullLabel() : '\u00a0'}
          {' · '}
          <span className={todayHasRecord ? 'text-[var(--color-brand-primary-deep)]' : 'text-white/90'}>
            {todayHasRecord
              ? `${todayRecordCount} ${todayRecordCount === 1 ? 'entry' : 'entries'} logged`
              : 'Not yet logged'}
          </span>
        </p>
        <p
          className={
            'mt-0.5 text-[0.71875rem] leading-snug ' +
            (todayHasRecord ? 'text-[var(--color-brand-muted)]' : 'text-white/80')
          }
        >
          {todayHasRecord
            ? 'Open today’s entry to update feed, water, vaccinations or weight.'
            : 'A daily log keeps FCR, mortality and margin trends accurate.'}
        </p>
      </div>

      <div className="sm:shrink-0">
        <Button
          asChild
          size="sm"
          className={
            'h-10 w-full sm:w-auto ' +
            (todayHasRecord
              ? ''
              : 'bg-[var(--color-brand-surface)] text-[var(--color-brand-primary-deep)] hover:bg-[var(--color-brand-surface-85)]')
          }
          variant={todayHasRecord ? 'outline' : undefined}
        >
          <Link href={`/cycles/${cycle.id}/record`}>
            {todayHasRecord
              ? <><Pencil className="h-3.5 w-3.5" /> Edit today&rsquo;s record</>
              : <><Plus className="h-3.5 w-3.5" /> Add today&rsquo;s record</>}
          </Link>
        </Button>
      </div>
    </section>
  );
}

/** Today as YYYY-MM-DD in the user's local timezone. */
function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Long-form today label, e.g. "Wed, Jun 4". */
function todayFullLabel(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric',
  });
}

/**
 * Shown when no cycle is running.
 *
 * `completedCount` distinguishes two situations the old copy collapsed
 * into one. A brand-new farm is being onboarded ("your first flock"). A
 * farm BETWEEN cycles has just finished one — telling it to place a
 * "first" flock while offering no route to the cycle it just closed
 * reads as if its records were wiped, which is exactly how the dashboard
 * looked the morning after a close-out.
 */
function EmptyCycleNudge({ completedCount = 0 }: { completedCount?: number }) {
  const StockGlyph = useStockIcon();
  const { cycle: cycleNoun } = useVertical();
  const cycleWord = (cycleNoun ?? 'cycle').toLowerCase();
  const hasHistory = completedCount > 0;

  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-10 text-center">
      <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <StockGlyph className="h-5 w-5" />
      </span>
      <p className="mt-4 text-[0.875rem] font-bold text-[var(--color-brand-fg)]">
        {hasHistory ? 'No cycle running right now' : 'No active cycle yet'}
      </p>
      <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
        {hasHistory
          ? `Your ${completedCount === 1 ? 'completed cycle is' : `${completedCount} completed cycles are`} still here. Place a new flock when you're ready.`
          : 'Place your first flock to start tracking feed, vaccines and margin.'}
      </p>
      <div className="mt-4 flex flex-col items-center justify-center gap-2 sm:flex-row">
        <Gate perm="flocks.create">
          <Button asChild size="sm">
            <Link href="/setup/flocks">
              <Plus className="h-3.5 w-3.5" />
              New {cycleWord}
            </Link>
          </Button>
        </Gate>
        {hasHistory && (
          <Button asChild size="sm" variant="outline">
            <Link href="/cycles">
              <History className="h-3.5 w-3.5" />
              View cycle history
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function pickGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function todayLabel(): string {
  return new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}
