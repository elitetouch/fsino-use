import type { FlockDto } from '@/lib/api';

/**
 * Which cycle this is WITHIN ITS OWN PEN.
 *
 * There used to be two answers to that question in this one file.
 * The dropdown numbered each pen's cycles from 1, which is what a
 * farmer means by "cycle 2": the second flock that pen has held. The
 * button label took the cycle's position in the flat list of every
 * cycle on the farm, which means something else entirely and
 * normally something different.
 *
 * So House A's only cycle, correctly listed as Cycle 1, sat behind a
 * button reading "Cycle 2 · Ross 308" — and Pen A really does have a
 * Cycle 2 · Ross 308, so the label was not obviously wrong, it was
 * wrong in a way that looks like a different real cycle. A farmer
 * reading records, logging a death or completing a cycle had every
 * reason to believe they were in the wrong pen's flock.
 *
 * One function now answers it, and both the label and the list call
 * it. Filtering preserves the order of `all`, which is the order the
 * dropdown groups in, so the two agree by construction rather than
 * by coincidence.
 */
export function cycleOrdinal(cycle: FlockDto, all: FlockDto[]): number {
  const samePen = all.filter((c) => (c.penId ?? null) === (cycle.penId ?? null));
  const idx = samePen.findIndex((c) => c.id === cycle.id);

  // Not in the list it was drawn from should be impossible. Fall back
  // to 1 rather than rendering "Cycle 0", which would look like data
  // corruption to someone who has no idea what a findIndex is.
  return idx === -1 ? 1 : idx + 1;
}

