'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Wallet, Bird, Plus, RefreshCw, CheckCircle2, XCircle, Clock, Loader2, Ticket,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { BuyTokensDialog } from '@/components/billing/buy-tokens-dialog';
import { Gate } from '@/lib/access';
import {
  apiErrorMessage, endpoints,
  type TokenBalanceDto, type TokenPurchaseDto, type TokenType, type TokenTier,
  TOKEN_TYPES,
} from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Wallet — current token balances + purchase history + buy dialog.
 *
 * On mount, if there's a pending purchase reference stashed in
 * sessionStorage (set just before the provider redirect), we poll the
 * status and surface a toast so the user knows whether it landed.
 */
export default function WalletPage() {
  const qc = useQueryClient();
  const [openBuy, setOpenBuy] = useState(false);
  const [buyDefaults, setBuyDefaults] = useState<{ tokenType?: TokenType; tier?: TokenTier; quantity?: number } | undefined>();

  const balances = useQuery({
    queryKey: ['token-balances'],
    queryFn: () => endpoints.listBalances(),
  });

  const purchases = useQuery({
    queryKey: ['token-purchases'],
    queryFn: () => endpoints.listPurchases(),
  });

  const totalBirds = (balances.data?.balances ?? []).reduce((s, b) => s + b.balance, 0);

  function openBuyFor(b?: TokenBalanceDto) {
    setBuyDefaults(b ? { tokenType: b.tokenType, tier: b.tier, quantity: 100 } : undefined);
    setOpenBuy(true);
  }

  return (
    <div className="space-y-5">
      {/* useSearchParams must be wrapped in Suspense — Next.js requires
          this so client-only hooks don't break static prerender. The
          poller runs invisibly inside it. */}
      <Suspense fallback={null}>
        <TopUpIntent
          onIntent={(d) => {
            setBuyDefaults(d);
            setOpenBuy(true);
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <PurchasePoller
          onSuccess={() => {
            qc.invalidateQueries({ queryKey: ['token-balances'] });
            qc.invalidateQueries({ queryKey: ['token-purchases'] });
          }}
        />
      </Suspense>

      <PageHeader
        eyebrow="Wallet"
        title="Tokens & purchases"
        description="One token = one bird you can place. Top up before your next cycle."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-10"
              onClick={() => { balances.refetch(); purchases.refetch(); }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
            <Gate perm="billing.manage">
              <Button size="sm" className="h-10" onClick={() => openBuyFor()}>
                <Plus className="h-3.5 w-3.5" />
                Buy tokens
              </Button>
            </Gate>
          </div>
        }
      />

      {/* Total balance hero */}
      <section className="overflow-hidden rounded-xl bg-[var(--color-brand-primary-dark)] p-5 text-white">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="text-[0.625rem] font-bold uppercase tracking-[0.18em] text-white/70">Total tokens</p>
            <p className="mt-1 text-[1.75rem] font-extrabold leading-none tracking-tight sm:text-[2.125rem]">
              {balances.isLoading ? '—' : totalBirds.toLocaleString()}
            </p>
            <p className="mt-1 text-[0.75rem] text-white/80">
              Across all token types and tiers.
            </p>
          </div>
          {balances.data?.freemium && !balances.data.freemium.used && balances.data.freemium.enabled && (
            <span className="rounded-md bg-white/15 px-2.5 py-1 text-[0.6875rem] font-bold uppercase tracking-wider text-white">
              1 freemium flock available
            </span>
          )}
        </div>
      </section>

      {/* A code is no use to anyone if there is nowhere to type it. */}
      <Gate anyOf={['billing.manage']}>
        <PromoCodeCard />
      </Gate>

      {/* Balances grid */}
      <section>
        <h2 className="mb-2 text-[0.8125rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">Balances by token</h2>
        {balances.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl bg-white" />
            ))}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(balances.data?.balances ?? []).map((b) => (
              <BalanceCard key={`${b.tokenType}-${b.tier}`} balance={b} onTopUp={() => openBuyFor(b)} />
            ))}
          </div>
        )}
      </section>

      {/* Purchase history */}
      <section>
        <h2 className="mb-2 text-[0.8125rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">Recent purchases</h2>
        {purchases.isLoading ? (
          <div className="h-24 animate-pulse rounded-xl bg-white" />
        ) : (purchases.data?.purchases ?? []).length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-white p-8 text-center">
            <p className="text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">No purchases yet</p>
            <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">
              Your first purchase will show here.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-white">
            {(purchases.data?.purchases ?? []).map((p, i) => (
              <PurchaseRow key={p.reference} purchase={p} divider={i < (purchases.data?.purchases.length ?? 0) - 1} />
            ))}
          </div>
        )}
      </section>

      <BuyTokensDialog open={openBuy} onClose={() => setOpenBuy(false)} initial={buyDefaults} />
    </div>
  );
}

function BalanceCard({ balance, onTopUp }: { balance: TokenBalanceDto; onTopUp: () => void }) {
  const low = balance.balance < 100;
  return (
    <div className="rounded-xl border border-[var(--color-brand-border)] bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Bird className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <span className={cn(
          'rounded-md px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider',
          low ? 'bg-amber-50 text-amber-700' : 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]',
        )}>
          {capitalize(balance.tier)}
        </span>
      </div>
      <p className="mt-3 text-[0.625rem] font-bold uppercase tracking-[0.16em] text-[var(--color-brand-muted-soft)]">
        {capitalize(balance.tokenType)} tokens
      </p>
      <p className="text-[1.375rem] font-extrabold leading-none tracking-tight text-[var(--color-brand-fg)]">
        {balance.balance.toLocaleString()}
      </p>
      <Gate perm="billing.manage">
        <button
          type="button"
          onClick={onTopUp}
          className="mt-3 inline-flex items-center gap-1 text-[0.75rem] font-semibold text-[var(--color-brand-primary-deep)] hover:underline"
        >
          <Plus className="h-3 w-3" /> Top up
        </button>
      </Gate>
    </div>
  );
}

function PurchaseRow({ purchase, divider }: { purchase: TokenPurchaseDto; divider: boolean }) {
  const naira = (purchase.totalChargedMinor ?? purchase.amountMinor) / 100;
  const statusTone = purchase.status === 'success'
    ? { Icon: CheckCircle2, cls: 'text-[var(--color-brand-primary-deep)]', label: 'Success' }
    : purchase.status === 'pending'
      ? { Icon: Clock, cls: 'text-amber-600', label: 'Pending' }
      : { Icon: XCircle, cls: 'text-rose-600', label: capitalize(purchase.status) };
  return (
    <div className={cn('flex items-center gap-3 px-4 py-3', divider && 'border-b border-[var(--color-brand-border)]')}>
      <span className={cn('inline-flex h-8 w-8 items-center justify-center rounded-md bg-[var(--color-brand-surface-soft)]', statusTone.cls)}>
        <statusTone.Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.8125rem] font-semibold text-[var(--color-brand-fg)]">
          {purchase.quantity.toLocaleString()} × {capitalize(purchase.tokenType)} · {capitalize(purchase.tier)}
        </p>
        <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
          {capitalize(purchase.provider)} · {purchase.reference} · {purchase.createdAt?.slice(0, 10) ?? ''}
        </p>
      </div>
      <div className="text-right">
        <p className={cn('text-[0.75rem] font-bold', statusTone.cls)}>{statusTone.label}</p>
        <p className="text-[0.71875rem] text-[var(--color-brand-muted)]">
          {formatMoney(naira, purchase.currency)}
        </p>
      </div>
    </div>
  );
}

/**
 * Post-redirect purchase poller. Reads ?ref= from the URL (with a
 * sessionStorage fallback for gateways that strip query params), polls
 * /billing/purchases/{ref} every 2s up to 15 attempts, and surfaces
 * the outcome via toast.
 *
 * Lives in its own component so that useSearchParams (a CSR-only hook)
 * sits inside the Suspense boundary the page provides — Next.js's
 * static prerender otherwise errors with "should be wrapped in a
 * suspense boundary".
 */
/**
 * Opens the buy dialog prefilled when arrived at from a renewal.
 *
 * The cycle banner links here as
 * `/wallet?buy=broiler&tier=basic&qty=180` when a renewal fails for
 * want of tokens. Landing on a generic wallet page would undo the point
 * of that link: the farmer would have to remember the amount, the token
 * type and the tier, all of which the server already worked out.
 *
 * The params are cleared once read, so a refresh or a back-navigation
 * does not reopen a dialog the farmer already dealt with.
 *
 * Wrapped in Suspense by the caller — useSearchParams opts the subtree
 * out of static prerendering.
 */
function TopUpIntent({
  onIntent,
}: {
  onIntent: (d: { tokenType: TokenType; tier: TokenTier; quantity: number }) => void;
}) {
  const search = useSearchParams();
  const router = useRouter();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;

    const buy = search.get('buy');
    const tier = search.get('tier');
    const qty = Number(search.get('qty'));

    // Validated, not trusted. These arrive in a URL that anyone can
    // edit, and they set the quantity on a purchase.
    const validType = buy !== null && (TOKEN_TYPES as readonly string[]).includes(buy);
    const validTier = tier === 'basic' || tier === 'premium';
    const validQty = Number.isFinite(qty) && qty > 0 && qty <= 1_000_000;

    if (!validType || !validTier || !validQty) return;

    handled.current = true;
    onIntent({ tokenType: buy as TokenType, tier, quantity: Math.ceil(qty) });
    router.replace('/wallet');
  }, [search, router, onIntent]);

  return null;
}

function PurchasePoller({ onSuccess }: { onSuccess?: () => void }) {
  const search = useSearchParams();
  const router = useRouter();

  // Ref-set tracking which references we've already finalised in this
  // page lifetime. Required because:
  //   1. The parent passes an inline arrow as onSuccess → reference
  //      identity changes every render → this effect's deps re-fire.
  //   2. React 19 StrictMode mounts effects twice in development.
  //   3. The setTimeout-recursive poll could overlap on rapid effect
  //      re-runs, firing the same toast multiple times.
  // The dedupe set guarantees a given reference only ever toasts /
  // calls onSuccess / clears storage once per page visit.
  const finalisedRefs = useRef<Set<string>>(new Set());

  // Stash the latest onSuccess in a ref so the effect doesn't depend
  // on it (it would otherwise change every render).
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => { onSuccessRef.current = onSuccess; }, [onSuccess]);

  useEffect(() => {
    // Gateways append their reference under different param names.
    // Priority: reference (Paystack primary), trxref (Paystack mirror),
    // tx_ref (Flutterwave primary), transaction_id (Flutterwave
    // mirror), ref (our legacy). Fall back to sessionStorage if every
    // param was stripped by a captive portal.
    const fromUrl =
      search?.get('reference')
      ?? search?.get('trxref')
      ?? search?.get('tx_ref')
      ?? search?.get('ref');

    let refFromStorage: string | null = null;
    try { refFromStorage = window.sessionStorage.getItem('fsm.pendingPurchaseRef'); } catch {}

    const ref =
      fromUrl && fromUrl !== '__REF__' && fromUrl !== ''
        ? fromUrl
        : refFromStorage;
    if (!ref) return;

    // Already handled this reference in this page session → no-op.
    // This is what stops the 3× toast (StrictMode + dep churn + race).
    if (finalisedRefs.current.has(ref)) return;

    let alive = true;
    let attempts = 0;

    const finalise = (cb: () => void) => {
      if (finalisedRefs.current.has(ref)) return;
      finalisedRefs.current.add(ref);
      try { window.sessionStorage.removeItem('fsm.pendingPurchaseRef'); } catch {}
      cb();
      router.replace('/wallet');
    };

    const poll = async () => {
      if (!alive) return;
      try {
        const res = await endpoints.showPurchase(ref);
        const p = res.purchase;
        if (p.status === 'success') {
          finalise(() => {
            toast.success(`Purchase confirmed. ${p.quantity.toLocaleString()} ${p.tokenType}/${p.tier} tokens added.`);
            onSuccessRef.current?.();
          });
          return;
        }
        if (p.status === 'failed' || p.status === 'abandoned') {
          finalise(() => toast.error(`Payment ${p.status}.`));
          return;
        }
        attempts++;
        if (attempts < 15) setTimeout(poll, 2_000);
      } catch (err) {
        if (attempts === 0 && !finalisedRefs.current.has(ref)) {
          toast.error(apiErrorMessage(err, 'Could not verify the payment yet.'));
        }
      }
    };
    void poll();
    return () => { alive = false; };
  }, [search, router]);

  return null;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString()}`;
  }
}


/**
 * Claim a promo code.
 *
 * The codes, the redemption records and the admin screen that creates
 * them have existed for months. What was missing was anywhere for the
 * person holding one to type it, so a code printed on a flyer was
 * worth nothing. The Wallet is where someone with a voucher looks.
 *
 * The server's refusals are specific on purpose: expired, already
 * claimed and fully claimed are three different conversations with
 * support, so they are shown as sent rather than flattened into
 * "invalid code".
 */
function PromoCodeCard() {
  const qc = useQueryClient();
  const [code, setCode] = useState('');

  const redeem = useMutation({
    mutationFn: () => endpoints.redeemPromoCode(code.trim()),
    onSuccess: (res) => {
      toast.success(
        `${res.quantity.toLocaleString()} ${res.tier} ${res.tokenType} token${res.quantity === 1 ? '' : 's'} added.`,
      );
      setCode('');
      // The hero total and the per-token cards both read these.
      qc.invalidateQueries({ queryKey: ['token-balances'] });
      qc.invalidateQueries({ queryKey: ['token-purchases'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not claim that code.')),
  });

  const canSubmit = code.trim().length >= 3 && !redeem.isPending;

  return (
    <section className="rounded-xl border border-[var(--color-brand-border)] bg-white p-4">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Ticket className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[0.8125rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
            Have a promo code?
          </h2>
          <p className="mt-0.5 text-[0.75rem] text-[var(--color-brand-muted)]">
            Enter it here and the tokens are added to this farm straight away.
          </p>

          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) redeem.mutate();
            }}
          >
            <input
              value={code}
              // Shown as the voucher prints it. The server uppercases
              // too, so a farmer typing in lower case still works.
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="FSI-XXXXXXXX"
              aria-label="Promo code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={40}
              disabled={redeem.isPending}
              className="h-11 min-w-0 flex-1 rounded-lg border border-[var(--color-brand-input-border)] px-3 text-[0.875rem] font-semibold tracking-wide text-[var(--color-brand-fg)] focus:border-[var(--color-brand-primary)] focus:outline-none disabled:opacity-60"
            />
            <Button type="submit" disabled={!canSubmit} className="h-11 sm:w-auto">
              {redeem.isPending
                ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Claiming</>
                : 'Claim tokens'}
            </Button>
          </form>
        </div>
      </div>
    </section>
  );
}
