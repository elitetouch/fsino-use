'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiErrorMessage, endpoints } from '@/lib/api';
import { cn } from '@/lib/utils';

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
export function PromoCodeCard({
  compact = false,
  onRedeemed,
}: {
  /** Inline inside another card, as on the placement step. */
  compact?: boolean;
  /** Told how many tokens arrived, so the caller can recheck itself. */
  onRedeemed?: (quantity: number) => void;
} = {}) {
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
      // The placement step recomputes how short it still is from this.
      onRedeemed?.(res.quantity);
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not claim that code.')),
  });

  const canSubmit = code.trim().length >= 3 && !redeem.isPending;

  return (
    <section
      className={cn(
        compact
          ? 'rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-3'
          : 'rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4',
      )}
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
          <Ticket className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[0.8125rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
            Have a promo code?
          </h2>
          <p className="mt-0.5 text-[0.75rem] text-[var(--color-brand-muted)]">
            {compact
              ? 'Claim it now and it counts towards this placement.'
              : 'Enter it here and the tokens are added to this farm straight away.'}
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
