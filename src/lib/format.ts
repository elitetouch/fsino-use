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
