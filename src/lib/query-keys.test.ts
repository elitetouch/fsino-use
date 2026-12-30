import { describe, expect, it } from 'vitest';

import { fingerprintMutation } from './offline/idempotency';
import { farmScopedKey, flocksKey, salesKey } from './query-keys';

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

/**
 * ONE RULE, THREE PLACES IT HAS TO HOLD.
 *
 * "If two requests can return different data, they must not share a
 * key. A header is still part of the request."
 *
 * Most endpoints here carry no farm in the path: an interceptor
 * attaches X-Farm-ID and the API scopes the rows to it. So the farm is
 * frequently the ONLY thing telling two requests apart, in the read
 * cache and in the write queue alike.
 */

describe('a farm-scoped key separates the farms', () => {
  it('two farms do not share an entry', () => {
    expect(farmScopedKey('expenses', 'farm-a')).not.toEqual(
      farmScopedKey('expenses', 'farm-b'),
    );
  });

  it('the same farm and the same options do share one', () => {
    expect(farmScopedKey('alerts', 'farm-a', { status: 'active' })).toEqual(
      farmScopedKey('alerts', 'farm-a', { status: 'active' }),
    );
  });

  it('different options on one farm do not', () => {
    expect(farmScopedKey('expenses', 'farm-a', { category: 'feed' })).not.toEqual(
      farmScopedKey('expenses', 'farm-a', { category: 'drugs' }),
    );
  });

  it('keeps the prefix first, so invalidateQueries still matches', () => {
    // Existing calls invalidate by bare prefix and rely on React
    // Query's prefix matching to hit every farm's entry.
    expect(farmScopedKey('expenses', 'farm-a')[0]).toBe('expenses');
    expect(flocksKey('farm-a')[0]).toBe('flocks');
    expect(salesKey('farm-a')[0]).toBe('sales');
  });

  it('no farm is its own bucket, not a shared one', () => {
    // Before a farm is chosen, reads must not land in the bucket a
    // real farm will later use.
    expect(farmScopedKey('expenses', null)).not.toEqual(farmScopedKey('expenses', 'farm-a'));
    expect(farmScopedKey('expenses', undefined)).toEqual(farmScopedKey('expenses', null));
  });
});

describe('the outbox fingerprint separates the farms too', () => {
  /**
   * The read cache and the write queue had the same hole. A farmer
   * with two farms, working offline, recorded the same real cost on
   * each: "spent 15k on diesel", same date, same category. The second
   * was deduped into the first, one ledger got it, the other never
   * did, and both screens said it was saved.
   */

  const body = { amount: 15000, category: 'fuel', spent_on: '2026-12-30' };

  it('the same cost on two farms is two entries', () => {
    expect(fingerprintMutation('POST', '/expenses', body, 'farm-a')).not.toBe(
      fingerprintMutation('POST', '/expenses', body, 'farm-b'),
    );
  });

  it('a genuine double-tap on one farm is still one entry', () => {
    // The thing the fingerprint exists for must keep working.
    expect(fingerprintMutation('POST', '/expenses', body, 'farm-a')).toBe(
      fingerprintMutation('POST', '/expenses', body, 'farm-a'),
    );
  });

  it('key order in the body does not matter', () => {
    expect(fingerprintMutation('POST', '/expenses', { a: 1, b: 2 }, 'f')).toBe(
      fingerprintMutation('POST', '/expenses', { b: 2, a: 1 }, 'f'),
    );
  });

  it('a farm-less endpoint is unaffected', () => {
    expect(fingerprintMutation('POST', '/profile', body)).toBe(
      fingerprintMutation('POST', '/profile', body),
    );
  });
});
