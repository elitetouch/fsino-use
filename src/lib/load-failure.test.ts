import { describe, expect, it } from 'vitest';

import { describeLoadFailure, describeRetry, failedWithNothingToShow } from './load-failure';

/**
 * Fourteen pages ran queries and handled no error. A 500 rendered as
 * "Active birds: 0" and an invitation to place your first flock.
 */

describe('what a farmer is told when a screen will not load', () => {
  it('never blames the farmer for a server fault', () => {
    const f = describeLoadFailure({ response: { status: 500 } }, true);

    expect(f.detail).toContain('not yours');
    expect(f.retryable).toBe(true);
  });

  it('says records are safe when the server is at fault', () => {
    // The fear this screen creates is "have I lost today's work".
    // Answer it before they have to ask.
    expect(describeLoadFailure({ response: { status: 503 } }, true).detail)
      .toMatch(/nothing you recorded is lost/i);
  });

  it('does not offer a pointless retry on a permission failure', () => {
    // An archived farm returns 403 and will keep returning it. A
    // "Try again" button there just teaches people the button lies.
    const f = describeLoadFailure({ response: { status: 403 } }, true);

    expect(f.retryable).toBe(false);
    expect(f.title).toMatch(/access/i);
  });

  it('does not offer a pointless retry on a 404 or a 401', () => {
    expect(describeLoadFailure({ response: { status: 404 } }, true).retryable).toBe(false);
    expect(describeLoadFailure({ response: { status: 401 } }, true).retryable).toBe(false);
  });

  it('tells an offline farmer their work will still send', () => {
    const f = describeLoadFailure(new Error('Network Error'), false);

    expect(f.detail).toMatch(/send itself later/i);
    expect(f.retryable).toBe(true);
  });

  it('does not claim the farmer is offline when the phone says it is online', () => {
    // navigator.onLine reports true on an Android connection that
    // carries nothing, which is the ordinary state on 2G. Telling a
    // farmer with four bars that they have no connection sends them
    // to fix the wrong thing.
    const f = describeLoadFailure(new Error('timeout'), true);

    expect(f.detail).not.toMatch(/no connection/i);
    expect(f.detail).toMatch(/could not be reached/i);
  });

  it('reads a status from either shape of error', () => {
    expect(describeLoadFailure({ status: 403 }, true).retryable).toBe(false);
    expect(describeLoadFailure({ response: { status: 403 } }, true).retryable).toBe(false);
  });

  it('still says something useful for an error it cannot read', () => {
    for (const weird of [null, undefined, 'a string', 42, {}]) {
      const f = describeLoadFailure(weird, true);
      expect(f.title.length).toBeGreaterThan(0);
      expect(f.detail.length).toBeGreaterThan(0);
    }
  });
});

describe('when an empty screen is a lie', () => {
  it('a failure with no data is a lie', () => {
    expect(failedWithNothingToShow({ isError: true, data: undefined })).toBe(true);
  });

  it('a failure that still has cached data is not', () => {
    // THE DISTINCTION THAT MATTERS. Replacing real figures with a red
    // box every time a background refetch blips would be its own bug,
    // and showing the cached ones is what the offline cache is for.
    expect(failedWithNothingToShow({ isError: true, data: { flocks: [] } })).toBe(false);
  });

  it('a genuinely empty farm is not a failure', () => {
    // A new farm really does have no cycles. It must still get the
    // "place your first flock" nudge, not an error.
    expect(failedWithNothingToShow({ isError: false, data: { flocks: [] } })).toBe(false);
  });

  it('a query still loading is not a failure', () => {
    expect(failedWithNothingToShow({ isError: false, data: undefined })).toBe(false);
  });
});

describe('what "Try again" reports on the sync screen', () => {
  it('says sent only when the entry has left the device', () => {
    expect(describeRetry(undefined)).toEqual({ kind: 'sent' });
  });

  it('does NOT say sent when the server refused it again', () => {
    // THE BUG, exactly. The farmer tapped "Try again", got a green
    // "Sent.", and the row was still sitting underneath it marked
    // Rejected. A 422 is permanent, so this repeats for ever.
    const out = describeRetry({ status: 'failed-permanent', lastError: { message: 'Date is outside the write window.' } });

    expect(out.kind).toBe('refused');
    expect(out).toMatchObject({ message: 'Date is outside the write window.' });
  });

  it('passes on the server reason where there is one', () => {
    expect(describeRetry({ status: 'conflict', lastError: { message: 'Already recorded for this day.' } }))
      .toMatchObject({ message: 'Already recorded for this day.' });
  });

  it('still says something when the server gave no reason', () => {
    const out = describeRetry({ status: 'failed-permanent', lastError: null });

    expect(out.kind).toBe('refused');
    expect(out).toMatchObject({ message: expect.stringContaining('refused') });
  });

  it('says it is still queued when it is merely waiting', () => {
    // Offline. Not a refusal, and not a send either.
    expect(describeRetry({ status: 'pending' })).toEqual({ kind: 'still-queued' });
    expect(describeRetry({ status: 'in-flight' })).toEqual({ kind: 'still-queued' });
  });
});
