import { describe, expect, it } from 'vitest';
import {
  VERTICALS,
  isCycleOnlyPath,
  isForeignDashboard,
  isTokenOnlyPath,
  type Vertical,
} from './vertical';

/**
 * The gates that keep a vertical off screens it cannot read.
 *
 * WHY THIS EXISTS SEPARATELY from the route guard itself. The guard is
 * a hook, so testing it needs a renderer, a router and a query client,
 * and what actually went wrong twice was never the hook's wiring — it
 * was the LIST. /diagnose sat under the cycles gate, which blocks only
 * a vertical with no cycles, so aquaculture and greenhouse walked into
 * a model trained on chickens. /wallet sat under the same gate, so
 * three verticals reached a page that says a token buys one bird.
 *
 * Both bugs are visible in the predicates alone, with no React at all.
 * So this file asserts the predicates against every vertical, which is
 * also what makes the file exemptions in no-poultry-vocabulary.test.ts
 * honest: those claim a screen is poultry-only, and this is the proof.
 */

const ALL = Object.keys(VERTICALS) as Vertical[];

describe('cycle-only routes', () => {
  it('blocks cold chain, which has no cycles', () => {
    expect(VERTICALS.cold_chain.hasCycles).toBe(false);

    for (const path of ['/home', '/cycles', '/reports', '/sales', '/flocks']) {
      expect(isCycleOnlyPath(path), path).toBe(true);
    }
  });

  it('covers nested paths, so /cycles also covers the record screen', () => {
    expect(isCycleOnlyPath('/cycles/42/record')).toBe(true);
    expect(isCycleOnlyPath('/settings/farm/daily-record')).toBe(true);
  });

  it('lets a cold room pair a device, which is the point of the vertical', () => {
    expect(isCycleOnlyPath('/pens/7/pair-device')).toBe(false);
  });

  it('does not gate the disease check here', () => {
    // It is gated on hasDiseaseCheck instead. Sitting in the cycles
    // list, it blocked only cold chain.
    expect(isCycleOnlyPath('/diagnose')).toBe(false);
    expect(isCycleOnlyPath('/diagnose/history')).toBe(false);
  });
});

describe('the disease check reaches only verticals with a trained model', () => {
  it('is poultry alone today', () => {
    const allowed = ALL.filter((v) => VERTICALS[v].hasDiseaseCheck);
    expect(allowed).toEqual(['poultry']);
  });

  it.each(ALL.filter((v) => v !== 'poultry'))(
    '%s cannot open it',
    (vertical) => {
      // The checker returns a poultry disease with a confidence score
      // beside it whatever it is shown, and a farmer may dose on the
      // strength of that. A vertical turns this on when a model has
      // been trained on ITS species.
      expect(VERTICALS[vertical].hasDiseaseCheck).toBe(false);
    },
  );
});

describe('token-only routes', () => {
  it('names the wallet and the shop', () => {
    expect(isTokenOnlyPath('/wallet')).toBe(true);
    expect(isTokenOnlyPath('/shop')).toBe(true);
    expect(isTokenOnlyPath('/shop/checkout')).toBe(true);
  });

  it('leaves the shared billing screen open to everybody', () => {
    // /subscription is where a non-token farm is redirected, so gating
    // it would be a loop as well as wrong.
    expect(isTokenOnlyPath('/subscription')).toBe(false);
  });

  it('is poultry alone, so every other vertical is redirected', () => {
    // This assertion carries a second load. Several screens have
    // `poultry-copy:` markers whose stated reason is "gated on
    // usesTokens": the "One token, one bird" panel on /subscription,
    // the balance warnings in the setup wizard. Those markers are
    // only true while poultry is the only vertical billed in tokens.
    //
    // When this fails, that copy needs WRITING, not relabelling. The
    // published pricing charges aquaculture per pond per cycle and
    // cold chain per room per month; flipping usesTokens for either
    // would switch those panels on with sentences describing a
    // per-bird debit, and swapping the nouns would state a price the
    // customer is not being charged.
    const billed = ALL.filter((v) => VERTICALS[v].usesTokens);
    expect(billed).toEqual(['poultry']);
  });

  it.each(ALL.filter((v) => v !== 'poultry'))(
    '%s never sees the token wallet',
    (vertical) => {
      expect(VERTICALS[vertical].usesTokens).toBe(false);
    },
  );

  it('does not overlap the cycles gate', () => {
    // If /wallet were in both lists the cycles gate would win and the
    // token gate would look like it worked while doing nothing. That
    // is exactly how the original bug hid.
    for (const path of ['/wallet', '/shop']) {
      expect(isCycleOnlyPath(path), path).toBe(false);
    }
  });
});

describe('every vertical is configured, not defaulted', () => {
  it.each(ALL)('%s declares its own words', (vertical) => {
    const config = VERTICALS[vertical];

    expect(config.stock, 'stock').toBeTruthy();
    expect(config.stockPlural, 'stockPlural').toBeTruthy();
    expect(config.unit, 'unit').toBeTruthy();
    expect(config.stockPurchaseLabel, 'stockPurchaseLabel').toBeTruthy();

    if (vertical !== 'poultry') {
      // The fall-through this whole effort is about: a vertical that
      // silently borrows poultry's nouns reads as poultry on screen.
      expect(config.stock).not.toBe('bird');
      expect(config.cycle).not.toBe('Flock');
      expect(config.stockIcon).not.toBe('bird');
    }
  });

  it('gives a vertical with cycles a name for one, and one without none', () => {
    for (const vertical of ALL) {
      const { hasCycles, cycle, cyclePlural } = VERTICALS[vertical];

      if (hasCycles) {
        expect(cycle, vertical).toBeTruthy();
        expect(cyclePlural, vertical).toBeTruthy();
      } else {
        // A screen reaching for the current cycle has to check
        // hasCycles first, and null is what makes it fail loudly
        // rather than render the word "Flock" on a cold room.
        expect(cycle, vertical).toBeNull();
        expect(cyclePlural, vertical).toBeNull();
      }
    }
  });
});

describe('a vertical cannot land on another vertical\u2019s dashboard', () => {
  /**
   * THE GAP THIS CLOSES. Only /home was guarded, which caught a
   * greenhouse grower arriving on the poultry dashboard at
   * login. Nothing caught the reverse: a poultry farm opening
   * /greenhouse from a bookmark, a shared link or the back
   * button found no crops and was invited to "Place a crop".
   *
   * The cycle gate never catches it, because poultry,
   * aquaculture, greenhouse and irrigation all have cycles.
   *
   * Asserted over every pair, so a vertical added later is
   * covered the day its dashboard is declared.
   */
  const DASHBOARDS = ALL.map((v) => VERTICALS[v].dashboardHref);

  for (const mine of ALL) {
    const home = VERTICALS[mine].dashboardHref;

    it(`lets ${mine} stay on its own dashboard, ${home}`, () => {
      expect(isForeignDashboard(home, home)).toBe(false);
    });

    for (const theirs of DASHBOARDS) {
      if (theirs === home) continue;

      it(`sends ${mine} away from ${theirs}`, () => {
        expect(isForeignDashboard(theirs, home)).toBe(true);
      });
    }
  }

  it('leaves every other path alone', () => {
    // The guard must not touch the shared screens. An expenses
    // page is not a dashboard, and redirecting away from it
    // would be a far louder bug than the one being fixed.
    for (const path of ['/expenses', '/sales', '/cycles/abc', '/settings', '/sync', null]) {
      expect(isForeignDashboard(path, '/home')).toBe(false);
    }
  });

  it('does not redirect irrigation away from the dashboard it shares with poultry', () => {
    // Two verticals genuinely share /home. The rule asks whether
    // the path is MINE, not whether some other vertical also
    // claims it, or irrigation would bounce off its own screen.
    expect(VERTICALS.irrigation.dashboardHref).toBe('/home');
    expect(VERTICALS.poultry.dashboardHref).toBe('/home');
    expect(isForeignDashboard('/home', VERTICALS.irrigation.dashboardHref)).toBe(false);
  });
});

describe('the dashboard guard cannot trap a vertical', () => {
  /**
   * A redirect guard's worst failure is not letting the wrong
   * person in, it is bouncing the right person out forever. Each
   * vertical is sent to its own dashboardHref, so if that target
   * were itself blocked by any gate the grower would land on a
   * screen that immediately redirects them again.
   */
  for (const v of ALL) {
    const home = VERTICALS[v].dashboardHref;

    it(`${v} can rest on ${home}`, () => {
      // Not foreign to itself.
      expect(isForeignDashboard(home, home)).toBe(false);

      // And not caught by the cycle gate on the way in, which is
      // the gate that would otherwise bounce cold chain off
      // /cold-rooms the moment it arrived.
      if (!VERTICALS[v].hasCycles) {
        expect(isCycleOnlyPath(home)).toBe(false);
      }
    });
  }

  it('sends every vertical somewhere that exists', () => {
    // A dashboardHref that was never a real route would redirect
    // every login into a 404, and no unit test of the predicate
    // alone would notice.
    const ROUTES = new Set(['/home', '/ponds', '/greenhouse', '/cold-rooms']);

    for (const v of ALL) {
      expect(ROUTES.has(VERTICALS[v].dashboardHref), `${v}`).toBe(true);
    }
  });
});

describe('the example sentence in the record box', () => {
  /**
   * It was built as `15 ${stockPlural} died and I gave them 2
   * bags of feed`, which translates the noun and leaves the
   * rest. A greenhouse grower was shown "15 plants died and I
   * gave them 2 bags of feed": half their vocabulary, half a
   * chicken's, on the one box the whole product is sold on.
   */
  for (const v of ALL) {
    const example = VERTICALS[v].recordPlaceholder;

    it(`${v} has one of its own`, () => {
      expect(example.length).toBeGreaterThan(0);
    });

    it(`${v} is not shown another vertical's example`, () => {
      const others = ALL.filter((o) => o !== v && VERTICALS[o].recordPlaceholder !== example);

      for (const other of others) {
        expect(example).not.toBe(VERTICALS[other].recordPlaceholder);
      }
    });
  }

  it('never offers a crop farm a livestock sentence', () => {
    // The specific failure that prompted this. A bay grows
    // plants; it does not feed them bags of feed or bury them.
    for (const v of ['greenhouse', 'irrigation'] as const) {
      expect(VERTICALS[v].recordPlaceholder).not.toMatch(/\b(bird|birds|died|feed|fish)\b/i);
    }
  });

  it('never offers a livestock farm a crop sentence', () => {
    for (const v of ['poultry', 'aquaculture'] as const) {
      expect(VERTICALS[v].recordPlaceholder).not.toMatch(/\b(harvest|harvested|crates of|plants)\b/i);
    }
  });
});
