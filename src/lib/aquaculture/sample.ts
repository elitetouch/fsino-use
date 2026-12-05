/**
 * A netted sample, and the average weight it implies.
 *
 * MIRRORS App\Domain\Aquaculture\FishSample ON THE SERVER, and the
 * duplication is deliberate rather than an oversight. The farmer has
 * to see the average before they save it — a figure they only
 * discover after the fact is a figure they cannot sanity-check at the
 * side of the pond — so the division happens here. The server then
 * re-derives it and rejects a record where the two disagree, because
 * this copy runs on a device we do not control and an out-of-date one
 * is a normal condition for an app that works offline.
 *
 * So: this exists for the farmer's benefit and the server's copy
 * exists for correctness. Neither is redundant, and if the two bounds
 * ever drift apart the server's win.
 *
 * WHY THE DIVISION MATTERS THIS MUCH. Twenty fish weighing 4.6 kg
 * average 230 g. Enter 4.6 as the average and standing biomass reads
 * twenty times too high, the ration follows it, the surplus feed
 * rots, and the oxygen crash arrives two nights later. The arithmetic
 * is trivial; the consequence of getting it wrong on a phone keyboard
 * is a pond full of dead fish.
 *
 * Pure: no I/O, no clock.
 */

/** Matches FishSample::MAX_COUNT. A larger figure is a stocking count. */
export const MAX_SAMPLE_COUNT = 500;

/** Matches FishSample::MAX_TOTAL_KG. A larger figure is a biomass. */
export const MAX_SAMPLE_TOTAL_KG = 500;

export interface SampleReading {
  readonly count: number;
  readonly totalKg: number;
  readonly averageGrams: number;
}

/**
 * Work out the average, or say why not.
 *
 * Returns a reason rather than null so the form can say what is wrong
 * instead of staying silently disabled, which is the commonest way a
 * field at the side of a pond gets abandoned.
 */
export function readSample(
  countRaw: string,
  totalRaw: string,
): { ok: true; sample: SampleReading } | { ok: false; reason: string | null } {
  // null means "nothing typed yet", which is not an error and must
  // not be shown as one.
  if (countRaw.trim() === '' || totalRaw.trim() === '') {
    return { ok: false, reason: null };
  }

  const count = Number(countRaw);
  const totalKg = Number(totalRaw);

  if (!Number.isFinite(count) || !Number.isInteger(count) || count < 1) {
    return { ok: false, reason: 'How many fish did you weigh? A whole number.' };
  }
  if (count > MAX_SAMPLE_COUNT) {
    return {
      ok: false,
      reason: `That looks like a stocking count rather than a sample. Weigh up to ${MAX_SAMPLE_COUNT} fish.`,
    };
  }
  if (!Number.isFinite(totalKg) || totalKg <= 0) {
    return { ok: false, reason: 'What did they weigh together, in kilograms?' };
  }
  if (totalKg > MAX_SAMPLE_TOTAL_KG) {
    return {
      ok: false,
      reason: 'That is more than a sample. Enter the weight of the fish you netted, not the pond.',
    };
  }

  const averageGrams = Math.round(((totalKg * 1000) / count) * 100) / 100;

  if (averageGrams < 0.1) {
    return {
      ok: false,
      reason: 'That averages less than a tenth of a gram a fish. Was the total in grams rather than kilograms?',
    };
  }

  return {
    ok: true,
    sample: { count, totalKg: Math.round(totalKg * 1000) / 1000, averageGrams },
  };
}
