/**
 * What an iPhone needs before it can receive a notification.
 *
 * Every browser on iOS runs on WebKit, Chrome and Firefox included, and
 * iOS delivers web push ONLY to a site the user has added to their Home
 * Screen. The restriction is Apple's, not the browser's, so a farmer in
 * a Chrome tab on an iPhone cannot receive a notification no matter
 * what we do server-side. They have to install the app first.
 *
 * This module exists because we got that wrong in a way nobody could
 * see. The install hint lived in one component and tested for Safari by
 * excluding `CriOS`, so the one screen that would have told a
 * Chrome-on-iPhone user to install the app was the one screen they
 * could never see. They tapped a Settings toggle that could not
 * succeed, with nothing on screen explaining why.
 *
 * Detection now lives in one place, and every browser that needs the
 * hint gets it with instructions that match ITS OWN share menu, since
 * Chrome's is not Safari's and wrong instructions are their own dead
 * end.
 */

/** Which iOS browser this is. 'other' covers anything we can't name. */
export type IosBrowser = 'safari' | 'chrome' | 'firefox' | 'edge' | 'other';

export type IosContext = {
  /** An iPhone, iPad or iPod, whatever the browser. */
  isIos: boolean;
  /** Running as an installed Home Screen app, so push is possible. */
  isStandalone: boolean;
  browser: IosBrowser;
  /**
   * True when this is an iOS browser tab: push cannot work here, and
   * installing is the only route to it.
   */
  needsInstall: boolean;
};

export function readIosContext(ua: string, standalone: boolean): IosContext {
  const isIos = /iPad|iPhone|iPod/.test(ua);

  return {
    isIos,
    isStandalone: standalone,
    browser: iosBrowser(ua),
    needsInstall: isIos && !standalone,
  };
}

/**
 * Order matters. Every iOS browser puts "Safari" in its user agent,
 * because they are all WebKit, so Safari can only be identified by
 * ruling the others out. Testing for Safari first matches all of them.
 */
function iosBrowser(ua: string): IosBrowser {
  if (/CriOS/.test(ua)) return 'chrome';
  if (/FxiOS/.test(ua)) return 'firefox';
  if (/EdgiOS/.test(ua)) return 'edge';
  if (/Safari/.test(ua)) return 'safari';

  return 'other';
}

/**
 * How to install, in this browser's own words.
 *
 * Each of these menus is in a different place and the share control is
 * a different shape, so one set of instructions cannot serve them all.
 * Safari's share control is in the toolbar; Chrome and Edge keep theirs
 * behind the three dots; Firefox's is in its own menu.
 */
export function installSteps(browser: IosBrowser): string {
  switch (browser) {
    case 'safari':
      return 'Tap the Share button in the toolbar, then "Add to Home Screen".';
    case 'chrome':
      return 'Tap the three dots at the top right, then Share, then "Add to Home Screen".';
    case 'edge':
      return 'Tap the three dots at the bottom, then Share, then "Add to Home Screen".';
    case 'firefox':
      return 'Open the Firefox menu, tap Share, then "Add to Home Screen".';
    default:
      return 'Open your browser\'s share menu, then choose "Add to Home Screen".';
  }
}

/**
 * The whole explanation, for the Settings card.
 *
 * Says WHY before HOW. A farmer who is told to install an app with no
 * reason given reads it as being fobbed off, especially after tapping a
 * switch that did nothing.
 */
export function installReason(browser: IosBrowser): string {
  const why =
    browser === 'safari'
      ? 'On iPhone, notifications only work once the app is on your Home Screen.'
      : 'On iPhone, notifications only work once the app is on your Home Screen. That is an Apple rule and it applies to every browser, so it is not something this browser can turn on.';

  return `${why} ${installSteps(browser)} Then open it from the Home Screen icon and turn notifications on there.`;
}

/** Live reading from the current window. Safe to call during render. */
export function currentIosContext(): IosContext {
  if (typeof window === 'undefined') {
    return { isIos: false, isStandalone: false, browser: 'other', needsInstall: false };
  }

  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    // Safari's non-standard flag, still the only reliable iOS signal.
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

  return readIosContext(window.navigator.userAgent, standalone);
}
