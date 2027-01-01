'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { endpoints, productionTypeLabel, type ProductionType } from '@/lib/api';
import { useCurrentFarmId } from '@/lib/farm-context';

/**
 * What a farm's vertical implies, on the client.
 *
 * Mirrors app/Domain/Verticals/FarmVertical.php. Change one, change
 * the other — the same precedent as ProductionType / TOKEN_TYPES in
 * api.ts, which mirror FlockType.
 *
 * THE WHOLE POINT IS THAT MOST USERS NEVER SEE THIS. A poultry farmer
 * — which is nearly all of them — gets exactly the app they had: the
 * labels are the same words, the nav is the same list. Complexity
 * appears only for somebody who actually runs a second vertical, and
 * for them it arrives through the farm switcher they already use every
 * day rather than through a new concept.
 */

/**
 * Icons a stock batch can carry. Kept to a closed union rather than
 * an open string so a typo fails the build instead of rendering a
 * blank square.
 */
export type StockIconName = 'bird' | 'fish' | 'sprout' | 'droplets' | 'snowflake';

export type Vertical =
  | 'poultry'
  | 'greenhouse'
  | 'irrigation'
  | 'cold_chain'
  | 'aquaculture';

export type VerticalConfig = {
  /** What the farmer calls the thing a device sits in. */
  unit: string;
  unitPlural: string;
  /** What one run of production is called; null where there are none. */
  cycle: string | null;
  /**
   * Spelled out rather than cycle + "s". "Stock batch" pluralises to
   * "Stock batches", and naive concatenation produced "Stock batchs"
   * in the setup stepper.
   */
  cyclePlural: string | null;
  /**
   * What ONE NUMBERED RUN is called, where that differs from
   * `cycle`.
   *
   * Poultry needs both words and they are not the same thing. A
   * flock is the birds; a cycle is the run they live through. The
   * poultry UI has always said "New flock" when you create one and
   * "Cycle history", "Active cycle", "Cycle results" when it talks
   * about the run, and a farmer numbers the run: "cycle 3 in that
   * pen", never "flock 3".
   *
   * Using `cycle` for both printed "Flock 4 (2026)" on the pen page
   * while the heading right above it said "Cycle history", and
   * "Complete flock" on a button that had read "Complete cycle"
   * for years.
   *
   * Every other vertical uses one word for both, so this just
   * repeats `cycle` there.
   */
  run: string | null;
  /**
   * Spelled out for the same reason as `cyclePlural`: "Stock batch"
   * pluralises to "Stock batches", and this project has already
   * shipped "fishs" to a live pond by adding an "s".
   */
  runPlural: string | null;
  hasCycles: boolean;
  /**
   * Does this vertical feed its stock at all?
   *
   * WHY THIS HAD TO BE ADDED. It did not exist, so every screen that
   * asks about feed asked everyone. A greenhouse growing tomatoes was
   * offered a "Feed consumption" step in the record wizard, a
   * "Feed consumption" section in Daily record preferences, a
   * "Feed consumption" card on the cycle page inviting it to "start
   * tracking your conversion rate", and a "Feed" category in the
   * expense ledger. Tomatoes do not eat.
   *
   * This is the shape of the whole problem the flags below fix: the
   * config only ever carried a flag for a difference somebody had
   * noticed, so anything unflagged silently defaulted to poultry.
   */
  hasFeed: boolean;
  /**
   * Starter, Grower, Finisher.
   *
   * Separate from `hasFeed` because they are not the same question.
   * Those three are BROILER growth phases. Nigerian catfish feed is
   * also sold in them, so aquaculture keeps them; a vertical that
   * feeds by something else sets this false and keeps hasFeed.
   */
  hasFeedPhases: boolean;
  /**
   * Do you weigh the individual thing in the unit?
   *
   * A bird and a fish are weighed, and the weight is the point: it
   * is what market-readiness and FCR are computed from. A tomato
   * plant is not weighed. The cycle page offered a "Plant weight"
   * card to a greenhouse because nothing said otherwise.
   */
  hasStockWeight: boolean;
  /**
   * Do you sell the stock itself?
   *
   * A poultry farm sells birds and a pond sells fish, so "how many
   * have you sold" is a question about the stock. A greenhouse sells
   * TOMATOES, not tomato plants. The cycle page asked a grower how
   * many plants they had sold and reported "No plants sold from this
   * bay yet", which is both wrong and faintly alarming.
   */
  hasStockSales: boolean;
  /**
   * Do you take produce off the stock repeatedly while it lives?
   *
   * Near enough the inverse of hasStockSales. A crop is picked over
   * and over and the plant stays; a bird is sold once and is gone.
   * This is what a greenhouse should see in place of the four
   * poultry cards it was given.
   */
  hasHarvest: boolean;
  /**
   * What is actually inside the unit: a bird, a fish, a plant.
   *
   * The config already named the unit and the cycle and stopped
   * there, so every screen that had to count the things themselves
   * fell back to "birds". That is how a fish farmer was asked for
   * the "Number of birds placed" on their own setup step.
   *
   * Plural is spelled out rather than noun + "s", because fish does
   * not take one and "fishs" is the kind of detail that tells a
   * customer the product was not built for them.
   */
  stock: string;
  stockPlural: string;
  /**
   * What the thing in the unit is a KIND of.
   *
   * A chicken has a breed, a fish has a species, a crop has a
   * variety. The shared setup wizard asked every one of them for a
   * "Breed" and suggested "Cobb 500", which is a broiler.
   */
  breedLabel: string;
  breedPlaceholder: string;
  /** Poultry bills per bird; everything else on device subscription. */
  usesTokens: boolean;
  /**
   * May this vertical open the disease checker?
   *
   * The checker is a model trained on photographs of CHICKENS. Shown
   * a catfish it does not abstain, it returns a poultry disease with
   * a confidence score beside it, and a farmer may dose a pond on the
   * strength of it.
   *
   * This was previously inferred from hasCycles, which is not the
   * same question: aquaculture and greenhouse both have cycles, so
   * both reached the checker. It is a capability now, declared per
   * vertical, so the answer cannot be deduced wrongly from an
   * unrelated flag. A vertical turns this on when a model has been
   * trained on ITS species, and not before.
   */
  hasDiseaseCheck: boolean;
  /**
   * Does this vertical's stock lay eggs?
   *
   * DECLARED, NOT INFERRED, and that is the whole point. Egg
   * collection, egg size and egg weight were first gated on
   * usesTokens, because poultry is the only vertical billed in tokens
   * and it was the flag closest to hand. That is the exact shape of
   * the /diagnose bug: one capability standing in for another because
   * the two happen to coincide today.
   *
   * usesTokens is about BILLING and it is actively expected to
   * change: the per-cycle pricing work has aquaculture billed per
   * pond per cycle and cold chain per room per month. The day one of
   * them flips, every egg section in the app turns on for fish, and
   * nobody would connect the two changes.
   */
  hasEggs: boolean;
  /**
   * Does this vertical ASK what the stock is being raised for?
   *
   * The fourth instance of the production_type landmine, and the
   * first one visible as plain text on screen. The column holds only
   * poultry values (broiler, cockerel, layer, dual_purpose) and the
   * setup wizard hides the radio off poultry, so every non-poultry
   * batch is stored as 'broiler' because something had to go in the
   * column. Five screens then ran that stored default through
   * productionTypeLabel() and printed it, so a catfish batch read
   *
   *     Cycle 1 · Catfish
   *     Broiler · 500 fish
   *
   * on its own pond page.
   *
   * No vocabulary guard can catch this: "Broiler" is not a word in
   * the source, it is a value coming back from the API. The only fix
   * is to stop printing an answer to a question the farm was never
   * asked. False here means the label is omitted, not translated:
   * there is no fish equivalent of "broiler" to translate it into,
   * and inventing one would be worse than the leak.
   */
  hasProductionType: boolean;
  /**
   * Is this vertical's stock graded against a temperature comfort
   * curve by age?
   *
   * Mirrors VerticalBenchmarks::hasTemperatureCurve on the backend,
   * which decides whether a RATING is produced. This decides whether
   * the UI explains one. The two must agree: a screen that explains
   * a verdict the API never returns is its own kind of leak.
   *
   * Poultry only, and the explainer is why. Its numbers are a
   * chick's: 32-34 °C is the brooding target at day 3, 20-23 °C the
   * broiler growing target. Those are physiological facts about
   * birds. A pond is held at a species temperature with no age
   * curve, a greenhouse is managed to a VPD target, and a cold room
   * is held at a fixed set point. None of them has a "target for
   * this age", so there is nothing to translate the sentence into.
   */
  hasTemperatureCurve: boolean;
  /**
   * Does the stock DRINK water you measure out and record?
   *
   * Found by a farmer reading the screen, not by the guard, and it
   * is the clearest case yet of why vocabulary and husbandry are
   * different problems. The water step was relabelled from config
   * and produced, on a catfish pond:
   *
   *     "Enter the water you give to the fish in this pond"
   *
   * Every noun in that sentence is right and the sentence is
   * nonsense. Fish live in the water. There is no daily ration of it
   * to pour out and weigh, and a farm that tried to answer the
   * question would be writing a number that means nothing.
   *
   * Relabelling made a poultry husbandry concept read as though it
   * applied, which is worse than leaving the poultry word in: the
   * poultry word at least signals that the screen is not for you.
   *
   * True where a daily volume is really given to the stock: poultry
   * drinkers, greenhouse irrigation of a crop, an irrigation plot.
   * False for aquaculture and cold chain.
   *
   * Aquaculture does care about water, intensely, but about its
   * QUALITY: dissolved oxygen, ammonia, pH, exchange rate. That is a
   * different measurement with different units and its own alerting,
   * and it is not built. Hiding the wrong question is honest;
   * answering it with reworded poultry copy is not.
   */
  stockDrinksWater: boolean;
  /**
   * Whether this vertical's stock is vaccinated on a programme.
   *
   * Poultry alone. A broiler follows a published schedule from the
   * hatchery: Gumboro at day 10, Lasota at day 21, and missing one
   * costs a house. The card that tracks it is one of the most
   * useful things on a poultry cycle page.
   *
   * A Nigerian pond has no such programme. There is no commercial
   * vaccination regime for smallholder catfish or tilapia here, and
   * the card cannot be made useful by rewording it. "No vaccination
   * schedule found for your fish" is worse than the poultry version,
   * because it implies one exists and the farmer is behind on it.
   *
   * Greenhouse, irrigation and cold chain have no animals at all.
   *
   * Treatment is a different thing and stays available everywhere:
   * a pond IS treated, with salt or permanganate, but in response to
   * something seen rather than on a calendar.
   */
  hasVaccination: boolean;
  /**
   * What the alert engine will ACTUALLY send this vertical, in the
   * farmer's words, for the Settings description.
   *
   * Declared rather than written once and shared, because the
   * backend gates its rules per vertical and this list has to match
   * or Settings becomes a promise the app does not keep. A pond farm
   * was told it would get "heat stress, ammonia spike": neither rule
   * runs on a pond, since one reads a breed brooding curve and the
   * other reads an air sensor in ppm. Low oxygen, which a pond DOES
   * get and which is the one most likely to save a harvest, was not
   * mentioned at all.
   *
   * Keep in step with app/Domain/Alerts in the API.
   */
  alertsSent: string;
  /**
   * The lucide icon name for one batch of stock.
   *
   * A bird glyph was hard-coded beside every batch in the setup
   * wizard, so a fish farm's catfish sat behind a chicken. The
   * icon is small and nobody files a bug about it, which is
   * exactly why it survives.
   */
  stockIcon: StockIconName;
  /**
   * The expense category for buying the stock itself.
   *
   * The ledger offered "Birds / DOC placement" to every vertical.
   * DOC is day-old chick. A fish farmer filing the cost of their
   * fingerlings had to post it under birds, and the cost of a cold
   * room's intake had nowhere honest to go at all.
   */
  stockPurchaseLabel: string;
  /** Where the unit list lives. Cold chain has its own screen. */
  unitsHref: string;
  /**
   * Where "Dashboard" goes.
   *
   * /home is the poultry dashboard — flock age, mortality, feed
   * conversion, birds sold. A vertical with its own dashboard names it
   * here and useVerticalRouteGuard sends it there, because /home is
   * where login lands and a greenhouse grower should not arrive on a
   * screen about birds.
   */
  dashboardHref: string;

  /**
   * Setup-wizard copy.
   *
   * "Capacity (birds)" on a cold room is the kind of detail that tells
   * an operator this product was not built for them, however good the
   * rest of it is.
   */
  capacityLabel: string;
  capacityPlaceholder: string;
  /** Placeholder for the FARM name, on setup step 1. */
  namePlaceholder: string;
  /** Placeholder for one UNIT's name, on setup step 2. */
  unitNamePlaceholder: string;
  /** Short noun for a capacity figure shown inline, e.g. "40 tonnes". */
  capacityUnit: string;
  /** One sentence saying what a unit is, for setup step 2. */
  /**
   * The example sentence in the quick-record box.
   *
   * Declared per vertical because the old one was built as
   * `15 ${stockPlural} died and I gave them 2 bags of feed`,
   * which translates the noun and leaves the rest. A greenhouse
   * grower was shown "15 plants died and I gave them 2 bags of
   * feed": half their vocabulary, half a chicken's, on the one
   * box the whole product is sold on.
   *
   * It must be a sentence the parser actually reads. An example
   * the app cannot understand teaches the farmer the wrong
   * shape and then fails them on it, which is worse than no
   * example at all. There is a test.
   */
  recordPlaceholder: string;
  unitDescription: string;
  /**
   * What goes in the "<unit> type" dropdown.
   *
   * Poultry housing types on a cold room was the giveaway that the
   * wizard had been renamed rather than actually made multi-vertical:
   * an operator picking "Deep litter" for their vaccine store is being
   * asked a poultry question in cold-chain words. For cold chain these
   * are the ColdChainPreset codes, so the choice also names the
   * temperature band the room will be held to.
   */
  unitTypes: ReadonlyArray<{ value: string; label: string }>;
};

export const VERTICALS: Record<Vertical, VerticalConfig> = {
  poultry: {
    unit: 'Pen',
    unitPlural: 'Pens',
    cycle: 'Flock',
    cyclePlural: 'Flocks',
    run: 'Cycle',
    runPlural: 'Cycles',
    hasCycles: true,
    hasFeed: true,
    hasFeedPhases: true,
    hasStockWeight: true,
    hasStockSales: true,
    hasHarvest: false,
    stock: 'bird',
    stockPlural: 'birds',
    breedLabel: 'Breed',
    breedPlaceholder: 'Cobb 500',
    usesTokens: true,
    hasDiseaseCheck: true,
    hasEggs: true,
    hasProductionType: true,
    hasTemperatureCurve: true,
    stockDrinksWater: true,
    hasVaccination: true,
    alertsSent: 'Sudden mortality, feed drop, heat stress, ammonia spike, stalled growth.',
    stockIcon: 'bird',
    stockPurchaseLabel: 'Birds / DOC placement',
    unitsHref: '/pens',
    dashboardHref: '/home',
    capacityLabel: 'Capacity (birds)',
    capacityPlaceholder: '2,500',
    namePlaceholder: 'Sunrise Poultry Farm',
    unitNamePlaceholder: 'Pen 1, or House A',
    capacityUnit: 'birds',
    recordPlaceholder: '15 birds died and I gave them 2 bags of feed',
    unitDescription: 'A pen is a house, cage, or section where a flock lives.',
    unitTypes: [
      { value: 'deep_litter', label: 'Deep litter' },
      { value: 'battery_cage', label: 'Battery cage' },
      { value: 'free_range', label: 'Free range' },
      { value: 'semi_intensive', label: 'Semi-intensive' },
    ],
  },
  greenhouse: {
    unit: 'Bay',
    unitPlural: 'Bays',
    cycle: 'Crop',
    cyclePlural: 'Crops',
    run: 'Crop',
    runPlural: 'Crops',
    hasCycles: true,
    hasFeed: false,
    hasFeedPhases: false,
    hasStockWeight: false,
    hasStockSales: false,
    hasHarvest: true,
    stock: 'plant',
    stockPlural: 'plants',
    breedLabel: 'Variety',
    breedPlaceholder: 'Roma VF',
    usesTokens: false,
    hasDiseaseCheck: false,
    hasEggs: false,
    hasProductionType: false,
    hasTemperatureCurve: false,
    stockDrinksWater: true,
    hasVaccination: false,
    alertsSent: 'Air temperature and humidity swings in the house, and a door left open.',
    stockIcon: 'sprout',
    stockPurchaseLabel: 'Seedlings / planting',
    unitsHref: '/pens',
    dashboardHref: '/greenhouse',
    capacityLabel: 'Growing area (m²)',
    capacityPlaceholder: '1,200',
    namePlaceholder: 'Sunrise Greenhouse',
    unitNamePlaceholder: 'Bay 1, or Tunnel A',
    capacityUnit: 'm²',
    recordPlaceholder: 'harvested 40 crates of tomatoes and spent 12k on netting',
    unitDescription: 'A bay is one enclosed growing space under its own climate control.',
    unitTypes: [
      { value: 'tunnel', label: 'Tunnel' },
      { value: 'gutter_connected', label: 'Gutter-connected' },
      { value: 'shade_net', label: 'Shade net' },
      { value: 'screen_house', label: 'Screen house' },
    ],
  },
  irrigation: {
    unit: 'Plot',
    unitPlural: 'Plots',
    cycle: 'Crop',
    cyclePlural: 'Crops',
    run: 'Crop',
    runPlural: 'Crops',
    hasCycles: true,
    hasFeed: false,
    hasFeedPhases: false,
    hasStockWeight: false,
    hasStockSales: false,
    hasHarvest: true,
    stock: 'plant',
    stockPlural: 'plants',
    breedLabel: 'Variety',
    breedPlaceholder: 'Roma VF',
    usesTokens: false,
    hasDiseaseCheck: false,
    hasEggs: false,
    hasProductionType: false,
    hasTemperatureCurve: false,
    stockDrinksWater: true,
    hasVaccination: false,
    alertsSent: 'Temperature swings at the unit, and a door or valve left open.',
    stockIcon: 'droplets',
    stockPurchaseLabel: 'Planting inputs',
    unitsHref: '/pens',
    // No dashboard of its own yet, so it keeps the poultry one.
    dashboardHref: '/home',
    capacityLabel: 'Area under irrigation (hectares)',
    capacityPlaceholder: '8',
    namePlaceholder: 'Sunrise Farm',
    unitNamePlaceholder: 'Plot 1, or North Field',
    capacityUnit: 'hectares',
    recordPlaceholder: 'watered for 3 hours and spent 15k on diesel',
    unitDescription: 'A plot is one block of land watered on its own schedule.',
    unitTypes: [
      { value: 'drip', label: 'Drip' },
      { value: 'sprinkler', label: 'Sprinkler' },
      { value: 'furrow', label: 'Furrow' },
      { value: 'flood', label: 'Flood' },
    ],
  },
  cold_chain: {
    unit: 'Cold room',
    unitPlural: 'Cold rooms',
    // A cold room is monitored continuously. It is never "between
    // cycles": no placement, no age, no harvest. Every screen that
    // reaches for a current cycle has to check hasCycles first.
    cycle: null,
    cyclePlural: null,
    run: null,
    runPlural: null,
    hasCycles: false,
    hasFeed: false,
    hasFeedPhases: false,
    hasStockWeight: false,
    hasStockSales: false,
    hasHarvest: false,
    stock: 'item',
    stockPlural: 'items',
    breedLabel: 'Kind',
    breedPlaceholder: 'Vaccine, tilapia, tomatoes',
    usesTokens: false,
    hasDiseaseCheck: false,
    hasEggs: false,
    hasProductionType: false,
    hasTemperatureCurve: false,
    stockDrinksWater: false,
    hasVaccination: false,
    alertsSent: 'Cold room temperature going out of range, and a door left open.',
    stockIcon: 'snowflake',
    stockPurchaseLabel: 'Stock intake',
    unitsHref: '/cold-rooms',
    // The room list IS the cold chain dashboard.
    dashboardHref: '/cold-rooms',
    // Tonnes, not birds. An operator who reads "Capacity (birds)" on
    // their cold store learns the product was not built for them,
    // however good the rest of it is.
    capacityLabel: 'Storage capacity (tonnes)',
    capacityPlaceholder: '40',
    namePlaceholder: 'Sunrise Cold Store',
    unitNamePlaceholder: 'Cold Room 1',
    capacityUnit: 'tonnes',
    /**
     * A cost, not a stock move, and the reason matters.
     *
     * A cold store's natural sentence is "moved 12 cartons into
     * cold room 1", and the reader files nothing from it: stock
     * moves are read by the separate box on /cold-chain/quick,
     * against a list of consignments this one is never given.
     *
     * An example the reader cannot read is worse than none. It
     * is printed as the shape to copy, so a farmer who copies it
     * learns the feature does not work, and they are right.
     * Diesel is a cold store's largest running cost and the
     * sentence is one the reader actually files.
     *
     * This vertical has no cycles, so in practice it never
     * reaches this box at all. The value is honest anyway rather
     * than carrying an exemption that outlives the reason.
     */
    recordPlaceholder: 'spent 15k on diesel for the generator',
    unitDescription:
      'A cold room is one space held at its own temperature: a walk-in, a chest freezer, or a vaccine fridge.',
    // These are the ColdChainPreset codes the backend knows, so the
    // choice made here is also the band the room is monitored against.
    unitTypes: [
      { value: 'vaccine', label: 'Vaccine / pharmaceutical (2 to 8°C)' },
      { value: 'chilled', label: 'Chilled (0 to 4°C)' },
      { value: 'frozen', label: 'Frozen (−25 to −15°C)' },
      { value: 'produce', label: 'Fresh produce (12 to 16°C)' },
      { value: 'custom', label: 'Something else, I will set the range' },
    ],
  },
  aquaculture: {
    unit: 'Pond',
    unitPlural: 'Ponds',
    cycle: 'Stock batch',
    cyclePlural: 'Stock batches',
    run: 'Stock batch',
    runPlural: 'Stock batches',
    hasCycles: true,
    hasFeed: true,
    hasFeedPhases: true,
    hasStockWeight: true,
    hasStockSales: true,
    hasHarvest: false,
    stock: 'fish',
    stockPlural: 'fish',
    breedLabel: 'Species',
    breedPlaceholder: 'Catfish, tilapia',
    usesTokens: false,
    hasDiseaseCheck: false,
    hasEggs: false,
    hasProductionType: false,
    hasTemperatureCurve: false,
    stockDrinksWater: false,
    hasVaccination: false,
    alertsSent: 'Sudden mortality, feed drop, stalled growth, and dissolved oxygen falling in the pond.',
    stockIcon: 'fish',
    stockPurchaseLabel: 'Fingerlings / stocking',
    unitsHref: '/pens',
    // /ponds, not /home. The poultry dashboard shows flock age,
    // mortality, feed conversion and birds sold; three of those mean
    // something different in a pond and the fourth means nothing, and
    // a fish farmer reading "Birds sold" over their catfish learns the
    // product was not built for them however good the rest of it is.
    dashboardHref: '/ponds',
    capacityLabel: 'Capacity (fish)',
    capacityPlaceholder: '5,000',
    namePlaceholder: 'Sunrise Fish Farm',
    unitNamePlaceholder: 'Pond 1, or Tank A',
    capacityUnit: 'fish',
    recordPlaceholder: '20 fish died and I gave them 3 bags of feed',
    unitDescription: 'A pond is one body of water stocked and managed on its own.',
    unitTypes: [
      { value: 'earthen', label: 'Earthen pond' },
      { value: 'concrete', label: 'Concrete tank' },
      { value: 'tarpaulin', label: 'Tarpaulin tank' },
      { value: 'cage', label: 'Cage in open water' },
      { value: 'ras', label: 'Recirculating (RAS)' },
    ],
  },
};

export const DEFAULT_VERTICAL: Vertical = 'poultry';

export function isVertical(value: unknown): value is Vertical {
  return typeof value === 'string' && value in VERTICALS;
}

/**
 * The current farm's vertical and its config.
 *
 * Falls back to poultry while the farm is still loading and for any
 * value the client does not recognise — a server that starts sending
 * a sixth vertical should render the app it has always rendered, not
 * a blank screen.
 */
export function useVertical(): VerticalConfig & {
  vertical: Vertical;
  isLoading: boolean;
} {
  const farmId = useCurrentFarmId();

  const farms = useQuery({
    queryKey: ['farms'],
    queryFn: () => endpoints.listFarms(),
    // Shares the cache key the rest of the app already uses, so this
    // adds no extra request on any screen that has loaded farms.
    staleTime: 60_000,
  });

  const farm = farms.data?.farms.find((f) => f.id === farmId);
  const raw = farm?.vertical;
  const vertical: Vertical = isVertical(raw) ? raw : DEFAULT_VERTICAL;

  return { ...VERTICALS[vertical], vertical, isLoading: farms.isLoading };
}

/**
 * Routes that only make sense when the farm runs production cycles.
 *
 * WHY A LIST AND A REDIRECT, rather than rewording each page. Two
 * dozen screens here are built around a flock: cycles, reports, the
 * daily record, disease check, sales per bird. They are not "poultry
 * wording on a general page" — they are poultry all the way down, and
 * rewording them for a cold store would produce screens that still ask
 * questions a cold store cannot answer.
 *
 * So the honest answer is that they do not apply. The nav already
 * omits them; this catches a stale bookmark, a pasted link, or a farm
 * switched to cold chain while one of these pages was open.
 *
 * Prefix match, so /cycles also covers /cycles/{id}/record.
 */
const CYCLE_ONLY_PREFIXES = [
  '/home',
  '/cycles',
  '/flocks',
  '/pens',
  '/pens-flocks',
  '/reports',
  // '/diagnose' is deliberately NOT here. It is gated on
  // hasDiseaseCheck in useVerticalRouteGuard, because "does this
  // vertical have cycles" and "has a model been trained on this
  // vertical's species" are different questions and conflating them
  // let two verticals through.
  '/sales',
  // '/wallet' and '/shop' are deliberately NOT here. They are gated on
  // usesTokens below, for the same reason /diagnose is gated on
  // hasDiseaseCheck: "does this vertical run cycles" and "is this
  // vertical billed in bird tokens" are different questions. Sitting
  // here, they blocked only cold chain, so a fish farm, a greenhouse
  // and an irrigation scheme all reached a wallet that told them a
  // token buys one bird.
  '/setup/flocks',
  '/settings/daily-record',
  '/settings/farm/daily-record',
  '/settings/dashboard',
];

/**
 * Is this path another vertical's dashboard?
 *
 * WHAT WAS WRONG. Every vertical declares its own dashboard, and
 * only one of them was guarded. /home redirected a greenhouse
 * grower to /greenhouse, but nothing did the reverse: a poultry
 * farm opening /greenhouse from a bookmark, a shared link or the
 * back button got the greenhouse dashboard, found no crops, and
 * was invited to "Place a crop". A fish farm could reach it too,
 * and any of the three could reach /ponds.
 *
 * The cycle gate never catches this, because it blocks only a
 * vertical with NO cycles, and poultry, aquaculture, greenhouse
 * and irrigation all have them.
 *
 * DERIVED, NOT LISTED. The paths come from VERTICALS itself, so
 * a vertical added later is covered the day its dashboard is
 * declared. Every list in this file that had to be maintained by
 * hand was eventually the bug: /diagnose and /wallet both sat in
 * the wrong one, and both shipped.
 *
 * Note that two verticals share /home. For an irrigation farm
 * /home is its own dashboard and must not redirect, which is why
 * this asks whether the path is MINE rather than whether it
 * belongs to some other vertical by name.
 */
export function isForeignDashboard(
  pathname: string | null,
  myDashboardHref: string,
): boolean {
  if (!pathname) return false;
  if (pathname === myDashboardHref) return false;

  return Object.values(VERTICALS).some((v) => v.dashboardHref === pathname);
}

export function isCycleOnlyPath(pathname: string | null): boolean {
  if (!pathname) return false;

  // Pairing a device is not a cycle concept. A cold room needs it
  // more than a pen does — it is the entire point of the vertical —
  // and the endpoint behind it is pen-scoped, with no flock involved.
  // Without this exception a cold store is redirected away from the
  // only screen that can put a sensor in its room.
  if (/^\/pens\/[^/]+\/pair-device$/.test(pathname)) return false;

  return CYCLE_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Routes that only make sense when the farm is billed in bird tokens.
 *
 * The token wallet is not a general billing screen with poultry
 * wording on it. A token IS one bird placed: the balance is a bird
 * count, the tiers are broiler and layer, the freemium grant is one
 * flock. There is nothing here to reword for a pond.
 *
 * /subscription is the screen every vertical can read, so that is
 * where a non-token farm is sent rather than the unit list: somebody
 * who clicked a billing link should land on billing.
 */
const TOKEN_ONLY_PREFIXES = ['/wallet', '/shop'];

export function isTokenOnlyPath(pathname: string | null): boolean {
  if (!pathname) return false;

  return TOKEN_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Keep a cycle-less vertical off the cycle-only routes.
 *
 * Lives in the (app) layout rather than in each page: a guard inside a
 * page either runs before its other hooks — which breaks hook order
 * the moment it returns early — or runs after them, by which point the
 * poultry dashboard has already flashed on screen.
 *
 * Returns true while redirecting so the layout can hold the render.
 */
export function useVerticalRouteGuard(pathname: string | null): boolean {
  const router = useRouter();
  const { hasCycles, hasDiseaseCheck, usesTokens, unitsHref, dashboardHref, isLoading } =
    useVertical();

  const blocked = !isLoading && !hasCycles && isCycleOnlyPath(pathname);

  // /diagnose is NOT a cycle question. It was sitting in
  // CYCLE_ONLY_PREFIXES, which blocks it only for a vertical with no
  // cycles, so aquaculture and greenhouse — both of which have
  // cycles — walked straight into a model trained on chickens and
  // got a poultry diagnosis for a catfish. Gated on the capability
  // itself now.
  const blockedDiagnosis =
    !isLoading &&
    !hasDiseaseCheck &&
    (pathname === '/diagnose' || (pathname?.startsWith('/diagnose/') ?? false));

  /**
   * On another vertical's dashboard.
   *
   * This checked only /home, which caught the common case: /home
   * is where login lands, so without it a greenhouse grower
   * arrived on the poultry dashboard — flock age, mortality,
   * feed conversion — every time they signed in.
   *
   * It missed the other direction entirely. Nothing stopped a
   * poultry farm opening /greenhouse from a bookmark, a shared
   * link or the back button, finding no crops, and being invited
   * to "Place a crop". The cycle guard above never catches it,
   * because poultry genuinely has cycles.
   *
   * Now every vertical's dashboard is closed to the other four,
   * derived from VERTICALS rather than a list to keep in step,
   * and /home is no longer a special case: it is simply the
   * dashboard that two verticals happen to share.
   */
  const wrongDashboard =
    !isLoading && isForeignDashboard(pathname, dashboardHref);

  // The token wallet, for a vertical that is not billed in tokens.
  const blockedTokens = !isLoading && !usesTokens && isTokenOnlyPath(pathname);

  useEffect(() => {
    if (blockedTokens) {
      router.replace('/subscription');
      return;
    }
    if (blocked || blockedDiagnosis) {
      router.replace(blockedDiagnosis ? dashboardHref : unitsHref);
      return;
    }
    if (wrongDashboard) router.replace(dashboardHref);
  }, [
    blocked,
    blockedDiagnosis,
    blockedTokens,
    wrongDashboard,
    unitsHref,
    dashboardHref,
    router,
  ]);

  return blocked || blockedDiagnosis || blockedTokens || wrongDashboard;
}

/**
 * Sentence-case a vertical noun for use at the start of a label.
 *
 * The config stores nouns lower-case, because most call sites drop
 * them mid-sentence ("Placing 500 fish"). A handful need them at the
 * front of a label instead ("Fish weight"), and every one of those
 * was growing its own inline charAt(0).toUpperCase() + slice(1),
 * including one that sliced the plural and appended the singular and
 * happened to be right only for "bird" / "birds".
 */
export function capitaliseNoun(noun: string): string {
  if (noun === '') return noun;

  return noun.charAt(0).toUpperCase() + noun.slice(1);
}

/**
 * The production-type label, or null where the farm was never asked.
 *
 * This replaced five copy-pasted `labelForProduction` helpers, each
 * of which printed the stored production_type unconditionally. On a
 * pond, a greenhouse or a cold room that value is 'broiler' only
 * because the column is NOT NULL and the wizard hides the question.
 *
 * Returns null rather than a substitute word. A caller that gets null
 * must drop the label and whatever separator sat beside it, not fill
 * the gap: "Broiler" has no aquaculture equivalent, and an invented
 * one would be a confident wrong answer, which is the failure mode
 * this whole exercise exists to remove.
 */
export function productionLabelFor(
  vertical: Vertical,
  productionType: ProductionType | null | undefined,
): string | null {
  if (!VERTICALS[vertical].hasProductionType) return null;
  if (!productionType) return null;

  return productionTypeLabel(productionType);
}

/**
 * The one-line description under a batch's name, or null.
 *
 * SEPARATE FROM productionLabelFor BECAUSE IT WAS MISSED BY IT. That
 * function replaced five helpers that printed production_type as a
 * LABEL. A sixth printed it as a SENTENCE, and because it returned
 * prose rather than a bare word it did not look like the same bug
 * and survived the sweep:
 *
 *   labelForProduction('broiler') => 'Broilers for meat production'
 *
 * On a catfish pond, whose production_type is 'broiler' because the
 * column is NOT NULL and the wizard hides the question, that rendered
 * directly beneath the breed as:
 *
 *   Catfish
 *   Broilers for meat production. 10 days old.
 *
 * Which is not a mislabel. It is the app stating, in a full sentence,
 * that the farmer's catfish are broiler chickens.
 *
 * Null off poultry, and the caller drops the sentence and its full
 * stop. There is no aquaculture equivalent to substitute: "Catfish
 * for meat production" would be filler that tells a fish farmer
 * nothing they did not know, and inventing it is the same instinct
 * that produced the bug.
 */
export function productionDescriptionFor(
  vertical: Vertical,
  productionType: ProductionType | null | undefined,
): string | null {
  if (!VERTICALS[vertical].hasProductionType) return null;
  if (!productionType) return null;

  switch (productionType) {
    case 'broiler':
      return 'Broilers for meat production';
    case 'cockerel':
      return 'Cockerels for meat production';
    case 'layer':
      return 'Layers for egg production';
    default:
      return 'Dual-purpose';
  }
}
