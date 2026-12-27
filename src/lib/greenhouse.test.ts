import { describe, expect, it } from 'vitest';

import { comparePeers, summariseYield } from './greenhouse';

/**
 * The yield half of a bay card.
 *
 * The dashboard answered "is the air right" and nothing else, so
 * a grower could not see what the house had actually produced
 * without opening each cycle. These pin the rules that decide
 * what the card says, and the two that must never bend: units
 * are never added together, and a blank is never shown where a
 * projection belongs.
 */

type Report = Parameters<typeof summariseYield>[0];
type Cycle = Parameters<typeof summariseYield>[1];

function line(describe: string) {
  return { describe };
}

function report(over: Partial<NonNullable<Report>> = {}): Report {
  return {
    totals: { headline: line('40 crates of tomato'), lines: [line('40 crates of tomato')], picking_days: 3, records: 6 },
    forecast: null,
    forecast_unavailable_because: null,
    ...over,
  } as Report;
}

function cycle(over: Partial<Cycle> = {}): Cycle {
  return { days_to_harvest: 20, ...over } as Cycle;
}

describe('what a bay card says it has given back', () => {
  it('uses the words the server built, never its own', () => {
    // The app once shipped "fishs" by appending an s in a view.
    // Every quantity phrase on this card comes from the server,
    // which owns the plurals, so there is nothing here to get
    // wrong a second time.
    const y = summariseYield(report(), cycle());

    expect(y.picked).toBe('40 crates of tomato');
  });

  it('keeps a count and a weight on separate lines', () => {
    /**
     * THE RULE THIS WHOLE FEATURE IS BUILT AROUND. Pick 40 crates
     * on Monday and 180kg on Tuesday and you have not harvested
     * 220 of anything. A Nigerian tomato crate runs from roughly
     * 25kg to 50kg, so any conversion would be wrong by more than
     * the figure it replaced.
     */
    const y = summariseYield(
      report({
        totals: {
          headline: line('40 crates of tomato'),
          lines: [line('40 crates of tomato'), line('180 kg of tomato')],
          picking_days: 3,
          records: 6,
        },
      }),
      cycle(),
    );

    expect(y.picked).toBe('40 crates of tomato');
    expect(y.alsoPicked).toEqual(['180 kg of tomato']);
    // Nowhere does a single summed figure appear.
    expect(y.picked).not.toContain('220');
    expect(y.alsoPicked.join(' ')).not.toContain('220');
  });

  it('counts the picks, and the days only when there was more than one', () => {
    expect(summariseYield(report({ totals: { headline: line('x'), lines: [line('x')], picking_days: 4, records: 7 } }), cycle()).cadence)
      .toBe('7 picks over 4 days');
    // "1 pick over 1 days" is how a screen tells a grower nobody
    // read it before shipping.
    expect(summariseYield(report({ totals: { headline: line('x'), lines: [line('x')], picking_days: 1, records: 1 } }), cycle()).cadence)
      .toBe('1 pick');
  });
});

describe('the outlook is never blank', () => {
  it('shows the projection when there is one', () => {
    const y = summariseYield(
      report({ forecast: line('about 310 crates by the end of the cycle') }),
      cycle(),
    );

    expect(y.outlook).toBe('about 310 crates by the end of the cycle');
  });

  it('explains itself when there is not', () => {
    // A missing number with no reason reads as a broken screen.
    // "Close one more cycle" is a fact about their own farm that
    // they can act on.
    const y = summariseYield(
      report({ forecast: null, forecast_unavailable_because: 'not_enough_history' }),
      cycle(),
    );

    expect(y.outlook).toContain('Close one more');
    // It must name WHAT needs two cycles. On screen this line
    // sits under the comparison with the last cycle, so a bare
    // "needs two finished cycles" told the grower they had none
    // one line after showing them one.
    expect(y.outlook).toMatch(/^A projection needs/);
    expect(y.outlook.length).toBeGreaterThan(0);
  });

  it('still says something when the server gives a reason it does not know', () => {
    // A new reason string added on the server must not blank the
    // card on an app that has not shipped yet.
    const y = summariseYield(
      report({ forecast: null, forecast_unavailable_because: 'some_reason_invented_later' }),
      cycle(),
    );

    expect(y.outlook).toBe('No projection for this bay yet.');
  });

  it('says so when the harvest could not be loaded at all', () => {
    const y = summariseYield(null, cycle());

    expect(y.outlook).toContain('could not be loaded');
    expect(y.picked).toBeNull();
  });
});

describe('past the window', () => {
  it('flags a once-over crop that has given nothing', () => {
    // Lettuce sitting past its date with no picks logged is the
    // one thing on this card worth interrupting a grower for:
    // either the bay is holding produce that should be out of it,
    // or the picks were never recorded. Both need a person.
    const y = summariseYield(
      report({ totals: { headline: null, lines: [], picking_days: 0, records: 0 } }),
      cycle({ days_to_harvest: -5 }),
    );

    expect(y.overdue).toBe(true);
    expect(y.outlook).toContain('Past its window');
  });

  it('does not flag a bay that has actually been picked', () => {
    /**
     * THE BUG THIS CAUGHT. The flag first read "past the window
     * and not a continuous crop", which put a warning on every
     * lettuce bay that had already been harvested successfully.
     *
     * A dashboard that warns about work the grower has already
     * done is how they learn to ignore its colours, and then it
     * is worth nothing on the day something is genuinely wrong.
     */
    expect(summariseYield(report(), cycle({ days_to_harvest: -5 })).overdue).toBe(false);
    // A tomato thirty days past its nominal date and still giving
    // is the normal, healthy case for a continuous crop.
    expect(summariseYield(report(), cycle({ days_to_harvest: -30 })).overdue).toBe(false);
  });

  it('is not fooled by a cycle with no date at all', () => {
    const y = summariseYield(
      report({ totals: { headline: null, lines: [], picking_days: 0, records: 0 } }),
      cycle({ days_to_harvest: null }),
    );

    expect(y.overdue).toBe(false);
    expect(y.outlook).toBe('Nothing picked yet.');
  });
});

describe('this cycle against the last one of the same crop', () => {
  type Rep = Parameters<typeof comparePeers>[0];

  function rep(headline: { quantity: number; unit: string } | null, peers: Array<{ start_date: string | null; picked_by_this_day: number; unit: string }>): Rep {
    return { totals: { headline }, peers } as Rep;
  }

  it('compares against the same day, not the finished total', () => {
    /**
     * A cycle on day 40 has not finished. Comparing its running
     * total with a closed cycle's final figure says only that
     * unfinished things are smaller, which is not news. The
     * server records what each past cycle had picked BY THIS DAY
     * and that is the only mid-cycle comparison that means
     * anything.
     */
    const c = comparePeers(
      rep({ quantity: 120, unit: 'crates' }, [
        { start_date: '2026-06-01', picked_by_this_day: 90, unit: 'crates' },
      ]),
      'Tomato',
    );

    expect(c?.direction).toBe('ahead');
    expect(c?.sentence).toBe('Ahead of your last tomato cycle, which had 90 by this day.');
    // NO UNIT IN THE SENTENCE. The unit on the wire is the
    // normalised singular, so a phrase built here read "30 crate
    // ahead" the first time it was looked at in a browser. The
    // server owns quantity phrases and has none for a
    // difference, so this one is written not to need a unit.
    expect(c?.sentence).not.toMatch(/crate/);
  });

  it('says behind when it is behind', () => {
    const c = comparePeers(
      rep({ quantity: 60, unit: 'crates' }, [
        { start_date: '2026-06-01', picked_by_this_day: 90, unit: 'crates' },
      ]),
      'Tomato',
    );

    expect(c?.direction).toBe('behind');
    expect(c?.sentence).toBe('Behind your last tomato cycle, which had 90 by this day.');
    expect(c?.sentence).not.toMatch(/crate/);
  });

  it('refuses to compare a kilo with a crate', () => {
    /**
     * Last season in kilos and this season in crates is not a
     * comparison, it is two numbers. A Nigerian tomato crate runs
     * 25kg to 50kg, so any conversion would be wrong by more than
     * the difference it claims to measure. Saying nothing is the
     * only honest option.
     */
    const c = comparePeers(
      rep({ quantity: 120, unit: 'crates' }, [
        { start_date: '2026-06-01', picked_by_this_day: 900, unit: 'kg' },
      ]),
      'Tomato',
    );

    expect(c).toBeNull();
  });

  it('picks the most recent past cycle, not the best one', () => {
    // The season a grower remembers is the last one. An average
    // across every past cycle hides the year they changed variety.
    const c = comparePeers(
      rep({ quantity: 100, unit: 'crates' }, [
        { start_date: '2024-01-01', picked_by_this_day: 10, unit: 'crates' },
        { start_date: '2026-06-01', picked_by_this_day: 95, unit: 'crates' },
        { start_date: '2025-01-01', picked_by_this_day: 300, unit: 'crates' },
      ]),
      'Tomato',
    );

    expect(c?.peerPicked).toBe(95);
  });

  it('calls a small gap level rather than flapping', () => {
    /**
     * Picking is lumpy. A grower who picked on Tuesday rather
     * than Monday is not having a worse season, and a card that
     * swings between "ahead" and "behind" with the day of the
     * week teaches them to stop reading it.
     */
    const c = comparePeers(
      rep({ quantity: 92, unit: 'crates' }, [
        { start_date: '2026-06-01', picked_by_this_day: 90, unit: 'crates' },
      ]),
      'Tomato',
    );

    expect(c?.direction).toBe('level');
    expect(c?.sentence).toBe('Level with your last tomato cycle at this age.');
  });

  it('says nothing at all when there is no past cycle', () => {
    expect(comparePeers(rep({ quantity: 100, unit: 'crates' }, []), 'Tomato')).toBeNull();
  });

  it('says nothing when this cycle has picked nothing', () => {
    const c = comparePeers(
      rep(null, [{ start_date: '2026-06-01', picked_by_this_day: 90, unit: 'crates' }]),
      'Tomato',
    );

    expect(c).toBeNull();
  });
});
