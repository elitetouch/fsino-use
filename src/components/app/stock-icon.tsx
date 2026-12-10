'use client';

import { Bird, Droplets, Fish, Snowflake, Sprout } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { useVertical } from '@/lib/vertical';
import type { StockIconName } from '@/lib/vertical';

/**
 * The glyph for one batch of stock, in the farm's own vertical.
 *
 * WHY THIS FILE EXISTS. A bird glyph was hard-coded beside every
 * batch, every stat tile and every empty state in the app, so a fish
 * farm's catfish sat behind a chicken and a cold room's pallets did
 * too. An icon is small and nobody opens a support ticket about one,
 * which is exactly why they all survived the vertical work.
 *
 * Resolved from the config rather than passed in, so a screen cannot
 * forget: there is no prop to leave off.
 */
const ICONS: Record<StockIconName, LucideIcon> = {
  bird: Bird,
  fish: Fish,
  sprout: Sprout,
  droplets: Droplets,
  snowflake: Snowflake,
};

export function useStockIcon(): LucideIcon {
  const { stockIcon } = useVertical();

  return ICONS[stockIcon] ?? Bird;
}

export function StockIcon({ className }: { className?: string }) {
  const Icon = useStockIcon();

  return <Icon className={className} strokeWidth={2.2} />;
}
