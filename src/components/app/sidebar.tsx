'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { ruleForPath, usePermissions } from '@/lib/access';
import { cn } from '@/lib/utils';
import { navGroupsFor, type NavItem } from '@/lib/nav';
import { useVertical } from '@/lib/vertical';

/**
 * Sidebar — mirrors the mobile Menu screen sections so the IA
 * (Farmspeak / Account / Shop / Customer support) is consistent across
 * surfaces. Desktop only — phones use the mobile drawer with the same
 * grouping flattened.
 */

export function Sidebar() {
  const p = usePermissions();

  // Filter every nav item against the route-access table so a staff
  // user without staff_manage.view never even SEES "Users", a non-
  // billing user never sees "Subscription", etc. Loading state keeps
  // the original list — we deny on routes, not on the rail itself,
  // because hiding everything during the initial fetch would jitter
  // the layout. The route guards on each page are the safety net.
  // The nav a cold store needs is a different list, not the poultry
  // one with items greyed out — see navGroupsFor().
  const { vertical } = useVertical();
  const groups = navGroupsFor(vertical);

  const visibleGroups = p.loading
    ? groups
    : groups
        .map((g) => ({
          ...g,
          items: g.items.filter((it) => p.satisfies(ruleForPath(it.href) ?? { openToMembers: true })),
        }))
        .filter((g) => g.items.length > 0);

  // sticky top-0 + self-start pins the rail to the viewport while the
  // main column scrolls — without these, the sidebar inherits the page
  // flow and scrolls away as the dashboard content grows tall.
  return (
    <aside className="sticky top-0 hidden h-screen w-[260px] shrink-0 flex-col self-start border-r border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] lg:flex">
      {/* Sidebar logo block — same proportions as the super-admin
          sidebar: the logo (cloud + bird + wordmark) takes a generous
          ~160px width centred at the top of the rail. */}
      <div className="flex h-[136px] items-center justify-center px-5 pt-3">
        <Link href="/home" aria-label="Dashboard" className="inline-flex items-center">
          <Logo size={160} />
        </Link>
      </div>

      {/* mt-2 here adds breathing room between the logo block above and
          the first nav item — without it the highlight on "Dashboard"
          butts directly against the logo. */}
      <nav className="flex-1 overflow-y-auto px-3 pb-6 pt-4">
        {visibleGroups.map((group, gi) => (
          <div key={group.heading ?? `g-${gi}`} className={gi > 0 ? 'mt-5' : ''}>
            {group.heading && (
              <p className="mb-1 px-3 text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
                {group.heading}
              </p>
            )}
            {group.items.map((item) => <SidebarLink key={item.href} {...item} />)}
          </div>
        ))}
      </nav>

      <div className="border-t border-[var(--color-brand-border)] px-5 py-3">
        <p className="text-[0.625rem] uppercase tracking-[0.18em] text-[var(--color-brand-muted-soft)]">
          FS Innovation is registered in Nigeria
        </p>
      </div>
    </aside>
  );
}

function SidebarLink({ href, label, icon: Icon, beta }: NavItem) {
  const pathname = usePathname();
  const active = pathname === href || (href !== '/home' && pathname?.startsWith(href));
  return (
    <Link
      href={href}
      className={cn(
        'group flex h-10 items-center gap-2.5 rounded-lg px-3 text-[0.8125rem] font-medium transition-colors',
        /* THE ACTIVE ITEM CARRIES THE VERTICAL'S ACCENT. This is the
           one element on every screen, so it is the cheapest place to
           tell a farmer which farm they are looking at, and it costs
           them no reading. The deep-on-accent pairing is measured for
           all five verticals in both themes: at least 4.5:1 light and
           7:1 dark. See globals.css and styles/dark.css. */
        active
          ? 'bg-[var(--color-vertical-accent)] text-[var(--color-vertical-deep)]'
          : 'text-[var(--color-brand-fg-soft)] hover:bg-[var(--color-brand-surface-soft)]',
      )}
    >
      <span
        className={cn(
          'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors',
          active
            ? 'bg-[var(--color-vertical-primary)]/15 text-[var(--color-vertical-deep)]'
            : 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)] group-hover:bg-[var(--color-brand-surface)]',
        )}
      >
        <Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
      </span>
      <span className="flex-1 truncate">{label}</span>
      {beta && (
        <span className="shrink-0 rounded-full border border-[var(--color-brand-primary)]/35 px-1.5 py-px text-[0.59375rem] font-bold uppercase tracking-wide text-[var(--color-brand-primary-deep)]">
          Beta
        </span>
      )}
      <ChevronRight
        className={cn(
          'h-3.5 w-3.5 shrink-0 transition-opacity',
          active ? 'opacity-100 text-[var(--color-vertical-deep)]' : 'opacity-0 group-hover:opacity-60',
        )}
      />
    </Link>
  );
}
