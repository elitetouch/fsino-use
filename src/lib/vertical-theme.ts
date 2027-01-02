import type { Vertical } from '@/lib/vertical';

/**
 * One accent per vertical.
 *
 * WHY. Every vertical wore the same FSI green, so a farmer switching
 * from a pond to a greenhouse got no signal that the screen had
 * changed hands. Customers had already reported mixing the verticals
 * up. An accent is the cheapest possible cue: it changes nothing a
 * farmer has to read, and it is obvious before they read anything.
 *
 * CONSTRAINTS THESE VALUES ARE BUILT TO, all of them checked rather
 * than eyeballed:
 *
 *  1. Amber, orange and red are NOT available. The app reserves them
 *     for state (warning, critical), and an accent that borrows a
 *     warning colour makes a healthy screen look alarming.
 *  2. Poultry keeps the existing brand green untouched. It is the
 *     flagship and the thing existing customers recognise; restyling
 *     it is a risk with no upside here.
 *  3. `deep` is at least 7:1 on white and 4.5:1 on its own `accent`,
 *     so body text in the vertical's colour stays legible on both.
 *     `fill` is at least 4.5:1 carrying white text.
 *  4. The five hues are evenly separated (54, 33, 33, 32 degrees
 *     apart) so they read as one family rather than five unrelated
 *     colours, and no two are close enough to confuse. An earlier
 *     draft gave greenhouse #2f7d32, a few degrees off the poultry
 *     green, which would have been indistinguishable side by side.
 *
 * The figures in each comment are the measured ratios.
 */
export type VerticalPalette = {
  /** The accent itself. Fills, dots, chart marks. */
  primary: string;
  /** Text and icons in the accent colour, on white or on `accent`. */
  deep: string;
  /** A pale wash for backgrounds behind `deep` text. */
  accent: string;
  /** A fill that carries white text. */
  fill: string;
};

export const VERTICAL_PALETTES: Record<Vertical, VerticalPalette> = {
  // The existing FSI green, unchanged. 8.26:1 on white, 7.09 on accent.
  poultry: {
    primary: '#15a34a',
    deep: '#0a5b29',
    accent: '#d6f5e3',
    fill: '#0d6b31',
  },
  // Olive-lime: new growth under glass. Deliberately on the yellow
  // side of green so it cannot be mistaken for the poultry green 54
  // degrees away. 8.41:1 on white, 7.35 on accent.
  greenhouse: {
    primary: '#5ea50f',
    deep: '#315705',
    accent: '#e6f5d1',
    fill: '#44750b',
  },
  // Pond teal: standing water. 8.08:1 on white, 6.80 on accent.
  aquaculture: {
    primary: '#0e9a8e',
    deep: '#0a5a53',
    accent: '#cef3ee',
    fill: '#0c6d64',
  },
  // A clearer blue than the pond, for water that is delivered rather
  // than standing. 9.35:1 on white, 7.38 on accent.
  irrigation: {
    primary: '#1179d6',
    deep: '#0a487f',
    accent: '#d2e7fc',
    fill: '#0d5aa3',
  },
  // Indigo: cold. The furthest from green, because a cold room has
  // nothing growing in it. 9.35:1 on white, 7.23 on accent.
  cold_chain: {
    primary: '#5b5bd6',
    deep: '#3a3a99',
    accent: '#e0e0fb',
    fill: '#4646b5',
  },
};

/**
 * WHERE THESE VALUES ACTUALLY LIVE, and why not here.
 *
 * The real declarations are in globals.css keyed on [data-vertical],
 * with the dark values in styles/dark.css. This module holds a copy
 * for tests and for anything that needs a palette in JavaScript.
 *
 * The first attempt set them as an inline `style` on the app shell,
 * which cannot work: an inline style beats every stylesheet, so the
 * accents would have stayed light when a farmer switched the app to
 * dark. Hence an attribute the CSS can answer, rather than a value
 * the CSS cannot override.
 *
 * The shell writes the attribute; see verticalAttr.
 */
export function verticalAttr(v: Vertical): { 'data-vertical': Vertical } {
  return { 'data-vertical': v };
}

/**
 * The dark-mode accents, for reference and tests.
 *
 * `deep` here is LIGHT, because in the dark it is text sitting on a
 * dark surface rather than a dark colour sitting on white. Each one
 * clears 7:1 against --dark-surface-soft, the lightest dark surface
 * and so the hardest case, which is the bar styles/dark.css set after
 * body copy at the 4.5:1 AA floor was reported as hard to read.
 */
export const VERTICAL_PALETTES_DARK: Record<Vertical, { deep: string; wash: string }> = {
  poultry: { deep: '#6fe09a', wash: '#10301d' },      // 9.72:1 on surface-soft
  greenhouse: { deep: '#b4e468', wash: '#212e0d' },   // 10.81:1
  aquaculture: { deep: '#5ce3d2', wash: '#0b302c' },  // 10.15:1
  irrigation: { deep: '#7cc2fb', wash: '#0d2740' },   // 8.33:1
  cold_chain: { deep: '#b0b0fb', wash: '#1f1f42' },   // 7.93:1
};
