import { describe, it, expect } from 'vitest';
import type { FlockDto } from '@/lib/api';
import {
  farmTotals,
  formatCycleNumber,
  isFinished,
  numberCyclesByPen,
  penTotals,
  startYear,
} from '@/lib/cycle-history';

function flock(over: Partial<FlockDto> & { id: string }): FlockDto {
  return {
    farmId: 'farm-1',
    penId: 'pen-1',
    productionType: 'broiler',
    breed: 'Ross 308',
    placedBirds: 100,
    currentBirds: 100,
    ageDays: 10,
    cycleWeeks: 6,
    startDate: '2026-01-01',
    ...over,
  } as FlockDto;
}

describe('numberCyclesByPen', () => {
  it('numbers a cycle within its own pen, not the whole farm', () => {
    // The old cycle page numbered by position in the farm-wide
    // list, so this pen's only batch came out as Cycle 4.
    const numbers = numberCyclesByPen([
      flock({ id: 'a', penId: 'pen-1', startDate: '2026-01-01' }),
      flock({ id: 'b', penId: 'pen-1', startDate: '2026-04-01' }),
      flock({ id: 'c', penId: 'pen-1', startDate: '2026-08-01' }),
      flock({ id: 'd', penId: 'pen-2', startDate: '2026-09-01' }),
    ]);

    expect(numbers.get('d')?.number).toBe(1);
    expect(numbers.get('c')?.number).toBe(3);
  });

  it('numbers oldest first, whatever order the API returns', () => {
    const numbers = numberCyclesByPen([
      flock({ id: 'newest', startDate: '2027-03-01' }),
      flock({ id: 'oldest', startDate: '2025-02-01' }),
      flock({ id: 'middle', startDate: '2026-06-01' }),
    ]);

    expect(numbers.get('oldest')?.number).toBe(1);
    expect(numbers.get('middle')?.number).toBe(2);
    expect(numbers.get('newest')?.number).toBe(3);
  });

  it('gives a finished cycle the same number it had while running', () => {
    // A farmer has "Cycle 2" written in their book. Archiving it
    // must not renumber it, and must not renumber the ones after.
    const all = [
      flock({ id: 'a', startDate: '2026-01-01' }),
      flock({ id: 'b', startDate: '2026-04-01' }),
      flock({ id: 'c', startDate: '2026-08-01' }),
    ];
    const before = numberCyclesByPen(all);

    const after = numberCyclesByPen([
      flock({ id: 'a', startDate: '2026-01-01', archivedAt: '2026-03-01' }),
      flock({ id: 'b', startDate: '2026-04-01', archivedAt: '2026-07-01' }),
      flock({ id: 'c', startDate: '2026-08-01' }),
    ]);

    expect(after.get('b')?.number).toBe(before.get('b')?.number);
    expect(after.get('c')?.number).toBe(3);
  });

  it('does not renumber a pen when another pen gets a batch', () => {
    const one = numberCyclesByPen([
      flock({ id: 'mine', penId: 'pen-1', startDate: '2026-05-01' }),
    ]);
    const two = numberCyclesByPen([
      flock({ id: 'mine', penId: 'pen-1', startDate: '2026-05-01' }),
      flock({ id: 'theirs', penId: 'pen-2', startDate: '2026-01-01' }),
    ]);

    expect(one.get('mine')?.number).toBe(1);
    expect(two.get('mine')?.number).toBe(1);
  });

  it('keeps two batches placed the same day in a stable order', () => {
    const input = [
      flock({ id: 'zzz', startDate: '2026-05-01' }),
      flock({ id: 'aaa', startDate: '2026-05-01' }),
    ];
    const first = numberCyclesByPen(input);
    const second = numberCyclesByPen([...input].reverse());

    expect(first.get('aaa')?.number).toBe(1);
    expect(second.get('aaa')?.number).toBe(1);
  });

  it('still numbers cycles that have no pen', () => {
    const numbers = numberCyclesByPen([
      flock({ id: 'a', penId: null, startDate: '2026-01-01' }),
      flock({ id: 'b', penId: null, startDate: '2026-06-01' }),
    ]);

    expect(numbers.get('b')?.number).toBe(2);
  });
});

describe('startYear', () => {
  it('reads a plain date without going through a timezone', () => {
    // Through Date this parses as UTC midnight, which is still
    // 2026 in Lagos but 2025 anywhere west of Greenwich.
    expect(startYear('2026-01-01')).toBe(2026);
  });

  it('reads a full timestamp', () => {
    expect(startYear('2026-06-15T10:30:00Z')).toBe(2026);
  });

  it('returns null rather than a wrong year', () => {
    expect(startYear(null)).toBeNull();
    expect(startYear('')).toBeNull();
    expect(startYear('not a date')).toBeNull();
  });
});

describe('formatCycleNumber', () => {
  it('puts the year in brackets', () => {
    expect(formatCycleNumber('Cycle', { number: 3, year: 2026 })).toBe('Cycle 3 (2026)');
  });

  it('uses the vertical\'s own word', () => {
    expect(formatCycleNumber('Stock batch', { number: 5, year: 2027 }))
      .toBe('Stock batch 5 (2027)');
  });

  it('drops the brackets rather than printing an empty pair', () => {
    expect(formatCycleNumber('Cycle', { number: 2, year: null })).toBe('Cycle 2');
  });
});

describe('isFinished', () => {
  it('counts an archived cycle as finished', () => {
    expect(isFinished({ archivedAt: '2026-05-01', isActive: true })).toBe(true);
  });

  it('counts an inactive cycle as finished even with no archive date', () => {
    // The cycles list used to call this one running, while the pen
    // page called it finished, so the same farm gave two totals.
    expect(isFinished({ archivedAt: null, isActive: false })).toBe(true);
  });

  it('counts a live cycle as running', () => {
    expect(isFinished({ archivedAt: null, isActive: true })).toBe(false);
  });
});

describe('farmTotals', () => {
  const farm = [
    flock({ id: 'a', penId: 'pen-1', placedBirds: 500, archivedAt: '2026-03-01' }),
    flock({ id: 'b', penId: 'pen-1', placedBirds: 600, archivedAt: '2026-07-01' }),
    flock({ id: 'c', penId: 'pen-2', placedBirds: 400, currentBirds: 380 }),
    flock({ id: 'd', penId: 'pen-3', placedBirds: 300, currentBirds: 290 }),
  ];

  it('counts every cycle ever run, not just the live ones', () => {
    expect(farmTotals(farm).cyclesRun).toBe(4);
    expect(farmTotals(farm).cyclesRunning).toBe(2);
  });

  it('adds up everything ever placed', () => {
    expect(farmTotals(farm).stockPlacedAllTime).toBe(1800);
  });

  it('counts what is alive now from the running cycles only', () => {
    expect(farmTotals(farm).stockOnFarmNow).toBe(670);
  });

  it('counts pens that have held stock', () => {
    expect(farmTotals(farm).pensUsed).toBe(3);
  });

  it('falls back to the placed count when nobody has counted yet', () => {
    // Null is "not counted", not "none left". Treating it as zero
    // would tell a farmer with 400 live birds that the pen is empty.
    const totals = farmTotals([
      flock({ id: 'x', placedBirds: 400, currentBirds: null }),
    ]);
    expect(totals.stockOnFarmNow).toBe(400);
  });

  it('is all zeroes on a farm that has placed nothing', () => {
    expect(farmTotals([])).toEqual({
      cyclesRun: 0,
      cyclesRunning: 0,
      pensUsed: 0,
      stockPlacedAllTime: 0,
      stockOnFarmNow: 0,
    });
  });
});

describe('penTotals', () => {
  const farm = [
    flock({ id: 'a', penId: 'pen-1', placedBirds: 500, archivedAt: '2026-03-01' }),
    flock({ id: 'b', penId: 'pen-1', placedBirds: 600, archivedAt: '2026-07-01' }),
    flock({ id: 'c', penId: 'pen-1', placedBirds: 700, currentBirds: 650 }),
    flock({ id: 'd', penId: 'pen-2', placedBirds: 999, currentBirds: 999 }),
  ];

  it('counts only this pen, not the farm', () => {
    const totals = penTotals(farm, 'pen-1');
    expect(totals.cyclesRun).toBe(3);
    expect(totals.stockPlacedAllTime).toBe(1800);
  });

  it('leaves another pen out of what is here now', () => {
    expect(penTotals(farm, 'pen-1').stockOnFarmNow).toBe(650);
  });

  it('is all zeroes for a pen that has never held stock', () => {
    expect(penTotals(farm, 'pen-empty')).toEqual({
      cyclesRun: 0,
      cyclesRunning: 0,
      stockPlacedAllTime: 0,
      stockOnFarmNow: 0,
    });
  });
});

describe('the run noun each vertical uses for a numbered run', () => {
  it('numbers a poultry run as a cycle, not a flock', async () => {
    // The pen page printed "Flock 4 (2026)" under a heading that
    // said "Cycle history". A flock is the birds; a cycle is the
    // run they live through, and a farmer numbers the run.
    const { VERTICALS } = await import('@/lib/vertical');
    expect(VERTICALS.poultry.run).toBe('Cycle');
    expect(VERTICALS.poultry.cycle).toBe('Flock');
  });

  it('keeps the pond wording a fish farmer already sees', async () => {
    const { VERTICALS } = await import('@/lib/vertical');
    expect(VERTICALS.aquaculture.run).toBe('Stock batch');
  });

  it('declares a run noun for every vertical', async () => {
    const { VERTICALS } = await import('@/lib/vertical');
    for (const [name, config] of Object.entries(VERTICALS)) {
      // Cold chain has no runs at all, so null is the right answer
      // there; everywhere else a missing noun prints bare numbers.
      expect(config.run, `${name} must declare a run noun`)
        .toBe(config.run === null ? null : config.run);
      if (config.hasCycles) expect(config.run).toBeTruthy();
    }
  });
});

describe('run plurals are spelled out, never built with an "s"', () => {
  it('pluralises a pond run as "Stock batches", not "Stock batchs"', async () => {
    const { VERTICALS } = await import('@/lib/vertical');
    expect(VERTICALS.aquaculture.runPlural).toBe('Stock batches');
  });

  it('declares a plural wherever it declares a run noun', async () => {
    const { VERTICALS } = await import('@/lib/vertical');
    for (const [name, config] of Object.entries(VERTICALS)) {
      if (config.run === null) continue;
      expect(config.runPlural, `${name} declares a run but no plural`).toBeTruthy();
    }
  });

  it('spells out each one, so a wrong edit fails here', async () => {
    // A table rather than a rule. "Cycle" really does take a plain
    // "s"; "Stock batch" does not, and only naming them both
    // catches someone later replacing the field with run + "s".
    const { VERTICALS } = await import('@/lib/vertical');
    expect(VERTICALS.poultry.runPlural).toBe('Cycles');
    expect(VERTICALS.greenhouse.runPlural).toBe('Crops');
    expect(VERTICALS.irrigation.runPlural).toBe('Crops');
    expect(VERTICALS.aquaculture.runPlural).toBe('Stock batches');
    expect(VERTICALS.cold_chain.runPlural).toBeNull();
  });
});
