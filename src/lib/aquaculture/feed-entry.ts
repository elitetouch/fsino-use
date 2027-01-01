import { todayOnFarm } from '@/lib/format';

/**
 * Reading a feed amount off a form, and deciding whether to object.
 *
 * Split out of the component for the same reason the weigh-in reader
 * was: this is the part with rules in it, and rules are worth testing
 * without mounting anything.
 */

/** The server converts a bag at this weight. Shown, never assumed. */
export const BAG_KG = 25;

export type FeedUnit = 'kg' | 'bags';

export type FeedRead =
  | { ok: true; quantity: number; unit: FeedUnit; kg: number; reason: null }
  | { ok: false; quantity: null; unit: FeedUnit; kg: null; reason: string | null };

/**
 * A typo ceiling, and nothing finer than that.
 *
 * It was 1000 kg until a boundary test pointed out the obvious: a
 * farm holding 25 tonnes of fish feeds around 500 kg a day, and two
 * entries like that in a day is a real Tuesday, not a mistake. A
 * limit that blocks a large farm from recording what it actually fed
 * is worse than no limit, because the farm cannot work around it.
 *
 * Five tonnes in a single entry is nonsense at any size this app
 * serves, so that is where the line sits. Everything between
 * "plausible" and "right for THIS pond" is the ration band's job
 * below, which is measured against the farm's own biomass and so
 * knows something an absolute number never can.
 */
const MAX_KG = 5000;

export function readFeed(rawAmount: string, unit: FeedUnit): FeedRead {
  const blank = { ok: false as const, quantity: null, unit, kg: null };

  const trimmed = rawAmount.trim();

  if (trimmed === '') {
    // Nothing typed yet is not a mistake, so it carries no complaint.
    return { ...blank, reason: null };
  }

  const amount = Number(trimmed);

  if (!Number.isFinite(amount)) {
    return { ...blank, reason: 'That does not read as a number.' };
  }

  if (amount <= 0) {
    return { ...blank, reason: 'Enter how much feed went in.' };
  }

  const kg = unit === 'bags' ? amount * BAG_KG : amount;

  if (kg > MAX_KG) {
    return {
      ...blank,
      reason: `That is ${kg.toLocaleString()} kg in one entry. Check the number and the unit.`,
    };
  }

  return { ok: true, quantity: amount, unit, kg, reason: null };
}

/**
 * How today's feed compares with the recommended ration, or null when
 * there is nothing to compare it against.
 *
 * ADVISORY, AND ONLY EVER ADVISORY. A farmer feeding outside the band
 * is not making an error the app should block. They may be feeding a
 * pond through a cold week, finishing a bag, or holding back after a
 * water-quality reading, and every one of those is a better-informed
 * decision than our percentage of an estimated biomass. The ration
 * rests on a fish count nobody has verified, which the screen says
 * elsewhere in as many words.
 */
export function rationVerdict(
  todayKg: number,
  ration: { low_kg: number; high_kg: number } | null,
): { tone: 'under' | 'within' | 'over'; text: string } | null {
  if (ration === null || todayKg <= 0) return null;

  if (todayKg < ration.low_kg) {
    return {
      tone: 'under',
      text: `Under the ${ration.low_kg}–${ration.high_kg} kg suggested for today.`,
    };
  }

  if (todayKg > ration.high_kg) {
    return {
      tone: 'over',
      text: `Over the ${ration.low_kg}–${ration.high_kg} kg suggested for today. Uneaten feed sinks and takes oxygen out of the water as it rots.`,
    };
  }

  return { tone: 'within', text: `Within the ${ration.low_kg}–${ration.high_kg} kg suggested for today.` };
}

/**
 * Today, as the date input wants it, in the FARMER'S timezone.
 *
 * Not toISOString().slice(0,10), which converts to UTC first. Lagos
 * is UTC+1, so from midnight to 01:00 local that returns yesterday,
 * and the form would silently back-date a record and then tell the
 * farmer their own feed does not count toward today.
 */
export function todayISO(): string {
  /*
   * Delegates now. This used to subtract getTimezoneOffset(), which
   * fixes the UTC bug for a phone sitting in Lagos and reintroduces
   * it for anyone else: an agronomist checking a Kano farm from
   * London got London's date. FARM_TIME_ZONE is how every date on
   * screen is already formatted, so the date a record is filed under
   * now agrees with the date it is shown under.
   */
  return todayOnFarm();
}
