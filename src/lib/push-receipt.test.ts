import { afterEach, describe, expect, it, vi } from 'vitest';

import { awaitPushReceipt } from './push';

/**
 * The gap these tests close.
 *
 * The server reports "delivered" when the push service returns 2xx.
 * That is three steps short of a farmer's screen: the push service
 * still has to reach the browser, the browser has to wake the service
 * worker, and the operating system has to agree to draw it.
 *
 * Someone pressed Send a test, read "Test sent to this device", and
 * nothing arrived. Every log on our side said success. Working out
 * which of the three steps dropped it meant reading macOS
 * notification preferences out of a binary plist, which is not
 * something a farmer can do, and not something we should need to do
 * either.
 *
 * A receipt separates "never arrived" from "arrived and the OS hid
 * it". Those have completely different fixes and looked identical.
 */

type Listener = (event: MessageEvent) => void;

function stubServiceWorker() {
  const listeners = new Set<Listener>();

  const navigatorStub = {
    serviceWorker: {
      addEventListener: (_type: string, fn: Listener) => void listeners.add(fn),
      removeEventListener: (_type: string, fn: Listener) => void listeners.delete(fn),
    },
  };

  vi.stubGlobal('navigator', navigatorStub);

  return {
    /** Simulate the worker posting a receipt to this page. */
    post(data: unknown) {
      for (const fn of listeners) fn({ data } as MessageEvent);
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('awaitPushReceipt', () => {
  it('resolves created when the worker says it built the notification', async () => {
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test');

    sw.post({ source: 'fsi-push', kind: 'created', tag: 'push-test' });

    await expect(receipt).resolves.toEqual({ kind: 'created' });
  });

  it('carries the error back when showNotification rejected', async () => {
    // Before this, a rejection left no trace anywhere: the push
    // succeeded, the farmer saw nothing, and every log said
    // delivered.
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test');

    sw.post({
      source: 'fsi-push',
      kind: 'failed',
      tag: 'push-test',
      error: 'Notifications are blocked by the system',
    });

    await expect(receipt).resolves.toEqual({
      kind: 'failed',
      error: 'Notifications are blocked by the system',
    });
  });

  it('reports silent when nothing comes back in time', async () => {
    vi.useFakeTimers();
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test', 8000);

    expect(sw.listenerCount).toBe(1);
    await vi.advanceTimersByTimeAsync(8000);

    await expect(receipt).resolves.toEqual({ kind: 'silent' });
  });

  it('ignores a receipt for a different notification', async () => {
    // A mortality alert landing while a test is in flight must not be
    // mistaken for the test arriving. That would report success for a
    // test that never came, which is the exact failure this whole
    // mechanism exists to stop.
    vi.useFakeTimers();
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test', 8000);

    sw.post({ source: 'fsi-push', kind: 'created', tag: 'mortality-spike' });
    await vi.advanceTimersByTimeAsync(8000);

    await expect(receipt).resolves.toEqual({ kind: 'silent' });
  });

  it('ignores messages from anything that is not our worker', async () => {
    // Pages receive postMessage traffic from embeds and extensions.
    // None of it is a delivery receipt.
    vi.useFakeTimers();
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test', 8000);

    sw.post({ kind: 'created', tag: 'push-test' });
    sw.post({ source: 'something-else', kind: 'created', tag: 'push-test' });
    sw.post('a string');
    sw.post(null);

    await vi.advanceTimersByTimeAsync(8000);
    await expect(receipt).resolves.toEqual({ kind: 'silent' });
  });

  it('stops listening once it has an answer', async () => {
    // A listener left attached would keep firing for every real alert
    // for the life of the page.
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test');

    sw.post({ source: 'fsi-push', kind: 'created', tag: 'push-test' });
    await receipt;

    expect(sw.listenerCount).toBe(0);
  });

  it('settles once even if the worker reports twice', async () => {
    const sw = stubServiceWorker();
    const receipt = awaitPushReceipt('push-test');

    sw.post({ source: 'fsi-push', kind: 'created', tag: 'push-test' });
    sw.post({ source: 'fsi-push', kind: 'failed', tag: 'push-test', error: 'late' });

    await expect(receipt).resolves.toEqual({ kind: 'created' });
  });

  it('resolves silent rather than hanging where there is no service worker', async () => {
    // A diagnostic that can hang or throw turns a notification that
    // DID display into a spinner that never stops.
    vi.stubGlobal('navigator', {});

    await expect(awaitPushReceipt('push-test')).resolves.toEqual({ kind: 'silent' });
  });
});
