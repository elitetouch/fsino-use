'use client';

import { useState } from 'react';
import { Fish, Loader2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { endpoints } from '@/lib/api';

/**
 * Tell the app what is in this pond.
 *
 * THIS WAS THE MISSING HALF OF A FINISHED FEATURE. The server has
 * had the species list and the setter since the oxygen work, and
 * nothing in the client ever called either, so `pens.fish_species`
 * was null on every pond in the product. The farmer could not set
 * it, and nothing told them it was missing.
 *
 * What that silently switched off is most of aquaculture: the
 * feeding ration is a percentage that differs by species, the
 * growth curve and the harvest date are keyed on it, and the oxygen
 * alert threshold comes from it. A catfish breathes air and is fine
 * below 1 mg/L; a tilapia stops feeding at 3 and can be dead by
 * morning below 2. Without the species the app cannot tell those
 * two ponds apart, so it says nothing about either.
 *
 * The setup wizard does ask for a "Species name", but that is the
 * generic breed field relabelled, and it stores free text against
 * the BATCH. The farmer types "Catfish", believes they have
 * answered, and the pond stays unset. Free text could not drive any
 * of the logic above in any case: catfish, Catfish and cat fish are
 * three different strings and none of them is the enum.
 */
export function PondSpeciesPicker({
  penId,
  currentSpecies,
  onSaved,
}: {
  readonly penId: string;
  readonly currentSpecies: string | null;
  readonly onSaved?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(currentSpecies ?? '');
  const [customFloor, setCustomFloor] = useState('');
  const qc = useQueryClient();

  const options = useQuery({
    queryKey: ['pond-species'],
    queryFn: () => endpoints.pondSpecies(),
    // The list is husbandry constants. It does not change while the
    // farmer is looking at it.
    staleTime: Infinity,
    enabled: open,
  });

  const save = useMutation({
    mutationFn: () => {
      const floor = Number(customFloor);

      return endpoints.setPondSpecies(
        penId,
        code,
        code === 'custom' && Number.isFinite(floor) && floor > 0 ? floor : undefined,
      );
    },
    onSuccess: async () => {
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['pond-biomass'] });
      onSaved?.();
    },
  });

  const list = options.data?.species ?? [];
  const chosen = list.find((s) => s.code === code) ?? null;
  const needsFloor = code === 'custom';
  const floorOk = !needsFloor || (Number(customFloor) > 0 && Number.isFinite(Number(customFloor)));
  const ready = code !== '' && floorOk;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--color-brand-input-border)] px-3 py-2.5 text-sm transition hover:bg-[var(--color-brand-surface-soft)]"
      >
        <Fish className="h-4 w-4" />
        {currentSpecies === null
          ? 'Set what is in this pond'
          : 'Change what is in this pond'}
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Fish className="h-4 w-4" />
        What is in this pond
      </p>

      {options.isLoading ? (
        <p className="flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading species
        </p>
      ) : (
        <>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Species</span>
            <select
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="block h-12 w-full rounded-[var(--radius-input)] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3.5 text-[0.9375rem] text-[var(--color-brand-fg)] focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
            >
              <option value="">Select…</option>
              {list.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          {/* The server's own note for the chosen species. Not written
              here, because what a species tolerates is husbandry and
              belongs in one place. */}
          {chosen?.note && (
            <p className="rounded-lg bg-[var(--color-brand-surface-soft)] px-3 py-2 text-sm">
              {chosen.note}
            </p>
          )}

          {chosen?.oxygen_floor_mg_l != null && (
            <p className="text-xs">
              Oxygen alerts below {chosen.oxygen_floor_mg_l} mg/L.
            </p>
          )}

          {needsFloor && (
            <label className="block space-y-1">
              <span className="text-xs font-medium">Oxygen floor (mg/L)</span>
              <Input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={customFloor}
                onChange={(e) => setCustomFloor(e.target.value)}
                placeholder="3"
              />
              <span className="block text-xs">
                Custom has no published floor, so this one is yours to set. Below it we raise an
                alert.
              </span>
            </label>
          )}

          {save.isError && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">
              That did not save. Check your connection and try again.
            </p>
          )}

          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} className="h-11">
              Cancel
            </Button>
            <Button
              onClick={() => save.mutate()}
              disabled={!ready || save.isPending}
              className="h-11 flex-1"
            >
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save species
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
