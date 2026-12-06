'use client';

import { useCallback, useId, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, Info, Loader2, Package, X } from 'lucide-react';
import {
  MAX_STOCK_INPUT,
  parseStockMoves,
  STOCK_UNITS,
  type BatchMatch,
  type StockDirection,
} from '@fsi/record-core';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { apiErrorMessage, endpoints, type ColdChainBatchDto, type ColdRoomDto } from '@/lib/api';
import {
  outcomeSentence,
  planFor,
  toStockDraft,
  type RoomChoice,
  type StockDraft,
  type StockPlan,
} from '@/lib/cold-chain/stock-draft';

/**
 * One sentence instead of a form, for stock through a door.
 *
 * THE VOICE IS THE PHONE'S, NOT OURS. This is a plain <textarea>. The
 * operator taps the microphone on their own keyboard and Android or
 * iOS writes text into it. We request no microphone permission,
 * record no audio, upload no audio and call no speech API, so there
 * is no new permission prompt, no new network call and no new way in.
 * It also works with no signal and costs no data, which in a cold
 * store with a metal roof matters more than the rest of it.
 *
 * NOTHING SAVES WITHOUT A TAP, and here that rule is load-bearing
 * rather than polite. Dispatching a consignment closes it, stamps a
 * dispatch time on it, and fixes what the breach report says about
 * where that stock sat. So the parser proposes, the matcher ranks,
 * and the operator picks the row. There is no confidence threshold
 * that skips the pick.
 *
 * NO LOT CODE IS EVER PARSED. The parser refuses to read one and says
 * when it heard something shaped like one; this screen passes that on
 * and sends the operator to the field. A wrong lot number on a breach
 * report is worse than a missing one, because the missing one is
 * visibly missing.
 *
 * A PART-DRAW IS A SPLIT, NOT A CLOSE. Twenty cartons out of a
 * fifty-carton consignment goes through the split endpoint so the
 * thirty stay in the inventory with their value and their exposure
 * history. Before that endpoint existed this screen could not have
 * been built honestly, which is why it was built first.
 *
 * The decisions above live in lib/cold-chain/stock-draft.ts, where
 * they are tested. This file is the screen.
 */

const VERBS: ReadonlyArray<{ value: StockDirection; label: string; hint: string }> = [
  { value: 'in', label: 'Came in', hint: 'New stock into a room' },
  { value: 'out', label: 'Went out', hint: 'Dispatched or sold' },
  { value: 'discard', label: 'Written off', hint: 'Spoiled or condemned' },
  { value: 'move', label: 'Moved', hint: 'To another room or a truck' },
];

/** The api unit values, deduplicated, in the order the parser lists them. */
const UNIT_VALUES = STOCK_UNITS.map((u) => u.apiUnit).filter((u, i, all) => all.indexOf(u) === i);

interface Props {
  readonly rooms: readonly ColdRoomDto[];
  /** Everything currently in store, for the matcher to rank against. */
  readonly inStore: readonly ColdChainBatchDto[];
  /**
   * Customers this facility has dispatched to before.
   *
   * Offered as suggestions for the same reason the manual form does
   * it: four people type "Musa Traders", "musa traders", "Musa
   * Traders " and "Musa Trading", and afterwards nothing can be
   * totalled by customer. Making the existing spelling the easy
   * choice fixes that without preventing a new name.
   */
  readonly knownCustomers?: readonly string[];
  readonly defaultCurrency?: string;
  readonly onSaved?: () => void;
  readonly onUseForm?: () => void;
}

export function StockQuickRecord({
  rooms,
  inStore,
  knownCustomers,
  defaultCurrency,
  onSaved,
  onUseForm,
}: Props) {
  const inputId = useId();
  const qc = useQueryClient();

  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<readonly StockDraft[] | null>(null);
  const [lotCodeSeen, setLotCodeSeen] = useState(false);
  const [leftover, setLeftover] = useState('');
  const [saving, setSaving] = useState(false);

  const roomChoices = useMemo<RoomChoice[]>(
    () => rooms.map((r) => ({ id: r.id, name: r.name })),
    [rooms],
  );

  const read = useCallback(() => {
    const result = parseStockMoves(text);
    setLotCodeSeen(result.lotCodeSeen);
    setLeftover(result.leftover);
    setDrafts(
      result.movements.map((m, i) => toStockDraft(m, i, inStore, roomChoices, knownCustomers)),
    );
  }, [text, inStore, roomChoices, knownCustomers]);

  const update = (key: string, patch: Partial<StockDraft>) =>
    setDrafts((ds) => (ds ?? []).map((d) => (d.key === key ? { ...d, ...patch } : d)));

  const remove = (key: string) => setDrafts((ds) => (ds ?? []).filter((d) => d.key !== key));

  const reset = () => {
    setText('');
    setDrafts(null);
    setLotCodeSeen(false);
    setLeftover('');
  };

  const save = async () => {
    const list = drafts ?? [];
    if (list.length === 0) return;

    const plans = list.map((d) => planFor(d, defaultCurrency));
    if (plans.some((p) => p.kind === 'blocked')) {
      toast.error('Some entries still need an answer.');
      return;
    }

    setSaving(true);
    let saved = 0;

    // Sequential, not concurrent. Two draws from the same consignment
    // in one breath have to be applied in order, and the server's row
    // lock would serialise them anyway while the second one read a
    // stale quantity from this page.
    for (const plan of plans) {
      try {
        await run(plan, defaultCurrency);
        saved++;
      } catch (e) {
        toast.error(apiErrorMessage(e));
        break;
      }
    }

    setSaving(false);

    if (saved > 0) {
      toast.success(saved === 1 ? 'Recorded.' : `${saved} entries recorded.`);
      await qc.invalidateQueries({ queryKey: ['cold-batches'] });
      if (saved === plans.length) reset();
      onSaved?.();
    }
  };

  const nothingUnderstood = drafts !== null && drafts.length === 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <label htmlFor={inputId} className="text-sm font-medium">
          Say what moved
        </label>
        <textarea
          id={inputId}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_STOCK_INPUT))}
          rows={3}
          maxLength={MAX_STOCK_INPUT}
          placeholder="Took out twenty cartons of tilapia"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-base leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-xs text-muted-foreground">
          Tap the microphone on your own keyboard, or type. Nothing is saved until you check it
          below.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={read} disabled={text.trim() === '' || saving} className="h-11">
          Read it back
        </Button>
        {drafts !== null && (
          <Button variant="outline" onClick={reset} disabled={saving} className="h-11">
            Start again
          </Button>
        )}
        {onUseForm && (
          <Button variant="ghost" onClick={onUseForm} disabled={saving} className="h-11">
            Use the form instead
          </Button>
        )}
      </div>

      {lotCodeSeen && (
        <Notice tone="info" icon={<Info className="h-4 w-4 shrink-0" />}>
          That sounded like it had a lot or batch code in it. <strong>It was not recorded.</strong>{' '}
          Dictation gets codes wrong often enough that a wrong one on a breach report is worse than
          none, so type it onto the consignment yourself if you need it.
        </Notice>
      )}

      {nothingUnderstood && (
        <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4 shrink-0" />}>
          Nothing in that was about stock moving. Try naming what happened and what it was, like
          &ldquo;took out twenty cartons of tilapia&rdquo;.
        </Notice>
      )}

      {drafts !== null && drafts.length > 0 && (
        <div className="space-y-3">
          {drafts.map((d) => (
            <DraftCard
              key={d.key}
              draft={d}
              rooms={roomChoices}
              knownCustomers={knownCustomers}
              defaultCurrency={defaultCurrency}
              onChange={(patch) => update(d.key, patch)}
              onRemove={() => remove(d.key)}
            />
          ))}

          {leftover !== '' && (
            <p className="text-xs text-muted-foreground">
              Not understood, and not saved: &ldquo;{leftover}&rdquo;
            </p>
          )}

          <Button onClick={save} disabled={saving} className="h-11 w-full">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {saving ? 'Saving' : `Save ${drafts.length === 1 ? 'this' : `all ${drafts.length}`}`}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── one entry ───────────────────────────── */

function DraftCard({
  draft,
  rooms,
  knownCustomers,
  defaultCurrency,
  onChange,
  onRemove,
}: {
  draft: StockDraft;
  rooms: readonly RoomChoice[];
  knownCustomers?: readonly string[];
  defaultCurrency?: string;
  onChange: (patch: Partial<StockDraft>) => void;
  onRemove: () => void;
}) {
  const customerListId = useId();
  const plan = planFor(draft, defaultCurrency);
  const blocked = plan.kind === 'blocked';
  const needsBatch = draft.verb === 'out' || draft.verb === 'discard' || draft.verb === 'move';

  return (
    <div
      className={cn(
        'space-y-4 rounded-xl border bg-card p-4',
        blocked ? 'border-amber-500/60' : 'border-border',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs italic text-muted-foreground">&ldquo;{draft.sourceText}&rdquo;</p>
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove this entry"
          // -m-2 keeps the icon where it was while p-2 grows the hit
          // area to 40px. A 24px target next to a Save button is a
          // mis-tap waiting to delete the entry somebody just checked.
          className="-m-2.5 rounded p-2.5 text-muted-foreground hover:bg-muted"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Direction. An 'unclear' reading opens with nothing selected,
          so the operator chooses rather than confirming a guess. */}
      <div className="flex flex-wrap gap-2">
        {VERBS.map((v) => (
          <button
            key={v.value}
            type="button"
            title={v.hint}
            aria-pressed={draft.verb === v.value}
            onClick={() => onChange({ verb: v.value, batchId: '', roomId: '' })}
            // min-h-11 is 44px, the smallest target a thumb hits
            // reliably. These pills decide whether stock comes in or
            // goes out, and they are tapped on a phone in a cold
            // store, sometimes through a glove.
            className={cn(
              'inline-flex min-h-11 items-center rounded-full border px-4 text-sm transition',
              draft.verb === v.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input hover:bg-muted',
            )}
          >
            {v.label}
          </button>
        ))}
      </div>

      {draft.caution && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {draft.caution}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="How much">
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={draft.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
            placeholder="20"
          />
        </Field>
        <Field label="Unit">
          <select
            value={draft.unit}
            onChange={(e) => onChange({ unit: e.target.value })}
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">&mdash;</option>
            {UNIT_VALUES.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </Field>
        <Field label="What it is">
          <Input
            value={draft.label}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder="Tilapia"
          />
        </Field>
      </div>

      {draft.verb === 'in' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Into which room">
            <RoomSelect
              rooms={rooms}
              value={draft.roomId}
              onChange={(roomId) => onChange({ roomId })}
              // The sentence may already have named it. Moved to the
              // top and marked, not selected: a room decides which
              // temperature log this stock is judged against for the
              // whole time it is in store, and the parser is a
              // convenience rather than an authority.
              suggest={draft.roomOptions}
            />
          </Field>
          <Field label={`Value (optional${defaultCurrency ? `, ${defaultCurrency}` : ''})`}>
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={draft.amount}
              onChange={(e) => onChange({ amount: e.target.value })}
              placeholder="400000"
            />
          </Field>
        </div>
      )}

      {needsBatch && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Which consignment? Tap one.</p>

          {draft.batchOptions.length === 0 ? (
            <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4 shrink-0" />}>
              Nothing in store matches that name. Check the spelling above, or use the form.
            </Notice>
          ) : (
            <div className="space-y-2">
              {draft.batchOptions.map((m) => (
                <BatchOption
                  key={m.batch.id}
                  match={m}
                  selected={draft.batchId === m.batch.id}
                  onSelect={() => onChange({ batchId: m.batch.id })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Only for a dispatch. A write-off has no customer, and a
          buyer's name against stock that was thrown away reads very
          badly on a report somebody takes to an insurer. */}
      {draft.verb === 'out' && (
        <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who it went to (optional)">
          <>
            <Input
              value={draft.dispatchedTo}
              onChange={(e) => onChange({ dispatchedTo: e.target.value })}
              placeholder="Musa Traders"
              maxLength={255}
              list={customerListId}
              autoComplete="off"
            />
            {/* A datalist rather than a select: the list is a
                shortcut to the spelling already in use, not a closed
                set, and a new customer must stay one keystroke
                away. */}
            <datalist id={customerListId}>
              {(knownCustomers ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </>
        </Field>

        {/* Never parsed from the sentence, always typed. A
            mis-heard price lands in a margin, and a wrong number in
            a ledger is worse than a blank one — the same reason the
            parser refuses lot codes. */}
        <Field label={`What it sold for (optional${defaultCurrency ? `, ${defaultCurrency}` : ''})`}>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={draft.saleAmount}
            onChange={(e) => onChange({ saleAmount: e.target.value })}
            placeholder="185000"
          />
        </Field>
        </div>
      )}

      {draft.verb === 'move' && (
        <Field label="To which room">
          <RoomSelect
            rooms={rooms}
            value={draft.roomId}
            onChange={(roomId) => onChange({ roomId })}
            suggest={draft.roomOptions}
          />
        </Field>
      )}

      {/* What will actually happen, in words, before anything is
          saved — derived from the same plan Save will run, so the
          sentence cannot disagree with the call. */}
      <p
        className={cn(
          'flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs',
          blocked
            ? 'bg-amber-500/10 text-amber-700'
            : 'bg-muted text-foreground',
        )}
      >
        {blocked ? (
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        ) : (
          <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        )}
        {outcomeSentence(draft, plan)}
      </p>
    </div>
  );
}

function BatchOption({
  match,
  selected,
  onSelect,
}: {
  match: BatchMatch<ColdChainBatchDto>;
  selected: boolean;
  onSelect: () => void;
}) {
  const b = match.batch;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'flex w-full items-start justify-between gap-3 rounded-lg border px-3 py-2 text-left transition',
        selected ? 'border-primary bg-primary/5' : 'border-input hover:bg-muted',
      )}
    >
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Package className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{b.label}</span>
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {b.quantity ?? '—'} {b.unit ?? ''} in {b.pen.name ?? 'an unnamed room'}
          {b.batch_code ? ` · ${b.batch_code}` : ''}
        </span>
        {match.exceeds && (
          <span className="mt-1 block text-xs text-amber-700">
            More than this consignment holds.
          </span>
        )}
        {match.partial && (
          <span className="mt-1 block text-xs text-muted-foreground">
            A part-draw. The rest stays in store.
          </span>
        )}
        {match.unitMismatch && (
          <span className="mt-1 block text-xs text-amber-700">
            Stored in {b.unit}, not what you said.
          </span>
        )}
      </span>
      {selected && <Check className="mt-1 h-4 w-4 shrink-0 text-primary" />}
    </button>
  );
}

function RoomSelect({
  rooms,
  value,
  onChange,
  suggest,
}: {
  rooms: readonly RoomChoice[];
  value: string;
  onChange: (id: string) => void;
  suggest?: readonly RoomChoice[];
}) {
  // A suggested room is moved to the top and marked, never
  // pre-selected: matchRoom ranks, it does not choose, and a move into
  // the wrong room makes every later exposure row point at the wrong
  // temperature log.
  const suggestedIds = new Set((suggest ?? []).map((r) => r.id));
  const ordered = [
    ...rooms.filter((r) => suggestedIds.has(r.id)),
    ...rooms.filter((r) => !suggestedIds.has(r.id)),
  ];

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
    >
      <option value="">Choose a room</option>
      {ordered.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
          {suggestedIds.has(r.id) ? ' (sounds like this one)' : ''}
        </option>
      ))}
    </select>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/**
 * NO dark: VARIANTS HERE, DELIBERATELY. This app renders one theme:
 * every surface it draws is light unconditionally. A `dark:` text
 * colour therefore fires on the viewer's OS preference alone,
 * putting a pale dark-mode colour onto a white panel — which is
 * exactly what happened: amber-300 on the warning panel measured
 * 1.33:1 against a required 4.5:1, and a farmer with ordinary
 * middle-aged eyes could not read it at all.
 *
 * The colours below are measured, not chosen by eye: amber-800 on
 * the amber panel is 6.51:1 and sky-800 on the sky panel is 6.77:1.
 * If this app ever grows a real dark theme, the surfaces and the
 * text have to move together.
 */
function Notice({
  tone,
  icon,
  children,
}: {
  tone: 'info' | 'warn';
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
        tone === 'info'
          ? 'border-sky-500/40 bg-sky-500/5 text-sky-800'
          : 'border-amber-500/40 bg-amber-500/5 text-amber-800',
      )}
    >
      {icon}
      <span>{children}</span>
    </div>
  );
}

/**
 * One plan, one call.
 *
 * A thin switch on purpose — every decision was already made in
 * planFor, where it is tested. Anything that looks like a decision in
 * here belongs there instead.
 */
async function run(plan: StockPlan, defaultCurrency?: string): Promise<void> {
  switch (plan.kind) {
    case 'blocked':
      // Unreachable: save() refuses the whole batch if any plan is
      // blocked. Throwing rather than returning, so a future caller
      // that skips that check fails loudly instead of silently
      // recording nothing.
      throw new Error(plan.reason);

    case 'create':
      await endpoints.createColdChainBatch({
        pen_id: plan.penId,
        label: plan.label,
        ...(plan.quantity !== undefined ? { quantity: plan.quantity } : {}),
        ...(plan.unit !== undefined ? { unit: plan.unit } : {}),
        ...(plan.valueAmount !== undefined
          ? { value_amount: plan.valueAmount, currency: defaultCurrency }
          : {}),
      });
      return;

    case 'move':
      await endpoints.moveColdChainBatch(plan.batchId, plan.penId);
      return;

    case 'split':
      await endpoints.splitColdChainBatch(plan.batchId, {
        quantity: plan.quantity,
        status: plan.status,
        ...(plan.dispatchedTo !== undefined ? { dispatched_to: plan.dispatchedTo } : {}),
        ...(plan.saleAmount !== undefined && plan.saleCurrency !== undefined
          ? { sale_amount: plan.saleAmount, sale_currency: plan.saleCurrency }
          : {}),
      });
      return;

    case 'close':
      await endpoints.closeColdChainBatch(plan.batchId, {
        status: plan.status,
        ...(plan.dispatchedTo !== undefined ? { dispatched_to: plan.dispatchedTo } : {}),
        ...(plan.saleAmount !== undefined && plan.saleCurrency !== undefined
          ? { sale_amount: plan.saleAmount, sale_currency: plan.saleCurrency }
          : {}),
      });
      return;
  }
}
