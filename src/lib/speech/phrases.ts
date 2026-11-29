/**
 * What the app says back, in English and in Pidgin.
 *
 * THIS IS THE FEATURE, not the speech engine. A farmer who reads
 * poorly can use quick record today only up to the point where they
 * have to check the chips before saving — which is the one moment
 * being wrong actually costs them something. Read the same thing
 * aloud and the whole flow works without reading a screen.
 *
 * TWO RULES FOR EVERY LINE HERE:
 *
 * 1. Say the number and the thing, nothing else. "Thirty birds died,
 *    two bags of feed" is the record. Anything decorative is one more
 *    sentence a farmer has to listen past to hear whether the app got
 *    it right.
 * 2. Never say anything the chips do not. The spoken line and the
 *    screen are the same claim; if they can disagree, the farmer is
 *    confirming something they were not shown.
 *
 * THE PIDGIN IS A DRAFT AND SHOULD BE CORRECTED BY SOMEONE WHO
 * SPEAKS IT. Clumsy Pidgin read aloud makes an app sound like it is
 * pretending, which costs more trust than English would have. Every
 * Pidgin string is on its own line below for exactly that reason.
 */

import type { ParsedField } from '@/lib/quick-record/parse';

export type Tongue = 'english' | 'pidgin';

/**
 * Words that mean the farmer is speaking Pidgin.
 *
 * Grammar words, not vocabulary: "dem", "wey" and "don" carry the
 * sentence and almost never appear in Nigerian standard English,
 * while a content word like "chop" can turn up in either. Two hits
 * are required so one stray word cannot switch the language on
 * someone who was writing English.
 */
const PIDGIN_MARKERS =
  /\b(dem|dey|don|na|wey|abeg|make\s+i|e\s+get|comot|chop|kpai|wetin|sabi|oga)\b/g;

export function detectTongue(text: unknown): Tongue {
  if (typeof text !== 'string') return 'english';
  const hits = text.toLowerCase().match(PIDGIN_MARKERS);
  return hits !== null && hits.length >= 2 ? 'pidgin' : 'english';
}

/** "45,000" reads as forty-five thousand; "45000" sometimes does not. */
function num(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : String(n);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * One field, spoken.
 *
 * Returns null for anything we cannot say plainly, and the caller
 * drops it rather than reading a half sentence.
 */
function sayField(f: ParsedField, tongue: Tongue): string | null {
  const n = num(f.value);
  const pidgin = tongue === 'pidgin';

  switch (f.kind) {
    case 'dead':
      return pidgin
        ? `${n} ${plural(f.value, 'bird', 'birds')} don die`
        : `${n} ${plural(f.value, 'bird', 'birds')} died`;
    case 'culled':
      return pidgin ? `you cull ${n} birds` : `${n} birds culled`;
    case 'sold':
      return pidgin ? `you sell ${n} birds` : `${n} birds sold`;
    case 'lost':
      return pidgin ? `${n} birds miss` : `${n} birds lost`;
    case 'feed':
      // "Chop" is the everyday word for feed, and the vocabulary
      // already understands it on the way in.
      return pidgin
        ? `${n} ${f.unit ?? 'bags'} of chop`
        : `${n} ${f.unit ?? 'bags'} of feed`;
    case 'water':
      return `${n} ${f.unit ?? 'litres'} of water`;
    case 'eggs':
      return pidgin ? `${n} eggs` : `${n} eggs`;
    case 'weight':
      return pidgin ? `weight na ${n} kilo` : `weight ${n} kilograms`;
    case 'egg_weight':
      return pidgin ? `egg weight na ${n} grams` : `egg weight ${n} grams`;
    case 'vaccination': {
      const name = f.detail?.vaccineName;
      if (!name) return pidgin ? 'vaccine, but you never talk which one' : 'a vaccine, not yet named';
      return pidgin ? `you give dem ${name}` : `${name}`;
    }
    case 'treatment': {
      const name = f.detail?.treatmentType;
      if (!name) return pidgin ? 'medicine, but you never talk which one' : 'a treatment, not yet named';
      return pidgin ? `you give dem ${name}` : `${name}`;
    }
    case 'expense':
      return pidgin
        ? `you spend ${n} naira`
        : `${n} naira spent`;
    case 'produce_sale':
      return pidgin ? `you sell am for ${n} naira` : `sold for ${n} naira`;
    default:
      return null;
  }
}

/**
 * The whole read-back, ending in the question the farmer answers.
 *
 * Returns an empty string when there is nothing to say, so the caller
 * can stay quiet rather than speaking a bare "Save?".
 */
export function readBack(
  fields: readonly ParsedField[],
  tongue: Tongue,
): string {
  if (!Array.isArray(fields) || fields.length === 0) return '';

  const parts = fields
    .map((f) => sayField(f, tongue))
    .filter((p): p is string => typeof p === 'string' && p !== '');
  if (parts.length === 0) return '';

  const body = parts.join('. ');
  return tongue === 'pidgin'
    ? `${body}. Make I save am?`
    : `${body}. Save?`;
}

/**
 * What the protocol says to give, read out while the farmer is still
 * holding it.
 *
 * The dose is the one thing on that chip they cannot check later, and
 * it is written for a label rather than for an ear, so it is read
 * verbatim and never summarised.
 */
export function readDose(name: string, dosage: string, tongue: Tongue): string {
  return tongue === 'pidgin'
    ? `For ${name}, give am: ${dosage}`
    : `For ${name}: ${dosage}`;
}

/** Said after the records are written, and only then. */
export function readSaved(count: number, tongue: Tongue): string {
  if (tongue === 'pidgin') {
    return count === 1 ? 'I don save am.' : `I don save ${num(count)} entries.`;
  }
  return count === 1 ? 'Saved.' : `Saved ${num(count)} entries.`;
}
