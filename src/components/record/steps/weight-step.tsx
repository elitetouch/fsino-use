'use client';

import { useMemo, useState } from 'react';
import { Scale } from 'lucide-react';
import type {
  DailyRecordDto, DailyRecordGuidance, GuidanceMessage, MyPreferencesDto,
} from '@/lib/api';
import { useCreateDailyRecord, useUpdateDailyRecord } from '@/lib/use-daily-record';
import {
  StepShell, NumberKeypadInput, BeigeAlert, AnomalyWarning,
  YesNoPills, EditingBanner, LearnMoreDrawer, LearnMoreHeading,
} from '@/components/record/wizard-shell';
import { FieldStack, FOCUS_WRAPPER } from '@/components/record/inputs';
import { EntryPicker, useEntryChoice } from '@/components/record/entry-picker';
import { cn } from '@/lib/utils';
import { capitaliseNoun, useVertical } from '@/lib/vertical';

/**
 * Step 6 — Bird weight.
 *
 * Two sub-flows, picked by user pref `bird_weight.auto_average`:
 *
 *   SELF-CALCULATED (auto_average=false):
 *     Single "Average weight" input the user fills with their own
 *     pre-computed average.
 *
 *   FIVE BIRDS  (auto_average=true):
 *     Five labelled inputs (Bird 1…Bird 5). We compute the average
 *     client-side and show it in a sticky read-only row above the
 *     keyboard — updates as the user types so they can see the
 *     calculation happening (matches the figma's "Make sure the
 *     average is also calculated over less than five entries" note).
 *
 * On submit, we send `event_type: 'weight'` with quantity = average,
 * unit = 'kg', and payload.weights[] when in five-birds mode so the
 * raw values are preserved for analytics.
 *
 * This is the FINAL step (when it's enabled) — the figma's CTA reads
 * "Complete record" here rather than "Continue". The shell already
 * supports a custom continueLabel.
 */

interface WeightStepProps {
  flockId: string;
  recordDate: string;
  guidance: DailyRecordGuidance;
  prefs: MyPreferencesDto;
  existingList: DailyRecordDto[];
  stepIndex: number;
  stepCount: number;
  isLast: boolean;
  onBack: () => void;
  onCancel: () => void;
  onContinue: () => void;
  onSkip: () => void;
}

export function WeightStep(props: WeightStepProps) {
  const choice = useEntryChoice(props.existingList);
  if (choice.showPicker) {
    return (
      <WeightPickerView
        {...props}
        pickRecord={choice.pickRecord}
        pickAddNew={choice.pickAddNew}
      />
    );
  }
  return (
    <WeightForm
      key={choice.formKey}
      flockId={props.flockId}
      recordDate={props.recordDate}
      guidance={props.guidance}
      prefs={props.prefs}
      existing={choice.existing}
      onSwitchEntry={props.existingList.length >= 2 ? choice.goToPicker : undefined}
      stepIndex={props.stepIndex}
      stepCount={props.stepCount}
      isLast={props.isLast}
      onBack={props.onBack}
      onCancel={props.onCancel}
      onContinue={props.onContinue}
      onSkip={props.onSkip}
    />
  );
}

function WeightPickerView({
  existingList, stepIndex, stepCount,
  onBack, onCancel, onSkip,
  pickRecord, pickAddNew,
}: WeightStepProps & {
  pickRecord: (r: DailyRecordDto) => void;
  pickAddNew: () => void;
}) {
  const { stock } = useVertical();

  return (
    <StepShell
      sectionIcon={<Scale className="h-3.5 w-3.5" />}
      sectionLabel={`${capitaliseNoun(stock)} weight`}
      stepIndex={stepIndex}
      stepCount={stepCount}
      onBack={onBack}
      onCancel={onCancel}
      onSkip={onSkip}
      onContinue={() => {}}
      continueDisabled
      continueLabel="Pick an entry above"
    >
      <EntryPicker
        eventLabel="weighing"
        eventLabelPlural="weighings"
        entries={existingList}
        summary={(r) => {
          if (r.quantity == null) return 'No weight recorded';
          // Same reason as the form's pre-fill: read the stored unit
          // rather than assuming kilograms.
          return `${toKg(r.quantity, r.unit).toFixed(2)} kg average`;
        }}
        onSelect={pickRecord}
        onAddAnother={pickAddNew}
        totalLine={`${existingList.length} ${existingList.length === 1 ? 'weighing' : 'weighings'} logged today`}
      />
    </StepShell>
  );
}

function WeightForm({
  flockId,
  recordDate,
  guidance,
  prefs,
  existing,
  onSwitchEntry,
  stepIndex,
  stepCount,
  isLast,
  onBack,
  onCancel,
  onContinue,
  onSkip,
}: {
  flockId: string;
  recordDate: string;
  guidance: DailyRecordGuidance;
  prefs: MyPreferencesDto;
  existing?: DailyRecordDto;
  onSwitchEntry?: () => void;
  stepIndex: number;
  stepCount: number;
  isLast: boolean;
  onBack: () => void;
  onCancel: () => void;
  onContinue: () => void;
  onSkip: () => void;
}) {
  const { stock, stockPlural } = useVertical();
  const autoAverage = !!prefs.dailyRecord.bird_weight?.auto_average;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const createRecord = useCreateDailyRecord(flockId);
  const updateRecord = useUpdateDailyRecord(flockId);
  const editing = !!existing;

  // Default "Do you want to record bird weight today?" — flips with
  // the schedule guidance (figma: if it's almost time, default Yes;
  // if too soon, default No).
  const weightSection = guidance.sections.weight;
  const schedulingNow = !!weightSection.messages.find((m) =>
    m.code.startsWith('weight.time_to_weigh') || m.code.startsWith('weight.almost_time')
  );
  const [answer, setAnswer] = useState<'yes' | 'no'>(editing ? 'yes' : (schedulingNow ? 'yes' : 'no'));

  // EDIT-mode pre-fill — recover the average and the raw five-bird
  // samples if present in the payload.
  //
  // READ THE STORED UNIT. This form is kilograms end to end: the input
  // is suffixed kg, the anomaly range is kg, and submit hard-codes
  // `unit: 'kg'`. Quick-record used to be able to write a weight in
  // grams, so a row logged by voice as "40 grams" came back here as
  // the bare number 40 under a kg label — and saving it, which is one
  // tap, multiplied the bird's weight by a thousand.
  //
  // Quick-record now converts before it posts, so no new row can be in
  // grams. This stays for the rows written before it did.
  const existingUnit = existing?.unit ?? null;
  const existingAvg = existing?.quantity != null ? String(toKg(existing.quantity, existingUnit)) : '';
  const existingPayload = (existing?.payload ?? {}) as Record<string, unknown>;
  const existingSamples = Array.isArray(existingPayload.weights)
    ? (existingPayload.weights as unknown[]).map((n) => typeof n === 'number' ? String(toKg(n, existingUnit)) : '')
    : ['', '', '', '', ''];
  const [selfAvg, setSelfAvg] = useState(existingAvg);
  const [bird1, setBird1] = useState(existingSamples[0] ?? '');
  const [bird2, setBird2] = useState(existingSamples[1] ?? '');
  const [bird3, setBird3] = useState(existingSamples[2] ?? '');
  const [bird4, setBird4] = useState(existingSamples[3] ?? '');
  const [bird5, setBird5] = useState(existingSamples[4] ?? '');

  /* ---- Compute the average ---- */

  const fiveBirdSamples = useMemo(
    () => [bird1, bird2, bird3, bird4, bird5].map((s) => parseFloat(s)).filter((n) => !isNaN(n) && n > 0),
    [bird1, bird2, bird3, bird4, bird5],
  );

  const fiveBirdAvg = fiveBirdSamples.length > 0
    ? fiveBirdSamples.reduce((s, n) => s + n, 0) / fiveBirdSamples.length
    : null;

  const submitAvg = autoAverage ? fiveBirdAvg : parseFloat(selfAvg);
  const submitAvgValid = submitAvg !== null && !isNaN(submitAvg) && submitAvg > 0;
  const yesValid = autoAverage
    ? fiveBirdSamples.length >= 1   // at least one bird entered
    : submitAvgValid;
  const isValid = answer === 'no' || yesValid;

  // Soft anomaly — vs the usual range from guidance.
  const usual = weightSection.usual_quantity;
  const showHigh = !!usual && submitAvgValid && submitAvg! > usual.high * 1.5;
  const showLow  = !!usual && submitAvgValid && submitAvg! < usual.low  * 0.5;

  /* ---- Submit ---- */

  const pending = createRecord.isPending || updateRecord.isPending;
  const submit = () => {
    if (!isValid || pending) return;
    if (answer === 'no') {
      onContinue();
      return;
    }
    const finalAvg = submitAvg!;
    const payload = autoAverage
      ? {
          auto_average: true,
          weights: fiveBirdSamples,
          sample_size: fiveBirdSamples.length,
        }
      : {
          auto_average: false,
          sample_size: null,
        };
    if (editing && existing) {
      updateRecord.mutate(
        {
          recordId: existing.id,
          payload: {
            quantity: finalAvg,
            unit: 'kg',
            payload,
          },
        },
        { onSuccess: onContinue },
      );
      return;
    }
    createRecord.mutate(
      {
        event_type: 'weight',
        record_date: recordDate,
        quantity: finalAvg,
        unit: 'kg',
        payload,
      },
      { onSuccess: onContinue },
    );
  };

  return (
    <>
      <StepShell
        sectionIcon={<Scale className="h-3.5 w-3.5" />}
        sectionLabel={`${capitaliseNoun(stock)} weight`}
        stepIndex={stepIndex}
        stepCount={stepCount}
        editing={editing}
        onBack={onBack}
        onCancel={onCancel}
        onLearnMore={() => setDrawerOpen(true)}
        onSkip={onSkip}
        onContinue={submit}
        continueDisabled={!isValid}
        continuePending={pending}
        continueLabel={editing && answer === 'yes'
          ? 'Save changes'
          : (isLast ? 'Complete record' : 'Continue')}
        voidableRecord={existing ?? null}
        voidFlockId={flockId}
        onVoided={onCancel}
      >
        <FieldStack>
          {editing && (
            <EditingBanner
              authorName={existing?.createdByUser?.name}
              loggedAt={existing?.occurredAt}
              onSwitchEntry={onSwitchEntry}
            />
          )}

          <div>
            <p className="mb-1.5 text-[0.78125rem] font-bold tracking-tight text-[var(--color-brand-fg)]">
              Do you want to record {stock} weight today?
            </p>
            <YesNoPills value={answer} onChange={setAnswer} primary={schedulingNow ? 'yes' : 'no'} />
          </div>

          {/* Schedule banner — visible in both branches */}
          {weightSection.messages.length > 0 && (
            <BeigeAlert title={scheduleTitle(weightSection.messages, stockPlural)}>
              {firstHint(weightSection.messages)}
            </BeigeAlert>
          )}

          {answer === 'yes' && !autoAverage && (
            <div>
              <NumberKeypadInput
                id="weight-self"
                label="Average weight"
                description="Calculate and enter the average weight"
                prefix={<Scale className="h-3 w-3" />}
                value={selfAvg}
                onChange={setSelfAvg}
                unit="kg"
              />
              {showHigh && (
                <AnomalyWarning>
                  You entered a very heavy weight ({fmtKg(submitAvg!)} kg). Usual range is{' '}
                  {fmtRange(usual!)} kg. Did you mean {fmtKg(submitAvg! / 10)} kg?
                </AnomalyWarning>
              )}
              {showLow && (
                <AnomalyWarning>
                  You entered a very light weight ({fmtKg(submitAvg!)} kg). Usual range is{' '}
                  {fmtRange(usual!)} kg.
                </AnomalyWarning>
              )}
            </div>
          )}

          {answer === 'yes' && autoAverage && (
            <>
              <p className="text-[0.71875rem] text-[var(--color-brand-muted)]">
                Select <strong>five {stockPlural} at random</strong> and enter their weight. We&rsquo;ll
                calculate the average weight as you go.
              </p>
<BirdRow label={`${capitaliseNoun(stock)} 1`} value={bird1} onChange={setBird1} />
              <BirdRow label={`${capitaliseNoun(stock)} 2`} value={bird2} onChange={setBird2} />
              <BirdRow label={`${capitaliseNoun(stock)} 3`} value={bird3} onChange={setBird3} />
              <BirdRow label={`${capitaliseNoun(stock)} 4`} value={bird4} onChange={setBird4} />
              <BirdRow label={`${capitaliseNoun(stock)} 5`} value={bird5} onChange={setBird5} />

              {showHigh && (
                <AnomalyWarning>
                  Average is very heavy ({fmtKg(submitAvg!)} kg). Usual range is{' '}
                  {fmtRange(usual!)} kg. Double-check the figures.
                </AnomalyWarning>
              )}
              {showLow && (
                <AnomalyWarning>
                  Average is very light ({fmtKg(submitAvg!)} kg). Usual range is{' '}
                  {fmtRange(usual!)} kg. Double-check the figures.
                </AnomalyWarning>
              )}

              {/* Live computed average */}
              <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] px-4 py-3">
                <div className="flex items-center justify-between">
                  <p className="text-[0.75rem] font-bold tracking-tight text-[var(--color-brand-fg)]">
                    Average weight
                  </p>
                  <p className="text-[0.9375rem] font-extrabold tracking-tight text-[var(--color-brand-fg)]">
                    {fiveBirdAvg !== null ? `${fmtKg(fiveBirdAvg)} kg` : '—'}
                  </p>
                </div>
                {fiveBirdSamples.length > 0 && fiveBirdSamples.length < 5 && (
                  <p className="mt-1 text-[0.6875rem] text-[var(--color-brand-muted)]">
                    Computed from {fiveBirdSamples.length} of 5 entries. Fill all five for the best estimate.
                  </p>
                )}
              </div>
            </>
          )}
        </FieldStack>
      </StepShell>

      <LearnMoreDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={`${capitaliseNoun(stock)} weight`}
      >
        <LearnMoreHeading>Keeping record of weight</LearnMoreHeading>
        <p>
          Enter the weight of your {stockPlural} at a weekly interval. This way
          you can keep track of the growth and health of your {stockPlural}. The
          feed conversion ratio (FCR) will be calculated for you. You&rsquo;ll
          find the {stock} weight and FCR in the dashboard.
        </p>
        <LearnMoreHeading>Average weight</LearnMoreHeading>
        <p>
          Under <strong>Daily record preferences</strong> you can choose
          between entering your own self-calculated average or entering the
          weight of five {stockPlural}, in which case the app calculates the
          average for you. Five-{stock} mode is more accurate because each entry
          has a visible effect on the running average.
        </p>
        <LearnMoreHeading>Time to weigh your {stockPlural}</LearnMoreHeading>
        <p>
          The app will show you messages reminding you when it&rsquo;s time to
          weigh your {stockPlural}, based on your last weighing date.
        </p>
      </LearnMoreDrawer>
    </>
  );
}

/* ================================================================== */
/*  Helpers + sub-components                                           */
/* ================================================================== */

function BirdRow({
  label, value, onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <p className="w-20 shrink-0 text-[0.78125rem] font-bold tracking-tight text-[var(--color-brand-fg)]">
        {label}
      </p>
      <div className={cn(
        'flex h-11 flex-1 items-center gap-2 rounded-lg border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3',
        FOCUS_WRAPPER,
      )}>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(sanitiseDecimal(e.target.value))}
          placeholder="0"
          className="min-w-0 flex-1 bg-transparent text-[0.9375rem] font-bold tracking-tight text-[var(--color-brand-fg)] outline-none placeholder:font-normal placeholder:text-[var(--color-brand-muted-soft)]"
        />
        <span className="shrink-0 text-[0.78125rem] font-semibold text-[var(--color-brand-muted)]">
          kg
        </span>
      </div>
    </div>
  );
}

function sanitiseDecimal(raw: string): string {
  const cleaned = raw.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot === -1) return cleaned;
  return cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
}

function scheduleTitle(messages: GuidanceMessage[], stockPlural: string): string | undefined {
  const code = messages[0]?.code ?? '';
  if (code.includes('time_to_weigh')) return `Time to weigh your ${stockPlural}`;
  if (code.includes('almost_time'))   return 'Almost time to weigh';
  if (code.includes('not_yet'))       return 'Not yet time to weigh';
  return undefined;
}

function firstHint(messages: GuidanceMessage[]): string {
  return messages[0]?.text ?? '';
}

/**
 * A stored weight, in kilograms.
 *
 * The API's `unit` column is free-form, so this converts what it knows
 * and otherwise leaves the number alone — treating an unrecognised unit
 * as kilograms matches what every writer in the app actually sends, and
 * guessing a divisor for a unit we do not know would be worse than
 * showing the farmer their own figure unchanged.
 */
function toKg(quantity: number, unit: string | null | undefined): number {
  const n = Number(quantity);
  if (!Number.isFinite(n)) return 0;
  return unit?.toLowerCase() === 'g' ? n / 1000 : n;
}

function fmtKg(n: number): string {
  return n.toFixed(2);
}

function fmtRange(u: { low: number; high: number }): string {
  return `${fmtKg(u.low)}–${fmtKg(u.high)}`;
}
