import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The greenhouse overview is allowed to poll slowly BECAUSE saving a
 * record invalidates what it shows.
 *
 * Those two facts live in different files and neither mentions the
 * other, so changing one silently breaks the other: raise the
 * interval without the invalidation and a grower sees yesterday's
 * yield; drop the invalidation later and the dashboard goes stale for
 * five minutes with nothing to say why. This test is the link.
 *
 * It reads the source rather than running the hook because vitest
 * here is node-environment over src/**\/*.test.ts and will not mount
 * a React component. A static check that holds the pair together is
 * worth more than no check.
 */

const read = (p: string) => readFileSync(path.resolve(__dirname, p), 'utf8');

const SAVE = read('./use-daily-record.ts');
const OVERVIEW = read('../app/(app)/greenhouse/page.tsx');

describe('what keeps the greenhouse overview honest', () => {
  it('invalidates the harvest report when a record is saved', () => {
    // Without this the only thing refreshing the yield figure is a
    // clock, and the grower who just recorded a pick is the one
    // person certain to be looking at it.
    expect(SAVE).toMatch(/invalidateQueries\(\{ queryKey: \['harvest-report'\] \}\)/);
  });

  it('invalidates the crop cycles when a record is saved', () => {
    expect(SAVE).toMatch(/invalidateQueries\(\{ queryKey: \['crop-cycles'\] \}\)/);
  });

  it('does not poll the overview faster than every five minutes', () => {
    // 1 + 2N queries per render. At 60s a ten-bay greenhouse sent six
    // hundred requests an hour on a metered connection to redraw a
    // temperature that moves over hours.
    const m = OVERVIEW.match(/const POLL_MS = ([\d_]+);/);

    expect(m, 'greenhouse/page.tsx no longer declares POLL_MS').not.toBeNull();
    expect(Number(m![1].replace(/_/g, ''))).toBeGreaterThanOrEqual(300_000);
  });

  it('leaves the single-bay climate page on its own faster cadence', () => {
    // That screen is open because someone is watching ONE bay. This
    // test exists so the slowdown above is not later applied there by
    // someone tidying up.
    const climatePage = read('../components/app/pen-climate.tsx');
    const intervals = [...climatePage.matchAll(/refetchInterval:\s*([\d_]+)/g)]
      .map((x) => Number(x[1].replace(/_/g, '')));

    for (const ms of intervals) {
      expect(ms).toBeLessThan(300_000);
    }
  });
});
