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
    }
  | {
      readonly kind: 'close';
      readonly batchId: string;
      readonly status: 'dispatched' | 'discarded';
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
    amount: m.amount !== undefined ? String(m.amount) : '',
    caution: m.caution,
    sourceText: m.sourceText,
    batchOptions: matches.matches,
    roomOptions: roomMatches.matches.map((r) => ({ id: r.batch.id, name: r.batch.label })),
  };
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
      return { kind: 'split', batchId: d.batchId, quantity: qty, status };
    }
  }

  // No figure, or a figure equal to what is held, or a consignment
  // with no recorded quantity to compare against: the whole thing
  // leaves. The consignment with no quantity is the honest case for a
  // close — there is no basis on which to divide it.
  return { kind: 'close', batchId: d.batchId, status };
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
 * "20 cartons" is not. Everything else takes a plain -s, which is
 * correct for every unit in STOCK_UNITS.
 */
const UNCOUNTABLE: ReadonlySet<string> = new Set(['kg', 'g', 'ml']);

function unitPhrase(unit: string, quantity: number): string {
  if (unit === '') return '';
  if (UNCOUNTABLE.has(unit) || quantity === 1) return ` ${unit}`;
  return ` ${unit}s`;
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
      return `${verb} ${plan.quantity}${unitPhrase(d.unit, plan.quantity)} of ${name} and leaves ${left}${unitPhrase(d.unit, left)} in store.`;
    }

    case 'close': {
      const held = chosen?.batch.quantity;
      const verb = plan.status === 'discarded' ? 'Writes off' : 'Dispatches';
      return `${verb} the whole consignment of ${name}${
        typeof held === 'number' ? ` (${held}${unitPhrase(d.unit, held)})` : ''
      }.`;
    }
  }
}
