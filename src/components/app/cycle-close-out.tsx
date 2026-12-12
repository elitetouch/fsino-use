'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Gate } from '@/lib/access';
import {
  apiErrorMessage, endpoints,
  type ArchiveFlockOpts, type FlockDto, type FlockCloseOutReason,
} from '@/lib/api';
import { useVertical } from '@/lib/vertical';
import { cn } from '@/lib/utils';

/**
 * Closing a cycle out, for any vertical.
 *
 * This lived inside the poultry cycle page, which meant a fish
 * farmer could only finish a batch by leaving the Ponds screen for
 * a page written for birds. The two buttons and the sheet behind
 * them are the same work on either farm: say how many came out,
 * what they weighed, and why if it ended early.
 *
 * Lifted here whole rather than reimplemented, so there is one
 * close-out path and not two that drift. The nouns already come
 * from the vertical.
 */
export function CycleCloseOutActions({
  cycle,
  unitName,
  label,
  actionNoun = 'cycle',
  onDone,
}: {
  cycle: FlockDto;
  /** The pen or pond's name, for the confirmation copy. */
  unitName?: string;
  /**
   * What to call this cycle in the success toast, already in the
   * vertical's own words: "Cycle 3" on a poultry house, the batch's
   * own name on a pond. Passed rather than built here, because the
   * two screens number their cycles differently and a wrong number
   * in a confirmation is worse than no number.
   */
  label: string;
  /**
   * The word for the RUN in the button and the sheet title, as the
   * surrounding screen already names it.
   *
   * Not taken from the vertical's cycle noun, which is what the
   * first cut of this did, and it regressed poultry: that noun is
   * "Flock", so a poultry house that had read "Complete cycle" for
   * its whole life started reading "Complete flock". You complete a
   * cycle; a flock is the birds in it.
   *
   * Each screen passes the word it uses elsewhere on itself. The
   * poultry cycle page says Cycle 1 and Cycle results, so it says
   * cycle. The Ponds screen calls a run a stock batch, so it says
   * that. Defaulted to cycle, which is what every caller said
   * before this component existed.
   */
  actionNoun?: string;
  /** Where to go once it closes. Defaults to the cycles list. */
  onDone?: () => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { unit: unitNoun } = useVertical();
  const [closeOut, setCloseOut] = useState<null | 'complete' | 'terminate'>(null);

  const archive = useMutation({
    mutationFn: (opts: ArchiveFlockOpts) => endpoints.archiveFlock(cycle.id, opts),
    onSuccess: (_res, opts) => {
      const outcome = opts.outcome === 'terminated' ? 'ended early' : 'completed';
      toast.success(
        `${label} ${outcome}. ${unitNoun} ${unitName ?? ''} is now free.`
          .replace(/\s+/g, ' ')
          .trim(),
      );
      // Every list that counted this as live has to be refetched, or
      // the farmer walks back to a screen still showing it stocked.
      qc.invalidateQueries({ queryKey: ['flocks'] });
      qc.invalidateQueries({ queryKey: ['pens'] });
      qc.invalidateQueries({ queryKey: ['pond-biomass'] });
      setCloseOut(null);
      if (onDone) onDone();
      else router.push('/cycles');
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not close this cycle.')),
  });

  return (
    <>
      <Gate perm="flocks.archive">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-9 border-[var(--color-brand-primary)] text-[var(--color-brand-primary-deep)]"
            onClick={() => setCloseOut('complete')}
            disabled={archive.isPending}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Complete {actionNoun}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-9 text-[var(--color-brand-danger)]"
            onClick={() => setCloseOut('terminate')}
            disabled={archive.isPending}
          >
            <XCircle className="h-3.5 w-3.5" />
            End early
          </Button>
        </div>
      </Gate>

      {closeOut !== null && (
        <CloseOutSheet
          mode={closeOut}
          cycle={cycle}
          actionNoun={actionNoun}
          penName={unitName}
          submitting={archive.isPending}
          onClose={() => setCloseOut(null)}
          onSubmit={(opts) => archive.mutate({ force: true, ...opts })}
        />
      )}
    </>
  );
}

const CLOSE_OUT_REASONS: { value: FlockCloseOutReason; label: string }[] = [
  { value: 'disease_outbreak', label: 'Disease outbreak' },
  { value: 'high_mortality', label: 'High mortality' },
  { value: 'poor_fcr', label: 'Poor FCR / feed conversion' },
  { value: 'market_conditions', label: 'Market conditions' },
  { value: 'owner_decision', label: 'Owner decision' },
  { value: 'other', label: 'Other (explain in notes)' },
];

export function CloseOutSheet({
  mode, cycle, actionNoun = 'cycle', penName, submitting, onClose, onSubmit,
}: {
  mode: 'complete' | 'terminate';
  cycle: FlockDto;
  /** See CycleCloseOutActions: the screen's own word for the run. */
  actionNoun?: string;
  penName?: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (opts: ArchiveFlockOpts) => void;
}) {
  const { stock, unit } = useVertical();
  const [finalBirds, setFinalBirds] = useState<string>(String(cycle.currentBirds ?? cycle.placedBirds ?? ''));
  const [avgWeight, setAvgWeight] = useState<string>('');
  const [reason, setReason] = useState<FlockCloseOutReason>('disease_outbreak');
  const [notes, setNotes] = useState<string>('');

  const isComplete = mode === 'complete';
  const canSubmit = !submitting && (isComplete
    ? true
    : (reason !== 'other' || notes.trim().length > 0));

  const submit = () => {
    if (isComplete) {
      const birds = finalBirds.trim() === '' ? undefined : Number(finalBirds);
      const weight = avgWeight.trim() === '' ? undefined : Number(avgWeight);
      onSubmit({
        outcome: 'completed',
        close_out_notes: notes.trim() || undefined,
        final_birds_sold: Number.isFinite(birds as number) ? (birds as number) : undefined,
        final_avg_weight_g: Number.isFinite(weight as number) ? (weight as number) : undefined,
      });
      return;
    }
    onSubmit({
      outcome: 'terminated',
      close_out_reason: reason,
      close_out_notes: notes.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div aria-hidden className="animate-fade-in absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-fade-up relative z-10 flex max-h-[92vh] w-full flex-col sheet-clip rounded-t-2xl bg-[var(--color-brand-surface)] shadow-[0_30px_80px_-30px_rgba(15,80,30,0.30)] sm:max-w-[560px] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--color-brand-border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <span className={cn(
              'inline-flex h-8 w-8 items-center justify-center rounded-md',
              isComplete
                ? 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]'
                : 'bg-rose-50 text-[var(--color-brand-danger)]',
            )}>
              {isComplete ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            </span>
            <div>
              <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">
                {isComplete
                  ? `Complete ${actionNoun}`
                  : `End ${actionNoun} early`}
              </p>
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">
                {isComplete
                  ? `Confirm final numbers, then archive. ${unit} ${penName ?? ''} becomes free.`.replace(/\s+/g, ' ')
                  : `Tell us why so future reports stay honest. ${unit} ${penName ?? ''} becomes free.`.replace(/\s+/g, ' ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 space-y-4 overflow-y-auto px-5 py-5">
          {isComplete ? (
            <>
              <div>
                <Label htmlFor="finalBirds">Final {stock} count (sold or in the {unit.toLowerCase()} at close)</Label>
                <Input
                  id="finalBirds"
                  inputMode="numeric"
                  value={finalBirds}
                  onChange={(e) => setFinalBirds(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={String(cycle.currentBirds ?? cycle.placedBirds ?? 0)}
                />
              </div>
              <div>
                <Label htmlFor="avgWeight">Final average {stock} weight (grams, optional)</Label>
                <Input
                  id="avgWeight"
                  inputMode="numeric"
                  value={avgWeight}
                  onChange={(e) => setAvgWeight(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="e.g. 2400"
                />
              </div>
            </>
          ) : (
            <div>
              <Label>Why is this cycle ending early?</Label>
              <div className="mt-1 grid gap-2">
                {CLOSE_OUT_REASONS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setReason(r.value)}
                    className={cn(
                      'rounded-xl border-2 px-3 py-2.5 text-left text-[0.78125rem] font-semibold transition-all',
                      reason === r.value
                        ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-accent)]/40 text-[var(--color-brand-primary-deep)]'
                        : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] text-[var(--color-brand-fg)] hover:border-[var(--color-brand-primary)]/40',
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="closeNotes">
              Notes {isComplete ? '(optional)' : reason === 'other' ? '(required)' : '(optional)'}
            </Label>
            <textarea
              id="closeNotes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isComplete
                ? 'Anything worth remembering about this cycle?'
                : 'Add the specifics: dates, symptoms, decisions.'}
              className="w-full rounded-xl border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 py-2 text-[0.8125rem] text-[var(--color-brand-fg)] outline-none placeholder:text-[var(--color-brand-muted-soft)] focus:border-[var(--color-brand-primary)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-5 py-4">
          <Button variant="outline" size="sm" className="h-10" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            size="sm"
            className={cn(
              'h-10',
              !isComplete && 'bg-[var(--color-brand-danger)] hover:bg-[var(--color-brand-danger-deep)]',
            )}
            disabled={!canSubmit}
            onClick={submit}
          >
            {submitting
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
              : isComplete
                ? <CheckCircle2 className="h-3.5 w-3.5" />
                : <XCircle className="h-3.5 w-3.5" />}
            {isComplete ? 'Confirm & archive' : 'End cycle & archive'}
          </Button>
        </div>
      </div>
    </div>
  );
}
