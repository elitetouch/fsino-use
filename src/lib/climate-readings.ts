/**
 * A sensor that reported nothing is not a reading of zero.
 *
 * WHY THIS FILE EXISTS. A live greenhouse dashboard showed
 * "Humidity 0%" and "CO2 0 ppm" beside a VPD of 4.65 kPa, and then
 * told the grower: "Too dry: the plant is closing its stomata to save
 * water. Damp down or shade." Every part of that was computed from a
 * humidity reading that did not exist.
 *
 * `PenClimateDto` declares `humidity: { value: number }` and
 * `co2Ppm: number`, both non-nullable, so the API has no way to say
 * "no reading" and sends 0 instead. The page already had a
 * `reading?.humidity.value ?? null` guard, which looks like it
 * handles an absent reading and cannot: `??` only catches null and
 * undefined, and the value is neither.
 *
 * So absence has to be recognised from the number itself, per metric,
 * because what counts as impossible differs per metric. That is the
 * whole job of this file.
 *
 * It deliberately does NOT widen the guard to "suspiciously low".
 * Discarding a real reading is its own kind of lie, and a grower
 * acting on a suppressed figure is no better off than one acting on
 * an invented figure. Only the physically impossible is rejected.
 */

/** The status values the device reports when it is not measuring. */
const NOT_MEASURING = new Set(['error', 'stabilising']);

/**
 * Relative humidity, or null where the sensor reported nothing.
 *
 * Exactly 0 %RH does not occur in a greenhouse, or anywhere outside a
 * dried laboratory atmosphere, so it is the absent-reading sentinel.
 * Above 100 is impossible by definition.
 *
 * 1 %RH is left alone. It is not plausible either, but it is not the
 * sentinel, and a rule that quietly swallows a band of low readings
 * is harder to reason about than one that rejects the impossible.
 */
export function readHumidityPct(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  if (value <= 0) return null;
  if (value > 100) return null;
  return value;
}

/**
 * CO2 in ppm, or null where the sensor reported nothing.
 *
 * Earth's atmosphere sits near 420 ppm. A sealed house in heavy
 * photosynthesis can draw that down, which is exactly the reading a
 * grower wants to see, so the floor here is 0 and not some tidier
 * number that would discard the interesting case.
 *
 * `status` is honoured where the device gives it: 'error' and
 * 'stabilising' mean the figure is not a measurement whatever it
 * says.
 */
export function readCo2Ppm(
  value: number | null | undefined,
  status?: string | null,
): number | null {
  if (status && NOT_MEASURING.has(status)) return null;
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  if (value <= 0) return null;
  return value;
}

/**
 * Ammonia in ppm, or null where the sensor reported nothing.
 *
 * NOT the same rule as CO2, and this is the reason the checks are per
 * metric rather than one shared "is it zero" helper. A well-ventilated
 * house genuinely reads 0 ppm of ammonia, and that zero is the good
 * news. Treating it as a missing reading would hide a real, healthy
 * measurement, so only the device's own status can rule it out here.
 */
export function readNh3Ppm(
  value: number | null | undefined,
  status?: string | null,
): number | null {
  if (status && NOT_MEASURING.has(status)) return null;
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  if (value < 0) return null;
  return value;
}

/**
 * Air temperature in Celsius, or null where there is no reading.
 *
 * Deliberately narrow. 0 is a real temperature in most of the world,
 * so it cannot be the sentinel, and this project's farms are in
 * Nigeria where a house at 0 C would be remarkable but is not a thing
 * the UI should silently discard. Only a non-finite value or one
 * outside what a working sensor can report is rejected.
 */
export function readTempC(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  if (value < -40 || value > 90) return null;
  return value;
}

/**
 * Why a figure is missing, in words a grower can act on.
 *
 * A blank where a number should be invites the reader to assume the
 * app is broken. Saying the probe has not reported tells them where
 * to look, and tells them plainly that the app is not withholding a
 * number it has.
 */
export function noReadingNote(metric: string): string {
  return `No ${metric} reading from the probe yet.`;
}
