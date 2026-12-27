/**
 * Turning a bay's readings into something a grower can act on.
 *
 * Pure functions, no React, no network — the dashboard reads bands from
 * the server (GreenhouseCrop is the one source for those) and uses this
 * to decide what they mean right now.
 */

import type { CropCycleDto } from '@/lib/api';

/**
 * Saturation vapour pressure, in kPa, by the Tetens equation.
 *
 * The standard form used across horticulture. Accurate to well within
 * a percent over any temperature a greenhouse reaches, which is far
 * finer than the sensor feeding it.
 */
function saturationVapourPressure(tempC: number): number {
  return 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

/**
 * Vapour pressure deficit, in kPa — how hard the air is pulling water
 * out of the plant.
 *
 * WHY THIS AND NOT JUST HUMIDITY. 70% RH at 20°C and 70% RH at 32°C are
 * the same number and completely different growing conditions: the warm
 * air holds far more water, so it pulls far harder. A grower managing
 * to a humidity figure is managing to something that changes meaning
 * every time the temperature moves. VPD is the figure that does not.
 *
 * Too low and the plant stops transpiring — it cannot pull calcium up
 * to the fruit, which is where blossom-end rot comes from, and wet
 * leaves invite botrytis. Too high and it shuts its stomata to stop
 * losing water, which also stops it taking in CO2, so growth halts
 * while the house looks bright and healthy.
 *
 * Computed from AIR temperature. True VPD uses leaf temperature, which
 * runs a degree or two below air under transpiration, so this reads
 * very slightly high. Correcting it would need a leaf sensor nobody
 * has; the error is smaller than the bands below are wide.
 */
export function vpdKpa(tempC: number, relativeHumidityPct: number): number {
  const rh = Math.min(100, Math.max(0, relativeHumidityPct));
  return saturationVapourPressure(tempC) * (1 - rh / 100);
}

export type VpdVerdict = {
  kpa: number;
  level: 'too_humid' | 'good' | 'dry_side' | 'too_dry' | 'not_applicable';
  label: string;
  note: string;
};

/**
 * What a VPD figure means for this crop.
 *
 * MUSHROOMS ARE EXCLUDED, not given a different band. They are a fungus
 * with no stomata and no transpiration stream, so the entire concept
 * does not apply — and their correct growing condition (85-95% RH) sits
 * exactly where a plant-oriented reading would scream "too humid".
 * Showing them a red VPD warning for doing the right thing is how a
 * grower learns to ignore the dashboard.
 */
export function assessVpd(
  tempC: number,
  relativeHumidityPct: number,
  crop: string,
): VpdVerdict {
  const kpa = vpdKpa(tempC, relativeHumidityPct);

  if (crop === 'mushroom') {
    return {
      kpa,
      level: 'not_applicable',
      label: 'n/a',
      note: 'Mushrooms do not transpire, so humidity is the figure that matters here, not VPD.',
    };
  }

  if (kpa < 0.4) {
    return {
      kpa,
      level: 'too_humid',
      label: 'Too humid',
      note: 'The air is too wet for the plant to pull water up. Calcium stops reaching the fruit and wet leaves invite botrytis. Ventilate.',
    };
  }

  if (kpa <= 1.2) {
    return {
      kpa,
      level: 'good',
      label: 'Good',
      note: 'The plant can transpire freely without losing more water than it takes up.',
    };
  }

  if (kpa <= 1.6) {
    return {
      kpa,
      level: 'dry_side',
      label: 'Dry side',
      note: 'Still workable, but the plant is working harder for its water. Watch irrigation through the afternoon.',
    };
  }

  return {
    kpa,
    level: 'too_dry',
    label: 'Too dry',
    note: 'The plant is closing its stomata to save water, which also stops it taking in CO₂. Growth halts even though the house looks fine. Damp down or shade.',
  };
}

/**
 * Is it day or night for band purposes?
 *
 * A fixed 06:00-18:00 split, which would be wrong almost anywhere else
 * and is right here: Nigeria sits near the equator, so day length moves
 * by well under an hour across the whole year. Sunrise and sunset
 * arithmetic would add a dependency to chase a few minutes that no
 * temperature band is sensitive to.
 */
export function isDaytime(now: Date = new Date()): boolean {
  const hour = now.getHours();
  return hour >= 6 && hour < 18;
}

export type BandVerdict = {
  status: 'critical' | 'high' | 'low' | 'ok';
  /** The band actually in force right now. */
  min: number;
  max: number;
  phase: 'day' | 'night';
  headline: string;
  note: string;
};

/**
 * Where a temperature sits against the crop's band for this time of day.
 *
 * CRITICAL IS NOT 'VERY HIGH'. Above the comfort ceiling a crop yields
 * less; above the critical high it is lost, usually with no visible
 * symptom until harvest — tomato and sweet pepper pollen goes sterile
 * at 32°C and the plant keeps flowering and setting nothing. The two
 * deserve different words and different colours, which is why this
 * returns a separate status rather than a severity number.
 */
export function assessTemperature(
  tempC: number,
  cycle: CropCycleDto,
  now: Date = new Date(),
): BandVerdict | null {
  const climate = cycle.climate;
  if (climate === null) return null;

  const day = isDaytime(now);

  // A crop held steady — mushrooms — has identical bands, so the phase
  // is cosmetic for them and the arithmetic stays the same.
  const phase: 'day' | 'night' =
    day || !climate.wants_night_drop ? 'day' : 'night';

  const min = phase === 'day' ? climate.day_min_c : climate.night_min_c;
  const max = phase === 'day' ? climate.day_max_c : climate.night_max_c;

  if (tempC >= climate.critical_high_c) {
    return {
      status: 'critical',
      min,
      max,
      phase,
      headline: `Above ${climate.critical_high_c}°C`,
      note: criticalNote(cycle.crop),
    };
  }

  if (tempC > max) {
    return {
      status: 'high',
      min,
      max,
      phase,
      headline: `Over the ${phase} band`,
      note: `Comfortable is ${min}–${max}°C right now. Yield suffers above it; the crop is lost above ${climate.critical_high_c}°C.`,
    };
  }

  if (tempC < min) {
    return {
      status: 'low',
      min,
      max,
      phase,
      headline: `Under the ${phase} band`,
      note:
        phase === 'night'
          ? `Nights should sit at ${min}–${max}°C. Colder than this slows the crop without doing any harm you can see.`
          : `Comfortable is ${min}–${max}°C. Cool days just grow slowly.`,
    };
  }

  return {
    status: 'ok',
    min,
    max,
    phase,
    headline: `In band`,
    note: `${min}–${max}°C is right for ${cycle.crop_label.toLowerCase()} ${phase === 'day' ? 'during the day' : 'overnight'}.`,
  };
}

/**
 * Why passing the critical high costs the crop, in the crop's own
 * terms. Generic wording here would be worse than none — "too hot"
 * tells a grower nothing they cannot see on the thermometer.
 */
function criticalNote(crop: string): string {
  switch (crop) {
    case 'tomato':
    case 'sweet_pepper':
      return 'Pollen goes sterile at this temperature. The plant keeps flowering and sets no fruit, and nothing looks wrong until the picks never come. Vent or shade now.';
    case 'leafy_green':
      return 'This is where lettuce bolts. It runs to seed and turns bitter, and it does not come back. Shade or cool immediately.';
    case 'mushroom':
      return 'The mycelium stalls here and green mould takes the substrate instead. It spreads through a room of bags, not one tray.';
    case 'cucumber':
      return 'Fruit turns bitter and misshapen above this. The plant survives; the crop is not saleable.';
    case 'hot_pepper':
      return 'Past what even hot pepper tolerates, so flowers drop rather than set.';
    default:
      return 'Past the point where this crop can be saved by cooling later.';
  }
}

/**
 * Sort worst first, so the bay that needs the grower is at the top.
 *
 * Same reasoning as the cold room index: a list ordered by name makes
 * someone with eleven bays read all eleven to find the one with a
 * problem. Ordered by trouble, either the answer is first or there
 * isn't one.
 */
export function severityRank(status: BandVerdict['status'] | null): number {
  switch (status) {
    case 'critical':
      return 0;
    case 'high':
      return 1;
    case 'low':
      return 2;
    case 'ok':
      return 3;
    default:
      // No reading at all ranks last: a bay with no sensor is a gap in
      // coverage, not an emergency, and it must not push a bay that is
      // actually cooking down the page.
      return 4;
  }
}

/* ───────────────────────── What the bay has given back ───────────────────────── */

export type YieldSummary = {
  /**
   * What has been picked, in the server's own words. Null when
   * nothing has been picked yet.
   */
  picked: string | null;
  /**
   * The other units picked, where the cycle has more than one.
   * A SEPARATE LINE RATHER THAN A SUM, because a count and a
   * weight do not add up: 40 crates on Monday and 180kg on
   * Tuesday is not 220 of anything, and a Nigerian tomato crate
   * runs anywhere from 25kg to 50kg, so a conversion would be
   * wrong by more than the figure it replaces.
   */
  alsoPicked: string[];
  /** "6 picks over 4 days", or null before the first pick. */
  cadence: string | null;
  /**
   * What is coming, or why nothing can be said about it. Never
   * empty: a blank where a projection should be reads as a broken
   * screen, and the grower stops trusting the rest of the card.
   */
  outlook: string;
  /**
   * The one state worth interrupting a grower for: the window has
   * passed and the bay has given nothing. Everything else on this
   * card is information; this is a question.
   */
  overdue: boolean;
};

/** The grower's words for why there is no projection yet. */
const NO_FORECAST: Readonly<Record<string, string>> = {
  unknown_unit: 'Picked in units that cannot be totalled together.',
  nothing_picked_yet: 'Nothing picked yet, so there is nothing to project from.',
  cycle_has_not_started: 'No planting date on this cycle yet.',
  /**
   * "A projection needs", not "needs".
   *
   * On screen this line sits directly under the comparison with
   * the last cycle, so the bare version read:
   *
   *   Ahead of your last tomato cycle, which had 190 by this day.
   *   Needs two finished cycles of this crop.
   *
   * which tells a grower they have no finished cycles one line
   * after showing them one. The comparison needs one closed
   * cycle and the projection needs two; naming which is which
   * is the difference between a useful line and a page that
   * appears not to know its own data.
   */
  not_enough_history:
    'A projection needs two finished cycles of this crop. Close one more and this fills in.',
};

/**
 * What to print under the climate on a bay card.
 *
 * WHY THE DASHBOARD CARRIES YIELD AT ALL. The page was built to
 * answer "does anything need me right now", and climate answers
 * that well. But a grower does not run a tunnel to keep it at
 * 26°C, they run it to get tomatoes out of it, and the picking
 * was only ever visible one level down on the cycle page. A
 * dashboard that never shows what the house produced is a
 * thermostat with a logo on it.
 */
export function summariseYield(
  report: {
    totals: {
      headline: { describe: string } | null;
      lines: ReadonlyArray<{ describe: string }>;
      picking_days: number;
      records: number;
    };
    forecast: { describe: string } | null;
    forecast_unavailable_because: string | null;
  } | null,
  cycle: Pick<CropCycleDto, 'days_to_harvest'>,
): YieldSummary {
  const pastWindow =
    cycle.days_to_harvest !== null && cycle.days_to_harvest < 0;

  if (report === null) {
    return {
      picked: null,
      alsoPicked: [],
      cadence: null,
      outlook: 'The picking for this bay could not be loaded.',
      overdue: false,
    };
  }

  const { headline, lines, picking_days: days, records } = report.totals;

  if (headline === null) {
    return {
      picked: null,
      alsoPicked: [],
      cadence: null,
      outlook: pastWindow
        ? 'Past its window with nothing recorded. Either it has not been picked, or the picks were never logged.'
        : 'Nothing picked yet.',
      overdue: pastWindow,
    };
  }

  // Every line but the headline, kept apart rather than added.
  const also = lines
    .filter((l) => l.describe !== headline.describe)
    .map((l) => l.describe);

  const cadence =
    records === 0
      ? null
      : `${records === 1 ? '1 pick' : `${records} picks`}${
          days > 1 ? ` over ${days} days` : ''
        }`;

  const outlook =
    report.forecast !== null
      ? report.forecast.describe
      : (report.forecast_unavailable_because !== null
          ? NO_FORECAST[report.forecast_unavailable_because]
          : undefined) ?? 'No projection for this bay yet.';

  return {
    picked: headline.describe,
    alsoPicked: also,
    cadence,
    outlook,
    /**
     * NOT OVERDUE, BECAUSE IT HAS BEEN PICKED.
     *
     * The flag is for a bay that has given nothing past its date,
     * which is the only state here that needs a person. A bay
     * with picks against it is doing its job, whether it is a
     * tomato still giving thirty days past the nominal window or
     * a lettuce that was cut and is simply finished.
     *
     * This read "past the window and not a continuous crop" at
     * first, which put a warning on every lettuce bay that had
     * already been harvested successfully. A dashboard that warns
     * about work the grower has done is how they learn to ignore
     * its colours.
     */
    overdue: false,
  };
}

export type PeerComparison = {
  /** "Ahead of your last tomato cycle by this day", or similar. */
  sentence: string;
  direction: 'ahead' | 'behind' | 'level';
  /** The peer's figure, in the peer's own unit. */
  peerPicked: number;
  unit: string;
};

/**
 * This cycle against the last one of the same crop, at the same
 * age.
 *
 * WHY AGAINST THE SAME DAY AND NOT THE FINAL TOTAL. A cycle on
 * day 40 has not finished, so comparing its running total with a
 * closed cycle's final figure says only that unfinished things
 * are smaller. The server records what each past cycle had
 * picked BY THIS DAY, which is the only comparison that means
 * anything mid-cycle.
 *
 * WHY THE UNITS MUST MATCH. Last season picked in kilos and this
 * season in crates is not a comparison, it is two numbers. There
 * is no conversion between them that is not invented, so where
 * the units differ this returns null and the card says nothing
 * rather than something wrong.
 */
export function comparePeers(
  report: {
    totals: { headline: { quantity: number; unit: string } | null };
    peers: ReadonlyArray<{
      start_date: string | null;
      picked_by_this_day: number;
      unit: string;
    }>;
  } | null,
  cropLabel: string,
): PeerComparison | null {
  if (report === null) return null;

  const headline = report.totals.headline;
  if (headline === null) return null;

  // The most recently started closed cycle is the one a grower
  // actually remembers. An average across every past cycle hides
  // the season they changed variety or supplier.
  const comparable = report.peers
    .filter((p) => p.unit === headline.unit && p.start_date !== null)
    .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));

  const last = comparable[0];
  if (last === undefined) return null;

  const diff = headline.quantity - last.picked_by_this_day;

  /**
   * A five per cent band counts as level.
   *
   * Picking is lumpy: a grower who picks on Tuesday rather than
   * Monday is not having a worse season, and a card that swings
   * between "ahead" and "behind" on the day of the week teaches
   * them to stop reading it.
   */
  const tolerance = Math.max(last.picked_by_this_day * 0.05, 0.5);

  const direction: PeerComparison['direction'] =
    Math.abs(diff) <= tolerance ? 'level' : diff > 0 ? 'ahead' : 'behind';

  const crop = cropLabel.toLowerCase();

  /**
   * NO UNIT IN THIS SENTENCE, AND THAT IS DELIBERATE.
   *
   * The first version read "48 crates ahead", built from the
   * difference and the peer's unit. The unit on the wire is the
   * normalised singular, `crate`, so what it actually rendered
   * was "48 crate ahead" the first time anyone looked at it.
   *
   * Inflecting it here is not the fix. This codebase does not
   * build plurals in a view, having once shipped "fishs", and
   * the server owns every quantity phrase for that reason. The
   * server has no phrase for a difference, so the sentence is
   * written not to need one: the peer's figure is a bare number
   * and the unit is already on the headline directly above it.
   */
  const had = `which had ${last.picked_by_this_day.toLocaleString()} by this day`;
  const sentence =
    direction === 'level'
      ? `Level with your last ${crop} cycle at this age.`
      : direction === 'ahead'
        ? `Ahead of your last ${crop} cycle, ${had}.`
        : `Behind your last ${crop} cycle, ${had}.`;

  return { sentence, direction, peerPicked: last.picked_by_this_day, unit: headline.unit };
}
