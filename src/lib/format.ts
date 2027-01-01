/**
 * Shared formatters — pure functions, no React, safe to import from
 * server or client code.
 */

const DATE_LOCALE = 'en-GB';

/**
 * Render every date in the FARM's timezone, never the viewer's.
 *
 * A cycle started on 23 October showed as "22 Oct 2026". Not a
 * formatting quirk: the wrong day, on the record a farmer plans the
 * whole cycle around.
 *
 * The cause is that a calendar date is shipped as an instant.
 * start_date is a DATE column cast to a Carbon at midnight in the
 * server's timezone, Africa/Lagos, and Laravel serialises that to
 * UTC. So 23 October leaves the API as "2026-10-22T23:00:00.000000Z"
 * — the same moment, written from a different place. Handing that to
 * toLocaleDateString with no timeZone renders it wherever the
 * browser happens to be, and any viewer at UTC or further west lands
 * on the day before. It was reported from a machine on Africa/Accra,
 * one hour behind Lagos, which is all it takes.
 *
 * It survived this long because Nigerian users are on WAT, where the
 * conversion happens to come out right, so the app looked correct to
 * nearly everyone who used it.
 *
 * Pinning the zone fixes every call site at once and makes the
 * output identical everywhere, which also means these formatters can
 * be tested without the result depending on the machine running the
 * tests. Farm records belong to the farm's day: someone checking
 * their pens from Accra, London or a plane wants the day the farm
 * recorded, not the day their phone thinks it is.
 *
 * Must stay in step with 'timezone' in the backend's config/app.php.
 */
export const FARM_TIME_ZONE = 'Africa/Lagos';

/**
 * Today, on the farm, as YYYY-MM-DD for a date input.
 *
 * THE BUG THIS REPLACES, in ten places:
 *
 *     new Date().toISOString().slice(0, 10)
 *
 * toISOString converts to UTC first. Lagos is UTC+1, so between
 * midnight and 01:00 local that returns YESTERDAY. A farmer who
 * opens the app at half past midnight to log the night's mortality
 * gets a form pre-filled with the previous day, saves it without
 * looking at a field they did not have to touch, and the record
 * lands on the wrong day. Nothing on screen says so, and the cycle's
 * figures are quietly wrong from then on.
 *
 * It is worse than a one-hour window on a farm. A pen check at
 * 06:00 WAT is 05:00 UTC and reads correctly; the 00:00 to 01:00
 * window is exactly when a farmer dealing with a night problem
 * reaches for their phone.
 *
 * NOT the device offset either. An agronomist checking a Kano farm
 * from London would get London's date. FARM_TIME_ZONE is already how
 * every date on screen is formatted, and its own note says why:
 * "Farm records belong to the farm's day". The date a record is
 * FILED under must agree with the date it is DISPLAYED under, or the
 * farmer sees a record they saved today sitting under yesterday.
 *
 * 'en-CA' because it formats as YYYY-MM-DD, which is what a date
 * input wants, rather than reassembling parts by hand.
 */
export function todayOnFarm(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: FARM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * A date on the farm, n days back from today. Used for report
 * windows, which were computed off Date.now() in UTC for the same
 * reason and with the same off-by-one.
 */
export function daysAgoOnFarm(days: number, now: Date = new Date()): string {
  return todayOnFarm(new Date(now.getTime() - days * 86_400_000));
}

/**
 * Format an ISO-ish date string as a short human date.
 *   "2026-06-02T23:00:00.000000Z" → "3 Jun 2026"
 *
 * That instant is midnight on the 3rd in Lagos, which is the day the
 * farm recorded. This docstring used to claim "2 Jun", which is what
 * the bug produced, and stating it as the expected result is part of
 * why it went unquestioned.
 *
 * Returns "—" for falsy input so call-sites can drop in the result
 * without null-checking every value.
 */
export function fmtDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(DATE_LOCALE, {
    timeZone: FARM_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Same but with the weekday — used on cards like "Started Monday, 2 Jun 2026".
 */
export function fmtLongDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(DATE_LOCALE, {
    timeZone: FARM_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Format with date + time, e.g. "2 Jun 2026, 14:30".
 *
 * Farm time, like the others. A record written at 14:30 on the farm
 * reads 14:30 to everyone looking at it, rather than shifting with
 * whoever opened the page. Two people discussing the same record
 * should be able to say a time out loud and mean the same thing.
 */
export function fmtDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(DATE_LOCALE, {
    timeZone: FARM_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
