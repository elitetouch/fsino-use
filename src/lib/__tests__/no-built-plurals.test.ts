import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * A plural is never built out of a word the code does not know.
 *
 * This app has shipped "fishs" once and "boxs" once, both the same
 * way: a noun arrives in a variable and a caller sticks an "s" on
 * the end of it. The entry picker was doing it a third time, with
 * callers passing "feed entry", "water entry" and
 * `${stock}-count entry`, so three record screens printed "entrys".
 *
 * WHAT THIS ALLOWS AND WHY. Pluralising a noun WRITTEN OUT in the
 * source is fine:
 *
 *     {n} message{n === 1 ? '' : 's'}
 *
 * The author can see "messages" on the same line and judge it. The
 * repo has a dozen of these and they are all correct.
 *
 * What it forbids is pluralising a noun the line cannot see:
 *
 *     {eventLabel}{n === 1 ? '' : 's'}
 *     `${unitWord}s`
 *
 * Nobody reading that line can tell whether the result is a word.
 * Declare both forms at the point the noun is declared, the way
 * VERTICALS and STOCK_UNITS now do.
 *
 * THERE IS NO OTHER WAY TO CATCH THIS. vitest here runs
 * `environment: 'node'` over `src/**\/*.test.ts`, so a `.tsx` file
 * is never collected and no component test exists to fail. The
 * "entrys" bug lived in a `.tsx` and a full suite stayed green over
 * it for as long as it was there.
 */

const EXCLUDED_DIRS = new Set(['node_modules', '.next', '__tests__', 'coverage']);

/** `${something}s` and `${something}` + a built suffix. */
const PLURAL_OFF_A_VARIABLE = [
  // `${noun}s` inside a template literal
  /\$\{[A-Za-z_][\w.?[\]]*\}s\b/,
  // {noun}{n === 1 ? '' : 's'} in JSX, and its template-literal twin
  /\}\s*\{[^}]*\?\s*''\s*:\s*'s'\s*\}/,
  /\}\$\{[^}]*\?\s*''\s*:\s*'s'\s*\}/,
];

/**
 * A line that only TALKS about the bug, in a comment or a test
 * fixture, is not the bug.
 */
function isProse(line: string): boolean {
  const t = line.trim();
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (EXCLUDED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe('no plural is built out of a noun the code cannot see', () => {
  const files = walk('src');

  it('is actually reading the source', () => {
    // A broken walk returning nothing would make every assertion
    // below pass in silence. That is how a guard becomes decoration.
    expect(files.length).toBeGreaterThan(100);
  });

  it('builds no plural off an interpolated noun', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (isProse(line)) return;
        if (PLURAL_OFF_A_VARIABLE.some((re) => re.test(line))) {
          offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        }
      });
    }

    expect(
      offenders,
      'A plural built off a variable. The noun could be "box", "fish" or '
        + '"entry", and nobody reading this line can tell. Declare the plural '
        + 'where the noun is declared, as VERTICALS and STOCK_UNITS do:\n'
        + offenders.join('\n'),
    ).toEqual([]);
  });
});
