import type { FlockDto } from '@/lib/api';
import { formatCycleNumber, numberCyclesByPen } from '@/lib/cycle-history';

/**
 * The label the cycle picker shows, e.g. "Cycle 1 (2026) · Ross 308".
 *
 * There were two answers to "which cycle is this" in the picker, and
 * a third, better one already in the codebase.
 *
 * The dropdown numbered each pen's cycles by their position in the
 * list. The button label took the cycle's position in the flat list
 * of every cycle on the farm, which is a different question. So
 * House A's only cycle, listed as Cycle 1, sat behind a button
 * reading "Cycle 2 · Ross 308" — and Pen A really does have a
 * Cycle 2 · Ross 308, so the label did not read as broken, it read
 * as a different real cycle in a different pen. Someone reading
 * records, logging a death or completing a cycle had every reason to
 * believe they were working on the wrong flock.
 *
 * Neither is used now. numberCyclesByPen already answers this for
 * the cycle page, the pen page and the cycles list, and it answers it
 * better than either: it orders a pen's cycles by start date with a
 * stable tiebreak instead of trusting the order a list arrived in,
 * and it carries the year. Writing a fourth version here is how the
 * screen came to disagree with itself in the first place.
 *
 * Using it also fixes two things nobody reported. The label now
 * carries the year, so it matches the card below it exactly rather
 * than merely agreeing with it. And the noun comes from the vertical,
 * so a pond stops calling its stock batches "Cycle".
 *
 * Pass every cycle the farm has, finished ones included:
 * numberCyclesByPen numbers the survivors 1, 2, 3 if you leave them
 * out, renaming a batch the farmer already has written down.
 */
export function cycleLabel(cycle: FlockDto, all: FlockDto[], noun: string): string {
  const numbered = formatCycleNumber(noun, numberCyclesByPen(all).get(cycle.id));
  return cycle.breed ? `${numbered} · ${cycle.breed}` : numbered;
}
