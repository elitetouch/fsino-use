'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Loader2, Plus, Bird, AlertTriangle, Sparkles, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/input';
import { SetupStepper } from '@/components/setup/stepper';
import { useVertical } from '@/lib/vertical';
import { BuyTokensDialog } from '@/components/billing/buy-tokens-dialog';
import { PromoCodeCard } from '@/components/billing/promo-code-card';
import { AddPenInline } from '@/components/app/add-pen-inline';
import { fmtDate } from '@/lib/format';
import {
  apiErrorMessage,
  endpoints,
  type CreateFlockPayload,
  type FlockDto,
  type PenDto,
  type BreedDto,
  type TokenBalanceDto,
  tokenTypeForProduction,
  PRODUCTION_TYPES,
  productionTypeLabel,
  type ProductionType,
} from '@/lib/api';
import { useCurrentFarmId } from '@/lib/farm-context';
import { cn } from '@/lib/utils';
import { flocksKey } from '@/lib/query-keys';

/**
 * Step 3 — Add at least one flock.
 *
 * Mobile mockup splits the form into three "step 1 of 3" pages
 * (production + pen + dates, then breed + numbers, then price + tier).
 * We mirror that on the web with a single page and an internal stepper
 * so progress is preserved without route hops.
 *
 * Backend CreateFlockRequest:
 *   production_type   broiler | cockerel | layer | dual_purpose  (required)
 *   placed_birds      int 1-10M                            (required)
 *   breed             string max 255                       (required)
 *   age_when_placed   int days 1-1000                      (required)
 *   flock_price       int 10-10M                           (required)
 *   start_date        date YYYY-MM-DD                      (required)
 *   tier              basic | premium                      (required)
 *   pen_id            uuid (must belong to current farm)   (optional)
 *   breed_id          uuid (must be active)                (optional)
 *   hatchery_id       uuid (must be active)                (optional)
 */

const ALL_STEPS = ['basics', 'breed', 'tokens'] as const;
type SubStep = (typeof ALL_STEPS)[number];

/**
 * The token step is poultry's.
 *
 * It explains that one token buys one bird for one cycle and asks
 * which of broiler / layer / cockerel / dual-purpose tier to debit.
 * Only poultry has usesTokens: true; everything else bills on device
 * subscription, so for a fish farm this was a full screen of someone
 * else's pricing model standing between them and a finished setup.
 */
function stepsFor(usesTokens: boolean): readonly SubStep[] {
  return usesTokens ? ALL_STEPS : (['basics', 'breed'] as const);
}

const schema = z.object({
  // Step 1
  production_type: z.enum(['broiler', 'cockerel', 'layer', 'dual_purpose'], {
    errorMap: () => ({ message: 'Pick a production type' }),
  }),
  // pen_id is required client-side even though the backend allows
  // unassigned flocks — keeping bird ownership to a pen from day one
  // is much cleaner data and avoids mid-cycle "where are these birds
  // actually housed" confusion. Inline pen creator lets the user
  // make a pen on the fly without leaving the form.
  pen_id: z.string().uuid('Pick a pen to house this flock'),
  start_date: z.string().min(1, 'Pick the placement date'),
  age_when_placed: z
    .union([z.string(), z.number()])
    .refine((v) => v !== '' && v !== undefined && Number(v) >= 1 && Number(v) <= 1000, {
      message: 'Age must be between 1 and 1000 days',
    }),
  // Step 2
  breed: z.string().min(1, 'Pick or enter a breed'),
  breed_id: z.string().optional().or(z.literal('')),
  fish_species: z.string().optional().or(z.literal('')),
  placed_birds: z
    .union([z.string(), z.number()])
    .refine((v) => v !== '' && v !== undefined && Number(v) >= 1 && Number(v) <= 10_000_000, {
      message: 'Birds must be between 1 and 10,000,000',
    }),
  // Step 3
  flock_price: z
    .union([z.string(), z.number()])
    .refine((v) => v !== '' && v !== undefined && Number(v) >= 10 && Number(v) <= 10_000_000, {
      message: 'Price must be between 10 and 10,000,000',
    }),
  tier: z.enum(['basic', 'premium'], { errorMap: () => ({ message: 'Pick a token tier' }) }),
});

type FormValues = z.infer<typeof schema>;

export default function SetupFlocksPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const {
    vertical,
    isLoading: verticalLoading,
    unit,
    unitPlural,
    cycle,
    cyclePlural,
    stock,
    stockPlural,
    breedLabel,
    breedPlaceholder,
    usesTokens,
  } = useVertical();

  const STEPS = stepsFor(usesTokens);

  // THIS WIZARD IS SHARED AND ITS WORDS WERE NOT.
  //
  // Greenhouse escaped the problem by getting its own page; cold
  // chain has no cycles at all. Aquaculture runs through here, and
  // every label said flock, pen and bird, so a fish farmer reached
  // step 3 of their own setup and was asked to place a flock in a
  // pen. The vertical config has carried the right words since it
  // was written; this screen simply never read them.
  const cycleWord = (cycle ?? 'flock').toLowerCase();
  const cyclePluralWord = (cyclePlural ?? 'flocks').toLowerCase();
  const unitWord = unit.toLowerCase();
  // Declared by the vertical, not built. `${unitWord}s` happens to
  // read correctly for pen, bay and pond, and is one vertical away
  // from not doing.
  const unitPluralWord = unitPlural.toLowerCase();
  const stockWord = stock.toLowerCase();
  const stockPluralWord = stockPlural.toLowerCase();

  // Production type is a poultry question. Broiler, cockerel, layer
  // and dual-purpose mean nothing in a pond, and what a fish farmer
  // would answer instead — the species — belongs on the pond, where
  // it sets the oxygen floor, not on the batch. So the selector is
  // hidden off poultry and the field carries the schema's default.
  const asksProductionType = vertical === 'poultry';

  // A greenhouse belongs on /setup/crops. Step 2 sends it there, so
  // reaching this page means a back button, a stale bookmark, or a farm
  // switched to greenhouse with this screen already open. Without the
  // redirect the grower gets asked for a breed and a token tier, and
  // whatever they submit is created as a poultry flock.
  //
  // Guarded on isLoading because useVertical() reports poultry while
  // its own query is in flight, and redirecting on that would bounce
  // real poultry farms off their own step 3.
  useEffect(() => {
    if (!verticalLoading && vertical === 'greenhouse') {
      router.replace('/setup/crops');
    }
  }, [verticalLoading, vertical, router]);
  // Reactive: previously readCurrentFarmId() was captured on mount,
  // so a farm switch mid-flow left queryKeys pinned to the old farm.
  // Outsider handling lives in AccessGuard now.
  const farmId = useCurrentFarmId();
  const [step, setStep] = useState<SubStep>('basics');

  const pens = useQuery({
    queryKey: ['pens', farmId],
    queryFn: () => endpoints.listPens(),
    enabled: !!farmId,
  });

  const flocks = useQuery({
    queryKey: flocksKey(farmId),
    queryFn: () => endpoints.listFlocks(),
    enabled: !!farmId,
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      production_type: 'broiler',
      pen_id: '',
      start_date: new Date().toISOString().slice(0, 10),
      age_when_placed: 1,
      breed: '',
      breed_id: '',
      fish_species: '',
      placed_birds: '' as unknown as number,
      flock_price: '' as unknown as number,
      tier: 'basic',
    },
    mode: 'onBlur',
  });

  const productionType = form.watch('production_type');
  const selectedTier = form.watch('tier');
  const placedBirds = Number(form.watch('placed_birds') || 0);
  const [openBuy, setOpenBuy] = useState(false);

  // One helper, shared with the backend's FlockType::tokenType().
  //
  // This block used to send dual_purpose flocks to BROILER tokens while
  // the server looked for layer — and the server itself looked for a
  // "dual_purpose" token that can never be bought. Three different
  // answers to one question. Do not inline this mapping again.
  const tokenType = tokenTypeForProduction(productionType);

  const balances = useQuery({
    queryKey: ['token-balances'],
    queryFn: () => endpoints.listBalances(),
    enabled: !!farmId,
  });

  const currentBalance: TokenBalanceDto | undefined =
    balances.data?.balances.find((b) => b.tokenType === tokenType && b.tier === selectedTier);

  /**
   * We could not ask, which is not the same as the answer being zero.
   *
   * `balance` falls back to 0 when the query has no data, and with no
   * signal that rendered "You have no broiler / basic tokens yet" to a
   * farmer who may hold thousands. Same mistake as the permissions
   * lookup that told offline farmers they had no access to their own
   * farm: a failed question answered as a definite no.
   *
   * Token balances are deliberately never persisted — they are money,
   * and a figure from last week is one a farmer would act on — so
   * offline this is always unknown, and the screen has to say so.
   */
  // Keyed on the query having FAILED, not on data being absent. Absent
  // also covers "still fetching" and "not enabled yet", and treating
  // those as unknown would flash this message at an online farmer
  // every time the page opened.
  const balanceUnknown = balances.isError;
  const balanceLoading = !balances.data && !balances.isError;
  const balance = currentBalance?.balance ?? 0;
  const shortBy = Math.max(0, placedBirds - balance);
  const freemiumLeft =
    balances.data?.freemium?.enabled && !balances.data.freemium.used && placedBirds <= 100;
  const blocked = !balanceUnknown && !balanceLoading && shortBy > 0 && !freemiumLeft;

  const breeds = useQuery({
    queryKey: ['breeds', { production_type: productionType }],
    queryFn: () => endpoints.listBreeds({ production_type: productionType }),
    enabled: !!productionType,
  });

  /**
   * The species a pond can hold, for aquaculture only. Same list the
   * pond screen uses, fetched from the server because each entry
   * carries the oxygen floor it implies.
   */
  const speciesOptions = useQuery({
    queryKey: ['pond-species'],
    queryFn: () => endpoints.pondSpecies(),
    staleTime: Infinity,
    enabled: vertical === 'aquaculture',
  });

  const freePens = useMemo(() => {
    return (pens.data?.pens ?? []).filter(
      (p: PenDto) => p.occupancy?.status !== 'occupied',
    );
  }, [pens.data]);

  const create = useMutation({
    mutationFn: async (payload: CreateFlockPayload & { fish_species?: string; pen_id?: string }) => {
      const created = await endpoints.createFlock(payload);

      /**
       * Apply the species to the pond this batch went into.
       *
       * This is the half that was missing. The species the farmer
       * chose was only ever a label on the batch; nothing in the
       * product wrote pens.fish_species, so the ration, the growth
       * curve, the harvest forecast and the oxygen alert all had
       * nothing to key on and stayed silent.
       *
       * Not fatal, and that is deliberate. The batch is placed
       * either way, and the species can still be set on the Ponds
       * screen. Failing a completed placement because one follow-up
       * call did not land would be the worse outcome, especially at
       * the end of a setup wizard.
       */
      if (vertical === 'aquaculture' && payload.fish_species && payload.pen_id) {
        try {
          await endpoints.setPondSpecies(payload.pen_id, payload.fish_species);
        } catch {
          toast.message('Batch placed, but the pond species was not saved.', {
            description: 'Open Ponds to set it. Feeding guidance needs it.',
          });
        }
      }

      return created;
    },
    onSuccess: () => {
      toast.success(`${cycle ?? 'Cycle'} added.`);
      form.reset({
        production_type: 'broiler',
        pen_id: '',
        start_date: new Date().toISOString().slice(0, 10),
        age_when_placed: 1,
        breed: '',
        breed_id: '',
        fish_species: '',
        placed_birds: '' as unknown as number,
        flock_price: '' as unknown as number,
        tier: 'basic',
      });
      setStep('basics');
      qc.invalidateQueries({ queryKey: ['flocks', farmId] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not add the flock.')),
  });

  function submit() {
    // THE TOKEN FIELDS ARE NEVER RENDERED OFF POULTRY, so they can
    // never be filled, and the schema requires them. handleSubmit
    // was failing on a field with no input on screen and no error
    // to show, which looks exactly like a dead button.
    //
    // Seeded here rather than relaxed in the schema: the backend
    // still requires both, and poultry's validation must stay
    // exactly as strict as it was. The price is the stock count at
    // the schema's floor, which is an honest placeholder for a
    // vertical that does not price per head.
    if (!usesTokens) {
      form.setValue('tier', 'basic');
      const placed = Number(form.getValues('placed_birds')) || 0;
      form.setValue('flock_price', Math.max(10, placed));
    }

    form.handleSubmit((v) => {
      const payload: CreateFlockPayload = {
        production_type: v.production_type,
        pen_id: v.pen_id || undefined,
        breed: v.breed,
        breed_id: v.breed_id || undefined,
        placed_birds: Math.trunc(Number(v.placed_birds)),
        age_when_placed: Math.trunc(Number(v.age_when_placed)),
        flock_price: Math.trunc(Number(v.flock_price)),
        start_date: v.start_date,
        tier: v.tier,
      };
      // fish_species rides alongside the flock payload rather than
      // inside it: the flocks endpoint has no such field, and the
      // mutation strips it off to apply to the pond instead.
      create.mutate({ ...payload, fish_species: v.fish_species || undefined });
    })();
  }

  async function nextStep() {
    const fieldsByStep: Record<SubStep, Array<keyof FormValues>> = {
      basics: ['production_type', 'pen_id', 'start_date', 'age_when_placed'],
      breed: ['breed', 'placed_birds'],
      tokens: ['flock_price', 'tier'],
    };
    // Off poultry the token fields are never shown, so they are
    // never validated either.
    const ok = await form.trigger(fieldsByStep[step]);
    if (!ok) return;

    const idx = STEPS.indexOf(step);
    if (idx < STEPS.length - 1) {
      setStep(STEPS[idx + 1]);
    } else {
      submit();
    }
  }

  function prevStep() {
    const idx = STEPS.indexOf(step);
    if (idx > 0) setStep(STEPS[idx - 1]);
  }

  const existing = flocks.data?.flocks ?? [];
  const canContinue = existing.length > 0;
  const stepNumber = STEPS.indexOf(step) + 1;

  return (
    <div>
      <SetupStepper current="flocks" vertical={vertical} />

      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--color-brand-primary-deep)]">
        Step 3 of 3
      </p>
      <h1
        className="mt-2 font-extrabold tracking-tight text-[var(--color-brand-fg)]"
        style={{ fontSize: 'var(--text-h1)' }}
      >
        Place your first {cycleWord}
      </h1>
      <p
        className="mt-2 text-[var(--color-brand-muted)]"
        style={{ fontSize: 'var(--text-lead)' }}
      >
        Three quick questions. You can add more {cyclePluralWord} later from the dashboard.
      </p>

      {/* Existing flocks */}
      {existing.length > 0 && (
        <div className="mt-7">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-brand-muted)]">
            {existing.length} {existing.length === 1 ? 'flock' : 'flocks'} placed
          </p>
          <ul className="space-y-2">
            {existing.map((f: FlockDto) => (
              <li
                key={f.id}
                className="flex items-center gap-3 rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] px-4 py-3"
              >
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-brand-surface)] text-[var(--color-brand-primary-deep)] shadow-sm">
                  <Bird className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="truncate text-sm font-bold text-[var(--color-brand-fg)]">
                    {/* Production type is shown only where it means
                        something. Every non-poultry batch is stored
                        as 'broiler' because the column is NOT NULL
                        and holds poultry values only, so printing it
                        here labelled a tilapia batch "Tilapia ·
                        Broiler". The farmer never chose that and it
                        is not true of their pond. */}
                    {f.breed}{asksProductionType ? ` · ${capitalise(f.productionType)}` : ''}
                  </p>
                  <p className="text-xs text-[var(--color-brand-muted)]">
                    {f.placedBirds.toLocaleString()} {stockPluralWord} · placed {fmtDate(f.startDate)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Inner stepper */}
      <div className="mt-7 rounded-2xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface-soft)]/60 p-5">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-brand-muted)]">
            Add {cycleWord} · part {stepNumber} of {STEPS.length}
          </p>
          <SubStepDots current={step} steps={STEPS} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            nextStep();
          }}
          className="space-y-5"
          noValidate
        >
          {step === 'basics' && (
            <>
              {asksProductionType && (
              <div>
                <Label>Production type *</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {PRODUCTION_TYPES.map((t) => {
                    const checked = productionType === t;
                    return (
                      <label
                        key={t}
                        className={cn(
                          'cursor-pointer rounded-2xl border-2 p-3 text-center text-sm font-semibold transition-all',
                          checked
                            ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-accent)]/40 text-[var(--color-brand-fg)]'
                            : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] text-[var(--color-brand-muted)] hover:border-[var(--color-brand-primary)]/40',
                        )}
                      >
                        <input
                          type="radio"
                          value={t}
                          className="peer sr-only"
                          {...form.register('production_type')}
                        />
                        {labelForProduction(t)}
                      </label>
                    );
                  })}
                </div>
                <FieldError message={form.formState.errors.production_type?.message} />
              </div>
              )}

              <div>
                <Label htmlFor="pen_id">Place in {unitWord} *</Label>
                <select
                  id="pen_id"
                  {...form.register('pen_id')}
                  className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
                >
                  <option value="">{freePens.length === 0 ? `No free ${unitPluralWord} yet. Create one below` : `Pick a ${unitWord}…`}</option>
                  {freePens.map((p: PenDto) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.capacity ? ` · capacity ${p.capacity.toLocaleString()}` : ''}
                    </option>
                  ))}
                </select>
                <FieldError message={form.formState.errors.pen_id?.message} />
                {freePens.length === 0 && (
                  <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">
                    A {unitWord} keeps your {stockPluralWord}&rsquo; records clean from day one.
                    Create one below.
                  </p>
                )}
                {/* Inline pen creator — keeps the user in flow without
                    bouncing them out to /setup/pens. New pen is
                    auto-selected once saved. */}
                <AddPenInline
                  onCreated={(pen) => {
                    form.setValue('pen_id', pen.id, { shouldValidate: true });
                  }}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="start_date">Placement date *</Label>
                  <Input id="start_date" type="date" {...form.register('start_date')} />
                  <FieldError message={form.formState.errors.start_date?.message} />
                </div>
                <div>
                  <Label htmlFor="age_when_placed">Age at placement (days) *</Label>
                  <Input
                    id="age_when_placed"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1000}
                    placeholder="1"
                    {...form.register('age_when_placed')}
                  />
                  <FieldError message={form.formState.errors.age_when_placed?.message} />
                </div>
              </div>
            </>
          )}

          {step === 'breed' && (
            <>
              {/* The breed catalogue is poultry: Cobb, Ross, Arbor
                  Acres. For any other vertical it comes back empty,
                  and an empty dropdown above a free-text field reads
                  as something failing to load. Hidden there, and the
                  text field below carries the whole job. */}
              {asksProductionType && (
              <div>
                <Label htmlFor="breed_id">{breedLabel} *</Label>
                <select
                  id="breed_id"
                  {...form.register('breed_id', {
                    onChange: (e) => {
                      const id = e.target.value;
                      const found = (breeds.data?.breeds ?? []).find(
                        (b: BreedDto) => b.id === id,
                      );
                      if (found) form.setValue('breed', found.name);
                    },
                  })}
                  className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
                >
                  <option value="">{breeds.isLoading ? 'Loading…' : 'Pick a breed'}</option>
                  {(breeds.data?.breeds ?? []).map((b: BreedDto) => (
                    <option key={b.id} value={b.id}>
                      {b.name}{b.breederCompany ? ` · ${b.breederCompany}` : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">
                  Don’t see yours? Type the name below.
                </p>
              </div>
              )}
              {/* THE SPECIES IS A LIST, NOT A SENTENCE.
                  This field used to be a free-text box, because it
                  is the generic breed input and a breed genuinely is
                  free text: there are hundreds of them and new ones
                  every year. A fish species is not like that. There
                  are four the app can act on, and the three things
                  that depend on it (the feeding ration, the growth
                  curve, the oxygen floor) look up an exact value.

                  Typing "Catfish" here produced a batch labelled
                  Catfish and nothing else. The farmer had answered
                  the species question as the app asked it, and the
                  pond still reported no species, so the ration and
                  the harvest date stayed blank with no explanation.

                  Now the same field writes both: the label onto the
                  batch, as before, and the species itself onto the
                  pond the batch is going into. */}
              {vertical === 'aquaculture' ? (
                <div>
                  <Label htmlFor="fish_species">{breedLabel} *</Label>
                  <select
                    id="fish_species"
                    {...form.register('fish_species', {
                      onChange: (e) => {
                        const code = e.target.value;
                        const found = (speciesOptions.data?.species ?? []).find(
                          (sp) => sp.code === code,
                        );
                        // The batch keeps a readable label, which is
                        // what `breed` has always held and what every
                        // existing screen prints.
                        form.setValue('breed', found?.label ?? '', {
                          shouldValidate: true,
                        });
                      },
                    })}
                    className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] text-[var(--color-brand-fg)] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
                  >
                    <option value="">
                      {speciesOptions.isLoading ? 'Loading…' : 'Select…'}
                    </option>
                    {(speciesOptions.data?.species ?? []).map((sp) => (
                      <option key={sp.code} value={sp.code}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                  <FieldError message={form.formState.errors.breed?.message} />
                  <p className="mt-1.5 text-xs">
                    This sets how much to feed, when to expect harvest, and the oxygen level we
                    warn you about.
                  </p>
                </div>
              ) : (
                <div>
                  <Label htmlFor="breed">{breedLabel} name *</Label>
                  <Input
                    id="breed"
                    placeholder={breedPlaceholder}
                    {...form.register('breed')}
                  />
                  <FieldError message={form.formState.errors.breed?.message} />
                </div>
              )}
              <div>
                <Label htmlFor="placed_birds">Number of {stockPluralWord} placed *</Label>
                <Input
                  id="placed_birds"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10_000_000}
                  placeholder="500"
                  {...form.register('placed_birds')}
                />
                <FieldError message={form.formState.errors.placed_birds?.message} />
              </div>
            </>
          )}

          {step === 'tokens' && (
            <>
              {/* What am I paying for? Marketing-flavoured explainer that
                  mirrors the admin portal's TokenRulesNote — the farmer
                  needs the same mental model as support/finance when
                  they show up with a "why did this get charged" question. */}
              <TokenRulesNote />

              {/* Token-balance status — shown before they hit submit so
                  they don't get an opaque server error mid-payment. */}
              <div
                className={cn(
                  'rounded-xl border p-3.5',
                  blocked
                    ? 'border-amber-300 bg-amber-50'
                    : freemiumLeft
                      ? 'border-[var(--color-brand-primary)]/40 bg-[var(--color-brand-accent)]/40'
                      : 'border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)]',
                )}
              >
                <div className="flex items-start gap-2.5">
                  <span className={cn(
                    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                    blocked
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-[var(--color-brand-primary)]/15 text-[var(--color-brand-primary-deep)]',
                  )}>
                    {blocked ? <AlertTriangle className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    {balanceLoading ? (
                      <p className="text-[0.8125rem] font-bold text-[var(--color-brand-muted)]">
                        Checking your token balance&hellip;
                      </p>
                    ) : balanceUnknown ? (
                      <>
                        <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
                          Can&rsquo;t check your token balance right now
                        </p>
                        {/* poultry-copy: token panel, gated on usesTokens (poultry only today) */}
                        <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
                          Starting a cycle needs a connection, because tokens are
                          charged when the birds are placed. Your existing cycles and
                          today&rsquo;s records are unaffected.
                        </p>
                      </>
                    ) : blocked ? (
                      <>
                        <p className="text-[0.8125rem] font-bold text-amber-900">
                          {balance === 0
                            ? `You have no ${tokenType} / ${selectedTier} tokens yet`
                            : `You're ${shortBy.toLocaleString()} tokens short`}
                        </p>
                        <p className="mt-0.5 text-[0.71875rem] text-amber-800">
                          One token = one bird. Top up to place {placedBirds.toLocaleString()} birds.
                        </p>
                      </>
                    ) : freemiumLeft ? (
                      <>
                        {/* poultry-copy: token panel, gated on usesTokens (poultry only today) */}
                        <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
                          Free first flock available
                        </p>
                        <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
                          We&rsquo;ll cover this placement up to 100 {stockPlural.toLowerCase()}, no tokens needed.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
                          {balance.toLocaleString()} {tokenType} / {selectedTier} tokens available
                        </p>
                        {/* poultry-copy: token copy, gated on usesTokens; see vertical-routes.test.ts */}
                        <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
                          Placing {placedBirds.toLocaleString()} birds will leave you with{' '}
                          {(balance - placedBirds).toLocaleString()}.
                        </p>
                      </>
                    )}
                  </div>
                  {blocked && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setOpenBuy(true)}
                      className="h-9 shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Buy tokens
                    </Button>
                  )}
                </div>

                {/*
                  A voucher is worth nothing at the moment it is
                  needed if the only place to type it is another
                  screen. Someone short of tokens is exactly the
                  person holding a code, so the field is offered here
                  as well as in the Wallet. Claiming refetches the
                  balance, which recomputes how short this placement
                  still is and unblocks Add flock when it reaches
                  zero. Buying covers whatever the code did not: the
                  dialog opens on the REMAINING shortfall, so nobody
                  pays for tokens a code already gave them.
                */}
                {blocked && (
                  <div className="mt-3">
                    <PromoCodeCard compact onRedeemed={() => { void balances.refetch(); }} />
                  </div>
                )}
              </div>

              <div>
                <Label htmlFor="flock_price">Total cost of the placement *</Label>
                <Input
                  id="flock_price"
                  type="number"
                  inputMode="numeric"
                  min={10}
                  max={10_000_000}
                  placeholder="350000"
                  {...form.register('flock_price')}
                />
                <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">
                  All-in cost of buying these {stockPluralWord}, used to seed your cost-per-{stockWord} tracking.
                </p>
                <FieldError message={form.formState.errors.flock_price?.message} />
              </div>

              <div>
                <Label>Token tier *</Label>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(['basic', 'premium'] as const).map((t) => {
                    const checked = form.watch('tier') === t;
                    return (
                      <label
                        key={t}
                        className={cn(
                          'cursor-pointer rounded-2xl border-2 p-4 text-left transition-all',
                          checked
                            ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-accent)]/40'
                            : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] hover:border-[var(--color-brand-primary)]/40',
                        )}
                      >
                        <input
                          type="radio"
                          value={t}
                          className="peer sr-only"
                          {...form.register('tier')}
                        />
                        <p className="text-sm font-bold text-[var(--color-brand-fg)]">
                          {t === 'basic' ? 'Basic' : 'Premium'}
                        </p>
                        <p className="mt-1 text-xs text-[var(--color-brand-muted)]">
                          {t === 'basic'
                            ? 'Core tracking: feed, vaccines, mortality.'
                            : 'Adds cost analytics, FCR, margins, exports.'}
                        </p>
                      </label>
                    );
                  })}
                </div>
                <FieldError message={form.formState.errors.tier?.message} />
              </div>
            </>
          )}

          <div className="flex flex-col gap-3 pt-2 sm:flex-row">
            {step !== 'basics' && (
              <Button type="button" variant="outline" onClick={prevStep} className="sm:flex-1">
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
            )}
            <Button
              type="submit"
              className="sm:flex-1"
              // `balanceUnknown` blocks too. Placing birds charges
              // tokens and is not an offline-capable write, so letting
              // it through would trade a clear explanation for a
              // generic network error after the farmer had filled in
              // the whole wizard.
              disabled={
                create.isPending
                || (step === 'tokens' && (blocked || balanceUnknown || balanceLoading))
              }
            >
              {create.isPending && <Loader2 className="h-5 w-5 animate-spin" />}
              {step === 'tokens' ? (
                <>
                  <Plus className="h-5 w-5" />
                  Add {cycleWord}
                </>
              ) : (
                <>
                  Next
                  <ArrowRight className="h-5 w-5" />
                </>
              )}
            </Button>
          </div>
        </form>
      </div>

      {/* Buy-tokens dialog — opens from the inline prompt when balance
          is insufficient. Refetches balances on close so the warning
          clears once the purchase completes. */}
      <BuyTokensDialog
        open={openBuy}
        onClose={() => {
          setOpenBuy(false);
          void balances.refetch();
        }}
        initial={{
          tokenType,
          tier: selectedTier,
          // THE SHORTFALL, NOT A ROUND NUMBER. This floored the
          // suggestion at 100, so a farmer twenty tokens short was
          // asked to buy a hundred. There is no minimum purchase: the
          // dialog's own input allows one. Buy what is missing, and
          // nothing is charged for tokens a promo code just gave.
          quantity: shortBy > 0 ? shortBy : (placedBirds || 100),
        }}
      />

      <Button
        type="button"
        size="block"
        className={cn('mt-7', !canContinue && 'pointer-events-none opacity-50')}
        disabled={!canContinue}
        onClick={() => router.push('/setup/done')}
      >
        Finish setup
        <ArrowRight className="h-5 w-5" />
      </Button>
    </div>
  );
}

function SubStepDots({ current, steps }: { current: SubStep; steps: readonly SubStep[] }) {
  const idx = steps.indexOf(current);
  return (
    <div className="flex gap-1.5">
      {steps.map((s: SubStep, i: number) => (
        <span
          key={s}
          aria-hidden
          className={cn(
            'h-2 w-2 rounded-full transition-colors',
            i <= idx ? 'bg-[var(--color-brand-primary)]' : 'bg-[var(--color-brand-border)]',
          )}
        />
      ))}
    </div>
  );
}

/**
 * "How tokens work" explainer — mirrors the panel super-admins see on
 * /tokens so the farmer, support and finance all share the same model
 * (one token = one bird, one tracked cycle window, auto-archives on
 * expiry / at zero birds, manual archive frees the pen immediately).
 */
function TokenRulesNote() {
  // EVERY STRING BELOW IS POULTRY'S, AND CORRECTLY SO. This panel
  // renders only inside the 'tokens' sub-step, and stepsFor() drops
  // that step entirely off poultry. A token IS one bird placed, its
  // window IS a broiler's seven weeks; there is nothing here to
  // reword for a pond, which is why the lines carry markers rather
  // than being turned into config lookups.
  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--color-brand-border)] bg-gradient-to-br from-[var(--color-brand-accent)] to-[var(--color-brand-surface)] p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-primary)] text-[var(--color-brand-on-primary)]">
          <ShieldCheck className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <div className="min-w-0">
          {/* poultry-copy: token copy, gated on usesTokens; see vertical-routes.test.ts */}
          <p className="text-sm font-bold text-[var(--color-brand-fg)]">
            How tokens work: one token, one bird, one tracked cycle
          </p>
          {/* poultry-copy: token copy, gated on usesTokens; see vertical-routes.test.ts */}
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-[var(--color-brand-muted)]">
            Tokens are how you buy access to flock tracking. Each placed bird debits one token from the matching{' '}
            <strong className="text-[var(--color-brand-fg)]">token type × tier</strong> bucket, and that single debit keeps the cycle live for the full production window, with no daily fees, no recurring charges per record.
          </p>

          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            <li className="rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-3 py-2">
              {/* poultry-copy: the panel renders only in the tokens sub-step */}
              <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">Broiler</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--color-brand-fg)]">7 weeks per token</p>
              {/* poultry-copy: the panel renders only in the tokens sub-step */}
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">Full meat-bird cycle window.</p>
            </li>
            <li className="rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-3 py-2">
              <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">Layer</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--color-brand-fg)]">18 months per token</p>
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">Covers brood → onset of lay → peak.</p>
            </li>
            <li className="rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-3 py-2">
              {/* poultry-copy: the panel renders only in the tokens sub-step */}
              <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">Cockerel</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--color-brand-fg)]">20 weeks per token</p>
              {/* poultry-copy: the panel renders only in the tokens sub-step */}
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">Cockerels sell from 12 to 20 weeks, so the window stays open to the last bird.</p>
            </li>
            <li className="rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-3 py-2">
              <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">Dual-purpose</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--color-brand-fg)]">18 months per token</p>
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">Priced and timed on the layer policy.</p>
            </li>
          </ul>

          <ul className="mt-4 space-y-1.5 text-[0.78125rem] leading-relaxed text-[var(--color-brand-fg-soft)]">
            {/* poultry-copy: inside TokenRulesNote, which stepsFor() drops off poultry.
                Worth noting these two rules are NOT token rules: exclusivity and
                auto-archive hold for every vertical, and a fish farmer currently
                never reads them because they live in a panel only poultry sees.
                Moving them out is a content change, not a vocabulary one. */}
            <li>
              <strong className="text-[var(--color-brand-fg)]">Pen exclusivity:</strong> a pen can only hold one active flock at a time, so new placements are blocked until the current cycle is archived.
            </li>
            {/* poultry-copy: token copy, gated on usesTokens; see vertical-routes.test.ts */}
            <li>
              <strong className="text-[var(--color-brand-fg)]">Auto-archive on expiry:</strong> when the cycle window passes, the flock is archived automatically and its pen is freed for the next placement.
            </li>
            <li>
              {/* poultry-copy: the panel renders only in the tokens sub-step */}
              <strong className="text-[var(--color-brand-fg)]">Auto-archive at zero birds:</strong> a flock that drops to zero birds (sold, culled, lost) is auto-archived the same day. The token has done its job.
            </li>
            <li>
              <strong className="text-[var(--color-brand-fg)]">Manual archive:</strong> you can end a cycle early; the pen is freed immediately and the data stays on file for reports.
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function labelForProduction(t: ProductionType): string {
  return productionTypeLabel(t);
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, '-');
}
