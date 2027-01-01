'use client';

import { useState } from 'react';
import { Droplet } from 'lucide-react';
import type {
  DailyRecordDto, DailyRecordGuidance, GuidanceMessage, MyPreferencesDto,
} from '@/lib/api';
import { useCreateDailyRecord, useUpdateDailyRecord } from '@/lib/use-daily-record';
import {
  StepShell, NumberKeypadInput, BeigeAlert, AnomalyWarning,
  EditingBanner, LearnMoreDrawer, LearnMoreHeading,
} from '@/components/record/wizard-shell';
import { Dropdown, FieldStack } from '@/components/record/inputs';
import { EntryPicker, useEntryChoice } from '@/components/record/entry-picker';
import { useVertical } from '@/lib/vertical';

/**
 * Step 2 — Water consumption.
 *
 * Same one-moment / two-moment pattern as Feed, just simpler: there's
 * only an amount + unit, no type/brand. Unit is always `liters` in
 * the figma (the backend stores whatever string we send).
 *
 * Each Continue saves a single `event_type: water` row with quantity
 * + payload.moment.
 */

const MOMENTS = [
  { value: 'morning',    label: 'Morning'    },
  { value: 'evening',    label: 'Evening'    },
  { value: 'entire_day', label: 'Entire day' },
] as const;
type Moment = (typeof MOMENTS)[number]['value'];

interface WaterStepProps {
  flockId: string;
  recordDate: string;
  guidance: DailyRecordGuidance;
  prefs: MyPreferencesDto;
  existingList: DailyRecordDto[];
  stepIndex: number;
  stepCount: number;
  onBack: () => void;
  onCancel: () => void;
  onContinue: () => void;
  onSkip: () => void;
}

/** Picker/form router — see feed-step.tsx for the pattern's rationale. */
export function WaterStep(props: WaterStepProps) {
  // See FeedStep for the rationale — twice-a-day prefs show the picker
  // on a single existing entry instead of jumping into edit.
  const allowMultiplePerDay = !!props.prefs.effectiveDailyRecord.water?.twice_a_day;
  const choice = useEntryChoice(props.existingList, { allowMultiplePerDay });
  if (choice.showPicker) {
    return (
      <WaterPickerView
        {...props}
        pickRecord={choice.pickRecord}
        pickAddNew={choice.pickAddNew}
      />
    );
  }
  return (
    <WaterForm
      key={choice.formKey}
      flockId={props.flockId}
      recordDate={props.recordDate}
      guidance={props.guidance}
      prefs={props.prefs}
      existing={choice.existing}
      onSwitchEntry={props.existingList.length >= 2 ? choice.goToPicker : undefined}
      stepIndex={props.stepIndex}
      stepCount={props.stepCount}
      onBack={props.onBack}
      onCancel={props.onCancel}
      onContinue={props.onContinue}
      onSkip={props.onSkip}
    />
  );
}

function WaterPickerView({
  existingList, stepIndex, stepCount,
  onBack, onCancel, onSkip,
  pickRecord, pickAddNew,
}: WaterStepProps & {
  pickRecord: (r: DailyRecordDto) => void;
  pickAddNew: () => void;
}) {
  const total = existingList.reduce((s, r) => s + Number(r.quantity ?? 0), 0);
  return (
    <StepShell
      sectionIcon={<Droplet className="h-3.5 w-3.5" />}
      sectionLabel="Water consumption"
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
        eventLabel="water entry"
        eventLabelPlural="water entries"
        entries={existingList}
        summary={(r) => {
          const bits: string[] = [];
          if (r.quantity != null) bits.push(`${fmtNumber(Number(r.quantity))} ${r.unit ?? 'liters'}`);
          if (r.moment) bits.push(String(r.moment).replace('_', ' '));
          return bits.join(' · ') || 'No quantity recorded';
        }}
        onSelect={pickRecord}
        onAddAnother={pickAddNew}
        totalLine={`Today total: ${fmtNumber(total)} liters across ${existingList.length} entries`}
      />
    </StepShell>
  );
}

function fmtNumber(n: number): string {
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function WaterForm({
  flockId,
  recordDate,
  guidance,
  prefs,
  existing,
  onSwitchEntry,
  stepIndex,
  stepCount,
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
  onBack: () => void;
  onCancel: () => void;
  onContinue: () => void;
  onSkip: () => void;
}) {
  const { stockPlural, unit } = useVertical();
  const stockWords = stockPlural.toLowerCase();
  const unitWord = unit.toLowerCase();
  const twiceADay = !!prefs.dailyRecord.water?.twice_a_day;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const createRecord = useCreateDailyRecord(flockId);
  const updateRecord = useUpdateDailyRecord(flockId);
  const editing = !!existing;

  const initialMoment = (existing?.moment as Moment | undefined)
    ?? (twiceADay ? 'morning' : 'entire_day');
  const initialAmount = existing?.quantity != null ? String(existing.quantity) : '';

  const [moment, setMoment] = useState<Moment>(initialMoment);
  const [amount, setAmount] = useState(initialAmount);

  const amountNumeric = parseFloat(amount);
  const amountValid = !isNaN(amountNumeric) && amountNumeric > 0;
  const isValid = amountValid;

  const usual = guidance.sections.water.usual_quantity;
  const showHigh = !!usual && amountValid && amountNumeric > usual.high * 1.5;
  const showLow  = !!usual && amountValid && amountNumeric < usual.low * 0.5;

  const waterMessages = guidance.sections.water.messages;

  const pending = createRecord.isPending || updateRecord.isPending;
  const submit = () => {
    if (!isValid || pending) return;
    if (editing && existing) {
      updateRecord.mutate(
        {
          recordId: existing.id,
          payload: {
            quantity: amountNumeric,
            unit: 'liters',
            moment,
            payload: { moment },
          },
        },
        { onSuccess: onContinue },
      );
      return;
    }
    createRecord.mutate(
      {
        event_type: 'water',
        record_date: recordDate,
        quantity: amountNumeric,
        unit: 'liters',
        payload: { moment },
      },
      { onSuccess: onContinue },
    );
  };

  return (
    <>
      <StepShell
        sectionIcon={<Droplet className="h-3.5 w-3.5" />}
        sectionLabel="Water consumption"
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
        continueLabel={editing ? 'Save changes' : 'Continue'}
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

          {waterMessages.length > 0 && (
            <BeigeAlert>{firstHint(waterMessages)}</BeigeAlert>
          )}

          {twiceADay && (
            <Dropdown
              id="water-moment"
              label="Water moment"
              value={moment}
              onChange={(v) => setMoment(v as Moment)}
              options={[...MOMENTS]}
            />
          )}

          <div>
            <NumberKeypadInput
              id="water-amount"
              label="Water amount"
              description={momentDescription(moment)}
              prefix={<Droplet className="h-3 w-3" />}
              value={amount}
              onChange={setAmount}
              unit="liters"
            />
            {showHigh && (
              <AnomalyWarning>
                You have entered far more water than usual ({fmtRange(usual!)} per day).
                Double-check that the figure is correct.
              </AnomalyWarning>
            )}
            {showLow && (
              <AnomalyWarning>
                You have entered far less water than usual ({fmtRange(usual!)} per day).
                Double-check that the figure is correct.
              </AnomalyWarning>
            )}
          </div>
        </FieldStack>
      </StepShell>

      <LearnMoreDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Water consumption"
      >
        <LearnMoreHeading>Keeping record of water</LearnMoreHeading>
        <p>
          Enter the water you give to the {stockWords} in this {unitWord} every day. In the
          dashboard you&rsquo;ll find an overview of the amount of water you have
          given.
        </p>
        <LearnMoreHeading>Water amount</LearnMoreHeading>
        <p>
          Enter the amount of water you give to the {stockWords} in this {unitWord}. If you
          don&rsquo;t want to record water, you can turn it off in the{' '}
          <strong>Daily record preferences</strong>.
        </p>
        <LearnMoreHeading>Once or twice a day</LearnMoreHeading>
        <p>
          You can choose between recording water once or twice a day (mornings
          and evenings) in your{' '}
          <strong>Daily record preferences</strong>. Two-moment mode adds a
          moment selector at the top of this step.
        </p>
      </LearnMoreDrawer>
    </>
  );
}

/* ================================================================== */
/*  Helpers                                                            */
/* ================================================================== */

function momentDescription(moment: Moment): string {
  if (moment === 'morning') return 'Amount of water provided in the morning';
  if (moment === 'evening') return 'Amount of water provided in the evening';
  return 'Amount of water provided during the day';
}

function firstHint(messages: GuidanceMessage[]): string {
  return messages[0]?.text ?? '';
}

function fmtRange(u: { low: number; high: number }): string {
  return `${fmt(u.low)}–${fmt(u.high)}`;
}

function fmt(n: number): string {
  if (Number.isInteger(n)) return n.toString();
  return n.toFixed(1);
}
