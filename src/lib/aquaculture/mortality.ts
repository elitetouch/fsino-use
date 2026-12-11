/**
 * Reading a count of fish that died.
 *
 * Pure, and in lib rather than beside the component, for the same
 * reason readFeed and readSample are: this is the part worth
 * testing, and a test that has to mount a form to check that 2.5
 * fish is refused is a test nobody writes.
 */

export type DeathsRead =
  | { ok: true; count: number; remaining: number | null; reason: null }
  | { ok: false; count: null; remaining: null; reason: string | null };

/**
 * Read the typed count against what is believed to be in the pond.
 *
 * The ceiling is checked here as well as on the server, which
 * refuses to reduce a batch below zero. Duplicated deliberately:
 * the server's refusal is correct but arrives after the tap, and a
 * farmer who mistyped 1200 for 120 should see it before being told
 * their pond is empty.
 */
export function readDeaths(raw: string, believedInPond: number | null): DeathsRead {
  const bad = (reason: string | null): DeathsRead => ({
    ok: false,
    count: null,
    remaining: null,
    reason,
  });

  const trimmed = raw.trim();

  // Not an error. The farmer has not typed yet, and shouting at a
  // blank field trains people to ignore the warning colour.
  if (trimmed === '') return bad(null);

  const n = Number(trimmed);
  if (!Number.isFinite(n)) return bad('Enter a number.');
  if (!Number.isInteger(n)) return bad('Enter a whole number of fish.');
  if (n <= 0) return bad('Enter at least one fish.');

  if (believedInPond !== null && n > believedInPond) {
    return bad(
      `That is more than the ${believedInPond.toLocaleString()} believed to be in the pond.`,
    );
  }

  return {
    ok: true,
    count: n,
    // Null when the pond total is unknown: without a base there is
    // nothing to subtract from, and inventing one would be worse
    // than saying less.
    remaining: believedInPond === null ? null : believedInPond - n,
    reason: null,
  };
}
