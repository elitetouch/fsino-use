'use client';

import type { QueryClient } from '@tanstack/react-query';
import { endpoints } from '@/lib/api';
import { farmScopedKey, flocksKey } from '@/lib/query-keys';
import { readCurrentFarmId } from '@/lib/farm-context';
import { readToken } from '@/lib/auth';
import { isOnline } from './network';
import { prewarmCyclePages } from './prewarm';

/**
 * Fetch the data a farmer will need offline, before they are offline.
 *
 * WHY THIS EXISTS. Persisting the query cache made every screen
 * offline-capable in principle, but only for screens the farmer had
 * already opened with signal — the cache cannot hold an answer nobody
 * ever asked for. In practice that meant walking out to the pens and
 * being told "Couldn't load this cycle", because the record screen's
 * guidance had never been fetched on that device.
 *
 * "Open every screen once while you have signal" is not a thing to ask
 * of someone whose job is poultry. So the app asks on their behalf,
 * once per session, while the signal is still there.
 *
 * WHAT IT DELIBERATELY DOES NOT WARM. Anything billing — prices,
 * balances, purchases. Those are money, they are never persisted, and
 * fetching them early would only produce a figure that is wrong by the
 * time it matters.
 */

/**
 * Cycles to warm, most recent first.
 *
 * A farm with forty archived cycles should not spend forty requests on
 * app start. The ones a farmer records against are the active ones,
 * and there are rarely more than a handful.
 */
const MAX_CYCLES = 8;

/** Warmed already in this page session. */
let warmed = false;

/** Test seam — the module is a singleton in the app. */
export function resetWarmedForTests(): void {
  warmed = false;
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * @param client The app's QueryClient. Prefetches land in the same
 *               cache the screens read from, and are persisted by the
 *               same subscription, so nothing else has to know.
 */
export async function warmOfflineData(client: QueryClient): Promise<void> {
  if (warmed) return;
  // No signal, or signed out: nothing to fetch and nobody to fetch for.
  if (!isOnline() || !readToken()) return;
  warmed = true;

  const farmId = readCurrentFarmId();

  try {
    // The dashboard's own two lists. It is the screen the launcher
    // opens onto, so it being cold is the first thing a farmer sees.
    await Promise.all([
      client.prefetchQuery({ queryKey: ['farms'], queryFn: () => endpoints.listFarms() }),
      client.prefetchQuery({ queryKey: ['pens', readCurrentFarmId()], queryFn: () => endpoints.listPens() }),
    ]).catch(() => undefined);

    // Preferences: the record screen renders nothing without them,
    // and one request covers every cycle.
    //
    // Keyed by farm, like the reader. These are the current user's
    // preferences FOR THE ACTIVE FARM, so a farm-free key here would
    // prewarm an entry nobody reads while leaving the previous
    // farm's step set in place for the record wizard to pick up.
    await client.prefetchQuery({
      queryKey: farmScopedKey('my-preferences', farmId),
      queryFn: () => endpoints.getMyPreferences(),
      staleTime: 30_000,
    });

    if (!farmId) return;

    // The flocks list under BOTH keys the app uses. They are different
    // requests returning different data — the record screen needs the
    // archived-inclusive one to tell a closed cycle from a bad id — so
    // warming one would leave the other screen cold.
    const [, withArchived] = await Promise.all([
      client.prefetchQuery({
        queryKey: flocksKey(farmId),
        queryFn: () => endpoints.listFlocks(),
      }),
      client.fetchQuery({
        queryKey: flocksKey(farmId, { includeArchived: true }),
        queryFn: () => endpoints.listFlocks({ includeArchived: true }),
      }),
    ]);

    // Only cycles the server will actually answer for.
    //
    // The guidance endpoint refuses three ways, all 422: the flock is
    // not in this farm, it is archived or inactive, or its paid write
    // window has lapsed. Filtering on `archivedAt` alone meant warming
    // a closed-out or expired cycle anyway — two wasted requests per
    // cycle on every app start, and a pair of red 422s in the console
    // that look like a broken screen but are only the background
    // warmer asking a question the server has already said no to.
    //
    // `allowsWrites` is the server's own answer to "can this cycle
    // take a record", so it is the right gate. A flock from an older
    // API has no writeWindow at all, and absent is treated as open —
    // the same assumption the record screen makes.
    const flocks = (withArchived?.flocks ?? [])
      .filter((f) => f.archivedAt == null)
      .filter((f) => f.isActive !== false)
      .filter((f) => f.writeWindow?.allowsWrites !== false)
      .slice(0, MAX_CYCLES);

    // Ask the service worker to cache each active cycle's PAGES, not
    // just its data.
    //
    // The worker precaches the routes we can name at build time, and
    // prewarms whatever the farmer is currently looking at — so a
    // cycle they had not opened since the worker installed had no
    // document, and opening it with no signal produced the offline
    // page. The ids are the farmer's, so only the app can name them,
    // and this is the moment it learns them.
    prewarmCyclePages(flocks.map((f) => f.id));

    const month = currentMonth();

    // Sequential, not parallel. This runs on a phone that may be on a
    // metered connection while the farmer is actually using the app;
    // a burst of requests would compete with whatever they are doing.
    for (const flock of flocks) {
      try {
        await client.prefetchQuery({
          queryKey: ['daily-record-guidance', flock.id],
          queryFn: () => endpoints.getDailyRecordGuidance(flock.id),
          staleTime: 60_000,
        });
        await client.prefetchQuery({
          queryKey: ['daily-record-calendar', flock.id, month],
          queryFn: () => endpoints.getDailyRecordCalendar(flock.id, month),
          staleTime: 30_000,
        });
        // The dashboard's stat tiles. Without it the cycle opens to a
        // row of em-dashes, which reads as a farm with no data rather
        // than a screen with no signal.
        await client.prefetchQuery({
          queryKey: ['flock-report-summary', flock.id],
          queryFn: () => endpoints.getFlockReportSummary(flock.id),
        });
      } catch {
        // One cycle failing must not cost the farmer the rest.
      }
    }
  } catch {
    // Warming is best effort by definition. Everything here is also
    // fetched normally by the screen that needs it; this only decides
    // whether that fetch happens now, with signal, or later without.
  }
}

/**
 * Warm one cycle, because the farmer is looking at it.
 *
 * The session warm covers the first few active cycles. This covers the
 * one actually in front of them, which is the one they are most likely
 * to still be holding when the signal goes.
 */
const warmedCycles = new Set<string>();

export async function warmCycle(client: QueryClient, flockId: string): Promise<void> {
  if (warmedCycles.has(flockId)) return;
  if (!isOnline() || !readToken()) return;
  warmedCycles.add(flockId);

  const month = currentMonth();
  try {
    await client.prefetchQuery({
      queryKey: ['daily-record-guidance', flockId],
      queryFn: () => endpoints.getDailyRecordGuidance(flockId),
      staleTime: 60_000,
    });
    await client.prefetchQuery({
      queryKey: ['daily-record-calendar', flockId, month],
      queryFn: () => endpoints.getDailyRecordCalendar(flockId, month),
      staleTime: 30_000,
    });
  } catch {
    /* best effort — the screen fetches this itself too */
  }
}
