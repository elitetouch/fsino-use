import { describe, expect, it } from 'vitest';

import { enabledKinds, parseQuickRecord } from './index';

/**
 * Harvests, and the egg bug that made them necessary.
 *
 * The eggs keyword matches "crates" and never consulted the noun
 * after it, so on a greenhouse farm "harvested 40 crates of
 * tomatoes" was filed as 1,200 eggs. Harmless while the app was
 * poultry only. Not harmless now.
 */

function kinds(text: string): string[] {
  return (parseQuickRecord(text, {}).fields ?? []).map((f) => f.kind);
}

function only(text: string) {
  const fields = parseQuickRecord(text, {}).fields ?? [];
  expect(fields).toHaveLength(1);

  return fields[0]!;
}

describe('a crop is not an egg', () => {
  it('no longer turns 40 crates of tomatoes into 1,200 eggs', () => {
    // THE BUG, exactly as it shipped.
    const field = only('harvested 40 crates of tomatoes');

    expect(field.kind).toBe('harvest');
    expect(field.value).toBe(40);
    expect(field.detail?.cropSlug).toBe('tomato');
    // The number must survive untouched. Thirty times anything is
    // the old answer.
    expect(field.value).not.toBe(1200);
  });

  it('still collects eggs when no crop is named', () => {
    // The guard must not cost a layer farm its egg records, which
    // is the only way this fix could do more harm than the bug.
    expect(kinds('collected 12 crates')).toContain('eggs');
    expect(kinds('harvested 40 crates')).toContain('eggs');
    expect(kinds('360 eggs today')).toContain('eggs');
  });

  it('reads a crop even when the verb is an egg verb', () => {
    // "Collected" is the strongest egg verb and stays that way.
    // The crop, not the verb, is what makes this a harvest.
    expect(only('collected 40 crates of tomatoes').kind).toBe('harvest');
  });
});

describe('what a harvest records', () => {
  it('keeps the unit the farmer used', () => {
    const field = only('picked 182.5kg of ugu today');

    expect(field.kind).toBe('harvest');
    expect(field.value).toBe(182.5);
    expect(field.unit).toMatch(/kg/);
    // Ugu is pumpkin leaf. It has to map to the backend's slug or
    // the harvest cannot join the cycle it came off.
    expect(field.detail?.cropSlug).toBe('leafy_green');
  });

  it('does not convert a crate into kilograms', () => {
    // A Nigerian tomato crate runs about 25kg to 50kg. Any
    // conversion would be wrong by more than the thing it
    // measures, so the unit is carried, never translated.
    const field = only('harvested 40 crates of tomatoes');

    expect(field.value).toBe(40);
    expect(field.unit).toMatch(/crate/);
  });

  it('reads a harvest said with no verb at all', () => {
    // How a busy grower actually types.
    const field = only('3 baskets of cucumber');

    expect(field.kind).toBe('harvest');
    expect(field.detail?.cropSlug).toBe('cucumber');
  });

  it('drops a harvest with no unit rather than guessing one', () => {
    // Forty could be crates or kilograms, and the two differ by
    // more than a factor of twenty. The server refuses it for the
    // same reason, so dropping it here means the farmer sees
    // nothing rather than a chip that cannot save.
    expect(kinds('harvested 40 tomatoes')).not.toContain('harvest');
  });

  it('drops a harvest of nothing', () => {
    expect(kinds('picked 0 crates of tomato')).not.toContain('harvest');
  });
});

describe('a harvest is not a sale, and a sale is not a cost', () => {
  it('reads a priced crop as revenue, not a pick', () => {
    // Picking and selling are different days and often different
    // quantities. A sale must not also count as a harvest or the
    // yield doubles.
    const k = kinds('sold 40 crates of tomatoes for 120000');

    expect(k).toContain('produce_sale');
    expect(k).not.toContain('harvest');
  });

  it('leaves a purchase as a cost', () => {
    // Bags and a price, with no crop, must not become a harvest
    // of fertiliser.
    const k = kinds('bought 3 bags of fertiliser for 45000');

    expect(k).toContain('expense');
    expect(k).not.toContain('harvest');
  });
});

describe('the vocabulary itself', () => {
  it('maps the six crops the backend declares to its own slugs', () => {
    // GreenhouseCrop::CROPS is the authority. A slug that drifts
    // here files a harvest against a crop the server does not
    // know.
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['harvested 2 crates of tomato', 'tomato'],
      ['harvested 2 crates of tatashe', 'sweet_pepper'],
      ['harvested 2 crates of rodo', 'hot_pepper'],
      ['harvested 2 crates of cucumber', 'cucumber'],
      ['harvested 2 baskets of spinach', 'leafy_green'],
      ['harvested 2 bags of mushrooms', 'mushroom'],
    ];

    for (const [text, slug] of expected) {
      expect(only(text).detail?.cropSlug, text).toBe(slug);
    }
  });

  it('reads the field crops an irrigation farm grows', () => {
    expect(only('harvested 30 bags of maize').detail?.cropSlug).toBe('maize');
    expect(only('harvested 12 bunches of plantain').detail?.cropSlug).toBe('plantain');
  });

  it('does not take a feed word for a crop', () => {
    // "Corn" is a crop. The feed clause must still be feed, or a
    // poultry farm's feed records start becoming harvests.
    const k = kinds('2 bags of feed');

    expect(k).toContain('feed');
    expect(k).not.toContain('harvest');
  });
});

describe('which farms may record a harvest', () => {
  it('allows one on the verticals that pick a crop', () => {
    for (const vertical of ['greenhouse', 'irrigation']) {
      expect(enabledKinds(null, vertical).has('harvest'), vertical).toBe(true);
    }
  });

  it('refuses one on a farm that keeps animals', () => {
    /**
     * The server refuses these, a 422 is permanent to the outbox,
     * and a permanently rejected record sits in the sync screen
     * under a "Try again" button that refuses it every time. The
     * farmer cannot clear it themselves, which is why this is
     * gated on the client as well.
     */
    for (const vertical of ['poultry', 'aquaculture', 'cold_chain']) {
      expect(enabledKinds(null, vertical).has('harvest'), vertical).toBe(false);
    }
  });

  it('allows one when the vertical is not known yet', () => {
    // Same rule the unloaded-preferences branch follows: a
    // visible rejection from the server beats an invisible drop.
    expect(enabledKinds(null).has('harvest')).toBe(true);
    expect(enabledKinds(null, undefined).has('harvest')).toBe(true);
  });

  it('does not let a crop vertical lose its other kinds', () => {
    // The gate must add a kind, never remove one.
    const greenhouse = enabledKinds(null, 'greenhouse');

    expect(greenhouse.has('expense')).toBe(true);
    expect(greenhouse.has('produce_sale')).toBe(true);
    expect(greenhouse.has('water')).toBe(true);
  });
});
