import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * No poultry word in anything the grower can read in the
 * address bar.
 *
 * THE SCREENS WERE ALREADY CAREFUL AND THE URLS WERE NOT. The
 * app says "batch" to a fish farmer and "bay" to a grower, and
 * there is a whole module of per-vertical nouns to make that
 * happen. Then a link said ?flock= and put the word back, in
 * the one place no component controls and every user can see.
 *
 * The underlying table is `flocks` and the API field is
 * `flock_id`, shared by all five verticals. Those are a backend
 * contract and are not what this guards. This guards the part
 * we choose: the query strings we write into hrefs.
 */

const APP = join(process.cwd(), 'src', 'app');

function filesUnder(dir: string): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);

    if (statSync(full).isDirectory()) {
      out.push(...filesUnder(full));
      continue;
    }

    if (full.endsWith('.tsx') || full.endsWith('.ts')) out.push(full);
  }

  return out;
}

/** Poultry nouns, as a query-string key: `?bird=`, `&flock=`. */
const POULTRY_PARAM = /[?&](flock|bird|birds|chicken|chickens|hen|hens)=/;

describe('query strings in links', () => {
  const files = filesUnder(APP);

  it('finds files to check, so a broken walk cannot pass silently', () => {
    // A test that scans nothing passes forever. This is the
    // cheapest way to notice the directory moved.
    expect(files.length).toBeGreaterThan(20);
  });

  for (const file of files) {
    const body = readFileSync(file, 'utf8');
    if (!POULTRY_PARAM.test(body)) continue;

    const offenders = body
      .split('\n')
      .map((line, i) => [i + 1, line] as const)
      .filter(([, line]) => POULTRY_PARAM.test(line));

    it(`uses no poultry noun in a URL: ${file.replace(process.cwd(), '')}`, () => {
      expect(
        offenders.map(([n, line]) => `${n}: ${line.trim()}`),
        'A greenhouse has no flock and neither does a pond. Name the parameter "cycle".',
      ).toEqual([]);
    });
  }
});
