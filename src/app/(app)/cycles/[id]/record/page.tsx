'use client';

import { use, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Lock } from 'lucide-react';
import { endpoints, type DailyRecordDto, type DailyRecordGuidance, type MyPreferencesDto } from '@/lib/api';
import { useMyPreferences } from '@/lib/use-preferences';
import { useVertical } from '@/lib/vertical';
import { useCurrentFarmId } from '@/lib/farm-context';
import { withSafeSections } from '@/lib/safe-guidance';
import { useOnline } from '@/lib/offline';
import { flocksKey } from '@/lib/query-keys';
import { CycleWindowBanner } from '@/components/app/cycle-window-banner';
import type { CycleWriteWindow } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useDailyRecordsForDate, pickRecord, pickAllRecords } from '@/lib/use-daily-record';
import { DatePickerStep } from '@/components/record/date-picker-step';
import { QuickRecord } from '@/components/record/quick-record';
import { lastFeedFromGuidance } from '@fsi/record-core';
import { FeedStep } from '@/components/record/steps/feed-step';
import { WaterStep } from '@/components/record/steps/water-step';
import { VaccinationStep } from '@/components/record/steps/vaccination-step';
import { TreatmentStep } from '@/components/record/steps/treatment-step';
import { BirdCountStep } from '@/components/record/steps/bird-count-step';
import { WeightStep } from '@/components/record/steps/weight-step';
import { EggCollectionStep, type EggCollectionData } from '@/components/record/steps/egg-collection-step';
import { EggSizeWeightStep } from '@/components/record/steps/egg-size-weight-step';

/**
 * Daily-record wizard for a single cycle.
 *
 *   URL: /cycles/[id]/record  (id = flockId — flocks ARE cycles)
 *
 * Step 0 is the date picker. Steps 1..N are the per-event forms
 * (feed, water, vaccination, treatment, bird_count, weight, eggs).
 * The dynamic step list is built from the AND of:
 *
 *   - Farm ceiling      (farm_settings.daily_record_config.<event>.enabled)
 *   - User preference   (my-farm-preferences.daily_record.<event>.include)
 *   - Production type   (eggs only shows for layer flocks)
 *
 * Because every step is its own POST (per the agreed "per-step POST
 * with auto-skip" model), quitting halfway keeps whatever you saved
 * so far. There is no implicit batch save at the end.
 *
 * Phase 1 (this commit): date picker + orchestrator + placeholder
 * shells for the 6 event steps. Phase 2 wires each step's real form.
 */
export default function RecordWizardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: flockId } = use(params);
  const router = useRouter();
  const farmId = useCurrentFarmId();
  const online = useOnline();

  // Selected date — defaults to today, drives both the calendar
  // selection and every step's POST payload (record_date).
  /*
   * Empty until after hydration, NOT `todayYmd()`.
   *
   * Initialising from the clock during render means the server HTML
   * carries the date it was generated on — and the service worker now
   * serves that HTML back on later days, so a document cached
   * yesterday hydrated against today's clock. React calls that a
   * mismatch (#418), throws the server markup away and re-runs the
   * tree; on a page whose data has not loaded that surfaces as
   * "Application error: a client-side exception has occurred".
   *
   * Empty renders the same on the server and on the first client pass,
   * so there is nothing to recover from.
   */
  const [selectedDate, setSelectedDate] = useState<string>('');
  useEffect(() => {
    setSelectedDate((d) => (d === '' ? todayYmd() : d));
  }, []);

  // Current step index. 0 = date picker; 1..N = event steps.
  const [stepIdx, setStepIdx] = useState(0);

  // Buffered egg-collection data for the layer sub-flow.
  //
  // The backend's eggs event validator (CreateFlockEventRequest::eggs)
  // requires payload.good on EVERY eggs row, so we can't POST the
  // collection step and the size/weight step as two independent rows.
  // Instead, when both steps are in the wizard, the collection step
  // stashes here and the size/weight step submits one combined event.
  // When the size/weight step isn't in the wizard at all (egg_metrics
  // disabled), the collection step POSTs directly — see its
  // `postDirectly` prop.
  const [eggsBuffer, setEggsBuffer] = useState<EggCollectionData | null>(null);

  // Guidance — drives the dynamic step list (which events the farm
  // allows) plus per-section hints for each event step.
  const guidance = useQuery({
    queryKey: ['daily-record-guidance', flockId],
    // Normalised on the way in, so every step below can read its own
    // section without each one guarding separately. A body missing a
    // section — from the offline cache, or an API that has not caught
    // up with a new step — used to take the whole screen down.
    queryFn: async () => withSafeSections(await endpoints.getDailyRecordGuidance(flockId)),
    staleTime: 60_000,
  });

  // The flock itself — needed to tell a CLOSED cycle apart from a failed
  // request. The backend rejects records on an archived flock with a 422,
  // which otherwise lands in the generic error branch below and tells the
  // farmer to "try refreshing" something that will never load.
  //
  // includeArchived is required here: without it an archived cycle simply
  // isn't in the response and we can't distinguish it from a bad id.
  const flocks = useQuery({
    queryKey: flocksKey(farmId, { includeArchived: true }),
    queryFn: () => endpoints.listFlocks({ includeArchived: true }),
    enabled: !!farmId,
  });
  const flock = flocks.data?.flocks.find((f) => f.id === flockId) ?? null;
  const isArchived = flock?.archivedAt != null;

  // Paid-window state. A missing writeWindow means an older API build —
  // treat as writable rather than blocking on deploy skew.
  const isLocked = flock?.writeWindow?.state === 'locked';

  // User prefs — `effectiveDailyRecord` is the AND of farm ceiling +
  // user choice that we want, already computed server-side.
  const prefs = useMyPreferences();

  // Calendar — drives the "has records on selected date" flag so the
  // CTA reads "Edit record" instead of "Add record" when the user
  // picks a green day.
  const calendarMonth = ymOf(selectedDate);
  const calendar = useQuery({
    queryKey: ['daily-record-calendar', flockId, calendarMonth],
    queryFn: () => endpoints.getDailyRecordCalendar(flockId, calendarMonth),
    staleTime: 30_000,
  });

  const hasRecordsOnSelectedDate = useMemo(() => {
    // Defensive normalisation — the backend now always returns
    // YYYY-MM-DD, but historical clients may have cached responses
    // with a different shape. Slice off any time component before
    // the equality check so the calendar's green tint and the
    // wizard's edit detection stay in sync.
    return !!calendar.data?.days.some(
      (d) => d.date.slice(0, 10) === selectedDate && d.recordCount > 0,
    );
  }, [calendar.data, selectedDate]);

  // EDIT mode — when the picked date already has records, fetch them
  // so each step can pre-fill from the matching row. Disabled until
  // we know the date has data (saves a roundtrip on the happy path
  // of "log today's record").
  const dayRecords = useDailyRecordsForDate(flockId, selectedDate, hasRecordsOnSelectedDate);
  const existingRecords = dayRecords.data?.records ?? [];

  // Are we waiting for the records query before we can mount a step?
  // Each step uses a useState lazy initializer to pre-fill from the
  // `existing` prop; that initializer runs once on mount. If we mount
  // the step before the records arrive, the initializer locks in the
  // empty default and the user sees an ADD-mode form even after the
  // records load. So we hold the step at a spinner until we have
  // them. The calendar tells us which days have data — we only block
  // when that flag says "yes" for the selected day.
  const editRecordsLoading = hasRecordsOnSelectedDate
    && (dayRecords.isLoading || (!dayRecords.data && !dayRecords.isError));

  /* ------------------------------------------------------------------ */
  /*  Dynamic step list                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * Every section present, whatever shape the body arrived in.
   *
   * Each step reads its own section directly, so one missing section
   * is not a missing hint — it is "Cannot read properties of
   * undefined" and the whole record screen replaced by an error.
   *
   * Done HERE rather than in queryFn because the two bodies most
   * likely to be the wrong shape never pass through queryFn: one
   * restored from the persisted offline cache, written by an older
   * build, and one put in the cache by the background warmer.
   */
  const {
    stockDrinksWater,
    hasFeed,
    hasVaccination,
    hasStockWeight,
    hasStockSales,
    stock,
  } = useVertical();

  const safeGuidance = useMemo(
    () => (guidance.data ? withSafeSections(guidance.data) : undefined),
    [guidance.data],
  );

  const stepList = useMemo(() => {
    if (!safeGuidance || !prefs.data) return null;
    return buildStepList(safeGuidance, prefs.data.preferences, {
      stockDrinksWater,
      hasFeed,
      hasVaccination,
      hasStockWeight,
      hasStockSales,
      stock,
    });
  }, [safeGuidance, prefs.data, stockDrinksWater]);

  const totalSteps = (stepList?.length ?? 0) + 1; // +1 for date picker

  /* ------------------------------------------------------------------ */
  /*  Navigation                                                        */
  /* ------------------------------------------------------------------ */

  const goBack = () => setStepIdx((i) => Math.max(0, i - 1));
  const goNext = () => setStepIdx((i) => i + 1);
  const exit = () => router.push(`/cycles/${flockId}`);

  /* ------------------------------------------------------------------ */
  /*  Render                                                            */
  /* ------------------------------------------------------------------ */

  // Loading state — keep the chrome simple, the actual steps render
  // inside StepShell so a centred spinner here is fine.
  if (flocks.isLoading) {
    return <FullPageSpinner />;
  }

  // Closed cycle reached by direct URL (bookmark, shared link, browser
  // history). The backend already refuses the write — this just says so
  // honestly and points at the thing the farmer can still do.
  if (isArchived) {
    return (
      <ClosedCycleNotice
        flockId={flockId}
        closedAt={flock?.archivedAt ?? null}
        onViewReport={() => router.push(`/reports?flock_id=${flockId}`)}
        onBack={() => router.push(`/cycles/${flockId}`)}
      />
    );
  }

  // Expired cycle reached by direct URL, or from a stale tab opened
  // before the window lapsed. The backend refuses the write; without this
  // that refusal arrives as a generic "couldn't load" error AFTER the
  // farmer has filled in the form, with no mention of renewal.
  //
  // Checked after isArchived so a deliberately closed-out cycle is never
  // told to renew.
  if (isLocked) {
    return (
      <ExpiredCycleNotice
        flockId={flockId}
        window={flock?.writeWindow}
        onBack={() => router.push(`/cycles/${flockId}`)}
      />
    );
  }

  // `selectedDate === ''` is the pre-hydration pass — see the state
  // declaration. It must render the same thing the server did, and the
  // server took this branch too.
  if (selectedDate === '' || guidance.isLoading || prefs.isLoading || !stepList) {
    return <FullPageSpinner />;
  }

  // `!guidance.data.flock` is part of the guard, not an optional chain
  // at the use site.
  //
  // Every read below goes through `guidance.data.flock.<field>`, and
  // the guard only checked that `data` existed — so a body without a
  // flock threw "Cannot read properties of undefined" and took the
  // whole screen down as "Application error: a client-side exception
  // has occurred". A payload we cannot use is a load failure, and it
  // belongs in the branch that already says so.
  // Keyed on whether there is USABLE DATA, not on whether the last
  // fetch failed.
  //
  // Saving a record invalidates this query. Offline the refetch then
  // fails, and gating on `isError` turned a screen that still had
  // perfectly good guidance into "this cycle isn't saved for offline
  // yet" — so a farmer could log one batch and then be locked out of
  // logging the next, by the act of logging the first.
  //
  // A failed refresh costs freshness. It must not cost the screen.
  if (!safeGuidance || !safeGuidance.flock) {
    // Offline needs its own words. "Try refreshing" is advice a farmer
    // in a pen with no signal cannot act on, and it reads as the app
    // being broken rather than as the one thing it genuinely cannot do
    // yet. The app warms this data in the background whenever it has
    // signal, so the honest instruction is simply: open it once with
    // signal and it will be here next time.
    return (
      <FullPageError
        title={online ? "Couldn't load this cycle" : 'This cycle isn\u2019t saved for offline yet'}
        message={online
          ? "We couldn't fetch the cycle's guidance. Try refreshing, or open this cycle from the cycles list."
          : 'Open it once while you have signal and it will work offline afterwards. Anything you have already recorded is safe and will upload by itself.'}
        onBack={() => router.push(`/cycles/${flockId}`)}
      />
    );
  }

  // Step 0 — date picker.
  if (stepIdx === 0) {
    return (
      <DatePickerStep
        flockId={flockId}
        value={selectedDate}
        onChange={setSelectedDate}
        onCancel={exit}
        onContinue={goNext}
        stepCount={totalSteps - 1}
        hasRecordsOnSelectedDate={hasRecordsOnSelectedDate}
        slot={
          // The fast path. Saving here writes the same payloads to the
          // same endpoints as the steps below, so a quick record and a
          // wizard record are indistinguishable once stored — this is
          // a second way in, not a second system.
          <QuickRecord
            flockId={flockId}
            recordDate={selectedDate}
            // Not optional-chained on purpose. `flock.current_birds` is
            // required on the guidance DTO, and a `?.` here would turn a
            // contract change into a silently disabled safety check —
            // the "more birds than you have" warning would just stop
            // firing, with nothing to notice it had.
            currentBirds={safeGuidance.flock.current_birds}
            // The same `effectiveDailyRecord` buildStepList reads, so
            // quick record and the wizard agree on what this farm
            // records. Without it quick record posted switched-off
            // events and the server refused them permanently.
            enabled={prefs.data?.preferences?.effectiveDailyRecord}
            // Same source the wizard's feed step pre-fills from, so a
            // quick record and a tapped-out one carry the ration and
            // brand forward identically.
            lastFeed={lastFeedFromGuidance(safeGuidance.sections.feed.last_entry)}
            // Same gate the wizard applies when it builds its step
            // list: eggs only exist for layer and mixed flocks.
            productionType={safeGuidance.flock.production_type}
            onSaved={() => router.replace(`/cycles/${flockId}?recorded=1`)}
            onUseWizard={goNext}
          />
        }
      />
    );
  }

  // After the last event step, redirect back to the cycle detail.
  if (stepIdx > stepList.length) {
    router.replace(`/cycles/${flockId}?recorded=1`);
    return <FullPageSpinner />;
  }

  // Hold the step at a spinner while we fetch the records that the
  // step's useState lazy initialiser needs to pre-fill from. See the
  // editRecordsLoading definition above for the race condition this
  // prevents.
  if (editRecordsLoading) {
    return <FullPageSpinner />;
  }

  // ── Real event steps ──────────────────────────────────────────────
  const currentStep = stepList[stepIdx - 1]!;
  const isLast = stepIdx === stepList.length;
  const sharedProps = {
    flockId,
    recordDate: selectedDate,
    guidance: safeGuidance,
    prefs: prefs.data!.preferences,
    stepIndex: stepIdx,
    stepCount: stepList.length,
    onBack: goBack,
    onCancel: exit,
    onContinue: goNext,
    onSkip: goNext,
  };

  // Whether an egg_metrics step follows the eggs collection step —
  // determines whether the collection step POSTs or stashes.
  const nextKind = stepList[stepIdx]?.kind;
  const eggsHasFollowUp = nextKind === 'egg_metrics';

  // Each step gets ALL matching records for its event_type so it can
  // decide between three branches:
  //   0 rows → ADD mode (fresh empty form)
  //   1 row  → EDIT pre-filled (no ambiguity)
  //   2+ rows → EntryPicker first, then edit-or-add per selection
  //
  // The synthetic egg_metrics step reads the eggs rows because
  // size/weight is extra payload on the same backend event_type.
  // For now we still pickRecord() there — eggs is one row per day
  // per moment, the figma assumes a single representative row.
  const existingListFor = (kind: StepKind): DailyRecordDto[] => {
    switch (kind) {
      case 'feed':        return pickAllRecords(existingRecords, 'feed');
      case 'water':       return pickAllRecords(existingRecords, 'water');
      case 'vaccination': return pickAllRecords(existingRecords, 'vaccination');
      case 'treatment':   return pickAllRecords(existingRecords, 'treatment');
      case 'bird_count':  return pickAllRecords(existingRecords, 'bird_count');
      case 'weight':      return pickAllRecords(existingRecords, 'weight');
      case 'eggs':        return pickAllRecords(existingRecords, 'eggs');
      case 'egg_metrics': return pickAllRecords(existingRecords, 'eggs');
      default:            return [];
    }
  };
  const existingList = existingListFor(currentStep.kind);

  switch (currentStep.kind) {
    case 'feed':
      return <FeedStep {...sharedProps} existingList={existingList} />;
    case 'water':
      return <WaterStep {...sharedProps} existingList={existingList} />;
    case 'vaccination':
      return <VaccinationStep {...sharedProps} existingList={existingList} />;
    case 'treatment':
      return <TreatmentStep {...sharedProps} existingList={existingList} />;
    case 'bird_count':
      return <BirdCountStep {...sharedProps} existingList={existingList} />;
    case 'weight':
      return <WeightStep {...sharedProps} existingList={existingList} isLast={isLast} />;
    case 'eggs':
      return (
        <EggCollectionStep
          {...sharedProps}
          existingList={existingList}
          postDirectly={!eggsHasFollowUp}
          onCollect={setEggsBuffer}
          isLast={isLast}
        />
      );
    case 'egg_metrics':
      // egg_metrics still uses the single-record path — the day has
      // at most one canonical eggs row to attach size/weight to.
      return (
        <EggSizeWeightStep
          {...sharedProps}
          existing={pickRecord(existingRecords, 'eggs')}
          pendingCollection={eggsBuffer}
          isLast={isLast}
        />
      );
    default:
      // Defensive — buildStepList only emits the kinds above. If a
      // future kind sneaks in we render the placeholder so navigation
      // isn't blocked.
      return (
        <StepPlaceholder
          label={currentStep.label}
          stepIndex={stepIdx}
          stepCount={stepList.length}
          onBack={goBack}
          onCancel={exit}
          onSkip={goNext}
          onContinue={goNext}
        />
      );
  }
}

/* ================================================================== */
/*  Dynamic step builder                                               */
/* ================================================================== */

/**
 * Internal step kinds. Most map 1:1 to a backend event_type, but
 * `egg_metrics` is synthetic — it's part of the eggs event, just
 * captured in its own UI step. The orchestrator buffers the
 * collection result and the size/weight step submits the combined
 * row.
 */
type StepKind =
  | 'feed'
  | 'water'
  | 'vaccination'
  | 'treatment'
  | 'bird_count'
  | 'weight'
  | 'eggs'
  | 'egg_metrics';

interface WizardStep {
  kind: StepKind;
  label: string;
}

/**
 * Compute which event steps to show, in what order. Mirrors the
 * mobile figma's section ordering: feed → water → vaccination →
 * treatment → bird_count → bird weight → egg collection → egg
 * size/weight (the last two layer-only).
 *
 * A step is included when ALL of:
 *   1. The user's `effectiveDailyRecord.<event>.include` is true
 *      (which already factors in the farm ceiling — see
 *      PreferenceSchema::effectiveDailyRecord on the backend).
 *   2. For `eggs` and `egg_metrics`, the flock's production_type is
 *      'layer' or 'mixed' — broilers never see them even with the
 *      preference on (the farm ceiling enforces this server-side too).
 *
 * `bird_count` appears when any of its sub-flags (dead/culled/sold/
 * lost) are on — even one justifies the step.
 *
 * `egg_metrics` is only shown when `eggs.include` is also on (because
 * the size/weight payload piggy-backs on the eggs event, which
 * requires payload.good).
 */
function buildStepList(
  guidance: DailyRecordGuidance,
  prefs: MyPreferencesDto,
  /**
   * The vertical's capabilities, passed as one object rather than a
   * growing list of booleans. Five of these had to be threaded in at
   * once; a sixth should not change this signature again.
   */
  caps: {
    stockDrinksWater: boolean;
    hasFeed: boolean;
    hasVaccination: boolean;
    hasStockWeight: boolean;
    hasStockSales: boolean;
    stock: string;
  },
): WizardStep[] {
  const {
    stockDrinksWater,
    hasFeed,
    hasVaccination,
    hasStockWeight,
    hasStockSales,
    stock,
  } = caps;
  const stockWord = stock.charAt(0).toUpperCase() + stock.slice(1);
  // `?? {}` because this is reached with whatever the cache held.
  //
  // Every line below does `eff.<section>?.include`, which throws the
  // moment `eff` itself is undefined — and the persisted query cache
  // can hand back a preferences body written by an older build, or a
  // server that has not sent this field yet. That crashed the record
  // screen outright as "Application error". An empty object yields no
  // event steps, which is a degraded wizard rather than a dead one,
  // and quick record is unaffected: it reads the same field and treats
  // absent as "allow everything, let the server decide".
  const eff = prefs.effectiveDailyRecord ?? {};
  const type = guidance.flock.production_type;
  const isLayerOrMixed = type === 'layer' || type === 'mixed';

  const steps: WizardStep[] = [];

  // Same rule as water below, and for the same reason: a greenhouse
  // created before these flags existed already has feed switched on
  // in its stored preferences, so gating the settings screen alone
  // would have kept asking a grower how much Starter, Grower or
  // Finisher the tomatoes ate today.
  if (eff.feed?.include && hasFeed) {
    steps.push({ kind: 'feed', label: 'Feed consumption' });
  }
  // THE VERTICAL DECIDES WHETHER THIS QUESTION EXISTS, not the
  // preference. An aquaculture farm created before this flag landed
  // can already have water switched on in its settings, so reading
  // the preference alone would keep asking a pond how much water it
  // was given today.
  if (eff.water?.include && stockDrinksWater) {
    steps.push({ kind: 'water', label: 'Water consumption' });
  }
  if (eff.vaccination?.include && hasVaccination) {
    steps.push({ kind: 'vaccination', label: 'Vaccination' });
  }
  if (eff.treatment?.include)   steps.push({ kind: 'treatment',   label: 'Treatment' });

  // Bird count appears when any of its sub-flags are on. The figma's
  // step shows all four sub-fields together, so we don't split them.
  const bc = eff.bird_count ?? {};
  // `sold` only counts toward opening the step where the stock itself
  // is what gets sold. A greenhouse sells tomatoes, not plants.
  const countsSold = !!bc.sold && hasStockSales;
  if (bc.dead || bc.culled || countsSold || bc.lost) {
    // Label was the literal "Bird count" on every vertical.
    steps.push({ kind: 'bird_count', label: `${stockWord} count` });
  }

  if (eff.bird_weight?.include && hasStockWeight) {
    steps.push({ kind: 'weight', label: `${stockWord} weight` });
  }

  // Layer-only steps. Three gates:
  //   1. Production type must include eggs (layer or mixed).
  //   2. User preference must include them.
  //   3. The flock must be old enough to lay — under that age the
  //      backend hard-rejects eggs POSTs with a clear message
  //      ("Egg records can only be recorded from 16 weeks of age"),
  //      so showing the step would just lead the user to a 422.
  //      Skipping the step keeps the wizard short and honest.
  //
  // eggs.include also gates the metrics step because the metrics
  // step's POST payload reuses the buffered collection's `good`
  // count.
  if (isLayerOrMixed && eff.eggs?.include && flockCanLayEggs(guidance)) {
    steps.push({ kind: 'eggs', label: 'Egg collection' });

    const em = eff.egg_metrics ?? {};
    if (em.track_size || em.track_weight) {
      steps.push({ kind: 'egg_metrics', label: labelForEggMetrics(em) });
    }
  }

  return steps;
}

/**
 * Layers start laying around 16 weeks (112 days). Below that, the
 * `eggs` POST is hard-rejected server-side
 * (FlockDailyRecordController::store) — the wizard mirrors that gate
 * so the user never sees a step that can't be saved.
 *
 * Keep this constant in sync with the backend's
 * DailyRecordGuidanceService::LAYER_LAY_START_WEEK.
 */
const LAYER_LAY_START_DAYS = 16 * 7;

function flockCanLayEggs(guidance: DailyRecordGuidance): boolean {
  return (guidance.flock.current_age_days ?? 0) >= LAYER_LAY_START_DAYS;
}

function labelForEggMetrics(em: { track_size?: boolean; track_weight?: boolean }): string {
  if (em.track_size && em.track_weight) return 'Egg size and weight';
  if (em.track_size) return 'Egg size';
  return 'Egg weight';
}

/* ================================================================== */
/*  Placeholder step (Phase 2 replaces this with real forms)           */
/* ================================================================== */

function StepPlaceholder({
  label, stepIndex, stepCount, onBack, onCancel, onSkip, onContinue,
}: {
  label: string;
  stepIndex: number;
  stepCount: number;
  onBack: () => void;
  onCancel: () => void;
  onSkip: () => void;
  onContinue: () => void;
}) {
  // Lazy import to avoid the placeholder pulling icons into every
  // future step component's bundle.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { StepShell } = require('@/components/record/wizard-shell') as typeof import('@/components/record/wizard-shell');
  return (
    <StepShell
      sectionIcon={<span className="text-[0.875rem]">🌱</span>}
      sectionLabel={label}
      stepIndex={stepIndex}
      stepCount={stepCount}
      onBack={onBack}
      onCancel={onCancel}
      onSkip={onSkip}
      onContinue={onContinue}
    >
      <div className="rounded-2xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-8 text-center">
        <h2 className="text-[0.9375rem] font-extrabold tracking-tight text-[var(--color-brand-fg)]">
          {label}
        </h2>
        <p className="mt-1.5 text-[0.75rem] leading-snug text-[var(--color-brand-muted)]">
          This step has no form yet. Tap Continue or Skip to move on.
        </p>
      </div>
    </StepShell>
  );
}

/* ================================================================== */
/*  Full-page states                                                   */
/* ================================================================== */

function FullPageSpinner() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-[var(--color-brand-surface)]">
      <Loader2 className="h-6 w-6 animate-spin text-[var(--color-brand-primary)]" />
    </div>
  );
}

/**
 * Terminal state for a cycle that has already been closed out.
 *
 * Deliberately not phrased as an error: nothing failed, and the previous
 * copy ("Try refreshing") invited a retry that can never succeed.
 */
/**
 * Full-page stop for a cycle whose paid window has lapsed.
 *
 * Wraps the same CycleWindowBanner the cycle page uses rather than
 * restating the copy — two hand-written versions of "your cycle expired"
 * drift, and the one nobody looks at is the one that ends up wrong.
 */
function ExpiredCycleNotice({
  flockId, window, onBack,
}: {
  flockId: string;
  window?: CycleWriteWindow;
  onBack: () => void;
}) {
  const router = useRouter();

  return (
    <div className="flex min-h-svh items-center justify-center bg-[var(--color-brand-surface)] p-6">
      <div className="w-full max-w-[460px]">
        <CycleWindowBanner
          flockId={flockId}
          window={window}
          // Renewing from here should drop the farmer straight into the
          // record they came to write, not leave them on a dead screen.
          onRenewed={() => router.refresh()}
        />
        <button
          type="button"
          onClick={onBack}
          className="mt-3 inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--color-brand-border)] px-4 text-[0.78125rem] font-bold text-[var(--color-brand-fg)] hover:bg-[var(--color-brand-surface-soft)]"
        >
          Back to cycle
        </button>
      </div>
    </div>
  );
}

function ClosedCycleNotice({
  flockId, closedAt, onViewReport, onBack,
}: {
  flockId: string;
  closedAt: string | null;
  onViewReport: () => void;
  onBack: () => void;
}) {
  void flockId;
  return (
    <div className="flex min-h-svh items-center justify-center bg-[var(--color-brand-surface)] p-6">
      <div className="max-w-[420px] rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-6 text-center">
        <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Lock className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <h1 className="mt-4 text-[1rem] font-extrabold text-[var(--color-brand-fg)]">
          This cycle is closed
        </h1>
        <p className="mt-1.5 text-[0.78125rem] text-[var(--color-brand-muted)]">
          {closedAt
            ? `It was completed on ${fmtDate(closedAt)}, so no new records can be added.`
            : 'It has been completed, so no new records can be added.'}{' '}
          Its results are still available in full.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={onViewReport}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-[var(--color-brand-primary)] px-4 text-[0.78125rem] font-bold text-[var(--color-brand-on-primary)] hover:bg-[var(--color-brand-primary-deep)]"
          >
            View full report
          </button>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--color-brand-border)] px-4 text-[0.78125rem] font-bold text-[var(--color-brand-fg)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            Back to cycle
          </button>
        </div>
      </div>
    </div>
  );
}

function FullPageError({
  title, message, onBack,
}: { title: string; message: string; onBack: () => void }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-[var(--color-brand-surface)] p-6">
      <div className="max-w-[420px] rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-6 text-center">
        <h1 className="text-[1rem] font-extrabold text-[var(--color-brand-fg)]">{title}</h1>
        <p className="mt-1.5 text-[0.78125rem] text-[var(--color-brand-muted)]">{message}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 inline-flex h-9 items-center justify-center rounded-lg bg-[var(--color-brand-primary)] px-4 text-[0.78125rem] font-bold text-[var(--color-brand-on-primary)] hover:bg-[var(--color-brand-primary-deep)]"
        >
          Back to cycle
        </button>
      </div>
    </div>
  );
}

/* ================================================================== */
/*  Date helpers (duplicate of date-picker-step.tsx — kept local so    */
/*  the orchestrator doesn't pull in the full picker module just for   */
/*  utilities)                                                          */
/* ================================================================== */

function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ymOf(ymd: string): string {
  return ymd.slice(0, 7);
}
