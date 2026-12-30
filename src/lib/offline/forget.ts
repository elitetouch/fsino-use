'use client';

import { readUser } from '../auth';
import { clearCachedResponses } from './db';
import { ownerIdOf } from './ownership';
import { claimUnownedEntries } from './queue';
import { stopSync } from './sync';

/**
 * Forget everything this device holds for the person signing out.
 *
 * WHAT WAS LEFT BEHIND BEFORE
 * ---------------------------
 * signOut() called clearToken(), which removes two localStorage keys.
 * Nothing touched IndexedDB, and stopSync() was exported with the
 * comment "Used for tests and on logout" while no logout path called
 * it. So after signing out, the handset still held:
 *
 *   - the persisted React Query cache, which the next boot restores
 *     before anything is fetched, so the previous user's farms,
 *     profile, pens and expenses are what paints first
 *   - the offline GET cache, keyed by URL alone, so a user-scoped
 *     response like /farms is served to whoever opens the app next
 *   - the outbox, still draining on a timer, stamping each queued
 *     request with whatever bearer is current
 *
 * That last one is the worst of the three. Where the two people share
 * a farm, which is the ordinary case for an owner and a hired hand on
 * one phone, the first user's queued mortality record is created as
 * the second user. The backend records who created it and then only
 * lets that person edit it, so the record is also uneditable by the
 * person who actually made it.
 *
 * WHAT IS DELIBERATELY NOT FORGOTTEN: THE OUTBOX.
 *
 * The obvious fix is to delete the database. It is one line and it
 * covers every store. It also destroys unsent records, and those are
 * the one thing on this handset that exists nowhere else: a day's
 * mortality and feed spoken into the app in a pen with no signal.
 * Trading a privacy leak for silent data loss is not a fix, and the
 * farmer would never learn which day went missing or why.
 *
 * So the outbox stays, and the cross-user problem is solved by
 * ownership instead: every entry carries who queued it, the drain
 * skips everyone else's, and the sync screen lists only your own.
 * Entries queued before owners existed are claimed for the departing
 * user HERE, because sign-out is the last moment their owner is
 * known for certain.
 *
 * ORDER MATTERS, TWICE. The engine is stopped first, so a drain
 * already on a timer cannot fire mid-wipe under a token that is
 * about to be cleared. The claim runs before the cache clear, so a
 * failure in the clear still leaves the entries correctly owned.
 *
 * NEVER THROWS. Sign-out must complete even where IndexedDB does
 * not: private-mode webviews reject openDB outright, and a farmer
 * who cannot sign out of a shared phone is worse off than one whose
 * cache survived. The caller clears the token either way, and the
 * ownership check at boot is the backstop.
 */
export async function forgetLocalData(): Promise<void> {
  try {
    stopSync();
  } catch {
    /* engine was never started */
  }

  const departing = ownerIdOf(readUser());
  if (departing !== null) {
    try {
      await claimUnownedEntries(departing);
    } catch {
      /* no IndexedDB: nothing was queued either */
    }
  }

  try {
    await clearCachedResponses();
  } catch {
    /* no IndexedDB, or another tab holds it */
  }
}
