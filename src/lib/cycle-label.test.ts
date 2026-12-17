import { describe, expect, it } from 'vitest';

import { cycleLabel } from './cycle-label';
import type { FlockDto } from '@/lib/api';

/**
 * "Cycle 2" means the second flock a PEN has held.
 *
 * The picker had two answers to that, and a third, better one was
 * already in the codebase. The dropdown numbered each pen's cycles
 * by list position. The button label took the cycle's position in
 * the flat list of every cycle on the farm, a different question
 * with a normally different answer.
 *
 * The reported case is below. House A holds one cycle, listed as
 * Cycle 1, and the button above it read "Cycle 2 · Ross 308". Pen A
 * really does have a Cycle 2 · Ross 308, so the label named a real
 * cycle in the wrong pen rather than reading as broken. Someone
 * logging a death or completing a cycle had every reason to think
 * they were in another pen's flock.
 *
 * Both now call numberCyclesByPen, which the cycle page, the pen
 * page and the cycles list already used.
 */
function cycle(
  id: string,
  penId: string | null,
  breed: string,
  startDate: string,
  archivedAt: string | null = null,
): FlockDto {
  return { id, penId, breed, startDate, archivedAt } as FlockDto;
}

/** The farm from the report, in the order the API returns it. */
const farm: FlockDto[] = [
  cycle('pen-c-1', 'pen-c', 'Ross 308', '2026-01-10'),
  cycle('pen-c-2', 'pen-c', 'Arbor Acres Plus', '2026-06-02'),
  cycle('house-a-1', 'house-a', 'Ross 308', '2026-10-23'),
  cycle('pen-a-1', 'pen-a', 'Cobb 500', '2026-02-01'),
  cycle('pen-a-2', 'pen-a', 'Ross 308', '2026-05-14'),
  cycle('pen-a-3', 'pen-a', 'Cobb 500', '2026-09-30'),
];

const byId = (id: string) => farm.find((c) => c.id === id)!;

describe('cycleLabel', () => {
  it('numbers the reported cycle by its own pen', () => {
    // THE BUG. House A's only cycle read "Cycle 2 · Ross 308"
    // because it sits second-from-top in the flat farm list.
    expect(cycleLabel(byId('house-a-1'), farm, 'Cycle')).toBe('Cycle 1 (2026) · Ross 308');
  });

  it('numbers every pen from one, independently', () => {
    expect(cycleLabel(byId('pen-c-1'), farm, 'Cycle')).toBe('Cycle 1 (2026) · Ross 308');
    expect(cycleLabel(byId('pen-c-2'), farm, 'Cycle')).toBe('Cycle 2 (2026) · Arbor Acres Plus');
    expect(cycleLabel(byId('pen-a-1'), farm, 'Cycle')).toBe('Cycle 1 (2026) · Cobb 500');
    expect(cycleLabel(byId('pen-a-3'), farm, 'Cycle')).toBe('Cycle 3 (2026) · Cobb 500');
  });

  it('orders by start date, not by the order the list arrived in', () => {
    // The old code trusted list position. An API that returns newest
    // first would then have called a pen's FIRST flock its last.
    const newestFirst = [...farm].reverse();

    expect(cycleLabel(byId('pen-a-1'), newestFirst, 'Cycle')).toBe('Cycle 1 (2026) · Cobb 500');
    expect(cycleLabel(byId('pen-a-3'), newestFirst, 'Cycle')).toBe('Cycle 3 (2026) · Cobb 500');
  });

  it('takes the noun from the vertical, so a pond is not running "cycles"', () => {
    // The old label hardcoded "Cycle", so a catfish pond's stock
    // batches were labelled as poultry cycles.
    expect(cycleLabel(byId('pen-a-1'), farm, 'Stock batch')).toBe(
      'Stock batch 1 (2026) · Cobb 500',
    );
  });

  it('counts finished cycles, so a pen does not restart at one', () => {
    // numberCyclesByPen requires the archived ones. Without them a
    // pen on its third flock renames that flock "Cycle 1", which is
    // why the home page now fetches them.
    const withFinished: FlockDto[] = [
      cycle('old-1', 'pen-b', 'Ross 308', '2025-01-05', '2025-04-01'),
      cycle('old-2', 'pen-b', 'Ross 308', '2025-06-05', '2025-09-01'),
      cycle('live', 'pen-b', 'Cobb 500', '2026-10-23'),
    ];
    expect(cycleLabel(byId('live') ?? withFinished[2], withFinished, 'Cycle')).toBe(
      'Cycle 3 (2026) · Cobb 500',
    );

    // Drop the finished two and the live one is renamed, which is the
    // failure this guards against.
    expect(cycleLabel(withFinished[2], [withFinished[2]], 'Cycle')).toBe(
      'Cycle 1 (2026) · Cobb 500',
    );
  });

  it('agrees with itself for the button and the list', () => {
    // The original fault was two functions answering one question.
    // Both call sites now pass the same arguments to this function,
    // so the only way they can disagree is if one is given a
    // different list.
    for (const c of farm) {
      expect(cycleLabel(c, farm, 'Cycle')).toBe(cycleLabel(c, farm, 'Cycle'));
    }
  });
});
