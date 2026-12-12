import { describe, expect, it } from 'vitest';

import {
  installReason,
  installSteps,
  readIosContext,
  type IosBrowser,
} from '@/lib/ios-install';

/**
 * Real user agents. The whole bug this file guards against came from
 * reasoning about iOS user agents from memory instead of against the
 * actual strings, so the strings are the fixtures.
 *
 * Note what they all have in common: every one contains "Safari",
 * because every browser on iOS is WebKit. Testing for Safari first
 * matches all of them, which is exactly how Chrome ended up classed as
 * "not Safari, so not iOS enough to warn".
 */
const UA = {
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  firefoxIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  edgeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0.2903.76 Mobile/15E148 Safari/605.1.15',
  safariIpad:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  chromeDesktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
} as const;

describe('every iOS browser needs the install hint', () => {
  it('warns Chrome on iPhone, which it never used to', () => {
    // The reported bug. A farmer on Chrome tapped the notifications
    // toggle, nothing happened, and no screen in the app ever
    // mentioned the Home Screen.
    const ctx = readIosContext(UA.chromeIphone, false);

    expect(ctx.isIos).toBe(true);
    expect(ctx.browser).toBe('chrome');
    expect(ctx.needsInstall).toBe(true);
  });

  it.each<[string, string, IosBrowser]>([
    ['Safari on iPhone', UA.safariIphone, 'safari'],
    ['Chrome on iPhone', UA.chromeIphone, 'chrome'],
    ['Firefox on iPhone', UA.firefoxIphone, 'firefox'],
    ['Edge on iPhone', UA.edgeIphone, 'edge'],
    ['Safari on iPad', UA.safariIpad, 'safari'],
  ])('names %s and asks it to install', (_label, ua, browser) => {
    const ctx = readIosContext(ua, false);

    expect(ctx.browser).toBe(browser);
    expect(ctx.needsInstall).toBe(true);
  });

  it('stops asking once the app is installed', () => {
    const ctx = readIosContext(UA.chromeIphone, true);

    expect(ctx.isStandalone).toBe(true);
    expect(ctx.needsInstall).toBe(false);
  });

  it('leaves Android and desktop alone', () => {
    for (const ua of [UA.chromeAndroid, UA.chromeDesktop]) {
      const ctx = readIosContext(ua, false);

      expect(ctx.isIos).toBe(false);
      expect(ctx.needsInstall).toBe(false);
    }
  });
});

describe('the instructions match the browser the farmer is holding', () => {
  it('sends Safari to the toolbar and Chrome to the three dots', () => {
    // Safari's share control is in the toolbar; Chrome's is behind the
    // menu. Giving either one the other's instructions is its own dead
    // end, which is why the old code excluded Chrome rather than
    // writing for it.
    expect(installSteps('safari')).toContain('Share button in the toolbar');
    expect(installSteps('chrome')).toContain('three dots');
  });

  it('gives every browser a distinct route, never a copied one', () => {
    const browsers: IosBrowser[] = ['safari', 'chrome', 'firefox', 'edge', 'other'];
    const steps = browsers.map((b) => installSteps(b));

    expect(new Set(steps).size).toBe(browsers.length);
  });

  it('always names the Home Screen, whatever the browser', () => {
    for (const browser of ['safari', 'chrome', 'firefox', 'edge', 'other'] as IosBrowser[]) {
      expect(installSteps(browser)).toContain('Add to Home Screen');
    }
  });
});

describe('the explanation says why, not just how', () => {
  it('tells a non-Safari browser that this is Apple\'s rule, not a setting it is missing', () => {
    // Otherwise it reads as "your browser is inferior, use Safari",
    // and the farmer goes looking for a switch in Chrome that cannot
    // exist.
    const reason = installReason('chrome');

    expect(reason).toContain('Apple rule');
    expect(reason).toContain('every browser');
    expect(reason).toContain('three dots');
  });

  it('does not lecture Safari about other browsers', () => {
    expect(installReason('safari')).not.toContain('Apple rule');
  });

  it('never uses an em dash, which reads as machine-written', () => {
    for (const browser of ['safari', 'chrome', 'firefox', 'edge', 'other'] as IosBrowser[]) {
      expect(installReason(browser)).not.toContain('—');
      expect(installSteps(browser)).not.toContain('—');
    }
  });
});
