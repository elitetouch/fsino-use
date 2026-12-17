import { describe, expect, it } from 'vitest';

import { cycleOrdinal } from './cycle-ordinal';
import type { FlockDto } from '@/lib/api';

/**
 * "Cycle 2" means the second flock a PEN has held.
 *
 * This file exists because the picker had two answers to that. The
 * dropdown numbered each pen's cycles from 1, correctly. The button
 * label took the cycle's position in the flat list of every cycle on
 * the farm, which is a different question with a normally different
 * answer.
 *
 * The reported case is reproduced below. House A holds one cycle,
 * listed as Cycle 1, and the button above it read "Cycle 2 · Ross
 * 308". Pen A really does have a Cycle 2 · Ross 308, so the label
 * was not visibly nonsense: it named a real cycle in the wrong pen.
 * Somebody reading records, logging a death or completing a cycle
 * had every reason to think they were looking at another pen's
 * flock.
 */
function cycle(id: string, penId: string | null, breed: string): FlockDto {
  return { id, penId, breed } as FlockDto;
}

/** The farm from the report, in the order the API returns it. */
const farm: FlockDto[] = [
  cycle('pen-c-1', 'pen-c', 'Ross 308'),
  cycle('pen-c-2', 'pen-c', 'Arbor Acres Plus'),
  cycle('house-a-1', 'house-a', 'Ross 308'),
  cycle('pen-a-1', 'pen-a', 'Cobb 500'),
  cycle('pen-a-2', 'pen-a', 'Ross 308'),
  cycle('pen-a-3', 'pen-a', 'Cobb 500'),
];

describe('cycleOrdinal', () => {
  it("numbers a cycle within its own pen, not the whole farm", () => {
    // THE BUG. House A's only cycle sits third in the flat list, so
    // the old flat findIndex called it Cycle 3 in some orderings and
    // Cycle 2 in others. It is the pen's first flock either way.
    expect(cycleOrdinal(farm[2], farm)).toBe(1);
  });

  it('numbers every pen from one, independently', () => {
    expect(cycleOrdinal(farm[0], farm)).toBe(1); // Pen C, first
    expect(cycleOrdinal(farm[1], farm)).toBe(2); // Pen C, second
    expect(cycleOrdinal(farm[2], farm)).toBe(1); // House A, only
    expect(cycleOrdinal(farm[3], farm)).toBe(1); // Pen A, first
    expect(cycleOrdinal(farm[4], farm)).toBe(2); // Pen A, second
    expect(cycleOrdinal(farm[5], farm)).toBe(3); // Pen A, third
  });

  it('never returns the same number twice within a pen', () => {
    // Two rows claiming to be "Cycle 2" in one pen is the version of
    // this bug a farmer cannot reason their way out of at all.
    const penA = farm.filter((c) => c.penId === 'pen-a');
    const numbers = penA.map((c) => cycleOrdinal(c, farm));

    expect(new Set(numbers).size).toBe(penA.length);
  });

  it('agrees with itself for the label and the list', () => {
    // The whole fault was two functions answering one question. This
    // asserts the property that was broken: whatever the dropdown
    // shows for a cycle is what the button shows for it.
    for (const c of farm) {
      const inGroup = farm.filter((x) => x.penId === c.penId);
      const fromList = inGroup.findIndex((x) => x.id === c.id) + 1;

      expect(cycleOrdinal(c, farm)).toBe(fromList);
    }
  });

  it('groups unassigned cycles together rather than scattering them', () => {
    // A cycle with no pen is still somewhere, and two of them are a
    // first and a second, not two firsts.
    const loose: FlockDto[] = [
      cycle('a', null, 'Ross 308'),
      cycle('b', 'pen-a', 'Cobb 500'),
      cycle('c', null, 'Ross 308'),
    ];

    expect(cycleOrdinal(loose[0], loose)).toBe(1);
    expect(cycleOrdinal(loose[2], loose)).toBe(2);
    expect(cycleOrdinal(loose[1], loose)).toBe(1);
  });

  it('falls back to 1 rather than rendering Cycle 0', () => {
    // "Cycle 0" reads as data corruption to someone who has never
    // heard of findIndex returning -1.
    expect(cycleOrdinal(cycle('ghost', 'pen-a', 'Ross 308'), farm)).toBe(1);
  });
});
