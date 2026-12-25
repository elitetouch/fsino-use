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

describe('the words a Nigerian grower actually uses', () => {
  it('reads a bare "pepper", which was filed as eggs', () => {
    /**
     * THE SINGLE MOST COMMON THING A GROWER TYPES, and until now
     * "harvested 12 crates of pepper" came back as 360 eggs. The
     * specific peppers were in the vocabulary and the plain word
     * was not, which is the kind of gap that looks complete from
     * the inside.
     */
    const field = only('harvested 12 crates of pepper today');

    expect(field.kind).toBe('harvest');
    expect(field.value).toBe(12);
    expect(field.detail?.cropSlug).toBe('pepper');
  });

  it('does not guess which pepper was meant', () => {
    // The grower did not say. Inventing sweet_pepper or hot_pepper
    // would put a precise-looking crop on a harvest nobody
    // classified, and the specific words still win when used.
    expect(only('picked 8 crates of tatashe').detail?.cropSlug).toBe('sweet_pepper');
    expect(only('picked 8 crates of rodo').detail?.cropSlug).toBe('hot_pepper');
    expect(only('picked 8 crates of pepper').detail?.cropSlug).toBe('pepper');
  });

  it('knows a garden egg is not an egg', () => {
    /**
     * A garden egg is an aubergine. The word contains "egg", so
     * "harvested 3 bags of garden egg" was filed as THREE EGGS:
     * a whole picking recorded as a number that reads like a bad
     * morning in a layer house.
     */
    for (const text of [
      'harvested 3 bags of garden egg',
      'harvested 9 baskets of garden eggs',
      'picked 4 crates of eggplant',
    ]) {
      const field = only(text);
      expect(field.kind, text).toBe('harvest');
      expect(field.detail?.cropSlug, text).toBe('garden_egg');
    }
  });

  it('reads the fruit and root crops that fell into poultry buckets', () => {
    // Every one of these was being filed as eggs, feed or bird
    // weight, because an unknown crop word falls through to
    // whichever poultry rule happens to match the container.
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['picked 11 crates of mango', 'mango'],
      ['harvested 7 bags of pineapple', 'pineapple'],
      ['harvested 5 baskets of carrot', 'carrot'],
      ['picked 4 bags of ginger', 'ginger'],
      ['picked 30 kg of sweet potato', 'sweet_potato'],
      ['harvested 2 bags of irish potato', 'irish_potato'],
      ['harvested 6 bags of egusi', 'melon'],
    ];

    for (const [text, slug] of expected) {
      const field = only(text);
      expect(field.kind, text).toBe('harvest');
      expect(field.detail?.cropSlug, text).toBe(slug);
    }
  });
});

describe('a crop that is also the feed', () => {
  it('leaves a bare bag of maize as feed, which is the regression', () => {
    /**
     * THE REGRESSION THIS PINS, which shipped.
     *
     * Teaching the parser crops made a bare container phrase
     * enough to read a harvest, so "2 bags of maize" became a
     * harvest of maize on a POULTRY farm, where maize is the
     * feed.
     *
     * Worse than a mislabel: enabledKinds declines a harvest on
     * poultry, so the feed record was not saved at all, it was
     * refused with a "not tracked" reason. Every existing farm is
     * poultry, so this was the most expensive thing the crop
     * vocabulary broke.
     */
    for (const text of ['2 bags of maize', '2 bags of corn', 'gave 2 bags of maize']) {
      const field = only(text);
      expect(field.kind, text).toBe('feed');
      expect(field.value, text).toBe(2);
    }
  });

  it('still reads one when the farmer says they picked it', () => {
    // An explicit picking verb settles what a bare phrase cannot.
    const field = only('harvested 20 bags of maize');

    expect(field.kind).toBe('harvest');
    expect(field.detail?.cropSlug).toBe('maize');
  });

  it('does not make an unambiguous crop wait for a verb', () => {
    // Nobody feeds cucumbers to birds, so "3 baskets of cucumber"
    // reads without one. That is how a grower talks.
    expect(only('3 baskets of cucumber').kind).toBe('harvest');
    expect(only('12 crates of pepper').kind).toBe('harvest');
  });
});

describe('two crops in one sentence', () => {
  it('records both, instead of dropping the second', () => {
    /**
     * A grower with mixed beds says this every picking day, and
     * one-per-kind kept the tomatoes and pushed the pepper into
     * the leftover note: a whole crop missing from the cycle's
     * yield.
     *
     * Money already had this exception, deduped per category.
     * A harvest gets it per crop.
     */
    const fields = parseQuickRecord(
      'harvested 40 crates of tomatoes and 12 baskets of pepper',
      {},
    ).fields ?? [];

    expect(fields).toHaveLength(2);
    expect(fields.map((f) => f.detail?.cropSlug).sort()).toEqual(['pepper', 'tomato']);
    expect(fields.map((f) => f.value).sort((a, b) => a - b)).toEqual([12, 40]);
  });

  it('still treats a repeat of the same crop as one record', () => {
    /**
     * The original rule's whole point, and it must survive. A
     * second clause naming the same crop is a correction or a
     * dictation repeat, and summing them into 90 crates would be
     * the worst available guess.
     */
    const fields = parseQuickRecord(
      'harvested 40 crates of tomatoes and 50 crates of tomatoes',
      {},
    ).fields ?? [];

    expect(fields).toHaveLength(1);
    expect(fields[0]!.value).toBe(40);
  });

  it('does not let a crop clause cost a poultry sentence its parts', () => {
    // The dedupe change must not alter anything that was already
    // working, which is most of what the app records.
    const fields = parseQuickRecord('15 birds died and 2 bags of feed', {}).fields ?? [];

    expect(fields.map((f) => f.kind)).toEqual(['dead', 'feed']);
  });
});

describe('selling a crop', () => {
  it('is no longer recorded as an egg sale', () => {
    /**
     * THE BUG, which was live and in the money.
     *
     * readProduceItem knows eggs, manure, spent litter and empty
     * sacks, and its eggs entry matches the word "crates". So
     * "sold 40 crates of tomatoes for 120000" was filed as an EGG
     * SALE: the grower's tomato money landed on their egg revenue
     * line, where it reads as a perfectly ordinary good week of
     * laying and nothing looks wrong.
     */
    const field = only('sold 40 crates of tomatoes for 120000');

    expect(field.kind).toBe('produce_sale');
    expect(field.value).toBe(120000);
    expect(field.detail?.produceItem).not.toBe('eggs');
    expect(field.detail?.cropSlug).toBe('tomato');
  });

  it('no longer turns a pepper sale into twelve birds sold', () => {
    /**
     * THE WORSE HALF OF THE SAME BUG.
     *
     * A crop was not a saleable item, so the clause failed the
     * produce-sale test and fell through to `sold`, which means
     * BIRDS SOLD. A greenhouse recorded twelve head of livestock
     * leaving, and the sixty thousand naira was dropped entirely,
     * because the bird-sale kind has no money field to put it in.
     *
     * Wrong kind, a stock movement that never happened, and the
     * revenue gone. On a farm that keeps no animals.
     */
    const field = only('sold 12 baskets of pepper for 60000');

    expect(field.kind).toBe('produce_sale');
    expect(field.kind).not.toBe('sold');
    // The money survives, which is the part that was being lost.
    expect(field.value).toBe(60000);
    expect(field.detail?.cropSlug).toBe('pepper');
  });

  it('leaves an egg sale and a manure sale exactly as they were', () => {
    // The crop check runs first, so it must not shadow the items
    // that were already read correctly.
    expect(only('sold 200 crates of eggs for 900000').detail?.produceItem).toBe('eggs');
    expect(only('sold 30 bags of manure for 15000').detail?.produceItem).toBe('manure');
  });

  it('still sells birds when birds are what was sold', () => {
    // A bird word means stock is moving, and that rule comes
    // before any of this.
    const fields = parseQuickRecord('sold 200 birds for 1.8 million', {}).fields ?? [];

    expect(fields.some((f) => f.kind === 'sold')).toBe(true);
  });
});
