import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Every farm-scoped read must carry the farm in its cache key.
 *
 * WHY A STATIC GUARD AND NOT JUST THE UNIT TESTS.
 *
 * This rule has now been broken three times, and each time it was
 * fixed one key at a time by whoever got burnt. query-keys.ts spells
 * it out at the top of the file, flocksKey was written to enforce it,
 * then salesKey was written to enforce it again, and five more reads
 * were still keyed without a farm afterwards:
 *
 *   ['expenses', { ... }]  ['my-preferences']  ['farm-settings']
 *   ['alerts', { ... }]    ['diagnoses']
 *
 * A documented rule and two example fixes did not stop the sixth. A
 * failing test does.
 *
 * WHAT COUNTS AS FARM-SCOPED. Every prefix below hits a route inside
 * the `farm.context` middleware group in the API's routes/api/v1.php,
 * which requires an X-Farm-ID header and scopes the rows to it. The
 * request therefore differs per farm while the URL does not, so the
 * key has to make up the difference.
 *
 * Deliberately NOT in this list, each checked against that route file:
 *   - billing/token reads, which are account-scoped: two farms in one
 *     account share a wallet on purpose
 *   - vocabulary, which sits outside the farm.context group
 *   - anything keyed by a flock, pen or cycle id, since those ids are
 *     globally unique and already imply their farm
 */

const FARM_SCOPED_PREFIXES = [
  'expenses',
  'my-preferences',
  'farm-settings',
  'alerts',
  'diagnoses',
  'flocks',
  'sales',
  'pens',
  'crop-cycles',
  'cold-rooms',
  'cold-batches',
] as const;

/** A key is acceptable if it names a farm, however it does so. */
const MENTIONS_A_FARM = /farmId|farm_id|farmID|currentFarmId|readCurrentFarmId|farm\.id/;

/**
 * ...or if it is scoped by an id that already implies one.
 *
 * ['flocks', 'pen', id, 'history'] needs no farm: a pen id is a
 * globally unique UUID, so two farms cannot collide on it. The farm
 * is only load-bearing for a key that would otherwise be the same
 * string on every farm.
 */
const SCOPED_BY_A_UNIQUE_ID = /\b(id|penId|flockId|cycleId|batchId|roomId)\b/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '__tests__' || name === 'record-core') continue;
      sourceFiles(full, out);
    } else if (/\.tsx?$/.test(name) && !name.includes('.test.')) {
      out.push(full);
    }
  }
  return out;
}

describe('a farm-scoped read carries its farm', () => {
  const files = sourceFiles('src');

  it('finds the source to check', () => {
    // Without this, a broken walk makes every assertion below pass by
    // checking nothing at all.
    expect(files.length).toBeGreaterThan(100);
  });

  it('no farm-scoped query key omits the farm', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      text.split('\n').forEach((line, i) => {
        const m = /queryKey:\s*\[\s*'([^']+)'/.exec(line);
        if (!m) return;
        if (!(FARM_SCOPED_PREFIXES as readonly string[]).includes(m[1])) return;
        // An invalidate/cancel by bare prefix is correct and is how
        // every farm's entry gets matched at once. Only reads need a
        // farm, and a read's key line does not close the call.
        if (line.includes('});') || line.includes('})')) return;
        if (MENTIONS_A_FARM.test(line)) return;
        if (SCOPED_BY_A_UNIQUE_ID.test(line)) return;
        offenders.push(`${file}:${i + 1}  ${line.trim()}`);
      });
    }

    expect(
      offenders,
      'These reads are scoped by farm on the server but not in the cache, so '
        + 'switching farms serves the previous farm\'s rows. Use farmScopedKey '
        + '(or flocksKey / salesKey) from src/lib/query-keys.ts.\n'
        + offenders.join('\n'),
    ).toEqual([]);
  });
});
