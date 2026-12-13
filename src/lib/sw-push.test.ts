import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The service worker's push handler, exercised for real.
 *
 * public/sw.js is the one file in the app that nothing could test.
 * It is plain JavaScript loaded by the browser, it never passes
 * through the bundler, and it runs in a scope no test has. So it
 * carried two faults for as long as it existed and neither showed up
 * anywhere:
 *
 *   1. A fixed tag with renotify:false meant the second press of Send
 *      a test replaced the first notification in place, with no
 *      banner and no sound. The farmer saw nothing and concluded push
 *      was broken.
 *
 *   2. If showNotification rejected, nothing recorded it. The push
 *      succeeded, the screen stayed empty, and every log we had said
 *      delivered.
 *
 * The file is loaded here with a stubbed worker scope, which is
 * enough to drive the push event end to end.
 */

type Handlers = Record<string, (event: unknown) => void>;

function loadWorker() {
  const source = readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf8');

  const handlers: Handlers = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const posted: unknown[] = [];

  const showNotification = vi.fn(async (title: string, options: Record<string, unknown>) => {
    shown.push({ title, options });
  });

  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      handlers[type] = fn;
    },
    registration: { showNotification },
    clients: {
      matchAll: async () => [{ postMessage: (m: unknown) => void posted.push(m) }],
      openWindow: async () => null,
    },
    location: { origin: 'https://web.fsinnovation.net' },
    skipWaiting: () => undefined,
  };

  // The worker reaches for these at the top level of its fetch and
  // install handlers. The push path touches none of them, but the
  // file will not evaluate without the bindings existing.
  const noop = () => undefined;
  new Function('self', 'caches', 'fetch', 'console', source)(
    self,
    { open: noop, keys: async () => [], match: async () => undefined, delete: noop },
    noop,
    { log: noop, warn: noop, error: noop, info: noop },
  );

  /** Send the worker a message the way a page would, and collect replies. */
  function message(data: unknown) {
    const replies: unknown[] = [];

    handlers.message?.({
      data,
      source: { postMessage: (m: unknown) => void replies.push(m) },
      waitUntil: () => undefined,
    });

    return replies;
  }

  /** Fire the push event the way the browser would, and settle it. */
  async function pushRaw(data: unknown) {
    const waits: Array<Promise<unknown>> = [];

    handlers.push?.({
      data,
      waitUntil: (p: Promise<unknown>) => void waits.push(p),
    });

    await Promise.all(waits);
  }

  const push = (payload: unknown) => pushRaw({ json: () => payload });

  return { push, pushRaw, message, shown, posted, showNotification };
}

describe('the service worker push handler', () => {
  let worker: ReturnType<typeof loadWorker>;

  beforeEach(() => {
    worker = loadWorker();
  });

  it('re-alerts for a test, so pressing it twice is not silent', async () => {
    // THE BUG. renotify:false with a fixed tag replaces the previous
    // notification in place: no banner, no sound. For a real alert
    // that is correct, because re-alerting for the same ongoing
    // problem is how a useful alert becomes one people swipe away on
    // reflex. For a test it is the whole point.
    await worker.push({
      title: 'Push is working',
      body: 'This is a test.',
      tag: 'push-test',
      data: { kind: 'test' },
    });

    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0].options.renotify).toBe(true);
  });

  it('still replaces a real alert silently', async () => {
    await worker.push({
      title: 'Sudden mortality',
      body: '4.5% of this pond died today.',
      tag: 'mortality-spike',
      data: { kind: 'alert' },
    });

    expect(worker.shown[0].options.renotify).toBe(false);
  });

  it('tells the page the notification was created', async () => {
    await worker.push({ title: 'Push is working', tag: 'push-test', data: { kind: 'test' } });

    expect(worker.posted).toContainEqual({
      source: 'fsi-push',
      kind: 'created',
      tag: 'push-test',
      test: true,
    });
  });

  it('tells the page when showNotification rejects', async () => {
    // Before this, a rejection left no trace: the push succeeded, the
    // farmer saw nothing, and every log said delivered.
    worker.showNotification.mockRejectedValueOnce(new Error('Notifications are blocked'));

    await worker.push({ title: 'Push is working', tag: 'push-test', data: { kind: 'test' } });

    expect(worker.posted).toContainEqual({
      source: 'fsi-push',
      kind: 'failed',
      tag: 'push-test',
      test: true,
      error: 'Notifications are blocked',
    });
  });

  it('reports under the default tag when the payload carries none', async () => {
    // The page matches receipts by tag. A receipt tagged differently
    // from the notification would never be matched, which is the same
    // as sending none.
    await worker.push({ title: 'Something happened' });

    expect(worker.shown[0].options.tag).toBe('fsi-general');
    expect(worker.posted).toContainEqual({
      source: 'fsi-push',
      kind: 'created',
      tag: 'fsi-general',
      test: false,
    });
  });

  it('still shows something when the payload will not parse', async () => {
    // A silent failure here is indistinguishable from push being
    // broken, and this is the one path nobody is watching when it
    // runs.
    await worker.pushRaw({
      json: () => {
        throw new Error('not json');
      },
    });

    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0].title).toBe('Farm Support Innovation');
    expect(worker.shown[0].options.body).toBe('Open the app to see what changed.');
  });

  it('still shows something when the push carries no data at all', async () => {
    await worker.pushRaw(null);

    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0].title).toBe('Farm Support Innovation');
  });
});

describe('the service worker capability handshake', () => {
  it('answers a ping so the page can tell it apart from an old worker', () => {
    // A page that gets no answer is talking to a worker from before
    // receipts existed, and must say "update this app" rather than
    // "the push never arrived". Those have different fixes.
    const worker = loadWorker();

    expect(worker.message({ type: 'FSI_PING' })).toEqual([
      { source: 'fsi-push', kind: 'pong', receipts: true },
    ]);
  });

  it('ignores messages that are not a ping', () => {
    const worker = loadWorker();

    expect(worker.message({ type: 'FSM_PREWARM', paths: [] })).toEqual([]);
    expect(worker.message({ type: 'SOMETHING_ELSE' })).toEqual([]);
    expect(worker.message(null)).toEqual([]);
    expect(worker.message('a string')).toEqual([]);
  });
});
