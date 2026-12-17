import { describe, expect, it } from 'vitest';

import { fmtDate, fmtDateTime, fmtLongDate } from './format';

/**
 * Dates belong to the farm's day, not the reader's.
 *
 * A cycle started on 23 October displayed as "22 Oct 2026". The
 * wrong day, on the record a farmer plans the whole cycle around.
 *
 * A calendar date was being shipped as an instant. start_date is a
 * DATE column, cast to a Carbon at midnight in the server's
 * timezone (Africa/Lagos), which Laravel then serialises to UTC. So
 * 23 October leaves the API as "2026-10-22T23:00:00.000000Z": the
 * same moment, written from somewhere else. Formatting that with no
 * timeZone renders it wherever the browser happens to be, and any
 * viewer at UTC or further west lands on the previous day. It was
 * reported from a machine on Africa/Accra, one hour behind Lagos,
 * which is all it takes.
 *
 * It survived because Nigerian users are on WAT, where the
 * conversion happens to come out right.
 *
 * These assertions are absolute rather than relative to the test
 * machine. Before the fix they passed in Lagos and failed in London,
 * which is the property that let the bug through in the first place.
 */

/** 23 Oct 2026 in Lagos, as the API actually sends it. */
const CYCLE_START = '2026-10-22T23:00:00.000000Z';

describe('dates render in farm time, whatever the reader is on', () => {
  it('shows the reported cycle as starting on the 23rd', () => {
    expect(fmtDate(CYCLE_START)).toBe('23 Oct 2026');
  });

  it('keeps the long form on the same day', () => {
    // "Started Friday, 23 October 2026". A weekday that disagrees
    // with the date is the version a farmer notices and distrusts.
    expect(fmtLongDate(CYCLE_START)).toBe('Friday, 23 October 2026');
  });

  it('puts the clock on farm time too', () => {
    // Midnight in Lagos, not 23:00 the day before.
    expect(fmtDateTime(CYCLE_START)).toBe('23 Oct 2026, 00:00');
  });

  it('does not shift a date that was already unambiguous', () => {
    // Midday has an hour of slack either side of the Lagos offset,
    // so this one was never wrong. It must stay right.
    expect(fmtDate('2026-06-15T12:00:00.000000Z')).toBe('15 Jun 2026');
  });

  it('handles the midnight boundary in the other direction', () => {
    // 23:30 UTC on 31 Dec is already 00:30 on 1 Jan in Lagos. A
    // year-end record filed under the wrong year is the worst
    // version of this bug for anyone totalling a season.
    expect(fmtDate('2026-12-31T23:30:00.000000Z')).toBe('1 Jan 2027');
  });

  it('accepts a plain calendar date without shifting it', () => {
    // If the API is ever fixed to send Y-m-d, which is what a DATE
    // column should send, the formatter must not quietly move it.
    expect(fmtDate('2026-10-23')).toBe('23 Oct 2026');
  });

  it('still returns a dash for nothing and echoes nonsense', () => {
    expect(fmtDate(null)).toBe('—');
    expect(fmtDate('')).toBe('—');
    expect(fmtDate('not a date')).toBe('not a date');
  });
});
