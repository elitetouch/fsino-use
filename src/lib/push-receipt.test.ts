import { afterEach, describe, expect, it, vi } from 'vitest';

import { createHash } from 'node:crypto';

import { awaitPushReceipt, currentDeviceFingerprint, workerSupportsReceipts } from './push';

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

function stubServiceWorker(options: { controller?: boolean; answersPing?: boolean } = {}) {
  const listeners = new Set<Listener>();
  const { controller = true, answersPing = true } = options;

  const post = (data: unknown) => {
    for (const fn of listeners) fn({ data } as MessageEvent);
  };

  const navigatorStub = {
    serviceWorker: {
      addEventListener: (_type: string, fn: Listener) => void listeners.add(fn),
      removeEventListener: (_type: string, fn: Listener) => void listeners.delete(fn),
      controller: controller
        ? {
            postMessage: (msg: { type?: string }) => {
              // An old worker has no FSI_PING branch, so it simply
              // ignores the message and never replies.
              if (msg?.type === 'FSI_PING' && answersPing) {
                post({ source: 'fsi-push', kind: 'pong', receipts: true });
              }
            },
          }
        : null,
    },
  };

  vi.stubGlobal('navigator', navigatorStub);

  return {
    /** Simulate the worker posting a receipt to this page. */
    post,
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

describe('workerSupportsReceipts', () => {
  it('is true when the active worker answers the handshake', async () => {
    stubServiceWorker({ answersPing: true });

    await expect(workerSupportsReceipts()).resolves.toBe(true);
  });

  it('is false when the active worker predates receipts', async () => {
    /*
     * THE FALSE NEGATIVE THIS EXISTS TO STOP.
     *
     * A new service worker does not take over while the app is open:
     * it installs and waits until every window closes. So right
     * after any deploy, a page running new code is talking to an old
     * worker that will never send a receipt.
     *
     * Without this check the page times out and reports that the
     * push never arrived, sending someone to hunt a delivery fault
     * that does not exist. This is the COMMON case after a release,
     * not an edge one.
     */
    vi.useFakeTimers();
    stubServiceWorker({ answersPing: false });

    const supported = workerSupportsReceipts(1500);
    await vi.advanceTimersByTimeAsync(1500);

    await expect(supported).resolves.toBe(false);
  });

  it('is false when no worker controls the page', async () => {
    stubServiceWorker({ controller: false });

    await expect(workerSupportsReceipts()).resolves.toBe(false);
  });

  it('is false, not a throw, where there is no service worker at all', async () => {
    vi.stubGlobal('navigator', {});

    await expect(workerSupportsReceipts()).resolves.toBe(false);
  });

  it('stops listening once it has an answer', async () => {
    const sw = stubServiceWorker({ answersPing: true });

    await workerSupportsReceipts();

    expect(sw.listenerCount).toBe(0);
  });
});

/**
 * iOS decides whether push is possible at all from whether the app
 * is installed to the Home Screen, which is read off window.navigator
 * rather than the global. Stubbing one and not the other throws.
 */
function stubBrowser(getSubscription: () => Promise<{ endpoint: string } | null>) {
  const navigatorStub = {
    userAgent: 'Mozilla/5.0 (Macintosh) Chrome/131 Safari/537.36',
    standalone: false,
    serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription } }) },
  };

  vi.stubGlobal('navigator', navigatorStub);
  vi.stubGlobal('window', {
    PushManager: class {},
    Notification: class {},
    navigator: navigatorStub,
    matchMedia: () => ({ matches: false }),
  });
}

describe('currentDeviceFingerprint', () => {
  /**
   * A push endpoint is a capability: whoever holds it can send
   * notifications to that device indefinitely, with no further
   * credential.
   *
   * It used to be handed to the server as a query parameter so the
   * device list could mark which row was this one. Query strings
   * land in access logs, in any proxy in front of them, and in
   * browser history, so the one secret protecting a farmer's phone
   * was being copied into places nobody treats as a secret store.
   *
   * The hash identifies the device just as well, because the server
   * already stores the same one.
   */
  it('hashes the endpoint rather than returning it', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';

    // Known-good SHA-256, so this pins the exact value the server
    // compares against. A mismatch here silently costs every farmer
    // the "this one" badge.
    const expected = createHash('sha256').update(endpoint).digest('hex');


    stubBrowser(async () => ({ endpoint }));

    const fingerprint = await currentDeviceFingerprint();

    expect(fingerprint).toBe(expected);
    expect(fingerprint).not.toContain('fcm.googleapis.com');
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns null rather than the endpoint when there is no subscription', async () => {

    stubBrowser(async () => null);

    await expect(currentDeviceFingerprint()).resolves.toBeNull();
  });
});
