import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The order of two calls, which is the whole bug.
 *
 * WebKit requires Notification.requestPermission() to run on a live
 * user gesture and consumes the activation when it prompts. Awaiting
 * anything between the farmer's tap and that call loses the
 * activation, and iOS then resolves 'denied' without ever drawing the
 * prompt. Worse, the denial is permanent: once iOS has resolved
 * denied, script can never prompt again on that device.
 *
 * enablePush() used to await endpoints.getVapidKey() first, on
 * purpose, so a server with no VAPID key could not burn the user's
 * one-shot decision. Sound reasoning that happened to break the
 * feature on every iPhone, while working fine on Android, where
 * Chrome is lenient about activation.
 *
 * A passing suite cannot tell you a prompt did not appear on a real
 * iPhone. What it CAN pin is the ordering that causes it, so that is
 * what these assert: nothing is awaited before the permission call.
 */

const order: string[] = [];
let vapidKey: string | null = 'BBaBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdefghijklmnopqrstuvwxyzAB';

vi.mock('@/lib/api', () => ({
  endpoints: {
    getVapidKey: async () => {
      order.push('getVapidKey');
      // A real round trip. Resolving synchronously would hide the very
      // thing under test, since it is the await that loses the gesture.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { publicKey: vapidKey };
    },
    registerPushDevice: async () => {
      order.push('registerPushDevice');
      return {};
    },
  },
}));

const pushState = {
  permission: 'default' as NotificationPermission,
  subscription: null as unknown,
};

const IPHONE_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';

/**
 * An installed iPhone web app, assembled by hand.
 *
 * The suite runs in node, with no jsdom, so `window` is built here
 * rather than pulling in a DOM just to read four properties. It is
 * stubbed as a real object because push.ts asks `'PushManager' in
 * window`, which needs something to look inside.
 */
function installBrowser(notification?: unknown): void {
  const subscription = {
    endpoint: 'https://web.push.apple.com/abc',
    toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => true,
  };

  const registration = {
    pushManager: {
      getSubscription: async () => pushState.subscription,
      subscribe: async () => {
        order.push('subscribe');
        pushState.subscription = subscription;
        return subscription;
      },
    },
  };

  const navigatorStub = {
    serviceWorker: { ready: Promise.resolve(registration) },
    userAgent: IPHONE_CHROME_UA,
    // Safari's non-standard standalone flag: this is an INSTALLED app,
    // so push is possible and the install hint must not fire.
    standalone: true,
  };

  const notificationStub =
    notification ??
    {
      get permission() {
        return pushState.permission;
      },
      requestPermission: async () => {
        order.push('requestPermission');
        pushState.permission = 'granted';
        return 'granted' as NotificationPermission;
      },
    };

  const windowStub = {
    navigator: navigatorStub,
    matchMedia: () => ({ matches: true }),
    PushManager: class {},
    Notification: notificationStub,
    // urlBase64ToUint8Array decodes the VAPID key through window.atob.
    atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
  };

  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('navigator', navigatorStub);
  vi.stubGlobal('PushManager', windowStub.PushManager);
  vi.stubGlobal('Notification', notificationStub);
}

describe('enablePush asks for permission before awaiting anything', () => {
  beforeEach(async () => {
    order.length = 0;
    vapidKey = 'BBaBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdefghijklmnopqrstuvwxyzAB';
    pushState.permission = 'default';
    pushState.subscription = null;
    installBrowser();

    const { resetPrimedVapidKeyForTests } = await import('@/lib/push');
    resetPrimedVapidKeyForTests();
  });

  it('requests permission first when the key was primed on mount', async () => {
    const { primeVapidKey, enablePush } = await import('@/lib/push');

    // What the Settings card does when it renders.
    await primeVapidKey();
    expect(order).toEqual(['getVapidKey']);

    order.length = 0;
    await enablePush();

    // THE ASSERTION. requestPermission must come first, with no
    // network call ahead of it to eat the gesture.
    expect(order[0]).toBe('requestPermission');
    expect(order).toEqual(['requestPermission', 'subscribe', 'registerPushDevice']);
  });

  it('primes only once, so repeat renders do not refetch', async () => {
    const { primeVapidKey } = await import('@/lib/push');

    await primeVapidKey();
    await primeVapidKey();
    await primeVapidKey();

    expect(order.filter((c) => c === 'getVapidKey')).toHaveLength(1);
  });

  it('shares one request when React mounts the card twice', async () => {
    // StrictMode invokes mount effects twice and both calls start
    // before either resolves. The dev server really did issue two
    // GETs for the key before this was guarded.
    const { primeVapidKey } = await import('@/lib/push');

    await Promise.all([primeVapidKey(), primeVapidKey(), primeVapidKey()]);

    expect(order.filter((c) => c === 'getVapidKey')).toHaveLength(1);
  });

  it('still refuses before prompting when the server has no key', async () => {
    // The original protection, kept. Priming learns the key is absent,
    // so the farmer's one-shot decision is never spent on a feature
    // that cannot work.
    vapidKey = null;

    const { primeVapidKey, enablePush } = await import('@/lib/push');
    await primeVapidKey();

    order.length = 0;
    await expect(enablePush()).rejects.toThrow('not configured on the server');

    expect(order).not.toContain('requestPermission');
  });

  it('falls back to fetching the key when priming never ran', async () => {
    // A tap that beats the prime, or a prime that failed. Permission
    // is asked first regardless; only the key fetch moves.
    const { enablePush } = await import('@/lib/push');

    await enablePush();

    expect(order[0]).toBe('requestPermission');
    expect(order).toContain('getVapidKey');
    expect(order.indexOf('requestPermission')).toBeLessThan(order.indexOf('getVapidKey'));
  });
});

describe('what a denied iPhone is told', () => {
  beforeEach(async () => {
    order.length = 0;
    pushState.permission = 'default';
    pushState.subscription = null;
    installBrowser();

    const { resetPrimedVapidKeyForTests } = await import('@/lib/push');
    resetPrimedVapidKeyForTests();
  });

  it('sends them to the iOS Settings app, not to browser settings', async () => {
    // There is no per-site notification switch in iOS. An installed
    // web app gets its own entry in the iOS Settings app, and that is
    // the only place a denial can be reversed. The old copy sent
    // farmers hunting in Safari for a switch that does not exist.
    installBrowser({
      permission: 'default' as NotificationPermission,
      requestPermission: async () => 'denied' as NotificationPermission,
    });

    const { primeVapidKey, enablePush } = await import('@/lib/push');
    await primeVapidKey();

    await expect(enablePush()).rejects.toThrow(/iOS Settings app/);
    await expect(enablePush()).rejects.not.toThrow(/browser settings/);
  });
});
