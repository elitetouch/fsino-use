'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, Mic, Square, Volume2, X } from 'lucide-react';
import { useDictation } from '@/lib/quick-record/use-dictation';
import { useSpeech } from '@/lib/speech/use-speech';
import { detectTongue, readBack } from '@/lib/speech/phrases';
import {
  applyCarryForward,
  brandVendor,
  buildExpensePayloads,
  buildHarvestPayloads,
  buildProduceSalePayloads,
  buildQuickRecordPayloads,
  enabledKinds,
  goodsDescription,
  MAX_INPUT,
  MAX_NOTE,
  moneyImpact,
  notTrackedReason,
  parseQuickRecord,
  reasonForTarget,
  sanitiseTerms,
  scheduleChoices,
  TREATMENT_LABELS,
  VACCINE_LABELS,
  type FieldKind,
  type LastFeedEntry,
  type ParsedField,
} from '@fsi/record-core';
import { activeAliases } from '@/lib/quick-record/learning';
import { learnFromSave } from '@/lib/quick-record/learn-from-save';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useVertical } from '@/lib/vertical';
import { useCreateDailyRecord } from '@/lib/use-daily-record';
import { useCreateExpense } from '@/lib/use-expense';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { endpoints, type FlockFinanceDto, type FlockScheduleItemDto } from '@/lib/api';
import { DEFAULT_CURRENCY } from '@/lib/currencies';
import { apiErrorMessage, type DailyRecordPrefs } from '@/lib/api';
import { toast } from 'sonner';
import { todayOnFarm } from '@/lib/format';

/**
 * One sentence instead of eight screens.
 *
 * THE VOICE IS THE PHONE'S, NOT OURS. This is a plain <textarea>. The
 * farmer taps the microphone on their own keyboard and Android or iOS
 * writes text into it. We request no microphone permission, record no
 * audio, upload no audio and call no speech API — so there is no new
 * permission prompt, no new network call, and no new way in. It also
 * means this works with no signal and costs the farmer no data, which
 * matters more here than any of the rest of it.
 *
 * NOTHING SAVES WITHOUT A TAP. The parser proposes; the farmer decides.
 * Every value appears as a chip they can read, remove or correct before
 * Save does anything, and a value the parser is unsure about is marked
 * rather than quietly dropped — a farmer who sees a wrong number can fix
 * it, a farmer who sees nothing cannot.
 *
 * THE WIZARD IS STILL THERE. This writes the same payloads to the same
 * endpoints through the same offline outbox. It is a faster door into
 * the room, not a different room, and anything it cannot parse is handed
 * to the wizard rather than guessed at.
 */

interface QuickRecordProps {
  readonly flockId: string;
  /** YYYY-MM-DD, chosen on the date step exactly as the wizard does. */
  readonly recordDate: string;
  /** Drives the "more than the birds you have" check. */
  readonly currentBirds?: number;
  /**
   * The farmer's previous feed entry, from guidance. Used to fill in a
   * ration or brand they didn't repeat — always shown as carried over,
   * never applied silently.
   */
  readonly lastFeed?: LastFeedEntry | null;
  /** Gates egg entries — broilers do not lay. */
  readonly productionType?: 'broiler' | 'layer' | 'mixed';
  /**
   * What this farm records, from the same `effectiveDailyRecord` the
   * wizard builds its steps from. Anything switched off is refused
   * here with a reason rather than posted and rejected by the server.
   */
  readonly enabled?: DailyRecordPrefs | null;
  /** Fired after every payload saved, so the parent can refresh or exit. */
  readonly onSaved?: () => void;
  /** Escape hatch to the full wizard. */
  readonly onUseWizard?: () => void;
}


/**
 * OFF ON PURPOSE. The read-back works, but the only voice a phone can
 * offer is its own, and on most devices that is an American or
 * British robot reading a Nigerian farmer's record back to them. It
 * sounded wrong enough to be worse than silence, so nobody sees the
 * button until the voice is one we chose rather than one we found.
 *
 * Everything behind it stays built and tested: the sentences in both
 * languages, the pidgin detection, and the rule that a voice running
 * on someone's server is never used. The plan it is waiting on is a
 * set of short clips recorded in a real Nigerian voice and shipped
 * with the app, which is the only route that is natural, offline and
 * free to run at the same time.
 *
 * Flip this to true to bring it back. Nothing else needs to change.
 */
const SHOW_READ_BACK = false;

const KIND_LABEL: Readonly<Record<ParsedField['kind'], string>> = {
  expense: 'Spent',
  produce_sale: 'Sold',
  harvest: 'Harvested',
  dead: 'Died',
  culled: 'Culled',
  sold: 'Sold',
  lost: 'Lost',
  feed: 'Feed',
  water: 'Water',
  eggs: 'Eggs',
  weight: 'Weight',
  vaccination: 'Vaccine',
  treatment: 'Treatment',
  egg_weight: 'Egg weight',
};

type Moment = 'morning' | 'evening' | 'entire_day';

const MOMENTS: ReadonlyArray<{ value: Moment; label: string }> = [
  { value: 'morning', label: 'Morning' },
  { value: 'evening', label: 'Evening' },
  { value: 'entire_day', label: 'All day' },
];

const BRAND_LABELS: Readonly<Record<string, string>> = {
  own_feed: 'Own feed',
  amo_byng_feed: 'Amo Byng Feed',
  animal_care: 'Animal Care',
  broxwell_feeds: 'Broxwell Feeds',
  chikun_feeds: 'Chikun Feeds',
  hybrid_feeds: 'Hybrid Feeds',
  livestock_feeds_plc: 'Livestock Feeds Plc',
  stellar_feeds: 'Stellar Feeds',
  top_feeds: 'Top Feeds',
  vital_feed: 'Vital Feed',
  ultima: 'Ultima',
  other: 'Other',
};

/** The part of a chip that names what was understood beyond the number. */
/** "feed" -> "Feed", for the expense chip. */
/**
 * Naira, written the way a farmer reads it.
 *
 * Grouped thousands, and no kobo unless there are any — "₦45,000"
 * rather than "₦45000.00". A price with trailing zeros on a phone
 * screen is harder to scan, and scanning is the whole job here.
 */
function money(value: number): string {
  const whole = Number.isInteger(value);
  return `\u20A6${value.toLocaleString('en-NG', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

const EXPENSE_CATEGORY_LABEL: Readonly<Record<string, string>> = {
  birds: 'Birds', feed: 'Feed', vaccine: 'Vaccine', treatment: 'Treatment',
  fuel: 'Fuel', utilities: 'Utilities', repairs: 'Repairs', wages: 'Wages',
  equipment: 'Equipment', transport: 'Transport', other: 'Other',
};

function detailText(field: ParsedField): string | null {
  const d = field.detail;
  if (!d) return null;
  if (d.expenseCategory) {
    const cat = EXPENSE_CATEGORY_LABEL[d.expenseCategory] ?? d.expenseCategory;
    // The goods are shown before saving, not only afterwards in the
    // ledger, because "3 bags" is the part a farmer can check at a
    // glance and the amount is the part they cannot. The brand goes
    // with them: it is about to be written to the row's vendor, and a
    // misheard brand is only correctable before it is saved.
    //
    // Asked WITHOUT the category, unlike the ledger row, because this
    // chip already prints the category itself and "Feed · 2 bags of
    // feed" says it twice.
    const goods = goodsDescription(d.goodsQty, d.goodsUnit);
    return [cat, goods, brandVendor(d.feedBrandLabel)].filter(Boolean).join(' · ');
  }
  if (d.produceLabel) return d.produceLabel;
  if (d.vaccineName) return d.vaccineName;
  if (d.treatmentType) return d.treatmentType;
  if (d.eggSize) return d.eggSize;
  // Feed reads "starter · Top Feeds", either part optional.
  const brand = d.feedBrand
    ? (d.feedBrandLabel ?? BRAND_LABELS[d.feedBrand] ?? d.feedBrand)
    : null;
  const parts = [d.feedType, brand].filter((p): p is string => typeof p === 'string');
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function QuickRecord({
  flockId,
  recordDate,
  lastFeed,
  productionType,
  enabled,
  currentBirds,
  onSaved,
  onUseWizard,
}: QuickRecordProps) {
  const {
    stock,
    stockPlural,
    unit,
    stockDrinksWater,
    vertical,
    recordPlaceholder,
    isLoading: verticalLoading,
  } = useVertical();

  /*
   * The farm's own nouns, handed to the parser and to the
   * "not tracked" message.
   *
   * record-core defaults these to poultry, which is how a fish farm
   * came to be told "This farm isn't recording bird weight" and
   * "More than the 480 birds currently in this pen". The vertical
   * config has carried the right words all along; nothing passed
   * them in.
   */
  const farmNouns = useMemo(
    () => ({ stock: stock.toLowerCase(), stockPlural: stockPlural.toLowerCase(), unit: unit.toLowerCase() }),
    [stock, stockPlural, unit],
  );
  const inputId = useId();
  const [text, setText] = useState('');
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const [keepNote, setKeepNote] = useState(true);
  const [saving, setSaving] = useState(false);
  // Null means "follow what the sentence said". Set once the farmer
  // picks, so an explicit choice is never overwritten by the next edit
  // to the text.
  const [momentOverride, setMomentOverride] = useState<Moment | null>(null);

  const createRecord = useCreateDailyRecord(flockId);
  const createExpense = useCreateExpense();
  const qc = useQueryClient();

  /**
   * This cycle's own vaccination and treatment protocol.
   *
   * Small, and it barely changes within a cycle, so it is held for the
   * session and served from the offline cache afterwards. FAILURE IS
   * SILENT BY DESIGN: on an older server this endpoint does not exist
   * yet, and a farmer recording mortality must not be stopped by a
   * missing protocol. Without it quick record behaves exactly as it
   * did before — the shipped vocabulary, no schedule names.
   */
  const schedule = useQuery({
    queryKey: ['flock-vaccination-schedule', flockId],
    queryFn: () => endpoints.flockVaccinationSchedule(flockId),
    enabled: flockId !== '',
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  const protocol: readonly FlockScheduleItemDto[] | undefined =
    schedule.data?.schedule;

  /**
   * Words taught to the app since it was built.
   *
   * THE POINT OF THE WHOLE OVERLAY. A farmer's phone mangles a word
   * on Tuesday morning, somebody adds it in the admin portal at
   * lunch, and every phone understands it that afternoon without a
   * release. Without this fetch the shipped vocabulary is all there
   * is, which is where we were.
   *
   * Global and identical for every farm, so it is cached hard and
   * keyed on nothing. SILENT ON FAILURE, like the protocol above: an
   * older server has no such endpoint, and a farmer recording
   * mortality must not be stopped by a word list. The persisted query
   * cache keeps the last answer, so a phone that has fetched once
   * keeps its vocabulary offline.
   *
   * Sanitised on arrival rather than trusted. See overlay.ts: these
   * come off the wire and the parser compiles nothing from them.
   */
  const vocabulary = useQuery({
    queryKey: ['app-vocabulary'],
    queryFn: () => endpoints.vocabulary(),
    staleTime: 6 * 60 * 60 * 1000,
    retry: false,
  });
  const extraTerms = useMemo(
    () => sanitiseTerms(vocabulary.data?.terms),
    [vocabulary.data],
  );

  // This farmer's learned words, loaded once. Failure is silent and
  // harmless — an empty map just means the shipped vocabulary alone.
  const [aliases, setAliases] = useState<ReadonlyMap<string, FieldKind>>(new Map());
  useEffect(() => {
    let cancelled = false;
    void activeAliases().then((rows) => {
      if (cancelled) return;
      setAliases(new Map(rows.map((a) => [a.token, a.kind])));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Pick the alternative that is actually a farm record, then append it.
   *
   * THIS IS THE FIX FOR MISHEARD NIGERIAN SPEECH. The recogniser ranks
   * its guesses by acoustic likelihood against a model trained mostly
   * on American English, so "three crates" comes back as "three grits"
   * at rank one — while the right words often sit at rank two or three.
   * We cannot improve its hearing, but we can ask a question it cannot:
   * which of these is a poultry record? Scoring each alternative by how
   * many confident fields it yields re-ranks them on meaning instead of
   * sound. Ties keep the recogniser's own order, so this can only ever
   * improve on taking the first guess blindly.
   *
   * Text is APPENDED, never substituted — a farmer who typed half a
   * sentence and then reached for the mic must not lose their typing.
   */
  const appendDictated = useCallback(
    (alternatives: string[]) => {
      // Score with the SAME context the real parse uses. Scoring with
      // different rules was a bug: in a broiler cycle an alternative
      // containing "eggs" scored well here and was then rejected by
      // the actual parse, so the reading that mentioned eggs could
      // beat the one that mentioned the vaccine, and the vaccine was
      // lost.
      const ctx = { currentBirds, aliases, productionType, schedule: protocol, today: recordDate, extraTerms, vocabulary: farmNouns };

      // ONLY high-confidence fields count, and alternative 0 has to be
      // beaten outright to be displaced.
      //
      // Counting every field let a garbled alternative that produced
      // three uncertain readings beat the recogniser's own best guess
      // carrying one clean one — which is how "100ml of Lasota
      // vaccine" stopped being recognised after alternatives were
      // added. The recogniser's ranking is good; this only overrides
      // it when another reading is unambiguously a better record.
      const scoreOf = (candidate: string) =>
        parseQuickRecord(candidate, ctx).fields.filter((f) => f.confidence === 'high').length;

      let best = alternatives[0] ?? '';
      let bestScore = scoreOf(best);
      for (const candidate of alternatives.slice(1)) {
        const score = scoreOf(candidate);
        if (score > bestScore) {
          bestScore = score;
          best = candidate;
        }
      }

      setText((prev) => {
        const joined = prev.trim() === '' ? best : `${prev.trim()} ${best}`;
        return joined.slice(0, MAX_INPUT);
      });
      setRemoved(new Set());
    setEdited(new Map());
    setPicked(new Map());
    },
    [currentBirds, aliases, productionType, protocol, recordDate, extraTerms, farmNouns],
  );

  const dictation = useDictation(appendDictated);
  const listening = dictation.status === 'listening';

  /**
   * The app's own voice, for the farmer who cannot read the chips.
   *
   * NEVER AUTOMATIC. It speaks on a tap and on nothing else: a phone
   * that talks by itself in a market is a phone that gets silenced
   * for good. See use-speech.ts for why it can never cost airtime.
   */
  const speech = useSpeech();

  // Parsing is a pure function over a 500-character cap, so running it
  // on every keystroke costs nothing and avoids the stale-chip window a
  // debounce would open between what is typed and what would be saved.

  const parsed = useMemo(() => {
    const result = parseQuickRecord(text, {
      currentBirds, aliases, productionType,
      // The farm's own protocol, so "vitamin" resolves to the row the
      // farmer is scheduled to give rather than to the word.
      schedule: protocol,
      today: recordDate,
      // Words taught since this build shipped.
      extraTerms,
    });
    return { ...result, fields: applyCarryForward(result.fields, lastFeed ?? null) };
  }, [text, currentBirds, lastFeed, aliases, productionType, protocol, recordDate, extraTerms]);

  const moment = momentOverride ?? parsed.moment;

  /**
   * Values the farmer corrected by hand.
   *
   * Needed because a badly misheard sentence gets the KIND right and
   * the NUMBER wrong far more often than the reverse — one spoken
   * "25 culled birds" came back as "1 coil bed 25 coiled bed 25...",
   * where the first number is 1 and the real count is buried. Without
   * this they would have to re-dictate the whole sentence to fix a
   * digit, which on a destructive field like culling is the moment
   * they give up and guess.
   *
   * Keyed by index into parsed.fields, cleared whenever the text
   * changes, because the indices then mean something else.
   */
  const [edited, setEdited] = useState<ReadonlyMap<number, number>>(new Map());

  /**
   * A vaccine or treatment the farmer named themselves.
   *
   * Keyed like `edited`, and cleared with it, because both are keyed
   * by position in the parse and the positions move when the text
   * does. A pick is the farmer's own word on what went into the
   * flock, so it overrides the sentence rather than merging with it.
   */
  const [picked, setPicked] = useState<ReadonlyMap<number, PickedHealth>>(new Map());

  /**
   * Accept a hand-typed value, or ignore it.
   *
   * The same bounds the parser applies, applied again — a typed value
   * reaches the payload builder by the identical path as a spoken one
   * and must not be able to carry anything a spoken one could not.
   */
  const setValueAt = (index: number, raw: string) => {
    const n = Number.parseFloat(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return;
    setEdited((prev) => new Map(prev).set(index, n));
  };

  const withEdits = parsed.fields.map((f, i) => {
    const override = edited.get(i);
    const base = override === undefined ? f : { ...f, value: override };
    const choice = picked.get(i);
    if (choice === undefined) return base;
    // Named by hand, so nothing is left to check: the caution and the
    // low-confidence mark both came from not knowing what this was.
    return {
      ...base,
      confidence: 'high' as const,
      caution: undefined,
      detail: {
        ...base.detail,
        ...(base.kind === 'vaccination'
          ? { vaccineName: choice.name }
          : { treatmentType: choice.name }),
        protocolItemId: choice.itemId,
        protocolDosage: choice.dosage,
        treatmentReason: choice.reason,
      },
    };
  });

  /*
   * Split off anything this farm does not record.
   *
   * The wizard never offers a step for a switched-off event, so quick
   * record must not post one either. It used to, and the server
   * answered "water records are disabled in this farm settings" — a
   * 422, which the outbox treats as permanent, leaving a record that
   * could never be sent under a "Try again" button that would refuse
   * it every time.
   *
   * Declined here instead, with the reason and where to change it,
   * alongside the parser's own rejections.
   */
  // Quick record parses free text, so a farmer on a pond could type
  // "20 litres of water" and have it accepted even though no water
  // step exists for them. Dropped here for the same reason the step
  // is hidden: the number would not mean anything.
  /**
   * The vertical decides whether a harvest may be recorded, and
   * the server decides the same way.
   *
   * It is passed as undefined while the farm list is still
   * loading rather than as a wrong value, because enabledKinds
   * treats an unknown vertical as "allow and let the server
   * answer", which is the right call for a farmer who typed
   * something real before the cache warmed. Sending a guessed
   * vertical here would silently drop their words instead.
   */
  const parsedAllowed = enabledKinds(enabled, verticalLoading ? undefined : vertical);
  const allowed: ReadonlySet<FieldKind> = stockDrinksWater
    ? parsedAllowed
    : new Set([...parsedAllowed].filter((k) => k !== 'water'));
  const offFields = withEdits.filter((f) => !allowed.has(f.kind));
  const onFields = withEdits.filter((f) => allowed.has(f.kind));
  const notTracked = offFields.map((f) => ({
    kind: f.kind,
    sourceText: f.sourceText,
    reason: notTrackedReason(f.kind, farmNouns),
  }));

  const kept = onFields.filter((_, i) => !removed.has(i));

  // Read from the cache, never fetched. Offline this is whatever the
  // finance screen last held, and null when it held nothing.
  const finance = qc.getQueryData<FlockFinanceDto>(['flock-finance', flockId]) ?? null;
  const impact = useMemo(
    () => moneyImpact(kept, { currentBirds, finance }),
      [kept, currentBirds, finance],
  );
  /**
   * What this flock is due around now, for the "did you mean" row.
   *
   * Three, because this is a prompt and not a protocol screen: the
   * farmer is looking for the thing in their hand, and a list long
   * enough to scroll is one they will ignore.
   */
  const dueSoon = useMemo(
    () => scheduleChoices(protocol, recordDate).slice(0, 3),
    [protocol, recordDate],
  );

  const hasLowConfidence = kept.some((f) => f.confidence === 'low');
  const note = keepNote ? parsed.leftover : '';

  /**
   * A health entry with no name on it cannot be saved.
   *
   * It used to be saved in the sense that the button worked, the
   * toast said so, and the payload builder then dropped the record on
   * the floor because it had no vaccine or treatment to name. The
   * farmer was told they had logged a vaccination they had not. Now
   * the chip asks, and the button waits.
   */
  const unnamed = kept.filter(
    (f) =>
      (f.kind === 'vaccination' && !f.detail?.vaccineName)
      || (f.kind === 'treatment' && !f.detail?.treatmentType),
  );
  const canSave =
    !saving && unnamed.length === 0 && (kept.length > 0 || note.trim() !== '');

  // The button names what pressing it will actually do. While the box is
  // empty it must not read "Save note" — that promises an action that is
  // neither available nor what would happen, and a disabled control that
  // describes the wrong outcome reads as a bug rather than a prompt.
  const saveLabel =
    kept.length > 0
      ? `Save ${kept.length} ${kept.length === 1 ? 'entry' : 'entries'}`
      : note.trim() !== ''
        ? 'Save note'
        : 'Save record';

  const reset = () => {
    dictation.stop();
    setText('');
    setRemoved(new Set());
    setEdited(new Map());
    setPicked(new Map());
  };

  const save = async () => {
    if (!canSave) return;
    // Close the microphone before the save round-trip. Leaving it open
    // across a navigation is how a hot mic outlives the screen that
    // opened it.
    dictation.stop();
    const payloads = buildQuickRecordPayloads(kept, {
      recordDate,
      moment,
      note,
    });
    // A different ledger and a different endpoint — see
    // buildExpensePayloads. The currency comes from the app's own
    // setting and never from what was said.
    const expenses = buildExpensePayloads(kept, {
      recordDate,
      currency: DEFAULT_CURRENCY,
      flockId,
    });
    // Eggs and manure. These ARE daily records, so they join the same
    // list and ride the same endpoint — the only thing that makes them
    // different is that they carry no birds_delta.
    const produce = buildProduceSalePayloads(kept, {
      recordDate,
      currency: DEFAULT_CURRENCY,
    });
    /**
     * Harvests. Daily records like the rest, carrying a quantity
     * and a unit instead of money, so they join the same list and
     * ride the same endpoint.
     */
    const harvests = buildHarvestPayloads(kept, { recordDate });
    const records = [...payloads, ...produce, ...harvests];
    if (records.length === 0 && expenses.length === 0) return;

    setSaving(true);
    try {
      // Sequential, not Promise.all. Each POST shifts flock.current_birds
      // and the guidance the next one is validated against, and the
      // outbox serialises per store anyway — firing them together would
      // race the bird count for no gain.
      //
      // BUT ONE REFUSAL MUST NOT SWALLOW THE REST. This loop used to
      // let the first rejection throw, so "15 birds died and 2 bags of
      // feed and 40 litres of water" lost the deaths and the feed if
      // the water was refused — they were never even attempted, and
      // nothing on screen said so. A farmer reporting mortality cannot
      // have it dropped because an unrelated line failed.
      //
      // Every payload is attempted; the failures are counted and named.
      const failures: string[] = [];
      for (const payload of records) {
        try {
          await createRecord.mutateAsync(payload);
        } catch (err) {
          failures.push(apiErrorMessage(err, `Could not save the ${payload.event_type} entry.`));
        }
      }

      // Expenses, under the same rule: each attempted, none allowed to
      // take the others down. A farmer who said what they spent AND
      // what died must not lose the deaths because the ledger refused.
      for (const expense of expenses) {
        try {
          await createExpense.mutateAsync(expense);
        } catch (err) {
          failures.push(apiErrorMessage(err, `Could not save the ${expense.category} expense.`));
        }
      }

      if (failures.length > 0) {
        // Said once, naming the first reason. The sync screen carries
        // the rest; repeating every message here would bury the fact
        // that the other entries DID save.
        const total = records.length + expenses.length;
        toast.error(
          failures.length === total
            ? failures[0]
            : `Saved ${total - failures.length} of ${total}. ${failures[0]}`,
        );
      }
      // Learn from what was just confirmed. The leftover text is the
      // part the app did not understand, and the kinds the farmer kept
      // are what it should have understood it as — that pairing is the
      // whole training signal, and it only exists at the moment of a
      // successful save.
      void learnFromSave(parsed.leftover, kept);

      reset();
      onSaved?.();
    } catch {
      // useCreateDailyRecord already surfaces the error toast. Leaving
      // the text in place lets the farmer retry without re-dictating.
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border-2 border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-4">
      <label
        htmlFor={inputId}
        className="flex items-center gap-2 text-sm font-semibold text-[var(--color-brand-fg)]"
      >
        <Mic className="h-4 w-4 text-[var(--color-brand-primary)]" aria-hidden />
        Say what happened today
      </label>

      <div className="relative mt-2">
        <textarea
          id={inputId}
          value={text}
          onChange={(e) => {
            setText(e.target.value.slice(0, MAX_INPUT));
            setRemoved(new Set());
    setEdited(new Map());
    setPicked(new Map());
          }}
          maxLength={MAX_INPUT}
          rows={3}
          inputMode="text"
          autoComplete="off"
          autoCorrect="on"
          spellCheck={false}
          placeholder={recordPlaceholder}
          className={cn(
            // Right padding clears the mic button so long text never
            // runs underneath it.
            'w-full resize-none rounded-xl border-2 bg-[var(--color-brand-surface)] p-3 pr-14 text-base leading-snug outline-none',
            listening
              ? 'border-red-500'
              : 'border-[var(--color-brand-input-border)] focus:border-[var(--color-brand-primary)]',
          )}
        />

        {dictation.isAvailable && (
          <button
            type="button"
            onClick={listening ? dictation.stop : dictation.start}
            aria-label={listening ? 'Stop recording' : 'Record what happened'}
            aria-pressed={listening}
            className={cn(
              'absolute bottom-2.5 right-2.5 grid h-10 w-10 place-items-center rounded-full transition',
              listening
                ? 'bg-red-600 text-white'
                : 'bg-[var(--color-brand-primary)] text-[var(--color-brand-on-primary)] hover:bg-[var(--color-brand-primary-deep)]',
            )}
          >
            {listening ? (
              <Square className="h-4 w-4 fill-current" aria-hidden />
            ) : (
              <Mic className="h-5 w-5" aria-hidden />
            )}
            {/* A live microphone must be impossible to miss. */}
            {listening && (
              <span className="absolute inset-0 animate-ping rounded-full bg-red-500/60" />
            )}
          </button>
        )}
      </div>

      {/* Live region: what the recogniser has heard but not settled on.
          Shown so the farmer can see it is working, never saved — only
          final text reaches the box. */}
      <p aria-live="polite" className="sr-only">
        {listening ? 'Recording' : ''}
      </p>
      {listening && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-red-600">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-red-600" />
          Listening{dictation.interim ? `: ${dictation.interim}` : '… say what happened'}
        </p>
      )}

      {dictation.message && !listening && (
        <p className="mt-1.5 text-xs font-medium text-amber-700">{dictation.message}</p>
      )}

      {!listening && !dictation.message && (
        <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">
          {dictation.isAvailable
            ? 'Tap the microphone and talk, or just type. Pidgin is fine.'
            : 'Type what happened, or use the microphone on your keyboard. Pidgin is fine.'}
        </p>
      )}

      {/*
        READ IT BACK.
        
        The one moment in this flow that needs reading is the one
        moment being wrong costs something: the chips, just before
        saving. A farmer who reads poorly can do everything else here
        by voice and then has to squint at a row of numbers. This
        hands them the same sentence in the language they used.
        
        Hidden rather than disabled when the phone has no on-device
        voice, because a button that cannot work is worse than no
        button.
      */}
      {SHOW_READ_BACK && speech.available && kept.length > 0 && (
        <button
          type="button"
          onClick={() =>
            speech.speaking
              ? speech.stop()
              : speech.speak(readBack(kept, detectTongue(text)))
          }
          className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-brand-fg)] hover:border-[var(--color-brand-primary)]"
        >
          <Volume2 className="h-3.5 w-3.5 text-[var(--color-brand-primary)]" aria-hidden />
          {speech.speaking ? 'Stop' : 'Read it back'}
        </button>
      )}

      {/* Time of day, always visible once anything parsed.
          It was being detected and silently applied — a farmer who said
          "in the morning" had no way to see it had landed, and one who
          forgot to say it had no way to set it. */}
      {kept.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-[var(--color-brand-muted)]">Time:</span>
          {MOMENTS.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setMomentOverride(m.value)}
              aria-pressed={moment === m.value}
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs font-semibold transition',
                moment === m.value
                  ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-primary)] text-[var(--color-brand-on-primary)]'
                  : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] text-[var(--color-brand-muted)]',
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      {kept.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="What we understood">
          {/* withEdits, NOT parsed.fields — rendering the unedited
              list is how the number input silently ignored every
              correction the farmer typed into it. */}
          {withEdits.map((field, i) =>
            removed.has(i) ? null : (
              <li key={`${field.kind}-${i}`}>
                <Chip
                  field={field}
                  onRemove={() =>
                    setRemoved((prev) => new Set(prev).add(i))
                  }
                  onValue={(raw) => setValueAt(i, raw)}
                  choices={
                    field.kind === 'vaccination' || field.kind === 'treatment'
                      ? scheduleChoices(protocol, recordDate, field.kind)
                      : []
                  }
                  onPick={(choice) =>
                    setPicked((prev) => new Map(prev).set(i, choice))
                  }
                />
              </li>
            ),
          )}
        </ul>
      )}

      {/* Understood, then declined. Said plainly, because a farmer who
          sees nothing happen learns only that the app is unreliable. */}
      {[...parsed.rejected, ...notTracked].map((r) => (
        <p
          key={`${r.kind}-${r.sourceText}`}
          className="mt-2 flex items-start gap-1.5 text-xs font-medium text-amber-700"
        >
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          {r.reason}
        </p>
      ))}

      {hasLowConfidence && (
        <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-[var(--color-brand-warning,#b45309)]">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          Check the marked numbers before saving.
        </p>
      )}

      {parsed.leftover.trim() !== '' && (
        <label className="mt-3 flex items-start gap-2 text-xs text-[var(--color-brand-muted)]">
          <input
            type="checkbox"
            checked={keepNote}
            onChange={(e) => setKeepNote(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand-primary)]"
          />
          {/* Rendered as text, never as markup. */}
          <span>
            Save the rest as a note: &ldquo;{parsed.leftover.slice(0, MAX_NOTE)}&rdquo;
          </span>
        </label>
      )}

      {/*
        What the money means, in the second before they confirm.
        
        This is the part a competitor with speech-to-a-form cannot
        copy: it needs the cost model, the flock size and the ledger.
        Computed locally so it is right with no signal, and the cycle
        total is simply absent when nothing is cached rather than
        showing a stale number as current.
      */}
      {impact && (
        <div className="mt-3 rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] px-3 py-2.5">
          <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
            {/*
              PLAIN VERBS, not accounting shorthand.
              
              This read "₦9,000 in", which was meant as money in and
              lands as an unfinished sentence — in what? A farmer
              should never have to work out which direction the money
              went, and "spent" and "earned" are words they already
              use.
            */}
            {impact.out > 0 && impact.in > 0
              ? `You spent ${money(impact.out)} and earned ${money(impact.in)}`
              : impact.out > 0
                ? `You spent ${money(impact.out)}`
                : `You earned ${money(impact.in)}`}
            {/* The trailing phrase has to belong to ONE figure. With
                money going both ways, "about ₦93.75 per bird" could
                attach to either, so the net is shown instead — which
                is the thing a farmer wants from a sentence that both
                spends and earns. */}
            {impact.out > 0 && impact.in > 0 ? (
              <span className="font-semibold text-[var(--color-brand-muted)]">
                {' \u00b7 '}{money(Math.abs(impact.net))}{impact.net >= 0 ? ' down overall' : ' up overall'}
              </span>
            ) : impact.perBird !== null ? (
              <span className="font-semibold text-[var(--color-brand-muted)]">
                {/*
                  "per <noun>", from the declared noun, and both
                  halves of that are the fix.
                 
                  The noun was hardcoded: a greenhouse grower who
                  logged ₦8,000 of netting was told it came to
                  "about ₦33.33 a bird" on a bay of tomatoes.
                 
                  "per" rather than "a" because the article has
                  to agree with a noun this does not know. Cold
                  chain's declared noun is "item", so the direct
                  repair produced "about ₦33.33 a item". Picking
                  "a" or "an" here would be building grammar in a
                  view, which is how this app once shipped
                  "fishs". "per" needs no article and is what the
                  sales page one click away already says.
                */}
                {' \u00b7 about '}{money(impact.perBird)}{` per ${stock}`}
              </span>
            ) : null}
          </p>
          {impact.categoryToDate && (
            <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
              That puts this cycle at{' '}
              <strong className="text-[var(--color-brand-fg)]">
                {money(impact.categoryToDate.amount)}
              </strong>{' '}
              on {(EXPENSE_CATEGORY_LABEL[impact.categoryToDate.category] ?? impact.categoryToDate.category).toLowerCase()}.
            </p>
          )}
        </div>
      )}

      {/*
        THE RECOGNISER WILL KEEP INVENTING WORDS, so this is the net
        under all of them. One farmer saying "gumboro vaccine" got
        back "gongoro Basin" and then "bunguru" — five edits from the
        word they said, which no fuzzy match could safely accept and
        no list could have predicted.
        
        What the app does know is what this flock is due. Offering
        those by name turns an unrecognisable sentence into one tap,
        and it costs nothing when the guess is wrong: the row's name
        is appended to what they said, so they can see it land and
        clear it.
      */}
      {text.trim() !== '' && parsed.understoodNothing && dueSoon.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-[var(--color-brand-fg)]">
            Did you mean one of these?
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {dueSoon.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() =>
                    setText((prev) => `${prev.trim()} ${item.name}`.slice(0, MAX_INPUT))
                  }
                  className="rounded-full border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-brand-fg)] hover:border-[var(--color-brand-primary)]"
                >
                  {item.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {text.trim() !== '' && parsed.understoodNothing && (
        <p className="mt-3 text-xs text-[var(--color-brand-muted)]">
          That didn&rsquo;t include a number we recognised.{' '}
          {onUseWizard && (
            <button
              type="button"
              onClick={onUseWizard}
              className="font-semibold text-[var(--color-brand-primary)] underline underline-offset-2"
            >
              Use the full form instead
            </button>
          )}
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        <Button type="button" onClick={save} disabled={!canSave} className="flex-1">
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving
            </>
          ) : (
            <>
              <Check className="h-4 w-4" aria-hidden /> {saveLabel}
            </>
          )}
        </Button>
        {text !== '' && (
          <Button type="button" variant="outline" onClick={reset} disabled={saving}>
            Clear
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * One understood value, shown back in the farmer's own words.
 *
 * `sourceText` is echoed so they can see which part of what they said
 * produced this number — that is what makes a wrong parse obvious at a
 * glance instead of after the flock count drifts.
 */
/** A vaccine or treatment the farmer chose by hand. */
export interface PickedHealth {
  readonly name: string;
  readonly itemId?: string;
  readonly dosage?: string;
  readonly reason?: string;
}

function Chip({
  field,
  onRemove,
  onValue,
  choices,
  onPick,
}: {
  field: ParsedField;
  onRemove: () => void;
  /** Raw input string; the caller validates before accepting it. */
  onValue: (raw: string) => void;
  /** This flock's protocol rows of this kind, nearest its age first. */
  choices: readonly FlockScheduleItemDto[];
  onPick: (choice: PickedHealth) => void;
}) {
  const low = field.confidence === 'low';
  const isHealth = field.kind === 'vaccination' || field.kind === 'treatment';
  const named = field.kind === 'vaccination'
    ? field.detail?.vaccineName
    : field.detail?.treatmentType;
  const showsValue =
    field.value > 0 || (field.kind !== 'vaccination' && field.kind !== 'treatment');
  const detail = detailText(field);
  const isMoney = field.kind === 'expense' || field.kind === 'produce_sale';
  const inherited = field.detail?.inherited ?? [];
  // Only the brand line is worth naming when just the type carried
  // over — a ration follows bird age and is far less likely to be
  // wrong than a brand the farmer may have switched.
  const inheritedCount = inherited.includes('feedBrand') ? inherited.length : 0;

  return (
    <span
      className={cn(
        'inline-flex max-w-full flex-col gap-0.5 rounded-xl border px-2.5 py-1.5',
        low
          ? 'border-[var(--color-brand-warning,#b45309)] bg-amber-50'
          : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-accent)]/30',
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-semibold leading-none">
        {low && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden />}
        <span className="flex items-center gap-1">
          {KIND_LABEL[field.kind]}
          {/* Vaccination and treatment are facts without counts, so a
              bare "Vaccine: 0" would read as nonsense. */}
          {showsValue && (
            <>
              :
              {/* The number is editable in place. A badly misheard
                  sentence gets the kind right and the count wrong far
                  more often than the reverse, and making the farmer
                  re-dictate to fix one digit is where they give up and
                  guess instead. */}
              {/* Money reads as money. A bare "45000" beside a bird
                  count is the farmer's cue that the app has understood
                  a price rather than a quantity, and the naira sign is
                  what carries that in one glance. */}
              {isMoney && <span aria-hidden>&nbsp;&#8358;</span>}
              <input
                type="number"
                inputMode={isMoney ? 'decimal' : 'numeric'}
                min={0}
                // A count of a million birds is absurd; a spend of a
                // million naira is a batch of day-olds. Sharing one
                // ceiling would have silently clamped real prices.
                max={isMoney ? 999_999_999.99 : 1_000_000}
                step={isMoney ? '0.01' : '1'}
                value={field.value}
                onChange={(e) => onValue(e.target.value)}
                aria-label={isMoney ? 'Amount spent' : `${KIND_LABEL[field.kind]} amount`}
                className={cn(
                  'rounded border border-transparent bg-[var(--color-brand-surface-70)] px-0.5 text-center font-semibold tabular-nums text-[var(--color-brand-fg)] underline decoration-dotted underline-offset-2 focus:border-[var(--color-brand-primary)] focus:outline-none',
                  isMoney ? 'w-[9ch]' : 'w-[5.5ch]',
                )}
              />
            </>
          )}
          {field.unit && field.unit !== 'eggs' ? ` ${field.unit}` : ''}
          {detail ? ` · ${detail}` : ''}
          {/* Grouped. A bare 200000 beside a bird count is the one
              figure a farmer cannot check at a glance. */}
          {field.amount !== undefined
            ? ` · ₦${field.amount.toLocaleString('en-NG')}`
            : ''}
        </span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${KIND_LABEL[field.kind]}`}
          className="ml-0.5 rounded-full p-0.5 text-[var(--color-brand-muted)] hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </span>

      {field.conversionNote && (
        <span className="text-[11px] text-[var(--color-brand-muted)]">
          {field.conversionNote}
        </span>
      )}
      {/* Anything filled in from the last record says so. A brand the
          farmer cannot see is how weeks of entries end up against a
          brand they stopped buying. */}
      {inheritedCount > 0 && (
        <span className="text-[11px] italic text-[var(--color-brand-muted)]">
          {inheritedCount === 2 ? 'Type and brand' : 'Brand'} kept from your last record
        </span>
      )}
      {field.caution && (
        <span className="text-[11px] font-medium text-amber-800">{field.caution}</span>
      )}
      {/* What the protocol says to give, shown while it can still be
          acted on. A farmer holding the sachet is the only person who
          can check the dose, and this is the moment they are holding
          it. Never saved — the protocol owns it. */}
      {field.detail?.protocolDosage && (
        <span className="text-[11px] text-[var(--color-brand-muted)]">
          {field.detail.protocolDosage}
        </span>
      )}
      {isHealth && (
        <HealthPicker
          kind={field.kind}
          current={named}
          choices={choices}
          onPick={onPick}
        />
      )}
    </span>
  );
}

/**
 * Pick the vaccine or treatment, from this flock's own protocol first.
 *
 * THE PROTOCOL ROWS COME FIRST AND ARE LABELLED BY WHEN THEY ARE DUE,
 * because the farmer is standing in the pen giving something today,
 * and the thing due today is almost always what they mean. The
 * shipped list is underneath for anything given off protocol.
 *
 * Writing the row's own name is the whole point: the dashboard counts
 * a dose as given by matching the record's name against the schedule,
 * so a name chosen here is what makes the scheduled dose go green.
 */
function HealthPicker({
  kind,
  current,
  choices,
  onPick,
}: {
  kind: 'vaccination' | 'treatment';
  current: string | undefined;
  choices: readonly FlockScheduleItemDto[];
  onPick: (choice: PickedHealth) => void;
}) {
  const generic = kind === 'vaccination' ? VACCINE_LABELS : TREATMENT_LABELS;
  const label = kind === 'vaccination' ? 'Vaccine' : 'Treatment';

  return (
    <select
      value={current ?? ''}
      aria-label={`${label} given`}
      onChange={(e) => {
        const name = e.target.value;
        if (name === '') return;
        const row = choices.find((c) => c.name === name);
        onPick({
          name,
          itemId: row?.id,
          dosage: row?.dosage ?? undefined,
          reason: reasonForTarget(row?.diseaseTarget),
        });
      }}
      className="mt-1 max-w-[18rem] rounded border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-1.5 py-1 text-[11px] font-medium focus:border-[var(--color-brand-primary)] focus:outline-none"
    >
      {current === undefined && <option value="">Pick the {label.toLowerCase()}</option>}
      {choices.length > 0 && (
        <optgroup label="Your protocol">
          {choices.map((c) => (
            <option key={c.id} value={c.name}>
              {c.name}
              {dueLabel(c)}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Other">
        {generic.map((g) => (
          <option key={g} value={g}>{g}</option>
        ))}
        {/* The parser's own reading, kept selectable so choosing the
            dropdown and changing your mind is not a one-way door. */}
        {current !== undefined && !generic.includes(current)
          && !choices.some((c) => c.name === current) && (
          <option value={current}>{current}</option>
        )}
      </optgroup>
    </select>
  );
}

/** " · due today", " · 3 days away", " · was due 2 days ago". */
function dueLabel(item: FlockScheduleItemDto): string {
  const today = Date.parse(`${todayOnFarm()}T00:00:00Z`);
  const when = Date.parse(`${item.scheduledDate}T00:00:00Z`);
  if (!Number.isFinite(when) || !Number.isFinite(today)) return '';
  const days = Math.round((when - today) / 86_400_000);
  if (days === 0) return ' · due today';
  if (days > 0) return ` · in ${days} day${days === 1 ? '' : 's'}`;
  return ` · was due ${-days} day${days === -1 ? '' : 's'} ago`;
}
