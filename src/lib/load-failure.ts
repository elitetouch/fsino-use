/**
 * What to tell a farmer when a screen could not load.
 *
 * WHY THIS IS A FINDING AND NOT A POLISH ITEM.
 *
 * Fourteen pages ran queries and handled no error at all. The
 * dashboard alone has six. React Query hands back `data: undefined`
 * on a failure, and every one of those pages reads it as
 * `?? []`, so a 500, a 403 on an archived farm, or a dropped
 * request rendered as:
 *
 *     Active birds: 0 · Across 0 cycles
 *     Pens: 0 · 0 free for placement
 *
 * and then offered "place your first flock" to a farmer with two
 * and a half thousand birds. A FAILURE SHOWN AS AN EMPTY FARM IS
 * WORSE THAN AN ERROR, because the farmer has no reason to doubt
 * it. They are being told their stock is gone.
 *
 * The persisted cache hides this offline, which is the common case
 * and is why it survived. It does not help on a server error, which
 * is exactly when an empty dashboard is most alarming.
 */

export type LoadFailure = {
  /** Short line, names what is missing rather than what broke. */
  title: string;
  /** What the farmer can do, in their terms. */
  detail: string;
  /** Whether trying again now stands any chance. */
  retryable: boolean;
};

type HttpishError = {
  response?: { status?: number };
  status?: number;
  code?: string;
};

function statusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const e = error as HttpishError;
  const s = e.response?.status ?? e.status;
  return typeof s === 'number' ? s : null;
}

/**
 * Turn a failed query into something worth reading.
 *
 * `online` is passed in rather than read here so this stays a pure
 * function the suite can exercise. navigator.onLine is also a liar
 * on Android, where it reports true on a connection that carries
 * nothing, which is the ordinary state of a Nigerian farm on 2G:
 * hence "could not be reached" rather than "you are offline".
 */
export function describeLoadFailure(error: unknown, online: boolean): LoadFailure {
  const status = statusOf(error);

  if (status === 403) {
    return {
      title: 'You do not have access to this',
      detail:
        'This farm may have been archived, or your access to it changed. '
        + 'Pick another farm, or ask whoever manages this one.',
      retryable: false,
    };
  }

  if (status === 404) {
    return {
      title: 'This is no longer here',
      detail: 'It may have been removed. Go back and open it again from the list.',
      retryable: false,
    };
  }

  if (status === 401) {
    return {
      title: 'You have been signed out',
      detail: 'Sign in again to carry on.',
      retryable: false,
    };
  }

  if (status !== null && status >= 500) {
    return {
      title: 'Could not load this',
      detail: 'The problem is at our end, not yours. Nothing you recorded is lost. Try again in a moment.',
      retryable: true,
    };
  }

  if (!online) {
    return {
      title: 'Could not load this',
      detail: 'There is no connection. What is already on this phone still works, and anything you record now will send itself later.',
      retryable: true,
    };
  }

  return {
    title: 'Could not load this',
    detail: 'The server could not be reached. Anything you record now will send itself when the signal is back.',
    retryable: true,
  };
}

/**
 * Is this query showing nothing because it FAILED, as opposed to
 * because there is genuinely nothing there?
 *
 * The distinction is the whole point. A query that errored but still
 * has cached data from a previous load should keep showing it: that
 * is what the offline cache is for, and replacing real figures with
 * a red box every time a refetch blips would be its own bug.
 *
 * It is only when there is no data AND the load failed that an empty
 * state becomes a lie.
 */
export function failedWithNothingToShow(q: {
  isError: boolean;
  data: unknown;
}): boolean {
  return q.isError && (q.data === undefined || q.data === null);
}

/**
 * What the sync screen should say after a single "Try again".
 *
 * Kept here, apart from the page, for the reason the whole finding
 * exists: the decision was inline in an async handler, where no test
 * could reach it, and it was wrong. It toasted "Sent." the moment
 * drain() resolved, and drain() resolves whether or not anything
 * went: it catches every per-entry failure, calls markFailed, and
 * returns a count for the batch.
 */
export type RetryOutcome =
  | { kind: 'sent' }
  | { kind: 'refused'; message: string }
  | { kind: 'still-queued' };

/**
 * `entry` is what the outbox holds for that key AFTER the drain, or
 * undefined once it has left the device. Absence is the only proof
 * of a send: drain() answers for a batch, not for one row.
 */
export function describeRetry(entry: {
  status: string;
  lastError?: { message?: string } | null;
} | undefined): RetryOutcome {
  if (entry === undefined) return { kind: 'sent' };

  if (entry.status === 'failed-permanent' || entry.status === 'conflict') {
    // A 422 is permanent. The entry goes back to pending, is refused
    // identically, and is re-marked. Telling the farmer to keep
    // tapping is telling them to keep losing.
    return {
      kind: 'refused',
      message: entry.lastError?.message
        ?? 'The server refused this one. It needs fixing or removing.',
    };
  }

  return { kind: 'still-queued' };
}
