'use client';

import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, Loader2, Plus, Warehouse } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/input';
import { SetupStepper } from '@/components/setup/stepper';
import { useVertical } from '@/lib/vertical';
import {
  apiErrorMessage,
  endpoints,
  type ColdChainPresetKey,
  type CreatePenPayload,
  type PenDto,
} from '@/lib/api';
import { useCurrentFarmId } from '@/lib/farm-context';
import { cn } from '@/lib/utils';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Step 2 — Add at least one pen.
 *
 * Mobile mockup: "Pen number + Capacity + Pen type + Save".
 *
 * Backend CreatePenRequest:
 *   name (required, 1-120) ← "Pen number" in mockup
 *   pen_type (optional)
 *   capacity (optional, 1-5M)
 *   house_code (optional)
 *   notes (optional)
 *
 * The page shows the list of already-created pens alongside the "Add
 * another" form so the farmer can keep adding before moving on.
 * Continue is disabled until at least one pen exists — the next step
 * (flocks) requires a free pen.
 */

/**
 * Cold-chain preset codes, as the backend validates them. Custom is
 * excluded on purpose: picking it here would create a room with a
 * band nobody has typed numbers for yet, so it is left unset and the
 * room screen asks for the range.
 */
const PRESET_KEYS = ['vaccine', 'chilled', 'frozen', 'produce'] as const;

function isPresetKey(v: string | undefined): v is ColdChainPresetKey {
  return typeof v === 'string' && (PRESET_KEYS as readonly string[]).includes(v);
}

const schema = z.object({
  name: z.string().trim().min(1, 'Give it a name or number').max(120),
  capacity: z
    .union([z.string(), z.number()])
    .optional()
    .refine((v) => v === undefined || v === '' || !isNaN(Number(v)), {
      message: 'Capacity must be a number',
    }),
  pen_type: z.string().optional().or(z.literal('')),
  fish_species: z.string().optional().or(z.literal('')),
});

type FormValues = z.infer<typeof schema>;

export default function SetupPensPage() {
  const router = useRouter();
  const qc = useQueryClient();
  // Reactive so query keys re-key on farm switch (previously stale after
  // a farm change). Outsider (no farm at all) is handled upstream by
  // AccessGuard — this page assumes a farm is selected.
  const farmId = useCurrentFarmId();

  // The farm exists by now (step 1 created it and set the current-farm
  // id), so the hook can read its vertical.
  const {
    unit,
    unitPlural,
    hasCycles,
    vertical,
    cyclePlural,
    unitTypes,
    unitDescription,
    unitNamePlaceholder,
    capacityLabel,
    capacityPlaceholder,
    capacityUnit,
    isLoading: verticalLoading,
  } = useVertical();

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });
  const pensUnreadable = failedWithNothingToShow(pens);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      capacity: '' as unknown as number,
      pen_type: '',
      fish_species: '',
    },
  });

  /**
   * The species list, for aquaculture only. Fetched rather than
   * hardcoded: each entry carries the oxygen floor it implies, and
   * that is husbandry the server owns.
   */
  const speciesOptions = useQuery({
    queryKey: ['pond-species'],
    queryFn: () => endpoints.pondSpecies(),
    staleTime: Infinity,
    enabled: vertical === 'aquaculture',
  });

  const create = useMutation({
    mutationFn: async (payload: CreatePenPayload & { fish_species?: string }) => {
      const created = await endpoints.createPen(payload);

      // For a cold room the type IS the temperature band — "Vaccine"
      // means 2 to 8°C. Creating the room without applying it leaves
      // it saying "No band set", monitoring nothing, and the operator
      // has every reason to believe they already answered this.
      //
      // Deliberately not fatal: the room exists either way, and the
      // band can be set from the room screen. Failing the whole step
      // because a device did not acknowledge would be worse.
      if (vertical === 'cold_chain' && isPresetKey(payload.pen_type)) {
        try {
          await endpoints.setColdRoomBand(created.pen.id, { preset: payload.pen_type });
        } catch {
          toast.message('Room added, but its temperature range was not saved.', {
            description: 'Open the room to set it.',
          });
        }
      }

      /**
       * Same shape as the cold room above, and for the same reason.
       *
       * A pond's species is not a label. It sets the feeding ration,
       * the growth curve, the harvest forecast and the oxygen alert
       * threshold, and a pond created without it goes quiet on all
       * four while the farmer has every reason to believe they
       * answered the question.
       *
       * They were, until now, answering a different one: the wizard
       * asks for a "Species name" on the stock batch, which is the
       * generic breed field relabelled and stores free text. Nothing
       * in the product ever wrote pens.fish_species, so it was null
       * on every pond.
       *
       * Not fatal, like the cold room: the pond exists either way
       * and the species can be set from the Ponds screen.
       */
      if (vertical === 'aquaculture' && payload.fish_species) {
        try {
          await endpoints.setPondSpecies(created.pen.id, payload.fish_species);
        } catch {
          toast.message('Pond added, but the species was not saved.', {
            description: 'Open Ponds to set it. Feeding guidance needs it.',
          });
        }
      }

      return created;
    },
    onSuccess: () => {
      toast.success(`${unit} added.`);
      form.reset({
        name: '',
        capacity: '' as unknown as number,
        pen_type: '',
        fish_species: '',
      });
      qc.invalidateQueries({ queryKey: ['pens', farmId] });
      qc.invalidateQueries({ queryKey: ['cold-rooms'] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, `Could not add the ${unit.toLowerCase()}.`)),
  });

  function onSubmit(v: FormValues) {
    const cap =
      v.capacity === '' || v.capacity === undefined
        ? undefined
        : Math.max(1, Math.min(5_000_000, Math.trunc(Number(v.capacity))));
    create.mutate({
      name: v.name,
      capacity: cap,
      pen_type: v.pen_type || undefined,
      fish_species: v.fish_species || undefined,
    });
  }

  const existing = pens.data?.pens ?? [];
  const canContinue = existing.length > 0;

  // Where step 3 lives depends on the vertical:
  //   cold chain — nowhere. It has no cycles, so sending an operator to
  //     a cycle screen strands them on one they can never complete.
  //   greenhouse — its own crop screen, mirroring the backend split
  //     between CropCycleController and FlockController.
  //   poultry    — the flock wizard, unchanged.
  //
  // Irrigation and aquaculture still fall through to the flock wizard.
  // That is wrong for them too, but it is wrong in the way it has
  // always been, and fixing it needs their own cycle vocabulary first.
  const nextStepHref = !hasCycles
    ? '/setup/done'
    : vertical === 'greenhouse'
      ? '/setup/crops'
      : '/setup/flocks';

  // Hold the render until the vertical is known. useVertical() falls
  // back to poultry whenever it cannot resolve a farm — including while
  // its own query is still in flight — so without this a greenhouse
  // grower sees "Add your pens" and "Capacity (birds)" for a beat
  // before the labels correct themselves.
  //
  // It is not only cosmetic. onSubmit below branches on `vertical` to
  // decide whether a cold room's temperature preset goes with the unit,
  // and a submit made during that window creates a room with no band.
  if (verticalLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--color-brand-primary)]" />
      </div>
    );
  }

  return (
    <div>
      <SetupStepper current="pens" vertical={vertical} />

      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--color-brand-primary-deep)]">
        Step 2 of 3
      </p>
      <h1
        className="mt-2 font-extrabold tracking-tight text-[var(--color-brand-fg)]"
        style={{ fontSize: 'var(--text-h1)' }}
      >
        Add your {unitPlural.toLowerCase()}
      </h1>
      <p
        className="mt-2 text-[var(--color-brand-muted)]"
        style={{ fontSize: 'var(--text-lead)' }}
      >
        {unitDescription} Add at least one. You can keep adding more before
        continuing.
      </p>

      {/* Existing pens */}
      {existing.length > 0 && (
        <div className="mt-7">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-brand-muted)]">
            {existing.length}{' '}
            {(existing.length === 1 ? unit : unitPlural).toLowerCase()} added
          </p>
          <ul className="space-y-2">
            {existing.map((p: PenDto) => (
              <li
                key={p.id}
                className="flex items-center gap-3 rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] px-4 py-3"
              >
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-brand-surface)] text-[var(--color-brand-primary-deep)] shadow-sm">
                  <Warehouse className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="truncate text-sm font-bold text-[var(--color-brand-fg)]">
                    {p.name}
                  </p>
                  <p className="text-xs text-[var(--color-brand-muted)]">
                    {p.penType ? labelForType(p.penType, unitTypes) : 'No type'}
                    {p.capacity
                      ? ` · ${p.capacity.toLocaleString()} ${capacityUnit}`
                      : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {pensUnreadable && (
        /* Without this the heading below reads "Add your first pen"
           to a farm that has twelve, because `existing` is `?? []`
           on a failed load. */
        <LoadFailed
          error={pens.error}
          what={`your ${unitPlural.toLowerCase()}`}
          onRetry={() => void pens.refetch()}
          className="mt-7"
        />
      )}

      {/* Add form */}
      <div className="mt-7 rounded-2xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface-soft)]/60 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-[var(--color-brand-fg)]">
          <Plus className="h-4 w-4" />
          {existing.length === 0
            ? `Add your first ${unit.toLowerCase()}`
            : `Add another ${unit.toLowerCase()}`}
        </p>
        <form onSubmit={form.handleSubmit(onSubmit)} className="mt-4 space-y-4" noValidate>
          <div>
            <Label htmlFor="name">{unit} name / number *</Label>
            <Input
              id="name"
              placeholder={unitNamePlaceholder}
              {...form.register('name')}
            />
            <FieldError message={form.formState.errors.name?.message} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="capacity">{capacityLabel}</Label>
              <Input
                id="capacity"
                type="number"
                inputMode="numeric"
                min={1}
                max={5_000_000}
                placeholder={capacityPlaceholder}
                {...form.register('capacity')}
              />
              <FieldError message={form.formState.errors.capacity?.message} />
            </div>
            <div>
              <Label htmlFor="pen_type">{unit} type</Label>
              <select
                id="pen_type"
                {...form.register('pen_type')}
                className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] text-[var(--color-brand-fg)] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
              >
                <option value="">Select…</option>
                {unitTypes.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* The species question, asked where the pond is made.
              Required for aquaculture rather than optional: a pond
              without it cannot be given a ration, a harvest date or
              an oxygen alert, and discovering that weeks later is
              worse than one more field now. */}
          {vertical === 'aquaculture' && (
            <div>
              <Label htmlFor="fish_species">What will be stocked *</Label>
              <select
                id="fish_species"
                {...form.register('fish_species')}
                className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] text-[var(--color-brand-fg)] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
              >
                <option value="">Select…</option>
                {(speciesOptions.data?.species ?? []).map((sp) => (
                  <option key={sp.code} value={sp.code}>
                    {sp.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs">
                This sets how much to feed, when to expect harvest, and the oxygen level we warn
                you about. A catfish and a tilapia of the same size need different answers.
              </p>
            </div>
          )}

          <Button type="submit" variant="outline" size="block" disabled={create.isPending}>
            {create.isPending && <Loader2 className="h-5 w-5 animate-spin" />}
            <Plus className="h-5 w-5" />
            Add {unit.toLowerCase()}
          </Button>
        </form>
      </div>

      <Button
        type="button"
        size="block"
        className={cn('mt-7', !canContinue && 'pointer-events-none opacity-50')}
        disabled={!canContinue}
        // Cold chain has no cycles, so there is no flock step to send
        // them to — going there would strand an operator on a screen
        // asking which breed is in their cold room.
        onClick={() => router.push(nextStepHref)}
      >
        {hasCycles ? `Continue to ${(cyclePlural ?? '').toLowerCase()}` : 'Finish setup'}
        <ArrowRight className="h-5 w-5" />
      </Button>
    </div>
  );
}

function labelForType(
  v: string,
  types: ReadonlyArray<{ value: string; label: string }>,
): string {
  return types.find((t) => t.value === v)?.label ?? v.replace(/_/g, ' ');
}
