import { describe, expect, it } from 'vitest';

import { flocksKey, salesKey } from './query-keys';

/**
 * The rule these keys exist to enforce: if two requests can return
 * different data, they must not share a cache key.
 *
 * The sales page broke it. Its key was a plain ['sales'], so one
 * farm's sales and another's shared an entry, and switching farms
 * showed the previous farm's sales until a refetch landed. A farmer
 * who keeps a poultry farm and a fish farm saw the wrong farm's
 * money.
 *
 * The request carries no farm of its own, which is what made it easy
 * to miss: an interceptor attaches X-Farm-ID from whichever farm is
 * current, so the server was always right and only the cache was
 * wrong. A header is still part of the request.
 */
describe('salesKey', () => {
  it('gives two farms two different keys', () => {
    // THE BUG. Both of these were ['sales'].
    expect(salesKey('farm-poultry')).not.toEqual(salesKey('farm-fish'));
  });

  it('stays stable for the same farm and the same request', () => {
    // An unstable key refetches forever.
    expect(salesKey('farm-a', { perPage: 200 })).toEqual(salesKey('farm-a', { perPage: 200 }));
  });

  it('separates requests that return different rows', () => {
    const all = salesKey('farm-a', { perPage: 200 });

    expect(all).not.toEqual(salesKey('farm-a', { perPage: 20 }));
    expect(all).not.toEqual(salesKey('farm-a', { perPage: 200, needsPricing: true }));
    expect(all).not.toEqual(salesKey('farm-a', { perPage: 200, flockId: 'cycle-1' }));
  });

  it('keeps the sales prefix, so existing invalidations still match', () => {
    // The page invalidates with queryKey: ['sales'] in three places.
    // React Query matches by prefix, so those must keep matching every
    // farm's entry.
    expect(salesKey('farm-a')[0]).toBe('sales');
    expect(flocksKey('farm-a')[0]).toBe('flocks');
  });

  it('treats a missing farm as its own key, not as a wildcard', () => {
    // On first paint the farm is not resolved yet. That state must not
    // collide with a real farm, or the first farm opened inherits the
    // rows fetched before one was chosen.
    expect(salesKey(null)).toEqual(salesKey(undefined));
    expect(salesKey(null)).not.toEqual(salesKey('farm-a'));
  });
});
