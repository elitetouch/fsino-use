import { describe, expect, it } from 'vitest';

import { scopedCycleId } from './scoped-query-param';

/**
 * Keeping one vertical's cycle out of another vertical's screen.
 *
 * The expenses and sales screens are shared by all five
 * verticals. ?cycle= is the one place a cycle from another farm
 * can get into them, so this is the seam where a mix-up between
 * verticals would start.
 */

const FARM = [{ id: 'bay-1' }, { id: 'bay-2' }];

describe('a cycle id from the URL', () => {
  it('is used when it belongs to this farm', () => {
    expect(scopedCycleId('bay-2', FARM)).toBe('bay-2');
  });

  it('is dropped when it belongs to somewhere else', () => {
    /**
     * The grower switched farm with the link still in the
     * address bar, or opened it from history, or someone shared
     * it. The screen falls back to the whole farm, which is
     * what it showed before any of this existed.
     */
    expect(scopedCycleId('a-pond-on-another-farm', FARM)).toBe('');
  });

  it('is dropped when the cycle has been archived out of the list', () => {
    expect(scopedCycleId('bay-1', [{ id: 'bay-2' }])).toBe('');
  });

  it('survives the tick before the cycles have loaded', () => {
    /**
     * NOT YET LOADED IS NOT THE SAME AS NOT ALLOWED. The cycles
     * arrive after the first render. Treating that as "foreign"
     * would drop every good link on every navigation, which is
     * worse than the bug and much harder to spot, because it
     * only ever looks like the filter not being applied.
     */
    expect(scopedCycleId('bay-1', null)).toBe('bay-1');
    expect(scopedCycleId('bay-1', undefined)).toBe('bay-1');
  });

  it('treats a loaded-but-empty farm as having no cycles', () => {
    // An empty array is an answer: this farm has no cycles, so
    // no id from the URL can belong to it.
    expect(scopedCycleId('bay-1', [])).toBe('');
  });

  it('ignores an absent or empty parameter without consulting anything', () => {
    expect(scopedCycleId(null, FARM)).toBe('');
    expect(scopedCycleId(undefined, FARM)).toBe('');
    expect(scopedCycleId('', FARM)).toBe('');
    // And an empty param is still empty when nothing is loaded,
    // rather than leaking the empty string through as an id.
    expect(scopedCycleId('', null)).toBe('');
  });
});
