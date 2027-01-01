import { describe, expect, it } from 'vitest';

import { decideStoreOwnership, ownerIdOf } from './ownership';
import { isOwnedByCurrentUser } from './queue';

/**
 * A phone here is shared between an owner and a hired hand, sold on,
 * and lent out. These are the rules that decide whose data is on it.
 */

describe('whose data is on this phone', () => {
  it('a different user wipes the cached reads', () => {
    expect(decideStoreOwnership('user-a', 'user-b')).toBe('wipe');
  });

  it('the same user keeps them', () => {
    expect(decideStoreOwnership('user-a', 'user-a')).toBe('keep');
  });

  it('a store written before stamping is adopted, not wiped', () => {
    // THE DECISION MOST LIKELY TO BE "CORRECTED" LATER.
    //
    // Wiping looks safer. But every phone already in the field has an
    // unstamped store, so wiping on sight runs once per user on the
    // first boot after this ships and takes their unsent records with
    // it. Those records exist nowhere else.
    //
    // farm-context.ts made the same call for the same reason when the
    // farm choice became per-user: "Adopt a selection made before this
    // was scoped per user, so nobody is bounced by the upgrade itself."
    expect(decideStoreOwnership(null, 'user-a')).toBe('adopt');
    expect(decideStoreOwnership(undefined, 'user-a')).toBe('adopt');
    expect(decideStoreOwnership('', 'user-a')).toBe('adopt');
  });

  it('signed out, it leaves the store alone', () => {
    // Nothing to restore into and nothing to compare against. Sign-out
    // already cleared it; if it did not, the next sign-in decides.
    expect(decideStoreOwnership('user-a', null)).toBe('keep');
    expect(decideStoreOwnership('user-a', '')).toBe('keep');
    expect(decideStoreOwnership(null, null)).toBe('keep');
  });

  it('a numeric id and its string form are the same person', () => {
    // The API returns `id` as a string or a number depending on the
    // endpoint. Compared raw, 1 !== '1' would wipe the store on every
    // single boot while presenting as a cache bug.
    expect(ownerIdOf({ id: 1 })).toBe('1');
    expect(ownerIdOf({ id: '1' })).toBe('1');
    expect(decideStoreOwnership(ownerIdOf({ id: 1 }), ownerIdOf({ id: '1' }))).toBe('keep');
  });

  it('nobody signed in has no id', () => {
    expect(ownerIdOf(null)).toBeNull();
    expect(ownerIdOf(undefined)).toBeNull();
  });
});

describe('whose unsent records these are', () => {
  /**
   * The outbox deliberately SURVIVES sign-out, because the records in
   * it exist nowhere else. Ownership is what keeps that safe.
   */

  it("another user's queued record is neither sent nor shown", () => {
    expect(isOwnedByCurrentUser({ owner: 'user-a' }, 'user-b')).toBe(false);
  });

  it('your own is', () => {
    expect(isOwnedByCurrentUser({ owner: 'user-a' }, 'user-a')).toBe(true);
  });

  it('an unowned record is treated as yours', () => {
    // Queued before stamping existed. Refusing to drain these would
    // strand a farmer's records with no way for them to tell why, and
    // sign-out claims them for the departing user, so the unstamped
    // population only ever shrinks.
    expect(isOwnedByCurrentUser({ owner: undefined }, 'user-a')).toBe(true);
    expect(isOwnedByCurrentUser({ owner: '' }, 'user-a')).toBe(true);
  });

  it('signed out, an owned record is not drained', () => {
    // There is no bearer to send it under that would be correct.
    expect(isOwnedByCurrentUser({ owner: 'user-a' }, null)).toBe(false);
  });
});
