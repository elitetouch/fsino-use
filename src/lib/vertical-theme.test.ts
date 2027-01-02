import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  VERTICAL_PALETTES,
  VERTICAL_PALETTES_DARK,
} from '@/lib/vertical-theme';
import { VERTICALS, type Vertical } from '@/lib/vertical';

/**
 * CONTRAST IS ASSERTED, NOT TRUSTED.
 *
 * styles/dark.css records why: "An earlier accessibility bug in this
 * app came from picking a dark-mode colour that looked right and was
 * 1.33:1." A colour that looks fine to the person choosing it is the
 * whole failure mode, so the ratios are computed here and a change
 * that dims one of them fails the build rather than shipping.
 *
 * The bar is the one this project already set for itself: 7:1 AAA for
 * anything carrying text, not the 4.5:1 AA floor, because dark.css
 * moved its body copy up after 4.5:1 was reported as hard to read.
 */

const srgb = (c: number) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  const [hi, lo] = x > y ? [x, y] : [y, x];
  return (hi + 0.05) / (lo + 0.05);
}

function hue(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  const raw =
    max === r ? (((g - b) / d) % 6 + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(raw * 60);
}

const WHITE = '#ffffff';
/** The lightest dark surface, and so the hardest case. From dark.css. */
const DARK_SURFACE_SOFT = '#1a2420';
const ALL = Object.keys(VERTICALS) as Vertical[];

describe('the self-check', () => {
  /**
   * If this fails, every other number in this file is meaningless.
   * globals.css documents the poultry green at 8.26:1 on white and
   * 7.09 on its accent; the maths here has to reproduce those.
   */
  it('reproduces the ratios globals.css already documents', () => {
    const p = VERTICAL_PALETTES.poultry;
    expect(contrast(p.deep, WHITE)).toBeCloseTo(8.26, 1);
    expect(contrast(p.deep, p.accent)).toBeCloseTo(7.09, 1);
    expect(contrast(p.fill, WHITE)).toBeCloseTo(6.64, 1);
  });

  it('knows black on white is 21:1', () => {
    expect(contrast('#000000', WHITE)).toBeCloseTo(21, 1);
  });
});

describe('light accents are readable', () => {
  for (const v of ALL) {
    const p = VERTICAL_PALETTES[v];

    it(`${v}: deep text clears AAA on white`, () => {
      expect(contrast(p.deep, WHITE)).toBeGreaterThanOrEqual(7);
    });

    it(`${v}: deep text clears AA on its own accent wash`, () => {
      expect(contrast(p.deep, p.accent)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${v}: fill carries white text`, () => {
      expect(contrast(p.fill, WHITE)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('dark accents are readable', () => {
  for (const v of ALL) {
    const d = VERTICAL_PALETTES_DARK[v];

    it(`${v}: accent text clears AAA on the lightest dark surface`, () => {
      expect(contrast(d.deep, DARK_SURFACE_SOFT)).toBeGreaterThanOrEqual(7);
    });

    it(`${v}: accent text clears AAA on its own dark wash`, () => {
      expect(contrast(d.deep, d.wash)).toBeGreaterThanOrEqual(7);
    });

    it(`${v}: dark-mode body copy clears AAA on its wash`, () => {
      // --dark-fg, the text that sits on a verdict card in the dark.
      expect(contrast('#e9efeb', d.wash)).toBeGreaterThanOrEqual(7);
    });
  }

  it('inverts: the dark accent is lighter than the light one', () => {
    // Same variable, opposite end of the scale. If this ever stops
    // holding, someone has pasted a light value into the dark block.
    for (const v of ALL) {
      expect(luminance(VERTICAL_PALETTES_DARK[v].deep)).toBeGreaterThan(
        luminance(VERTICAL_PALETTES[v].deep),
      );
    }
  });
});

describe('the five accents are telling apart', () => {
  /**
   * The point of the accent is that a farmer switching vertical sees
   * the screen change hands. Two accents a few degrees apart defeat
   * that. A first draft gave greenhouse #2f7d32, which sits beside
   * the poultry green and would have been indistinguishable.
   */
  it('no two hues are within 20 degrees', () => {
    const hues = ALL.map((v) => ({ v, h: hue(VERTICAL_PALETTES[v].primary) })).sort(
      (a, b) => a.h - b.h,
    );
    for (let i = 1; i < hues.length; i += 1) {
      const gap = hues[i].h - hues[i - 1].h;
      expect(
        gap,
        `${hues[i - 1].v} (${hues[i - 1].h}) and ${hues[i].v} (${hues[i].h}) are too close`,
      ).toBeGreaterThanOrEqual(20);
    }
  });

  it('poultry keeps the brand green untouched', () => {
    // It is the flagship and what existing customers recognise.
    expect(VERTICAL_PALETTES.poultry.primary).toBe('#15a34a');
    expect(VERTICAL_PALETTES.poultry.deep).toBe('#0a5b29');
  });

  /**
   * Amber, orange and red mean warning and critical in this app. An
   * accent borrowing one makes a healthy screen look alarming, so the
   * whole 15-to-65 degree band is off limits.
   */
  it('no accent borrows a warning colour', () => {
    for (const v of ALL) {
      const h = hue(VERTICAL_PALETTES[v].primary);
      expect(h < 15 || h > 65, `${v} sits in the amber/red band at ${h} degrees`).toBe(true);
    }
  });
});

describe('every vertical is actually wired up', () => {
  const globals = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
  const dark = readFileSync(join(process.cwd(), 'src/styles/dark.css'), 'utf8');

  for (const v of ALL) {
    it(`${v} has a light block in globals.css`, () => {
      expect(globals).toContain(`[data-vertical='${v}']`);
    });

    it(`${v} has a dark block, and the no-JavaScript fallback too`, () => {
      expect(dark).toContain(`:root[data-theme='dark'] [data-vertical='${v}']`);
      expect(dark).toContain(`:root:not([data-theme]) [data-vertical='${v}']`);
    });

    it(`${v}'s declared light values match the stylesheet`, () => {
      const block = globals.slice(globals.indexOf(`[data-vertical='${v}']`));
      const body = block.slice(0, block.indexOf('}'));
      expect(body).toContain(VERTICAL_PALETTES[v].primary);
      expect(body).toContain(VERTICAL_PALETTES[v].deep);
      expect(body).toContain(VERTICAL_PALETTES[v].accent);
      expect(body).toContain(VERTICAL_PALETTES[v].fill);
    });
  }

  /**
   * The accent must be an ATTRIBUTE the stylesheets can answer, never
   * an inline style. The first attempt set it inline on the shell,
   * which beats every stylesheet and would have kept the accents
   * light after a farmer switched the app to dark.
   */
  it('the shell writes an attribute, not an inline style', () => {
    const layout = readFileSync(
      join(process.cwd(), 'src/app/(app)/layout.tsx'),
      'utf8',
    );
    expect(layout).toContain('verticalAttr(vertical)');
    expect(layout).not.toContain('verticalThemeVars');
    expect(layout).not.toMatch(/style=\{verticalThemeVars/);
  });
});
