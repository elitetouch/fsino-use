'use client';

/**
 * Access-control engine for the farmer app.
 *
 * Backend is the authoritative line (farm.perm:<key> middleware) — this
 * module mirrors that policy on the frontend so we can:
 *
 *   1. Filter nav items so users never see a tab they can't open.
 *   2. Hide action buttons (Create / Edit / Delete) on every page.
 *   3. Render a friendly "no access" panel instead of 403'd content
 *      when a user deep-links to a route they shouldn't reach.
 *
 * Single source of truth: this file owns the route → permission table,
 * the role → bypass rules, and the React surface (hook + components).
 *
 * If a permission key is added to the backend, add it here too:
 *   - PERMISSION_GROUPS in lib/permissions.ts (the user-facing label)
 *   - ROUTE_ACCESS below (which routes require it)
 *   - Any Gate / can() call sites that need it
 *
 * The backend NEVER trusts this file. Every API call still goes through
 * RequireFarmPermission middleware; this file is purely UX.
 */

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ShieldOff, Home } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { endpoints, type FarmDto } from './api';
import { useCurrentFarmId } from './farm-context';
import { listFarmsOffline } from './offline/farms';
import { normalisePermissions, type FarmRole } from './permissions';

/* ------------------------------------------------------------------ */
/*  Types & constants                                                  */
/* ------------------------------------------------------------------ */

/** Permission keys — must match backend farm.perm:<key>. */
export type PermissionKey =
  | 'pens.view' | 'pens.create' | 'pens.update' | 'pens.archive'
  | 'flocks.view' | 'flocks.create' | 'flocks.renew' | 'flocks.archive'
  | 'flocks.records.create' | 'flocks.records.update'
  | 'expenses.view' | 'expenses.record'
  | 'sales.view' | 'sales.record'
  | 'settings.view' | 'settings.update' | 'preferences.update'
  | 'staff_manage.view' | 'staff_manage.create' | 'staff_manage.update' | 'staff_manage.delete'
  | 'billing.manage';

/**
 * Route-access table.
 *
 * Each rule names the permission(s) needed to even SEE the page. Routes
 * not listed here are open to any authenticated farm member.
 *
 * Special values:
 *   { ownerOnly: true } — only role === 'owner' may enter
 *   { anyOf: [...]    } — any one of these perms suffices
 *
 * The matcher is longest-prefix, so /pens/abc-123 inherits /pens.
 */
export type AccessRule =
  | { perm: PermissionKey }
  | { anyOf: PermissionKey[] }
  | { ownerOnly: true }
  | { openToMembers: true };

export const ROUTE_ACCESS: Array<{ path: string; rule: AccessRule }> = [
  // Dashboard / generic
  { path: '/home',         rule: { openToMembers: true } },
  { path: '/reports',      rule: { openToMembers: true } },

  // Account-level — any member can switch farms / edit their profile
  { path: '/farms',        rule: { openToMembers: true } },
  { path: '/profile',      rule: { openToMembers: true } },
  { path: '/menu',         rule: { openToMembers: true } },

  // Pens & flocks
  { path: '/pens-flocks',  rule: { anyOf: ['pens.view', 'flocks.view'] } },
  { path: '/pens',         rule: { perm: 'pens.view' } },
  { path: '/flocks',       rule: { perm: 'flocks.view' } },
  { path: '/cycles',       rule: { perm: 'flocks.view' } },

  // Disease diagnosis. Matches the backend's farm.perm:flocks.view on
  // POST /diagnoses — without this entry the matcher defaults to
  // openToMembers, so a member lacking flocks.view would see "Check
  // droppings" in the nav, take a photo, wait, and only then be
  // refused by the API.
  { path: '/diagnose',     rule: { perm: 'flocks.view' } },
  // NB: /cycles/<id>/record (the add-record wizard) inherits the
  // /cycles flocks.view rule above via the longest-prefix matcher,
  // since the matcher doesn't expand `[id]` slugs. That's fine in
  // practice — every entry point (dashboard "Log", cycle-detail
  // "Add record") is already wrapped in <Gate perm="flocks.records.create">,
  // and the backend POST is gated by farm.perm:flocks.records.create.
  // A user without write perm could reach the wizard URL by typing
  // it, but each Save would 403 server-side.

  // Setup flows — write actions
  { path: '/setup/pens',   rule: { perm: 'pens.create' } },
  { path: '/setup/flocks', rule: { perm: 'flocks.create' } },
  // /setup/farm is owner-bound; the dedicated guard there enforces it.

  // Team + settings + billing
  { path: '/users',        rule: { perm: 'staff_manage.view' } },
  // Settings is structured as a menu hub + sub-pages. The hub itself
  // is open to anyone with either permission; the personal sub-pages
  // require preferences.update; the farm-wide sub-pages require
  // settings.view (with settings.update gating writes inside the page).
  { path: '/settings',                  rule: { anyOf: ['settings.view', 'preferences.update'] } },
  { path: '/settings/dashboard',        rule: { perm: 'preferences.update' } },
  { path: '/settings/daily-record',     rule: { perm: 'preferences.update' } },
  { path: '/settings/finance',          rule: { perm: 'preferences.update' } },
  { path: '/settings/notifications',    rule: { perm: 'preferences.update' } },
  { path: '/settings/farm/daily-record', rule: { perm: 'settings.view' } },
  { path: '/settings/farm/notifications', rule: { perm: 'settings.view' } },
  { path: '/wallet',       rule: { openToMembers: true } },        // anyone can see the balance
  { path: '/subscription', rule: { perm: 'billing.manage' } },     // only billing-managers see purchases

  // Money-out ledger. Read requires expenses.view; the write button
  // inside the page is separately gated by expenses.record so a
  // read-only auditor can browse without a stray "Add expense" CTA.
  { path: '/expenses',     rule: { perm: 'expenses.view' } },

  // Money-in ledger. Same shape as /expenses above: the page is gated on
  // sales.view so a read-only finance auditor can browse, while logging
  // a sale and pricing an unpriced one are separately gated on
  // sales.record inside the page.
  { path: '/sales',        rule: { perm: 'sales.view' } },

  // Storefront / static
  { path: '/shop',         rule: { openToMembers: true } },
  // '/about' is not here: it left the (app) group for (marketing) so it
  // can be read without an account. These rules are only consulted by
  // the (app) layout, so an entry for it would be dead config.
  { path: '/contact',      rule: { openToMembers: true } },
  { path: '/community',    rule: { openToMembers: true } },
];

/** Longest-prefix match against the access table. */
export function ruleForPath(pathname: string | null | undefined): AccessRule | null {
  if (!pathname) return null;
  const hit = ROUTE_ACCESS
    .filter((r) => pathname === r.path || pathname.startsWith(`${r.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return hit?.rule ?? { openToMembers: true };
}

/* ------------------------------------------------------------------ */
/*  Permissions state hook                                             */
/* ------------------------------------------------------------------ */

export interface MembershipState {
  /** True while the farms query is in flight — UI should defer decisions. */
  loading: boolean;
  /**
   * True when membership could not be determined at all — typically
   * offline with nothing cached. NOT the same as `outsider`, which
   * means we asked and the answer was no.
   */
  unknown: boolean;
  /** True if the user has NO membership at all on the active farm. */
  outsider: boolean;
  /** Active farm (current farm id matched against farms list). */
  farm: FarmDto | undefined;
  /** Role on the active farm, or null if outsider. */
  role: FarmRole | null;
  /** Flat-dot permission keys granted on the active farm. */
  perms: Record<string, true>;

  /**
   * Authoritative check — does the user satisfy `key`?
   * Owners and managers bypass (matching server behaviour).
   * Staff need the explicit key.
   */
  can: (key: PermissionKey) => boolean;

  /** True if any of `keys` are satisfied. */
  canAny: (keys: PermissionKey[]) => boolean;

  /** True if all of `keys` are satisfied. */
  canAll: (keys: PermissionKey[]) => boolean;

  /** Evaluate an AccessRule (used by the route guard + nav filter). */
  satisfies: (rule: AccessRule) => boolean;

  /** Role helpers — match server semantics. */
  isOwner: boolean;
  isManager: boolean;
  isStaff: boolean;
}

/**
 * Reactive permission state for the active farm.
 *
 * Wrap the result around an empty-permissions guard while loading — the
 * default everything-denied stance prevents flash-of-protected-content
 * when a staff user lands on a page mid-fetch.
 */
export function usePermissions(): MembershipState {
  const farmId = useCurrentFarmId();
  const farms = useQuery({
    queryKey: ['farms'],
    /**
     * Offline-aware, and this is load-bearing rather than an
     * optimisation.
     *
     * This call decides whether the farmer may see ANY permission-
     * gated page. When it was a plain network request, going offline
     * made it fail, which left `farm` undefined, which made
     * `satisfies()` return false, which showed "You don't have access
     * to this page" on every screen. An app that queues records
     * offline was locking people out of the screens that write them.
     *
     * Served from the offline cache instead, so the last known
     * membership keeps answering while there is no signal.
     */
    queryFn: () => listFarmsOffline(),
    staleTime: 60_000,
    // Retrying a request that cannot succeed just delays the fall
    // back to cache.
    retry: false,
  });

  return useMemo<MembershipState>(() => {
    const list = farms.data?.farms ?? [];
    const farm = list.find((f) => f.id === farmId) ?? list[0];
    const role = (farm?.membership?.role ?? null) as FarmRole | null;
    const rawPerms = farm?.membership?.permissions ?? null;
    const perms = rawPerms ? normalisePermissions(rawPerms) : {};

    const isOwner = role === 'owner';
    const isManager = role === 'manager';
    const isStaff = role === 'staff';

    const can = (key: PermissionKey): boolean => {
      if (!farm || !role) return false;
      // Server: RequireFarmPermission bypasses for owner/manager.
      if (isOwner || isManager) return true;
      return perms[key] === true;
    };

    const canAny = (keys: PermissionKey[]) => keys.some(can);
    const canAll = (keys: PermissionKey[]) => keys.every(can);

    const satisfies = (rule: AccessRule): boolean => {
      if (!farm || !role) return false;
      if ('openToMembers' in rule) return true;          // any active member
      if ('ownerOnly' in rule) return isOwner;
      if ('perm' in rule) return can(rule.perm);
      if ('anyOf' in rule) return canAny(rule.anyOf);
      return false;
    };

    return {
      loading: farms.isLoading || farms.isFetching && !farms.data,
      /**
       * We could not find out, as opposed to we found out and the
       * answer is no.
       *
       * Collapsing these two was the bug: offline with nothing cached,
       * the lookup fails and the farmer is told they lack permission,
       * which is both false and unfixable from their end. A guard must
       * never report a missing answer as a refusal.
       */
      unknown: !farms.data && !farms.isLoading,
      outsider: !!farms.data && !farm,
      farm,
      role,
      perms,
      can, canAny, canAll, satisfies,
      isOwner, isManager, isStaff,
    };
  }, [farms.data, farms.isLoading, farms.isFetching, farmId]);
}

/* ------------------------------------------------------------------ */
/*  <Gate> — inline guard for buttons / sections                       */
/* ------------------------------------------------------------------ */

type GateProps =
  | { perm: PermissionKey; anyOf?: never; ownerOnly?: never; children: React.ReactNode; fallback?: React.ReactNode }
  | { anyOf: PermissionKey[]; perm?: never; ownerOnly?: never; children: React.ReactNode; fallback?: React.ReactNode }
  | { ownerOnly: true; perm?: never; anyOf?: never; children: React.ReactNode; fallback?: React.ReactNode };

/**
 * Conditional render — `<Gate perm="pens.create"><Button>...</Button></Gate>`.
 *
 * Loading state: renders the fallback (or null) until the membership
 * query resolves, so we never flash a Create button to a staff user.
 */
export function Gate(props: GateProps): React.ReactElement | null {
  const { children, fallback = null } = props;
  const p = usePermissions();

  if (p.loading) return <>{fallback}</>;

  let ok = false;
  if ('perm' in props && props.perm) ok = p.can(props.perm);
  else if ('anyOf' in props && props.anyOf) ok = p.canAny(props.anyOf);
  else if ('ownerOnly' in props && props.ownerOnly) ok = p.isOwner;

  return ok ? <>{children}</> : <>{fallback}</>;
}

/* ------------------------------------------------------------------ */
/*  <AccessGuard> — page-level wrap                                    */
/* ------------------------------------------------------------------ */

interface AccessGuardProps {
  /** Single perm shortcut. */
  perm?: PermissionKey;
  /** Any-of-many shortcut. */
  anyOf?: PermissionKey[];
  /** Owner-only shortcut. */
  ownerOnly?: boolean;
  /** Or pass the full rule (used by the layout-level matcher). */
  rule?: AccessRule;
  children: React.ReactNode;
}

/**
 * Page-level access guard.
 *
 * Use at the top of each protected page. Renders a friendly
 * not-authorised panel if the current user doesn't satisfy the rule,
 * instead of letting them hit API 403s further down. Loading state
 * shows nothing (the surrounding layout already has its own skeleton).
 */
export function AccessGuard({ perm, anyOf, ownerOnly, rule, children }: AccessGuardProps) {
  const p = usePermissions();
  const router = useRouter();
  const pathname = usePathname();

  // A brand-new signup has zero farm memberships. Every ROUTE_ACCESS
  // rule fails for them (satisfies() requires farm+role to be set), so
  // without special handling they'd land on /home, see "You don't have
  // access to this page", and be stuck. The right move is to bounce
  // them straight into /setup/farm — the only place they can act.
  const inSetupFarm = pathname === '/setup/farm' || pathname?.startsWith('/setup/farm/');

  useEffect(() => {
    // `unknown` must not trigger this. Bouncing an offline farmer with
    // a cold cache into farm setup would look like their farm had
    // vanished.
    if (!p.loading && !p.unknown && p.outsider && !inSetupFarm) {
      router.replace('/setup/farm');
    }
  }, [p.loading, p.unknown, p.outsider, inSetupFarm, router]);

  // Offline and nothing cached: say so, and offer a retry. Telling
  // someone they lack permission when we simply could not ask is both
  // false and impossible for them to act on.
  if (p.unknown) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center p-6">
        <div className="max-w-sm rounded-2xl bg-[var(--color-brand-surface)] p-6 text-center shadow-sm">
          <p className="text-base font-bold text-[var(--color-brand-fg)]">
            Can&rsquo;t load this page offline yet
          </p>
          <p className="mt-2 text-sm text-[var(--color-brand-muted)]">
            Open this page once while you have signal and it will work offline
            afterwards. Anything you have already recorded is safe and will
            upload by itself.
          </p>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="mt-4 rounded-full bg-[var(--color-brand-primary)] px-4 py-2 text-sm font-semibold text-[var(--color-brand-on-primary)]"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (p.loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-brand-border)] border-t-[var(--color-brand-primary)]" />
      </div>
    );
  }

  // Outsider case: only /setup/farm is allowed to render. Everything
  // else shows the same spinner while the redirect in the effect above
  // takes effect.
  if (p.outsider) {
    if (inSetupFarm) return <>{children}</>;
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-brand-border)] border-t-[var(--color-brand-primary)]" />
      </div>
    );
  }

  const resolved: AccessRule =
    rule
      ? rule
      : perm
        ? { perm }
        : anyOf
          ? { anyOf }
          : ownerOnly
            ? { ownerOnly: true }
            : { openToMembers: true };

  if (p.satisfies(resolved)) return <>{children}</>;

  return <NotAuthorisedPanel role={p.role} />;
}

function NotAuthorisedPanel({ role }: { role: FarmRole | null }) {
  return (
    <div className="mx-auto max-w-[520px] py-10">
      <div className="rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-8 text-center shadow-[0_8px_30px_-12px_rgba(15,80,30,0.10)]">
        <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <ShieldOff className="h-5 w-5" />
        </span>
        <h1 className="mt-4 text-[1.125rem] font-extrabold tracking-tight text-[var(--color-brand-fg)]">
          You don&rsquo;t have access to this page
        </h1>
        <p className="mt-1.5 text-[0.8125rem] text-[var(--color-brand-muted)]">
          {role === 'staff'
            ? 'Your current permissions on this farm don’t include this section. Ask the farm owner to grant you access if you need it.'
            : 'You don’t have permission to view this page on this farm.'}
        </p>
        <Button asChild size="sm" className="mt-5 h-9">
          <Link href="/home">
            <Home className="h-3.5 w-3.5" />
            Back to dashboard
          </Link>
        </Button>
      </div>
    </div>
  );
}
