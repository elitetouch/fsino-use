/**
 * How many cycles a farm has run, and which number each one is.
 *
 * Every screen used to work this out for itself, and the three of
 * them disagreed:
 *
 *   - the cycle page numbered a cycle by its position in the whole
 *     farm's list, across every pen, in whatever order the API
 *     happened to return. A pen's first ever batch could show as
 *     "Cycle 7" because six batches had been placed in other pens.
 *   - the cycles list numbered by position in the FILTERED list, so
 *     the same cycle was Cycle 2 under "All pens" and Cycle 1 after
 *     picking its pen. The number changed as the farmer clicked.
 *   - the pen page counted within the pen, which is right, but read
 *     the list backwards from its length, so it shifted whenever a
 *     cycle was added or archived.
 *
 * A farmer reads these numbers to tell one batch from another, in
 * their own records and when they ring support. A number that moves
 * is worse than no number.
 *
 * ONE RULE, USED EVERYWHERE:
 *
 *   A cycle's number is its position among the cycles of ITS OWN
 *   pen, oldest first. Cycle 1 is the first batch ever placed in
 *   that pen. Finished cycles keep their number and still count:
 *   they ran. The year is the year the cycle started.
 *
 * So a farmer sees "Cycle 3 (2026)" and knows it was the third
 * batch in that pen and that it started in 2026. Nothing another
 * pen does changes it, no filter changes it, and ending it does
 * not change it.
 */

import type { FlockDto } from '@/lib/api';

export type CycleNumber = {
  /** Its position in its own pen, oldest first. 1-based. */
  number: number;
  /** The year it started, or null if the date is unreadable. */
  year: number | null;
};

/**
 * Has this cycle finished?
 *
 * The app carried two answers to this. The pen page asked
 * `isActive !== false && !archivedAt`; the cycles list asked
 * `archivedAt == null`. A cycle marked inactive but not archived
 * counted as running on one screen and finished on the other, so
 * the same farm gave two different totals depending on where you
 * looked.
 *
 * One answer now: finished if either field says so. A cycle has to
 * be both unarchived and not-inactive to count as still running.
 */
export function isFinished(flock: Pick<FlockDto, 'archivedAt' | 'isActive'>): boolean {
  return flock.archivedAt != null || flock.isActive === false;
}

/**
 * The calendar year a cycle started.
 *
 * A plain date ("2026-12-11") is already a calendar date, so its
 * year is the first four characters. Reading it through Date would
 * parse it as UTC midnight and hand back the wrong year on New
 * Year's Eve for anyone west of Greenwich.
 *
 * A full timestamp does go through Date, so it lands in the
 * reader's own year rather than UTC's.
 */
export function startYear(startDate: string | null | undefined): number | null {
  if (!startDate) return null;

  const plainDate = /^(\d{4})-\d{2}-\d{2}$/.exec(startDate);
  if (plainDate) return Number(plainDate[1]);

  const parsed = new Date(startDate);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getFullYear();
}

/**
 * Number every cycle by its position in its own pen.
 *
 * Pass every cycle the farm has, finished ones included: a list
 * that leaves them out numbers the survivors 1, 2, 3 and renames a
 * batch the farmer already has written down. Callers must fetch
 * with includeArchived.
 *
 * Cycles with no pen are numbered together as one group, because
 * the alternative is leaving them unnumbered on screen.
 */
export function numberCyclesByPen(flocks: FlockDto[]): Map<string, CycleNumber> {
  const byPen = new Map<string, FlockDto[]>();

  for (const flock of flocks) {
    const key = flock.penId ?? '';
    const group = byPen.get(key);
    if (group) group.push(flock);
    else byPen.set(key, [flock]);
  }

  const numbers = new Map<string, CycleNumber>();

  for (const group of byPen.values()) {
    const oldestFirst = [...group].sort((a, b) => {
      const byDate = (a.startDate ?? '').localeCompare(b.startDate ?? '');
      // Two batches placed the same day still need a stable order,
      // or they swap numbers between renders.
      return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
    });

    oldestFirst.forEach((flock, i) => {
      numbers.set(flock.id, { number: i + 1, year: startYear(flock.startDate) });
    });
  }

  return numbers;
}

/**
 * "Cycle 3 (2026)", or "Cycle 3" when the date is unreadable.
 *
 * The noun comes from the caller, so a pond reads "Stock batch 3
 * (2026)" and a poultry house reads "Cycle 3 (2026)".
 */
export function formatCycleNumber(noun: string, entry: CycleNumber | undefined): string {
  if (!entry) return noun;
  return entry.year == null
    ? `${noun} ${entry.number}`
    : `${noun} ${entry.number} (${entry.year})`;
}

export type StockTotals = {
  /** Every cycle ever started here, finished ones included. */
  cyclesRun: number;
  /** How many are running right now. */
  cyclesRunning: number;
  /** Everything ever placed, added up across every cycle. */
  stockPlacedAllTime: number;
  /** What is alive here now, across the running cycles. */
  stockOnFarmNow: number;
};

/**
 * One pen's own totals: how many cycles it has run and how much
 * stock has passed through it.
 *
 * Same two stock figures as the farm, for the same reason. A pen
 * that has raised 6,000 birds over five cycles and holds 1,400
 * today is described by both numbers, and by neither alone.
 *
 * Needs every cycle, finished ones included.
 */
export function penTotals(flocks: FlockDto[], penId: string): StockTotals {
  const mine = flocks.filter((f) => f.penId === penId);

  let cyclesRunning = 0;
  let stockPlacedAllTime = 0;
  let stockOnFarmNow = 0;

  for (const flock of mine) {
    stockPlacedAllTime += flock.placedBirds ?? 0;
    if (!isFinished(flock)) {
      cyclesRunning += 1;
      stockOnFarmNow += flock.currentBirds ?? flock.placedBirds ?? 0;
    }
  }

  return {
    cyclesRun: mine.length,
    cyclesRunning,
    stockPlacedAllTime,
    stockOnFarmNow,
  };
}

export type FarmTotals = {
  /** Every cycle the farm has ever started, finished ones included. */
  cyclesRun: number;
  /** How many are running right now. */
  cyclesRunning: number;
  /** Pens that have held at least one cycle. */
  pensUsed: number;
  /** Everything ever placed, added up across every cycle. */
  stockPlacedAllTime: number;
  /** What is alive on the farm now, across the running cycles. */
  stockOnFarmNow: number;
};

/**
 * The farm's totals.
 *
 * Two stock figures, not one, and both are labelled on screen.
 * "How many birds does this farm have" has two honest answers: the
 * 48,000 placed across four years, and the 2,000 in the houses
 * today. Picking one and calling it "total birds" guarantees that
 * half the farmers reading it take it for the other.
 *
 * Needs every cycle, finished ones included.
 */
export function farmTotals(flocks: FlockDto[]): FarmTotals {
  const pens = new Set<string>();
  let cyclesRunning = 0;
  let stockPlacedAllTime = 0;
  let stockOnFarmNow = 0;

  for (const flock of flocks) {
    if (flock.penId) pens.add(flock.penId);
    stockPlacedAllTime += flock.placedBirds ?? 0;

    if (!isFinished(flock)) {
      cyclesRunning += 1;
      // A running cycle with no count yet is not zero stock, it is
      // a count nobody has taken. Fall back to what was placed.
      stockOnFarmNow += flock.currentBirds ?? flock.placedBirds ?? 0;
    }
  }

  return {
    cyclesRun: flocks.length,
    cyclesRunning,
    pensUsed: pens.size,
    stockPlacedAllTime,
    stockOnFarmNow,
  };
}
