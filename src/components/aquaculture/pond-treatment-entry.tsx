'use client';

import { useState } from 'react';
import { Loader2, Stethoscope } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { todayISO } from '@/lib/aquaculture/feed-entry';
import { cn } from '@/lib/utils';

/**
 * Record a treatment given to a pond.
 *
 * A POND IS NOT ON A SCHEDULE, AND THIS FORM MUST NOT IMPLY ONE.
 * Poultry runs a calendar: Lasota in week one, Gumboro in week two,
 * and the app is right to prompt for it. Fish do not work that way
 * for a smallholder in Nigeria. There is no commercial vaccination
 * programme to follow, WorldFish's own biosecurity guidance for the
 * country says to vaccinate only where a vaccine exists and a threat
 * is present, and the catfish vaccine that does exist is not sold
 * here. Treatment is a response to something the farmer saw in the
 * water.
 *
 * So this form has no due dates, no outstanding items and no nudge.
 * It sits here and waits. The screen is otherwise silent about
 * medication, which is the correct amount of noise for something
 * that may happen twice in a cycle or not at all.
 *
 * IT RECORDS, IT DOES NOT PRESCRIBE. There is no suggested dose
 * anywhere in here and that is deliberate. Published figures for
 * ordinary pond treatments disagree with each other by an order of
 * magnitude: potassium permanganate appears as 0.4 to 1.0 ppm in one
 * source and 2 to 4 g per 1000 L in another, and a catfish study
 * found it raised mortality on a later disease challenge. We do not
 * know this farm's water, and a number from us would carry our
 * authority into a decision we are not equipped to make. The farmer
 * writes down what they used; the field is their record of their own
 * decision, not our instruction.
 *
 * THE WITHDRAWAL DATE IS ASKED FOR, NEVER CALCULATED. It is specific
 * to the drug and the water temperature, and fish sold inside it
 * carry residues to whoever eats them. We prompt for it because the
 * harvest decision is weeks away and nobody remembers; we leave the
 * figure to the label and the vet.
 */
const TREATMENTS = [
  'Salt bath',
  'Potassium permanganate',
  'Formalin',
  'Lime',
  'Antibiotic (prescribed)',
  'Dewormer',
  'Other',
] as const;

const REASONS = [
  'Fish gasping at the surface',
  'Sores or lesions',
  'Fungus',
  'Parasites',
  'Sudden deaths',
  'Not feeding',
  'Routine pond treatment',
  'Other',
] as const;

export function PondTreatmentEntry({ flockId }: { readonly flockId: string }) {
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState('');
  const [whatOther, setWhatOther] = useState('');
  const [why, setWhy] = useState('');
  const [whyOther, setWhyOther] = useState('');
  const [dose, setDose] = useState('');
  const [withholdUntil, setWithholdUntil] = useState('');
  const today = todayISO();
  const [date, setDate] = useState(today);

  const qc = useQueryClient();
  const create = useCreateDailyRecord(flockId);

  const finalWhat = what === 'Other' ? whatOther.trim() : what;
  const finalWhy = why === 'Other' ? whyOther.trim() : why;
  const ready = finalWhat !== '' && finalWhy !== '';

  const save = async () => {
    if (!ready) return;

    try {
      await create.mutateAsync({
        event_type: 'treatment',
        // A treatment is remembered later than a feed, not earlier:
        // the farmer was busy treating a sick pond, not logging it.
        ...(date === today ? {} : { record_date: date }),
        payload: {
          treatment_type: finalWhat,
          reason: finalWhy,
          // A pond cannot count the fish it treated. Treating the
          // water treats everything in it, so the poultry question
          // "how many were affected" has no answer here and is not
          // asked. all_birds carries that truthfully for every
          // existing reader of these rows.
          all_birds: true,
          ...(dose.trim() !== '' && { dose_note: dose.trim() }),
          ...(withholdUntil !== '' && { withhold_until: withholdUntil }),
        },
      });
    } catch {
      return;
    }

    setWhat('');
    setWhatOther('');
    setWhy('');
    setWhyOther('');
    setDose('');
    setWithholdUntil('');
    setDate(today);
    setOpen(false);
    await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
  };

  // Collapsed by default. A treatment is an occasional event, and an
  // open form for it every day reads as a thing the farmer is behind
  // on.
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed border-input px-3 py-2.5 text-sm text-muted-foreground transition hover:bg-muted"
      >
        <Stethoscope className="h-4 w-4" />
        Record a treatment
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Stethoscope className="h-4 w-4 text-muted-foreground" />
        Record a treatment
      </p>

      <Picker label="What you used" options={TREATMENTS} value={what} onChange={setWhat} />
      {what === 'Other' && (
        <Input
          value={whatOther}
          onChange={(e) => setWhatOther(e.target.value)}
          placeholder="What was it called"
        />
      )}

      <Picker label="Why" options={REASONS} value={why} onChange={setWhy} />
      {why === 'Other' && (
        <Input
          value={whyOther}
          onChange={(e) => setWhyOther(e.target.value)}
          placeholder="What did you see"
        />
      )}

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">
          How much you used (optional)
        </span>
        <Input
          value={dose}
          onChange={(e) => setDose(e.target.value)}
          placeholder="e.g. 3 kg salt in the 200 m³ pond"
        />
        <span className="block text-xs text-muted-foreground">
          Your own note of what you did. We do not suggest a dose: published figures differ widely
          and the right one depends on your water. Follow the label or your vet.
        </span>
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Day you treated</span>
        <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">
          Do not harvest before (optional)
        </span>
        <Input
          type="date"
          value={withholdUntil}
          onChange={(e) => setWithholdUntil(e.target.value)}
        />
        <span className="block text-xs text-muted-foreground">
          If the product has a withdrawal period, put the date here while you are holding the
          packet. Harvest is weeks away and the packet will be gone.
        </span>
      </label>

      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => setOpen(false)}
          disabled={create.isPending}
          className="h-11"
        >
          Cancel
        </Button>
        <Button onClick={save} disabled={!ready || create.isPending} className="h-11 flex-1">
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Save treatment
        </Button>
      </div>
    </div>
  );
}

function Picker({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly string[];
  readonly value: string;
  readonly onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            onClick={() => onChange(o)}
            aria-pressed={value === o}
            className={cn(
              'rounded-full border px-3 py-1.5 text-sm transition',
              // Not bg-primary. This project defines no Tailwind
              // semantic colours at all, so bg-primary resolves to
              // transparent and a selected chip looks exactly like an
              // unselected one. Found by clicking it in a browser:
              // the state was right, aria-pressed and all, and the
              // screen showed nothing.
              value === o
                ? 'border-[var(--color-brand-primary-fill)] bg-[var(--color-brand-primary-fill)] text-[var(--color-brand-on-primary)]'
                : 'border-[var(--color-brand-input-border)] hover:bg-[var(--color-brand-surface-soft)]',
            )}
          >
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}
