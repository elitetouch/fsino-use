/**
 * Web push subscription management for the PWA.
 *
 * The chain from "farmer taps enable" to "notification arrives" has six
 * links, each of which fails silently and independently:
 *
 *   1. The browser supports push at all
 *   2. The service worker is registered and active
 *   3. The user grants notification permission
 *   4. The browser mints a subscription against our VAPID key
 *   5. Our API stores it
 *   6. The backend has push enabled and a worker running
 *
 * Every function here reports WHICH link broke rather than returning a
 * bare boolean, because "notifications aren't working" is otherwise
 * unanswerable without a debugger and a farmer's phone in hand.
 */

import { endpoints } from '@/lib/api';
import { currentIosContext, installReason, type IosBrowser } from '@/lib/ios-install';

export type PushSupport =
  | { supported: true }
  | { supported: false; reason: string };

export type PushState = {
  /** Can this browser do push at all? */
  support: PushSupport;
  /** The OS/browser permission — 'default' means never asked. */
  permission: NotificationPermission;
  /** Is this specific device registered with our backend? */
  subscribed: boolean;
};

/**
 * Why push might be impossible here.
 *
 * The iOS case is the one worth special copy. Safari supports web push
 * ONLY for a PWA added to the home screen — in a normal Safari tab the
 * APIs are simply absent and no prompt can ever appear. Telling an
 * iPhone user "notifications are blocked" would be wrong and would send
 * them into Settings looking for a switch that isn't there.
 */
export function checkPushSupport(): PushSupport {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'Not available during server render.' };
  }

  /**
   * iOS is checked FIRST, before the capability probes below.
   *
   * This used to sit inside the `PushManager` branch, which meant the
   * iPhone explanation only appeared if that one API happened to be
   * the missing piece. On an iOS browser tab the APIs go missing in
   * more than one order: some builds have no `navigator.serviceWorker`
   * at all, and those farmers were told "This browser has no service
   * worker support", which is true, useless, and not something they
   * can act on.
   *
   * Whatever is missing, the cause on an iOS tab is always the same
   * and so is the remedy, so say it plainly and name the browser's own
   * share menu.
   */
  const ios = currentIosContext();
  if (ios.needsInstall) {
    return { supported: false, reason: installReason(ios.browser) };
  }

  if (!('serviceWorker' in navigator)) {
    return { supported: false, reason: 'This browser has no service worker support.' };
  }

  if (!('PushManager' in window)) {
    return { supported: false, reason: 'This browser does not support push notifications.' };
  }

  if (!('Notification' in window)) {
    return { supported: false, reason: 'This browser does not support notifications.' };
  }

  return { supported: true };
}

/** Current state, without prompting for anything. */
export async function getPushState(): Promise<PushState> {
  const support = checkPushSupport();

  if (!support.supported) {
    return { support, permission: 'denied', subscribed: false };
  }

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();

  return {
    support,
    permission: Notification.permission,
    subscribed: existing !== null,
  };
}

/**
 * The server's VAPID key, fetched ahead of the tap.
 *
 * `undefined` means "not primed yet", `''` means "primed and the
 * server has no key". The empty string is a real answer and must not
 * be confused with the absence of one, which is why this is not a
 * plain `string | null`.
 */
let primedVapidKey: string | undefined;

/**
 * The in-flight fetch, so concurrent callers share one request.
 *
 * Guarding on primedVapidKey alone is not enough: React StrictMode
 * invokes mount effects twice, and both calls start before either
 * resolves, so both see `undefined` and both fetch. Verified in the
 * dev server, which issued two GETs for the key.
 */
let primingInFlight: Promise<void> | null = null;

/**
 * Fetch the VAPID key now so enablePush() does not have to.
 *
 * Call this when the UI that offers the toggle appears. It is the
 * reason enablePush() can ask for permission without awaiting
 * anything, which is what WebKit requires. Failures are swallowed on
 * purpose: this is an optimisation, and enablePush() falls back to
 * fetching the key itself.
 */
export function primeVapidKey(): Promise<void> {
  if (primedVapidKey !== undefined) return Promise.resolve();
  if (primingInFlight !== null) return primingInFlight;

  primingInFlight = (async () => {
    try {
      const { publicKey } = await endpoints.getVapidKey();
      primedVapidKey = publicKey ?? '';
    } catch {
      // Leave it unprimed so enablePush() retries it inline.
    } finally {
      primingInFlight = null;
    }
  })();

  return primingInFlight;
}

/** Synchronous, so it can run inside a user gesture. */
function readPrimedVapidKey(): string | undefined {
  return primedVapidKey;
}

/** Test seam: forget the primed key. */
export function resetPrimedVapidKeyForTests(): void {
  primedVapidKey = undefined;
  primingInFlight = null;
}

/**
 * What to say when permission comes back denied.
 *
 * "Turn them back on in your browser settings" is wrong on iPhone.
 * There is no per-site notification switch in iOS Safari's settings;
 * an installed web app gets its own entry in the iOS Settings app,
 * alongside native apps, and that is the only place it can be
 * reversed. Sending a farmer to the wrong screen costs them the
 * afternoon and leaves them believing the app is broken.
 */
function deniedMessage(): string {
  const ios = currentIosContext();

  if (ios.isIos) {
    return 'Notifications are turned off for this app. iPhone will not ask again, so open the iOS Settings app, find "Farm Support Innovation" in the app list, tap Notifications and allow them. Then come back and try again.';
  }

  return 'Notifications are blocked for this site. Turn them back on in your browser settings, then try again.';
}

/**
 * Turn push on for this device.
 *
 * Throws with a human-readable message on failure — every caller shows
 * it directly, so the text must make sense to a farmer, not a developer.
 */
export async function enablePush(): Promise<void> {
  const support = checkPushSupport();
  if (!support.supported) {
    throw new Error(support.reason);
  }

  /**
   * requestPermission() runs FIRST, before any await.
   *
   * WebKit requires this call to happen on a live user gesture and
   * consumes the activation when it prompts. If anything is awaited
   * between the farmer's tap and this line, the activation is gone by
   * the time it runs, and Safari resolves 'denied' WITHOUT ever
   * drawing the prompt. The farmer then saw "Notifications are
   * blocked for this site", was sent into Settings looking for a
   * switch they had never been offered, and the denial is permanent:
   * once iOS resolves denied, script can never prompt again.
   *
   * This function used to `await endpoints.getVapidKey()` here, on
   * purpose, so a server with no VAPID key could not burn the user's
   * one-shot decision. Sound reasoning, and on iOS it was exactly
   * what broke the feature. Chrome on Android is lenient about
   * activation, which is why this only ever showed up on iPhones.
   *
   * The original protection is kept by priming the key beforehand:
   * primeVapidKey() is called when the Settings card mounts, long
   * before the tap, so readPrimedVapidKey() below is synchronous and
   * the gesture survives. If priming has not happened the key is
   * fetched after the grant instead, which costs a wasted permission
   * only in the case where the server is misconfigured.
   */
  const primed = readPrimedVapidKey();
  if (primed === '') {
    throw new Error('Push is not configured on the server yet.');
  }

  const permission = await Notification.requestPermission();

  if (permission === 'denied') {
    throw new Error(deniedMessage());
  }
  if (permission !== 'granted') {
    // 'default' — the user dismissed the prompt without choosing.
    throw new Error('Notification permission was not granted.');
  }

  const publicKey = primed ?? (await endpoints.getVapidKey()).publicKey;
  if (!publicKey) {
    throw new Error('Push is not configured on the server yet.');
  }

  const registration = await navigator.serviceWorker.ready;

  // Reuse an existing browser subscription when there is one. Calling
  // subscribe() twice with the same key returns the same endpoint, but
  // being explicit keeps the applicationServerKey mismatch case (after a
  // VAPID rotation) visible instead of silently throwing.
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      // Required to be true by every browser: we may only push messages
      // the user will actually see. Silent background pushes are not
      // permitted and attempting them gets the origin's push access
      // revoked.
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));

  await registerWithBackend(subscription);
}

/**
 * What the service worker reported about a push we just sent.
 *
 *   'created' - it reached this device and the notification object
 *               was built. Anything still missing from the screen is
 *               the operating system's display settings.
 *   'failed'  - it reached this device and showNotification rejected.
 *   'silent'  - nothing came back in time. The push never arrived.
 *
 * Those three used to be indistinguishable. The server says
 * "delivered" when the push service returns 2xx, which is three
 * steps short of a farmer's screen, so a test that vanished looked
 * exactly like a test that worked.
 */
export type PushReceipt =
  | { kind: 'created' }
  | { kind: 'failed'; error: string }
  | { kind: 'silent' };

/**
 * Can the worker actually running on this device send receipts?
 *
 * WHY A TIMEOUT ALONE IS NOT AN ANSWER. A new service worker does
 * not take over while the app is open. It installs, then sits in
 * waiting until every window of the app closes, or until something
 * sends it SKIP_WAITING. So for a long stretch after any deploy, a
 * page running NEW code is talking to an OLD worker.
 *
 * That worker predates receipts and will never send one. The page
 * waits, times out, and reports that the push never arrived, which
 * is a different problem with a different fix and in this case is
 * simply false. Someone chasing a missing notification would be sent
 * looking in exactly the wrong place.
 *
 * Resolves false rather than throwing: a failed handshake means we
 * cannot trust a silent result, which is the same conclusion as a
 * worker that answered "no".
 */
export function workerSupportsReceipts(timeoutMs = 1500): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(false);
  }

  const controller = navigator.serviceWorker.controller;

  // No controller means no worker is driving this page at all, so
  // there is nothing that could have shown a notification either.
  if (!controller) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;

    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('message', onMessage);
      resolve(value);
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { source?: string; kind?: string; receipts?: boolean } | undefined;

      if (data?.source === 'fsi-push' && data.kind === 'pong') {
        finish(data.receipts === true);
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    navigator.serviceWorker.addEventListener('message', onMessage);

    try {
      controller.postMessage({ type: 'FSI_PING' });
    } catch {
      finish(false);
    }
  });
}

/**
 * Activate a waiting worker and reload, so the device stops running
 * last week's code.
 *
 * Returns false when there is nothing waiting, so the caller can say
 * something truthful rather than offering a button that does
 * nothing.
 */
export async function activateWaitingWorker(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const waiting = registration?.waiting;

    if (!waiting) return false;

    waiting.postMessage({ type: 'SKIP_WAITING' });

    return true;
  } catch {
    return false;
  }
}

/**
 * Listen for the worker's receipt for one tag.
 *
 * Start this BEFORE sending, not after. A local push service can
 * come back faster than an awaited HTTP response resolves, and a
 * listener attached afterwards would miss its own receipt and report
 * a false 'silent'.
 *
 * The returned promise always resolves, never rejects: a diagnostic
 * that can throw turns a working notification into an error message.
 */
export function awaitPushReceipt(tag: string, timeoutMs = 8000): Promise<PushReceipt> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve({ kind: 'silent' });
  }

  return new Promise((resolve) => {
    let settled = false;

    const finish = (receipt: PushReceipt) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('message', onMessage);
      resolve(receipt);
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | { source?: string; kind?: string; tag?: string; error?: string }
        | undefined;

      if (data?.source !== 'fsi-push' || data.tag !== tag) return;

      if (data.kind === 'created') finish({ kind: 'created' });
      if (data.kind === 'failed') finish({ kind: 'failed', error: data.error ?? 'Unknown error' });
    };

    const timer = setTimeout(() => finish({ kind: 'silent' }), timeoutMs);

    navigator.serviceWorker.addEventListener('message', onMessage);
  });
}

/**
 * This device's own endpoint, hashed, or null if it has none.
 *
 * WHY A HASH AND NOT THE ENDPOINT. A push endpoint is a capability:
 * whoever holds it can send notifications to this device
 * indefinitely, with no further credential. We used to hand it to
 * the server as a query parameter so it could mark which row was
 * this device, which wrote it into access logs, into any proxy in
 * front of them, and into browser history.
 *
 * None of that was necessary. The server stores the same SHA-256, so
 * sending the hash identifies the device just as well and the
 * endpoint itself never leaves here.
 *
 * SubtleCrypto needs a secure context, which push already requires,
 * so there is no case where push works and this does not.
 */
export async function currentDeviceFingerprint(): Promise<string | null> {
  const endpoint = await currentDeviceIdentifier();
  if (endpoint === null) return null;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));

    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    // Better to lose the badge than to fall back to sending the
    // endpoint, which is the thing this exists to avoid.
    return null;
  }
}

/**
 * This device's own push endpoint, or null if it has none.
 *
 * Kept internal to this module wherever possible. Prefer
 * currentDeviceFingerprint for anything that leaves the browser.
 *
 * The endpoint IS the device's identity as far as the server is
 * concerned, and the browser is the only thing that knows it. Needed
 * so "Send a test" can name the device the farmer is holding instead
 * of every device on the account, and so the device list can mark
 * which row is this one.
 */
export async function currentDeviceIdentifier(): Promise<string | null> {
  const support = checkPushSupport();
  if (!support.supported) return null;

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    return subscription?.endpoint ?? null;
  } catch {
    // Not being able to read it is not an error worth surfacing: the
    // caller falls back to testing every device, which still answers
    // a useful question.
    return null;
  }
}

/**
 * Turn push off for this device.
 *
 * Unsubscribes locally AND revokes server-side. Doing only one leaves
 * the other believing push is on: revoke-only means the browser keeps a
 * live endpoint we no longer use, and unsubscribe-only means the backend
 * keeps sending into an endpoint that now 410s.
 */
export async function disablePush(): Promise<void> {
  const support = checkPushSupport();
  if (!support.supported) return;

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;

  // Tell the server first. If the local unsubscribe succeeds and the API
  // call then fails, we have lost the identifier needed to revoke it and
  // the backend would keep trying until it accrues enough failures.
  try {
    await endpoints.unregisterPushDevice(endpoint);
  } catch {
    // Non-fatal: the user asked for this device to stop, and the local
    // unsubscribe below achieves that. The server will revoke on its own
    // once the endpoint starts returning 410.
  }

  await subscription.unsubscribe();
}

/**
 * Re-register the current subscription with the backend.
 *
 * Called on every app launch and in response to the service worker's
 * `pushsubscriptionchange`. Browsers rotate endpoints on their own
 * schedule without telling anyone, and a rotated endpoint is the most
 * common reason push silently stops working weeks after it was set up.
 *
 * Cheap because the API is an upsert keyed on the endpoint.
 */
export async function syncPushSubscription(): Promise<void> {
  const support = checkPushSupport();
  if (!support.supported) return;
  if (Notification.permission !== 'granted') return;

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  await registerWithBackend(subscription);
}

async function registerWithBackend(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;

  if (!p256dh || !auth) {
    throw new Error('The browser returned an incomplete subscription. Try again.');
  }

  await endpoints.registerPushDevice({
    transport: 'webpush',
    identifier: subscription.endpoint,
    keys: { p256dh, auth },
    platform: 'web',
    device_label: describeDevice(),
  });
}

/**
 * Best-effort label so the device list in settings is recognisable.
 *
 * The iOS browsers are named from the shared detector rather than the
 * desktop patterns below. Chrome on an iPhone sends `CriOS/`, not
 * `Chrome/`, so it fell through to the Safari arm and every iPhone in
 * a farmer's device list said "Safari on iPhone" whatever they were
 * using. Harmless until someone is trying to work out which of their
 * two phones stopped receiving alerts.
 */
function describeDevice(): string {
  const ua = navigator.userAgent;
  const ios = currentIosContext();

  const browser = ios.isIos
    ? iosBrowserLabel(ios.browser)
    : /Edg\//.test(ua)
      ? 'Edge'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser';

  const platform = /Android/.test(ua)
    ? 'Android'
    : ios.isIos
      ? // An installed app and a browser tab are different things to a
        // farmer looking for the one that went quiet.
        ios.isStandalone
        ? 'iPhone (installed)'
        : 'iPhone'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : 'device';

  return `${browser} on ${platform}`.slice(0, 120);
}

function iosBrowserLabel(browser: IosBrowser): string {
  switch (browser) {
    case 'safari':
      return 'Safari';
    case 'chrome':
      return 'Chrome';
    case 'firefox':
      return 'Firefox';
    case 'edge':
      return 'Edge';
    default:
      return 'Browser';
  }
}

/**
 * VAPID keys travel as base64url; PushManager.subscribe wants raw bytes.
 *
 * Not interchangeable — base64url swaps +/ for -_ and drops padding, so
 * feeding the string straight to atob throws InvalidCharacterError on
 * roughly half of all generated keys, which makes this look intermittent.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');

  const raw = window.atob(base64);

  // Backed by an explicit ArrayBuffer, not the default ArrayBufferLike.
  // applicationServerKey requires a BufferSource over a real ArrayBuffer,
  // and `new Uint8Array(length)` widens to include SharedArrayBuffer,
  // which the DOM types reject.
  const output = new Uint8Array(new ArrayBuffer(raw.length));

  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }

  return output;
}
