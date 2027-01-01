/**
 * What a spoken movement becomes, and which call it turns into.
 *
 * Separated from the screen because this is the part worth testing.
 * The decision in `planFor` — close the consignment or split it — is
 * the difference between an inventory that stays correct and one that
 * silently loses stock, and it is a dozen lines of comparison that
 * should not need a browser to prove.
 *
 * Pure: no I/O, no clock, no network. `planFor` returns a description
 * of the call to make; the screen makes it.
 */

import {
  matchRoom,
  matchStoredBatch,
  STOCK_UNITS,
  type BatchMatch,
  type StockDirection,
  type StockMovement,
} from '@fsi/record-core';
import type { ColdChainBatchDto } from '@/lib/api';

export interface RoomChoice {
  readonly id: string;
  readonly name: string;
}

/**
 * One editable entry on the confirmation screen.
 *
 * The number fields are strings because they are bound to inputs the
 * operator edits, and an input that silently coerces an empty string
 * to zero is how a dispatch of nothing gets saved.
 */
export interface StockDraft {
  readonly key: string;
  verb: StockDirection;
  quantity: string;
  unit: string;
  label: string;
  roomId: string;
  batchId: string;
  amount: string;
  /**
   * Who the stock went to, for an outward movement.
   *
   * Free text and optional: a trader selling off the back of a truck
   * at Mile 12 does not know the buyer's name, and a field that
   * blocked the dispatch until they invented one would simply be
   * filled with a full stop. It matters to the operator who does
   * know, because "where did the other thirty cartons go" is the
   * question a stocktake asks and a dispatch with no customer cannot
   * answer.
   */
  dispatchedTo: string;
  /**
   * What it sold for, on an outward movement.
   *
   * Never parsed from the sentence. The parser reads no price off a
   * dispatch, deliberately and for the same reason it reads no lot
   * code: a mis-heard figure here lands in a margin calculation,
   * and a wrong number in a ledger is worse than a blank one. The
   * operator types it or leaves it.
   */
  saleAmount: string;
  readonly caution?: string;
  readonly sourceText: string;
  readonly batchOptions: readonly BatchMatch<ColdChainBatchDto>[];
  readonly roomOptions: readonly RoomChoice[];
}

export type StockPlan =
  | { readonly kind: 'blocked'; readonly reason: string }
  | {
      readonly kind: 'create';
      readonly penId: string;
      readonly label: string;
      readonly quantity?: number;
      readonly unit?: string;
      readonly valueAmount?: number;
    }
  | { readonly kind: 'move'; readonly batchId: string; readonly penId: string }
  | {
      readonly kind: 'split';
      readonly batchId: string;
      readonly quantity: number;
      readonly status: 'dispatched' | 'discarded';
      readonly dispatchedTo?: string;
      readonly saleAmount?: number;
      readonly saleCurrency?: string;
    }
  | {
      readonly kind: 'close';
      readonly batchId: string;
      readonly status: 'dispatched' | 'discarded';
      readonly dispatchedTo?: string;
      readonly saleAmount?: number;
      readonly saleCurrency?: string;
    };

/**
 * A parsed movement, ready for the operator to check.
 *
 * TWO THINGS ARE DELIBERATELY NOT PRE-FILLED.
 *
 * `batchId` is always empty, however well a candidate scored.
 * Dispatching a consignment closes it and fixes what the breach
 * report says about where that stock sat, so the operator taps the
 * row. There is no confidence threshold that skips the tap.
 *
 * `roomId` is empty unless the facility has exactly one room. With
 * one room there is no other answer and asking is pedantry; with two,
 * a guess is a guess about which temperature log the stock is judged
 * against, and the suggested room is moved to the top of the list
 * instead of being selected.
 */
export function toStockDraft(
  m: StockMovement,
  index: number,
  inStore: readonly ColdChainBatchDto[],
  rooms: readonly RoomChoice[],
  knownCustomers: readonly string[] = [],
): StockDraft {
  const matches = matchStoredBatch(m.label, inStore, m.quantity, m.unit);
  const roomMatches = matchRoom(m.destination, rooms);

  return {
    key: `${index}-${m.sourceText.slice(0, 24)}`,
    verb: m.verb,
    quantity: m.quantity !== undefined ? String(m.quantity) : '',
    unit: m.unit ?? '',
    label: m.label ?? '',
    roomId: m.verb === 'in' && rooms.length === 1 ? rooms[0]!.id : '',
    batchId: '',
    // "sold twenty cartons of tilapia TO MUSA" already gave us the
    // name — the parser captures it as the movement's destination,
    // and until now an outward movement threw it away because only a
    // move had anywhere to put it.
    //
    // Pre-filled rather than applied: the same phrase can name a
    // truck rather than a buyer, so it lands in a field the operator
    // reads before saving. Not pre-filled for a write-off, which has
    // no customer by definition.
    dispatchedTo: m.verb === 'out' ? customerName(m.destination, knownCustomers) : '',
    saleAmount: '',
    amount: m.amount !== undefined ? String(m.amount) : '',
    caution: m.caution,
    sourceText: m.sourceText,
    batchOptions: matches.matches,
    roomOptions: roomMatches.matches.map((r) => ({ id: r.batch.id, name: r.batch.label })),
  };
}

/**
 * The buyer's name, spelled the way this facility already spells it.
 *
 * THE PARSER LOWERCASES EVERYTHING, which is right for matching and
 * wrong for a name. "sold twenty cartons to Musa Traders" comes back
 * as "musa traders", and saving that creates a second customer
 * beside the existing "Musa Traders" — the exact duplication the
 * suggestion list exists to prevent, introduced by the feature meant
 * to prevent it.
 *
 * So an existing customer wins on a case-insensitive match, and its
 * stored spelling is used verbatim. With no match the name is title
 * cased, because "musa traders" sitting in a column of properly
 * cased names looks like a mistake and invites someone to "fix" it
 * into a third spelling.
 *
 * Still only a pre-fill: it lands in a field the operator reads.
 */
function customerName(spoken: string | undefined, known: readonly string[]): string {
  if (typeof spoken !== 'string' || spoken.trim() === '') return '';
  const name = spoken.trim();

  const existing = known.find(
    (c) => typeof c === 'string' && c.toLowerCase() === name.toLowerCase(),
  );
  if (existing !== undefined) return existing;

  return name.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
}

/** A positive, finite number, or null. The gate every figure passes. */
function figure(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function chosenMatch(d: StockDraft): BatchMatch<ColdChainBatchDto> | undefined {
  return d.batchOptions.find((m) => m.batch.id === d.batchId);
}

/**
 * Which call to make, or why we cannot make one.
 *
 * THE SPLIT-OR-CLOSE DECISION IS THE POINT OF THIS FUNCTION. Twenty
 * cartons drawn from a fifty-carton consignment is a split: the
 * thirty keep their row, their pro-rata value and their exposure
 * history. Fifty drawn from fifty is a close. Getting that backwards
 * in the first direction loses thirty cartons from the inventory;
 * getting it backwards in the second leaves a zero-quantity
 * consignment sitting in store forever.
 *
 * More than the consignment holds is refused here rather than sent,
 * even though the server refuses it too. The operator can fix a
 * mishearing in front of them; they cannot fix a toast.
 */
export function planFor(d: StockDraft, defaultCurrency?: string): StockPlan {
  if (d.verb === 'unclear') {
    return { kind: 'blocked', reason: 'Say whether this stock came in or went out.' };
  }

  const qty = figure(d.quantity);

  if (d.verb === 'in') {
    const label = d.label.trim();
    if (label === '') {
      return { kind: 'blocked', reason: 'Type what this consignment is.' };
    }
    if (d.roomId === '') {
      return { kind: 'blocked', reason: 'Choose which room it went into.' };
    }

    const value = figure(d.amount);

    return {
      kind: 'create',
      penId: d.roomId,
      label,
      ...(qty !== null ? { quantity: qty } : {}),
      ...(d.unit !== '' ? { unit: d.unit } : {}),
      // The currency rides along with the figure or not at all. A
      // value with no currency is a number nobody can total, and this
      // facility's stock value feeds an insurance claim.
      ...(value !== null && defaultCurrency !== undefined
        ? { valueAmount: value }
        : {}),
    };
  }

  if (d.batchId === '') {
    return { kind: 'blocked', reason: 'Tap the consignment this applies to.' };
  }

  const chosen = chosenMatch(d);
  if (chosen === undefined) {
    // The operator picked a row and then edited the name, so the
    // candidate list was rebuilt without it. Better to ask again than
    // to send an id that no longer corresponds to what is on screen.
    return { kind: 'blocked', reason: 'Tap the consignment again.' };
  }

  if (d.verb === 'move') {
    if (d.roomId === '') {
      return { kind: 'blocked', reason: 'Choose which room it moved to.' };
    }
    if (d.roomId === chosen.batch.pen.id) {
      return { kind: 'blocked', reason: 'That is the room it is already in.' };
    }
    return { kind: 'move', batchId: d.batchId, penId: d.roomId };
  }

  const status = d.verb === 'discard' ? 'discarded' : 'dispatched';
  const held = typeof chosen.batch.quantity === 'number' && Number.isFinite(chosen.batch.quantity)
    ? chosen.batch.quantity
    : null;

  if (qty !== null && held !== null) {
    if (qty > held) {
      return {
        kind: 'blocked',
        reason: `That consignment only holds ${held}${
          chosen.batch.unit ? ` ${chosen.batch.unit}` : ''
        }. Correct the figure or pick another.`,
      };
    }
    if (qty < held) {
      return {
        kind: 'split',
        batchId: d.batchId,
        quantity: qty,
        status,
        ...sentTo(d),
        ...soldFor(d, defaultCurrency),
      };
    }
  }

  // No figure, or a figure equal to what is held, or a consignment
  // with no recorded quantity to compare against: the whole thing
  // leaves. The consignment with no quantity is the honest case for a
  // close — there is no basis on which to divide it.
  return {
    kind: 'close',
    batchId: d.batchId,
    status,
    ...sentTo(d),
    ...soldFor(d, defaultCurrency),
  };
}

/**
 * The sale price, when there is one and somewhere to put it.
 *
 * Only on a dispatch: a figure against a write-off reads on a
 * report as though somebody sold what they threw away, and the
 * server drops it anyway.
 *
 * Only with a currency. The server requires the pair, and a figure
 * nobody can total is worse than no figure — this one ends up in a
 * margin.
 */
function soldFor(d: StockDraft, currency?: string): { saleAmount?: number; saleCurrency?: string } {
  if (d.verb !== 'out' || currency === undefined) return {};

  const amount = figure(d.saleAmount);

  return amount === null ? {} : { saleAmount: amount, saleCurrency: currency };
}

/**
 * The customer, when there is one worth sending.
 *
 * Only on a dispatch. A write-off has no customer, and sending one
 * would put a buyer's name against stock that was thrown away, which
 * is the kind of thing that reads very badly on a report somebody
 * takes to an insurer.
 *
 * Trimmed and capped at the column's own length rather than left to
 * the server to reject: an operator who typed a long note into the
 * wrong field should be told by the field, not by a toast after the
 * stock has already failed to move.
 */
function sentTo(d: StockDraft): { dispatchedTo?: string } {
  if (d.verb !== 'out') return {};
  const name = d.dispatchedTo.trim().slice(0, 255);
  return name === '' ? {} : { dispatchedTo: name };
}

/**
 * "20 cartons", "1 carton", "20 kg".
 *
 * The outcome sentence is the last thing an operator reads before
 * they dispatch stock, and "Dispatches 20 carton of Frozen tilapia"
 * reads like a machine wrote it, which is exactly the moment you want
 * them paying attention rather than skimming.
 *
 * The abbreviations are left alone: "20 kgs" is wrong in a way
 * "20 cartons" is not. The plural of each comes from STOCK_UNITS,
 * which declares one per unit.
 *
 * This comment used to claim a plain -s "is correct for every unit
 * in STOCK_UNITS". It never was: the table declares apiUnit 'box'.
 * A comment asserting a rule is not a test of it.
 */

/** " to Musa", or nothing. */
function to(plan: StockPlan): string {
  return 'dispatchedTo' in plan && plan.dispatchedTo !== undefined
    ? ` to ${plan.dispatchedTo}`
    : '';
}

function unitPhrase(unit: string, quantity: number): string {
  if (unit === '') return '';
  if (quantity === 1) return ` ${unit}`;

  /*
   * THE PLURAL IS LOOKED UP, NOT BUILT.
   *
   * This used to be `return ` ${unit}s``, under a comment claiming
   * that was correct for every unit in STOCK_UNITS. It was not:
   * STOCK_UNITS declares apiUnit 'box', so a cold store moving
   * twelve boxes of tilapia was shown "Moves 12 boxs" on the
   * confirmation line it is meant to read before saving.
   *
   * STOCK_UNITS now carries the plural beside each singular, which
   * also retires the UNCOUNTABLE set: 'kg' pluralises to 'kg'
   * because the table says so, not because a second list remembered
   * to mention it. A unit the table does not know keeps the
   * singular rather than inventing a form.
   */
  const declared = STOCK_UNITS.find((u) => u.apiUnit === unit);
  return ` ${declared?.plural ?? unit}`;
}

/**
 * What Save will do, said plainly before it does it.
 *
 * Built from the plan rather than from the draft, so the sentence
 * cannot disagree with the call. "Dispatches the whole consignment"
 * sitting next to a figure of twenty is the sentence that stops a
 * mistake, and it is only trustworthy if it is derived from the same
 * decision.
 */
export function outcomeSentence(d: StockDraft, plan: StockPlan): string {
  const chosen = chosenMatch(d);
  const name = chosen?.batch.label ?? 'it';

  switch (plan.kind) {
    case 'blocked':
      return plan.reason;

    case 'create':
      return `Records ${
        plan.quantity !== undefined
          ? `${plan.quantity}${unitPhrase(d.unit, plan.quantity)} of `
          : ''
      }${plan.label} as new stock in store.`;

    case 'move':
      return `Moves ${name} to the room you chose. Its exposure history stays with it.`;

    case 'split': {
      const held = chosen?.batch.quantity ?? 0;
      const left = Math.round((held - plan.quantity) * 1000) / 1000;
      const verb = plan.status === 'discarded' ? 'Writes off' : 'Dispatches';
      return `${verb} ${plan.quantity}${unitPhrase(d.unit, plan.quantity)} of ${name}${to(plan)} and leaves ${left}${unitPhrase(d.unit, left)} in store.`;
    }

    case 'close': {
      const held = chosen?.batch.quantity;
      const verb = plan.status === 'discarded' ? 'Writes off' : 'Dispatches';
      return `${verb} the whole consignment of ${name}${
        typeof held === 'number' ? ` (${held}${unitPhrase(d.unit, held)})` : ''
      }${to(plan)}.`;
    }
  }
}
