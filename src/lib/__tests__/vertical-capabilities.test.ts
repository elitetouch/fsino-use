import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERTICALS, type Vertical } from '@/lib/vertical';
import {
  expenseCategoryKeysFor,
  expenseCategoryLabels,
  EXPENSE_CATEGORY_KEYS,
} from '@/lib/expense-categories';

const SRC = join(process.cwd(), 'src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

const ALL = Object.keys(VERTICALS) as Vertical[];

/**
 * The greenhouse shipped to a live farm asking how much Starter,
 * Grower or Finisher its tomatoes had eaten, offering to record their
 * vaccination, and reporting "No plants sold from this bay yet".
 *
 * It was not a wording slip. Nothing declared that a greenhouse does
 * not feed, weigh, vaccinate or sell its stock, and anything the
 * config did not declare fell through to poultry. These tests hold
 * the declarations in place and check that the screens read them.
 */
describe('every vertical declares what it records', () => {
  const FLAGS = [
    'hasFeed',
    'hasFeedPhases',
    'hasStockWeight',
    'hasStockSales',
    'hasHarvest',
    'hasVaccination',
  ] as const;

  for (const v of ALL) {
    for (const f of FLAGS) {
      it(`${v} declares ${f}`, () => {
        expect(typeof VERTICALS[v][f]).toBe('boolean');
      });
    }
  }

  it('a plant is not fed, weighed, vaccinated or sold', () => {
    for (const v of ['greenhouse', 'irrigation'] as const) {
      expect(VERTICALS[v].hasFeed).toBe(false);
      expect(VERTICALS[v].hasFeedPhases).toBe(false);
      expect(VERTICALS[v].hasStockWeight).toBe(false);
      expect(VERTICALS[v].hasStockSales).toBe(false);
      expect(VERTICALS[v].hasVaccination).toBe(false);
    }
  });

  it('a crop is harvested and livestock is not', () => {
    expect(VERTICALS.greenhouse.hasHarvest).toBe(true);
    expect(VERTICALS.irrigation.hasHarvest).toBe(true);
    expect(VERTICALS.poultry.hasHarvest).toBe(false);
    expect(VERTICALS.aquaculture.hasHarvest).toBe(false);
  });

  it('feed phases cannot be on where there is no feed', () => {
    for (const v of ALL) {
      if (VERTICALS[v].hasFeedPhases) expect(VERTICALS[v].hasFeed).toBe(true);
    }
  });
});

describe('the expense picker offers only what the farm can spend on', () => {
  it('drops feed and vaccine for a grower', () => {
    const keys = expenseCategoryKeysFor({ hasFeed: false, hasVaccination: false });
    expect(keys).not.toContain('feed');
    expect(keys).not.toContain('vaccine');
    // The stock-purchase row stays; only its LABEL changes by
    // vertical ("Seedlings / planting" on a greenhouse), and the
    // label is not this function's business.
    expect(keys).toContain('birds');
    expect(keys).toContain('other');
    expect(keys).toContain('wages');
  });

  it('keeps them for a poultry farm', () => {
    const keys = expenseCategoryKeysFor({ hasFeed: true, hasVaccination: true });
    expect(keys).toContain('feed');
    expect(keys).toContain('vaccine');
    expect(keys).toEqual(EXPENSE_CATEGORY_KEYS);
  });

  /**
   * Hiding a key from the picker must never blank a row already
   * filed under it.
   */
  it('still labels a category it no longer offers', () => {
    const labels = expenseCategoryLabels('Seedlings / planting');
    for (const k of EXPENSE_CATEGORY_KEYS) {
      expect(labels[k]).toBeTruthy();
    }
    expect(labels.feed).toBe('Feed');
  });

  it('never offers a category it cannot label', () => {
    const labels = expenseCategoryLabels('x');
    for (const k of expenseCategoryKeysFor({ hasFeed: true, hasVaccination: true })) {
      expect(labels[k]).toBeTruthy();
    }
  });
});

/**
 * Static guards. vitest collects only .test.ts, so there are no React
 * component tests in this project at all: these read the source text
 * instead. Crude, but they fail when someone drops a gate, which a
 * type-check does not.
 */
describe('the screens read the declarations', () => {
  it('the wizard gates its feed step on the vertical, not just the preference', () => {
    const src = read('app/(app)/cycles/[id]/record/page.tsx');
    expect(src).toMatch(/eff\.feed\?\.include && hasFeed/);
    expect(src).toMatch(/eff\.vaccination\?\.include && hasVaccination/);
    expect(src).toMatch(/eff\.bird_weight\?\.include && hasStockWeight/);
  });

  it('the wizard does not label a step "Bird" on every vertical', () => {
    const src = read('app/(app)/cycles/[id]/record/page.tsx');
    expect(src).not.toMatch(/label: 'Bird count'/);
    expect(src).not.toMatch(/label: 'Bird weight'/);
  });

  it('daily-record preferences gate feed, vaccination and stock weight', () => {
    const src = read('app/(app)/settings/daily-record/page.tsx');
    expect(src).toMatch(/\{hasFeed && \(/);
    expect(src).toMatch(/\{hasVaccination && \(/);
    expect(src).toMatch(/\{hasStockWeight && \(/);
  });

  it('a crop gets its own card branch instead of falling through to poultry', () => {
    const src = read('components/app/cycle-cards-grid.tsx');
    expect(src).toMatch(/if \(hasHarvest\) \{/);
    // and the branch must come BEFORE the poultry fall-through
    const harvestAt = src.indexOf('if (hasHarvest)');
    const soldAt = src.indexOf('BirdsSoldCard');
    expect(harvestAt).toBeGreaterThan(-1);
    expect(harvestAt).toBeLessThan(src.lastIndexOf('<BirdsSoldCard'));
    expect(soldAt).toBeGreaterThan(-1);
  });

  it('the climate tab is named after the unit, not always the pen', () => {
    const src = read('app/(app)/cycles/[id]/page.tsx');
    expect(src).not.toMatch(/label: 'Pen climate'/);
    expect(src).toMatch(/\$\{unitNoun\} climate/);
  });

  it('the date step shows no step counter', () => {
    const src = read('components/record/date-picker-step.tsx');
    expect(src).toMatch(/stepIndex=\{null\}/);
    expect(src).not.toMatch(/stepIndex=\{0\}/);
  });

  it('the wizard shell can render without a counter', () => {
    const src = read('components/record/wizard-shell.tsx');
    expect(src).toMatch(/stepIndex !== null &&/);
  });
});
