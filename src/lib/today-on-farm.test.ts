import { describe, expect, it } from 'vitest';

import { daysAgoOnFarm, todayOnFarm } from './format';

/**
 * A record is filed under the farm's day, not UTC's.
 *
 * Ten places computed today as `new Date().toISOString().slice(0, 10)`.
 * toISOString converts to UTC first, and Lagos is UTC+1, so between
 * midnight and 01:00 local every one of them returned YESTERDAY.
 *
 * A farmer who opens the app at half past midnight to log the night's
 * mortality gets a form pre-filled with the previous day, saves it
 * without touching a field they had no reason to touch, and the
 * record lands on the wrong day. Nothing on screen says so.
 *
 * These tests pass an explicit `now`, so they do not depend on the
 * clock or the timezone of the machine running them, which is the
 * same reason FARM_TIME_ZONE exists at all.
 */

describe('today, on the farm', () => {
  it('returns the farm day at half past midnight, not yesterday', () => {
    // THE BUG, exactly. 00:30 on 14 March in Lagos is 23:30 on the
    // 13th in UTC, and toISOString().slice(0, 10) returned "03-13".
    const halfPastMidnightInLagos = new Date('2026-03-13T23:30:00Z');

    expect(todayOnFarm(halfPastMidnightInLagos)).toBe('2026-03-14');
    // What the old code gave, kept here so the difference is on the
    // record rather than asserted in a comment.
    expect(halfPastMidnightInLagos.toISOString().slice(0, 10)).toBe('2026-03-13');
  });

  it('agrees with UTC during the rest of the day', () => {
    // A 06:00 WAT pen check is 05:00 UTC and always read correctly,
    // which is why this went unnoticed for so long.
    const sixAmInLagos = new Date('2026-03-14T05:00:00Z');

    expect(todayOnFarm(sixAmInLagos)).toBe('2026-03-14');
    expect(sixAmInLagos.toISOString().slice(0, 10)).toBe('2026-03-14');
  });

  it('holds the farm day for someone reading from another country', () => {
    // An agronomist checking a Kano farm from London at 23:30 GMT is
    // in the farm's next day. getTimezoneOffset would have given them
    // London's date; the farm's records belong to the farm's day.
    const lateEveningInLondon = new Date('2026-06-30T23:30:00Z');

    expect(todayOnFarm(lateEveningInLondon)).toBe('2026-07-01');
  });

  it('formats as a date input wants it', () => {
    expect(todayOnFarm(new Date('2026-01-05T12:00:00Z'))).toBe('2026-01-05');
    expect(todayOnFarm()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('pads a single-digit month and day', () => {
    // 'en-CA' with 2-digit parts. A bare toLocaleDateString would
    // give "2026-1-5", which a date input silently refuses.
    expect(todayOnFarm(new Date('2026-02-03T12:00:00Z'))).toBe('2026-02-03');
  });
});

describe('a window of days back from the farm day', () => {
  it('counts back from the farm day, not the UTC one', () => {
    // The cold chain report's `from`. Computed off Date.now() in UTC,
    // it asked the server for a window starting a day early at
    // exactly the hours a night shift is working.
    expect(daysAgoOnFarm(7, new Date('2026-03-13T23:30:00Z'))).toBe('2026-03-07');
  });

  it('is today for a window of zero', () => {
    expect(daysAgoOnFarm(0, new Date('2026-03-13T23:30:00Z'))).toBe('2026-03-14');
  });

  it('crosses a month boundary', () => {
    expect(daysAgoOnFarm(5, new Date('2026-03-02T12:00:00Z'))).toBe('2026-02-25');
  });
});
