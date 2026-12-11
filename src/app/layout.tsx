import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Providers } from './providers';
import { SwRegistration } from '@/components/offline/sw-registration';
import { OfflineBanner } from '@/components/offline/offline-banner';
import { IosInstallPrompt } from '@/components/offline/ios-install-prompt';
import { themeScript } from '@/lib/theme';
import './globals.css';

// Roboto Flex — matches the figma source-of-truth. It's a variable
// font so a single file covers every weight from 400→800 used
// across the app (auth pages, dashboard cards, settings toggles,
// wizard buttons), and it is self-hosted either way, so no FOUC and
// no third-party request from the browser at runtime.
//
// SERVED FROM THE REPO, NOT FETCHED AT BUILD TIME. This was
// `next/font/google`, which downloads the font from Google during
// every build and parses the CSS it gets back. When that request is
// rate-limited or dropped, the parse hits null and the whole build
// dies with "Cannot read properties of null (reading '1')" out of
// @next/font's loader, nowhere near any code anyone changed.
//
// That is a third-party service sitting in the path of every
// release, and it fails at the worst possible time: when something
// is being deployed. It took a Vercel build down on a pull request
// that changed twelve lines of a pond screen.
//
// The file is the latin subset of the same variable face, the exact
// bytes `next/font/google` was fetching, carrying the full 100–1000
// weight axis. Nothing about the rendering changes; the build just
// stops depending on anyone else being up.
const robotoFlex = localFont({
  src: './fonts/roboto-flex-latin.woff2',
  // The axis the file actually carries. Declared so the browser
  // synthesises nothing: an undeclared range makes it fake the
  // bolder weights by smearing the 400, which looks subtly wrong
  // on exactly the headings and buttons that use them.
  weight: '100 1000',
  style: 'normal',
  display: 'swap',
  variable: '--font-roboto-flex',
});

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? 'Farm Support Innovation';

export const metadata: Metadata = {
  title: { default: appName, template: `%s · ${appName}` },
  description:
    'Manage your poultry farm with ease. Track flocks, vaccinations, feed and finances. Works online and offline, built for African poultry farmers.',
  applicationName: appName,
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Farm Support Innovation',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
    email: false,
    address: false,
  },
  icons: {
    icon: [
      { url: '/logo.png', type: 'image/png' },
      { url: '/logo.svg', type: 'image/svg+xml' },
    ],
    apple: '/logo.png',
    shortcut: '/logo.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#15a34a',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning because the inline script below stamps
    // data-theme on this element before React hydrates, so the server's
    // markup and the client's necessarily differ by that one attribute.
    // Suppressing it here is scoped to <html> and does not hide a
    // mismatch anywhere else in the tree.
    <html lang="en" className={robotoFlex.variable} suppressHydrationWarning>
      <head>
        {/*
          Resolve the theme BEFORE the first paint.

          This has to be an inline, blocking script. Anything deferred
          — a module, an effect, a provider — runs after the browser
          has already painted, so every dark-mode viewer would get a
          white flash on every navigation. A flash at 5am in a dark
          room is the thing people actually complain about, and it is
          worse than having no dark mode at all.

          The content is a constant from lib/theme.ts with no user
          input anywhere near it.
        */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* iOS-specific PWA hints (Next.js metadata covers most of this,
            but a couple of older bits live outside the metadata API). */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Farm Support Innovation" />
        <meta name="mobile-web-app-capable" content="yes" />
        {/* Safari + iOS pinned-tab colour. */}
        <link rel="mask-icon" href="/logo.svg" color="#15a34a" />
        {/* The browser chrome follows the theme too: the address bar
            on Android and the status bar on iOS. Without these the
            app goes dark and the frame around it stays white. */}
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#eff1f3" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c1310" />
      </head>
      <body className="min-h-screen antialiased">
        <SwRegistration />
        <OfflineBanner />
        <Providers>{children}</Providers>
        <IosInstallPrompt />
      </body>
    </html>
  );
}
