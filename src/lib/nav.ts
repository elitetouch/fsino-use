import {
  BarChart3, Bird, CreditCard, FileText, Droplets,
  Fish, Info, LayoutDashboard, MessageCircle, Package, Phone, Receipt, Settings, Snowflake, Stethoscope, Tractor, TrendingUp, User, Users2, Wallet, Warehouse,
} from 'lucide-react';
import { DEFAULT_VERTICAL, type Vertical } from '@/lib/vertical';

/**
 * The single navigation definition.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * This list used to be duplicated, verbatim, in sidebar.tsx and
 * mobile-drawer.tsx. The copies drifted the first time anything was
 * added: "Disease check" went into the desktop sidebar and not the
 * mobile drawer, so the entire feature was invisible to phone users —
 * who are most of the user base, on a farm, holding the camera.
 *
 * Two lists that must stay identical will not stay identical. One list,
 * two renderers.
 */

export type NavItem = {
  href: string;
  label: string;
  icon: React.ElementType;
  /**
   * Marks a feature that is live but unfinished, rendered as a small
   * pill beside the label.
   *
   * Not decoration: disease check has been observed both refusing
   * genuine droppings and, before its guards were fixed, confidently
   * diagnosing a photograph of groceries. Farmers need to know the
   * answer is provisional BEFORE they act on it.
   */
  beta?: boolean;
};

export type NavGroup = {
  heading?: string;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    // No heading on the first group — the brand block above it already
    // identifies the workspace, and a label there crowds the logo.
    items: [
      { href: '/home', label: 'Dashboard', icon: LayoutDashboard },
      // Sits in the first group deliberately. Someone opening this has
      // already seen something wrong with their birds; burying a health
      // check under "Account" costs minutes that matter.
      { href: '/diagnose', label: 'Disease check', icon: Stethoscope, beta: true },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    heading: 'Account',
    items: [
      { href: '/farms', label: 'Farms', icon: Tractor },
      { href: '/profile', label: 'Profile', icon: User },
      { href: '/pens-flocks', label: 'Pens and flocks', icon: Bird },
      { href: '/users', label: 'Users', icon: Users2 },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/wallet', label: 'Wallet', icon: Wallet },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/sales', label: 'Sales', icon: TrendingUp },
      { href: '/subscription', label: 'Subscription', icon: CreditCard },
    ],
  },
  // Shop / Pen accessories — hidden until the storefront can fulfil
  // orders. Route and page stay live for direct links.
  {
    heading: 'Customer support',
    items: [
      { href: '/about', label: 'About this app', icon: Info },
      { href: '/contact', label: 'Contact us', icon: Phone },
      { href: '/community', label: 'WhatsApp community', icon: MessageCircle },
    ],
  },
];

/**
 * Cold chain's navigation.
 *
 * Not the poultry list with items hidden — a different list. A cold
 * store has no flock to place, no bird to diagnose, no breed report to
 * run, and no token to spend; leaving those greyed out would say the
 * product is for someone else and this operator is using the cut-down
 * version. What they do have is rooms, stock and a breach report.
 *
 * Expenses stays: diesel for the generator is the operator's largest
 * controllable cost, and the reason several of them will log anything
 * at all. Sales and Wallet go: nothing is sold per bird here, and
 * billing is on device subscription rather than tokens.
 */
const COLD_CHAIN_GROUPS: NavGroup[] = [
  {
    items: [
      { href: '/cold-rooms', label: 'Cold rooms', icon: Snowflake },
      { href: '/cold-chain/batches', label: 'Stock in store', icon: Package },
      { href: '/cold-chain/report', label: 'Breach report', icon: FileText },
    ],
  },
  {
    heading: 'Account',
    items: [
      { href: '/farms', label: 'Farms', icon: Tractor },
      { href: '/profile', label: 'Profile', icon: User },
      { href: '/users', label: 'Users', icon: Users2 },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/subscription', label: 'Subscription', icon: CreditCard },
    ],
  },
  {
    heading: 'Customer support',
    items: [
      { href: '/about', label: 'About this app', icon: Info },
      { href: '/contact', label: 'Contact us', icon: Phone },
      { href: '/community', label: 'WhatsApp community', icon: MessageCircle },
    ],
  },
];

/**
 * Greenhouse's navigation.
 *
 * Like cold chain, a different list rather than the poultry one with
 * items hidden. A grower has bays and crops; they have no bird to
 * diagnose, no breed report to run and no token to spend, and billing
 * is on device subscription rather than per bird — so Disease check,
 * Wallet and Sales go rather than sit greyed out.
 *
 * Expenses stays for the same reason it stays for cold chain: it is
 * the cost the grower actually controls and the thing they will log.
 */
const GREENHOUSE_GROUPS: NavGroup[] = [
  {
    items: [
      { href: '/greenhouse', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/pens', label: 'Bays', icon: Warehouse },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    heading: 'Account',
    items: [
      { href: '/farms', label: 'Farms', icon: Tractor },
      { href: '/profile', label: 'Profile', icon: User },
      { href: '/users', label: 'Users', icon: Users2 },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/subscription', label: 'Subscription', icon: CreditCard },
    ],
  },
  {
    heading: 'Customer support',
    items: [
      { href: '/about', label: 'About this app', icon: Info },
      { href: '/contact', label: 'Contact us', icon: Phone },
      { href: '/community', label: 'WhatsApp community', icon: MessageCircle },
    ],
  },
];

/**
 * The navigation for a given vertical.
 *
 * Irrigation and aquaculture still keep the poultry shape, because
 * their screens are not built yet and a menu of links that go nowhere
 * is worse than the one the farmer already knows.
 */
/**
 * Aquaculture's navigation.
 *
 * It was falling through to the poultry list, which is how a fish
 * farmer ended up with "Pens and flocks" in their sidebar and a
 * disease checker trained on chickens. Cold chain and greenhouse each
 * got their own list when they were built; this one was missed, and
 * the vertical shipped without it.
 *
 * Not the poultry list relabelled. Two items are gone rather than
 * renamed:
 *
 * Disease check is a model trained on poultry photographs. Pointing
 * a fish farmer at it would not give them a wrong answer about fish,
 * it would give them a confident answer about a chicken disease,
 * which is worse.
 *
 * Wallet goes because aquaculture is usesTokens: false — billing is
 * on device subscription, so there is no per-bird token balance to
 * show. Same call as cold chain.
 *
 * Sales stays: a pond is harvested and sold, which is the whole
 * point of stocking it.
 */
const AQUACULTURE_GROUPS: NavGroup[] = [
  {
    items: [
      { href: '/ponds', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    heading: 'Account',
    items: [
      { href: '/farms', label: 'Farms', icon: Tractor },
      { href: '/profile', label: 'Profile', icon: User },
      // Same route as poultry's "Pens and flocks": one screen that
      // lists the units and the cycles in them. Only the words differ,
      // and the page reads them from the vertical config.
      { href: '/pens-flocks', label: 'Ponds and stock batches', icon: Fish },
      { href: '/users', label: 'Users', icon: Users2 },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/sales', label: 'Sales', icon: TrendingUp },
      { href: '/subscription', label: 'Subscription', icon: CreditCard },
    ],
  },
  {
    heading: 'Customer support',
    items: [
      { href: '/about', label: 'About this app', icon: Info },
      { href: '/contact', label: 'Contact us', icon: Phone },
      { href: '/community', label: 'WhatsApp community', icon: MessageCircle },
    ],
  },
];


/**
 * Irrigation.
 *
 * WHY THIS EXISTS. There was no irrigation menu. navGroupsFor ended
 * in `return NAV_GROUPS`, so irrigation fell through to poultry's
 * sidebar in full: Disease check, Wallet, Shop, the lot. Nobody chose
 * that; it is just what a default does to the vertical nobody got to.
 *
 * The exhaustive map below is what stops it happening to the next
 * vertical: leave one out and the build fails, instead of quietly
 * serving poultry's menu.
 */
const IRRIGATION_GROUPS: NavGroup[] = [
  {
    items: [
      { href: '/home', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    heading: 'Account',
    items: [
      { href: '/farms', label: 'Farms', icon: Tractor },
      { href: '/profile', label: 'Profile', icon: User },
      { href: '/pens-flocks', label: 'Plots and crops', icon: Droplets },
      { href: '/users', label: 'Users', icon: Users2 },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/sales', label: 'Sales', icon: TrendingUp },
      { href: '/subscription', label: 'Subscription', icon: CreditCard },
    ],
  },
  {
    heading: 'Customer support',
    items: [
      { href: '/about', label: 'About this app', icon: Info },
      { href: '/contact', label: 'Contact us', icon: Phone },
      { href: '/community', label: 'WhatsApp community', icon: MessageCircle },
    ],
  },
];

/**
 * Every vertical's menu, exhaustively.
 *
 * A Record keyed by Vertical rather than a chain of ifs ending in a
 * default: TypeScript now fails the build when a vertical is added
 * without a menu, which is how irrigation came to be served poultry's.
 * A missing menu should be a compile error, not a silent fall-through
 * that ships Disease check to a tomato farm.
 */
const GROUPS_BY_VERTICAL: Record<Vertical, NavGroup[]> = {
  poultry: NAV_GROUPS,
  cold_chain: COLD_CHAIN_GROUPS,
  greenhouse: GREENHOUSE_GROUPS,
  aquaculture: AQUACULTURE_GROUPS,
  irrigation: IRRIGATION_GROUPS,
};

export function navGroupsFor(vertical: Vertical = DEFAULT_VERTICAL): NavGroup[] {
  return GROUPS_BY_VERTICAL[vertical] ?? NAV_GROUPS;
}
