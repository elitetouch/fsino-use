/**
 * Who does the data on this phone belong to?
 *
 * WHY THIS EXISTS
 * ---------------
 * query-persist.ts opens by saying "A farmer's phone is shared, lost
 * and sold", and that is the reality this file is written for. Phones
 * here are handed between an owner and a hired hand, sold on, and
 * lent out.
 *
 * Signing out used to clear two localStorage keys and nothing else.
 * The IndexedDB stores (the persisted React Query cache, the GET
 * response cache, and the outbox) survived it, so the next person to
 * sign in on the same handset had the previous person's farm painted
 * for them out of the cache, and the previous person's unsent records
 * drained under the new person's token.
 *
 * The first line of defence is to wipe on sign-out, which forget.ts
 * now does. This file is the second: a stamp of who the store belongs
 * to, checked at boot. It catches the cases the wipe cannot, which
 * are not exotic:
 *
 *   - the app was killed mid sign-out
 *   - the wipe threw, which IndexedDB does in private-mode webviews
 *   - the token was replaced without going through sign-out at all
 *
 * A LOCAL-ONLY IDENTITY. The stamp is compared only against the user
 * already signed in on this device, to decide whether to throw local
 * data away. It is not a credential, it grants nothing, and the
 * server still scopes every response by the bearer and X-Farm-ID.
 */

import { readUser } from '../auth';
import { clearCachedResponses, getMeta, setMeta } from './db';

export type OwnershipDecision = 'keep' | 'adopt' | 'wipe';

/**
 * Decide what to do with the local store, given the stamp it carries
 * and who is signed in now.
 *
 * ON AN UNSTAMPED STORE WE ADOPT RATHER THAN WIPE, AND THAT IS THE
 * ONE DECISION HERE WORTH ARGUING WITH.
 *
 * Wiping is the cautious-looking choice: an unstamped store could
 * belong to anyone, because it was written before stamping existed.
 * But every phone already in the field has an unstamped store, so
 * wiping on sight would run exactly once per user, on the first boot
 * after this ships, and it would take the outbox with it.
 *
 * That outbox holds records a farmer spoke into the app with no
 * signal, standing in a pen. They have not reached the server. There
 * is no copy. Destroying them to close a window that sign-out now
 * closes anyway would do more harm on the day it shipped than the bug
 * has done in its lifetime, and the farmer would never learn which
 * day's records went missing or why.
 *
 * So an unstamped store is adopted by whoever is signed in, and every
 * store written from then on carries a stamp. The gap closes as
 * phones update instead of all at once, and nobody loses a record.
 */
export function decideStoreOwnership(
  storedOwner: string | null | undefined,
  currentUser: string | null | undefined,
): OwnershipDecision {
  // Signed out. There is nothing to restore into and nothing to
  // compare against, so leave the store alone: sign-out already
  // wiped it, and if it did not, the next sign-in decides.
  if (currentUser === null || currentUser === undefined || currentUser === '') {
    return 'keep';
  }

  // Written before stamping existed. See the long note above.
  if (storedOwner === null || storedOwner === undefined || storedOwner === '') {
    return 'adopt';
  }

  return storedOwner === currentUser ? 'keep' : 'wipe';
}

/**
 * The meta key the stamp lives under.
 *
 * In the same `meta` store the persisted query cache uses, so a wipe
 * of the database takes the stamp with it. That is deliberate: a
 * stamp that outlived the data it describes would adopt the next
 * user's empty store under the previous user's name.
 */
export const OWNER_META_KEY = 'storeOwner';

/**
 * Normalise a user id for comparison.
 *
 * The API returns `id` as either a string or a number depending on
 * the endpoint (see AppUser in lib/auth.ts), and `1 !== '1'` would
 * wipe a store on every boot while looking like a cache bug.
 */
export function ownerIdOf(user: { id: string | number } | null | undefined): string | null {
  if (!user) return null;
  const id = String(user.id).trim();
  return id === '' ? null : id;
}

/**
 * Apply the ownership decision to the store on this device.
 *
 * Runs at boot, BEFORE the persisted query cache is restored, so a
 * mismatched store is cleared rather than painted. Returns what it
 * decided, for the test and for anyone debugging a phone.
 */
export async function ensureStoreBelongsToCurrentUser(): Promise<OwnershipDecision> {
  const current = ownerIdOf(readUser());
  const stored = (await getMeta<string>(OWNER_META_KEY)) ?? null;
  const decision = decideStoreOwnership(stored, current);

  if (decision === 'wipe') {
    // Cached reads only. The other user's unsent records are left
    // alone and stay invisible to this one: see clearCachedResponses.
    await clearCachedResponses();
  }

  // 'adopt' and 'wipe' both end with the store belonging to whoever
  // is signed in now, so both re-stamp. 'keep' is either the same
  // user again or nobody signed in, and neither needs a write.
  //
  // The stamp goes in AFTER the clear above, not before: a wipe
  // empties the meta store, which is where the stamp lives.
  if (current !== null && decision !== 'keep') {
    await setMeta(OWNER_META_KEY, current);
  }

  return decision;
}
