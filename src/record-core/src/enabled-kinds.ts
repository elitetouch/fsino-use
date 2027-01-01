import type { FieldKind } from './vocabulary';
import type { DailyRecordPrefs } from './types';

/**
 * What this farm actually tracks.
 *
 * WHY QUICK RECORD NEEDS THIS. The wizard builds its steps from
 * `effectiveDailyRecord`, so a farm that does not track water simply
 * has no water step. Quick record read none of it: it parsed whatever
 * the farmer said and posted it, and the server answered
 *
 *   event_type: "water records are disabled in this farm settings."
 *
 * — a 422, which the outbox classes as permanent. So saying "two bags
 * of feed and 40 litres of water" produced a record that could never
 * be sent, sitting in the sync screen under a "Try again" button that
 * would refuse it every time.
 *
 * The two surfaces must agree on what the farm records. This is that
 * agreement, in one place, derived from the same preferences the
 * wizard reads.
 */
/**
 * The verticals that pick a crop.
 *
 * Kept as plain strings rather than importing a vertical enum,
 * because this package has no runtime dependencies and that is
 * what lets the landing site vendor the real parser and claim,
 * truthfully, that the demo runs the farm app's own reader.
 */
const CROP_VERTICALS: ReadonlySet<string> = new Set(['greenhouse', 'irrigation']);

export function enabledKinds(
  eff: DailyRecordPrefs | null | undefined,
  vertical?: string | null,
): ReadonlySet<FieldKind> {
  const on = new Set<FieldKind>();

  /**
   * A harvest is decided by the VERTICAL, not by the preferences.
   *
   * Every key in the daily-record settings came from poultry, so
   * there is no harvest switch to read, and the server decides
   * the same way: picking is not an optional extra a greenhouse
   * might turn off, it is what the vertical does.
   *
   * Gating it here matters more than it looks. The server refuses
   * a harvest on a poultry or aquaculture farm, a 422 is
   * permanent to the outbox, and a permanently rejected record
   * sits in the sync screen under a "Try again" button that will
   * refuse it every time. That is the exact failure this whole
   * module was written to prevent, and a new kind is the easiest
   * way to reintroduce it.
   *
   * With the vertical unknown it is allowed, matching how an
   * unloaded preferences object is treated below: the server is
   * still the authority, and a visible rejection beats an
   * invisible drop.
   */
  if (vertical === undefined || vertical === null || CROP_VERTICALS.has(vertical)) {
    on.add('harvest');
  }

  // An expense is not a daily-record event. It is a separate ledger
  // with its own endpoint and its own permission, so the farm's
  // daily-record settings have no say over it — a farm that does not
  // track water still buys feed.
  on.add('expense');
  // Selling eggs or manure is its own ledger entry, not a
  // daily-record event the farm can switch off.
  on.add('produce_sale');

  if (!eff) {
    // Preferences not loaded. Allow everything rather than silently
    // discarding what the farmer said — the server is still the
    // authority, and a visible rejection beats an invisible drop.
    const all = new Set<FieldKind>([
      'expense',
      'produce_sale',
      'dead', 'culled', 'sold', 'lost', 'feed', 'water', 'eggs', 'weight',
      'egg_weight', 'vaccination', 'treatment',
    ]);
    // Not every kind: the vertical decision above still stands,
    // because unloaded preferences say nothing about what the
    // farm grows.
    if (on.has('harvest')) all.add('harvest');

    return all;
  }

  if (eff.feed?.include) on.add('feed');
  if (eff.water?.include) on.add('water');
  if (eff.vaccination?.include) on.add('vaccination');
  if (eff.treatment?.include) on.add('treatment');
  if (eff.bird_weight?.include) on.add('weight');

  // Bird movements are four independent switches in settings, and the
  // parser has a kind per movement, so they map one to one rather
  // than through the wizard's combined "Bird count" step.
  const bc = eff.bird_count ?? {};
  if (bc.dead) on.add('dead');
  if (bc.culled) on.add('culled');
  if (bc.sold) on.add('sold');
  if (bc.lost) on.add('lost');

  if (eff.eggs?.include) {
    on.add('eggs');
    // Egg weight rides on the eggs payload, so it cannot be enabled
    // on its own.
    const em = eff.egg_metrics ?? {};
    if (em.track_weight) on.add('egg_weight');
  }

  return on;
}

/**
 * The nouns a farm actually uses.
 *
 * WHY THIS EXISTS. record-core is shared by all five verticals and
 * three of the labels below said "bird". A fish farm with weight
 * recording off was told "This farm isn't recording bird weight",
 * and a greenhouse was told about "birds sold". The app's own
 * vocabulary guard could not see it, because its EXCLUDED_DIRS
 * lists 'src/record-core' wholesale: the parser must RECOGNISE
 * "bird" and "chicken" to read a poultry farmer's sentence, so the
 * directory cannot simply be scanned. Recognising a word and
 * printing it back are different jobs, and only the second one is
 * copy.
 *
 * Defaults to poultry so every existing caller keeps its wording
 * exactly, which is also what the landing-page demo relies on.
 */
export interface RecordVocabulary {
  /** 'bird', 'fish', 'plant'. */
  readonly stock: string;
  /** Declared, never stock + "s": the plural of 'fish' is 'fish'. */
  readonly stockPlural: string;
  /** 'pen', 'pond', 'bay'. */
  readonly unit: string;
}

export const POULTRY_VOCABULARY: RecordVocabulary = {
  stock: 'bird',
  stockPlural: 'birds',
  unit: 'pen',
};

/** The farmer's words for a kind, for the "not tracked" message. */
function kindLabels(v: RecordVocabulary): Record<FieldKind, string> {
  return {
    expense: 'expenses',
    produce_sale: 'produce sales',
    dead: 'deaths',
    culled: 'culls',
    sold: `${v.stockPlural} sold`,
    lost: `missing ${v.stockPlural}`,
    feed: 'feed',
    water: 'water',
    eggs: 'eggs',
    weight: `${v.stock} weight`,
    egg_weight: 'egg weight',
    vaccination: 'vaccinations',
    treatment: 'treatments',
    harvest: 'harvests',
  };
}

export function notTrackedReason(
  kind: FieldKind,
  vocabulary: RecordVocabulary = POULTRY_VOCABULARY,
): string {
  const label = kindLabels(vocabulary)[kind] ?? kind;
  return `This farm isn't recording ${label}. Turn it on in Daily record settings.`;
}
