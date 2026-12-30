/**
 * Shared React Query key builders.
 *
 * WHY THIS EXISTS
 * ---------------
 * Nine pages fetched the flocks list under the key ['flocks', farmId],
 * but with two DIFFERENT requests behind it: most asked for active
 * cycles only, while /reports and /expenses asked for archived ones too.
 *
 * React Query caches by key, so whichever page fetched last owned the
 * entry. Landing on /reports first and then opening a cycle showed the
 * archived cycle fine; reloading straight onto the cycle page refetched
 * active-only and the same cycle vanished. Identical URL, different
 * result, depending entirely on navigation history.
 *
 * The rule a key has to satisfy is simple: if two requests can return
 * different data, they must not share a key. These helpers fold the
 * request parameters into the key so that holds by construction.
 *
 * Keys stay prefixed with 'flocks', so existing
 * invalidateQueries({ queryKey: ['flocks'] }) calls still match
 * everything via React Query's prefix matching.
 */

export type FlocksQueryOpts = {
  includeArchived?: boolean;
  penId?: string;
};

/**
 * Key for the flocks list.
 *
 * farmId is always included — without it, switching farms reuses the
 * previous farm's cached list, which two call sites were doing.
 */
export function flocksKey(farmId: string | null | undefined, opts: FlocksQueryOpts = {}) {
  return [
    'flocks',
    farmId ?? null,
    {
      includeArchived: opts.includeArchived ?? false,
      penId: opts.penId ?? null,
    },
  ] as const;
}

/**
 * Key for any farm-scoped list that carries no id of its own.
 *
 * THE SHAPE OF THE BUG THIS EXISTS TO END.
 *
 * flocksKey and salesKey below were each written after the same
 * incident, one page at a time. The rule was understood and the
 * fix was applied twice, by hand, to the two keys somebody had
 * been burnt by. Five more farm-scoped reads were left keyed
 * without a farm:
 *
 *   ['expenses', { ... }]        the other money page
 *   ['my-preferences']           whose own docstring says
 *                                "for the active farm"
 *   ['farm-settings']
 *   ['alerts', { status }]
 *   ['diagnoses']
 *
 * Every one of those hits a route inside the farm.context group,
 * so the server scopes the rows by the X-Farm-ID header and the
 * response differs per farm while the key does not.
 *
 * WHY IT GOT WORSE RATHER THAN STAYING STILL. The farm switcher
 * reloads the page (farms/page.tsx), which used to throw the
 * in-memory cache away and hide this. Since the query cache is
 * persisted to IndexedDB, the reload rehydrates the previous
 * farm's entries off disk instead. The accident that was
 * covering the bug stopped covering it.
 *
 * Prefer this builder over a hand-written array for anything the
 * server scopes by farm. The farm argument is required, so a new
 * call site cannot quietly omit it the way these five did.
 */
export function farmScopedKey(
  prefix: string,
  farmId: string | null | undefined,
  opts?: Record<string, unknown>,
) {
  return [prefix, farmId ?? null, ...(opts ? [opts] : [])] as const;
}

export type SalesQueryOpts = {
  flockId?: string;
  needsPricing?: boolean;
  perPage?: number;
};

/**
 * Key for the sales list.
 *
 * farmId is always included, for the same reason it is on the flocks
 * key, and because the sales page was the one call site still leaving
 * it out.
 *
 * The request carries no farm of its own: an interceptor attaches
 * X-Farm-ID from whichever farm is current, and the API scopes the
 * rows to it. So the server was always right. The cache was not. Keyed
 * as plain ['sales'], one farm's sales and another's shared an entry,
 * and switching farms showed the previous farm's sales until a
 * refetch landed. A farmer who keeps a poultry farm and a fish farm
 * saw the wrong farm's money.
 *
 * That is the rule at the top of this file: if two requests can return
 * different data, they must not share a key. A header is still part
 * of the request.
 *
 * The 'sales' prefix is kept, so the existing
 * invalidateQueries({ queryKey: ['sales'] }) calls still match every
 * farm's entry through React Query's prefix matching.
 */
export function salesKey(farmId: string | null | undefined, opts: SalesQueryOpts = {}) {
  return [
    'sales',
    farmId ?? null,
    {
      flockId: opts.flockId ?? null,
      needsPricing: opts.needsPricing ?? false,
      perPage: opts.perPage ?? null,
    },
  ] as const;
}
