'use client';

import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The shared pieces every vertical dashboard is built from.
 *
 * THE PROBLEM THESE SOLVE. Each dashboard led with its instruments.
 * The greenhouse opened on "31.6 C / warmest probe" with "VPD 4.65
 * kPa" beside it, and the sentence telling the grower what to do
 * about it sat underneath in grey. A smallholder does not know what a
 * kilopascal is, and nobody should have to compute a verdict from a
 * readout. So: the answer goes first, in the farmer's words, at the
 * largest size on the card. The number goes under it, smaller,
 * labelled in plain language with the technical term second.
 *
 * Jargon is not removed, because a mid-scale commercial grower does
 * know what VPD is and the figure is genuinely the right one. It is
 * demoted and explained.
 *
 * Everything here takes its colour from --color-vertical-*, set once
 * on the app shell, so a pond and a bay are recognisably different
 * screens without a word changing.
 */

/**
 * The one-line answer to the question a farmer opened this screen to
 * ask, and nothing else.
 *
 * `tone` is about the farm, not the app: 'attention' means something
 * in the house needs the farmer, 'unknown' means we have nothing to
 * tell them. 'unknown' is deliberately NOT drawn as a warning, for
 * the same reason a silent probe is not an alarm: a gap in what we
 * know is not a problem in the house.
 */
export function LeadVerdict({
  headline,
  detail,
  tone = 'settled',
  icon: Icon,
}: {
  headline: string;
  detail?: string;
  tone?: 'settled' | 'attention' | 'critical' | 'unknown';
  icon?: LucideIcon;
}) {
  /* COLOUR IS NEVER THE ONLY SIGNAL. Every tone that means something
     is paired with a word in the headline and, for the two that need
     acting on, an icon. A farmer who cannot separate the amber from
     the green still reads "too dry" and still sees the triangle. */
  const toneClass = {
    settled: 'bg-[var(--color-vertical-accent)] text-[var(--color-vertical-deep)]',
    attention: 'bg-[var(--color-state-warning-bg)] text-[var(--color-state-warning-fg)]',
    critical: 'bg-[var(--color-state-danger-bg)] text-[var(--color-state-danger-fg)]',
    unknown: 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]',
  }[tone];

  return (
    <div className={cn('rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4', toneClass)}>
      <p className="flex items-start gap-2.5 text-[0.9375rem] font-bold leading-snug sm:text-base">
        {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.4} />}
        <span className="min-w-0">{headline}</span>
      </p>
      {detail && (
        <p className="mt-1.5 pl-0 text-[0.8125rem] leading-relaxed opacity-90 sm:pl-6.5">
          {detail}
        </p>
      )}
    </div>
  );
}

/**
 * One instrument reading, demoted below the verdict.
 *
 * `plain` is the farmer's name for it and is what gets read. `term`
 * is the technical name and sits under it in small type, so the
 * figure stays credible to a commercial grower without the screen
 * opening in jargon. A greenhouse shows "How hard the air pulls water
 * from the leaf" over "VPD", not "VPD" alone.
 */
export function Instrument({
  plain,
  term,
  value,
  unit,
  tone = 'normal',
}: {
  plain: string;
  term?: string;
  /** Already formatted. Pass null for a reading that does not exist. */
  value: string | null;
  unit?: string;
  tone?: 'normal' | 'warn' | 'bad';
}) {
  const absent = value === null;
  return (
    <div className="min-w-0">
      <p
        className={cn(
          'truncate text-lg font-bold tabular-nums sm:text-xl',
          absent
            ? 'text-[var(--color-brand-muted)]'
            : tone === 'bad'
              ? 'text-[var(--color-state-danger-fg)]'
              : tone === 'warn'
                ? 'text-[var(--color-state-warning-fg)]'
                : 'text-[var(--color-brand-fg)]',
        )}
      >
        {/* A probe that has not reported says so in words. A dash
            invites the reader to assume the app is broken, and a 0
            invites them to act on a measurement that does not exist. */}
        {absent ? (
          <span className="text-[0.875rem] font-semibold">No reading</span>
        ) : (
          <>
            {value}
            {unit && <span className="ml-0.5 text-xs font-semibold">{unit}</span>}
          </>
        )}
      </p>
      {/* TYPE SIZES HERE ANSWER TO LOW VISION, not to density.
          These started at 12px for the plain label and 11px in
          uppercase for the term. Both are small enough to be a
          problem, and uppercase is measurably harder to read because
          the word loses its shape, so the term is now sentence case
          at 12px and the label, which is the part meant to be read,
          is 13px. styles/dark.css already moved this app's body copy
          from the 4.5:1 AA floor to the 7:1 AAA bar for the same
          reason: a farmer reading in a shed at 5am is the case to
          design for, not a reviewer at a desk. */}
      <p className="mt-1 text-[0.8125rem] font-medium leading-snug text-[var(--color-brand-fg-soft)]">
        {plain}
      </p>
      {term && (
        <p className="mt-0.5 text-[0.75rem] leading-tight text-[var(--color-brand-muted)]">
          {term}
        </p>
      )}
    </div>
  );
}

/**
 * The instruments as a row. Two up on a phone, more on a wide screen.
 */
export function InstrumentRow({ children }: { children: React.ReactNode }) {
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 border-t border-[var(--color-brand-border)] pt-4 sm:grid-cols-3">
      {children}
    </dl>
  );
}

/**
 * A dashboard card, in the vertical's own accent.
 *
 * `alarm` lifts the border only when something in the house is wrong.
 * Nothing else on the card carries a border colour, so the one that
 * does means something.
 */
export function DashboardCard({
  children,
  alarm = false,
  className,
}: {
  children: React.ReactNode;
  alarm?: boolean;
  className?: string;
}) {
  return (
    <article
      className={cn(
        'rounded-2xl border bg-[var(--color-brand-surface)] p-4 sm:p-5',
        alarm
          ? 'border-[var(--color-brand-danger)]'
          : 'border-[var(--color-brand-border)]',
        className,
      )}
    >
      {children}
    </article>
  );
}

/**
 * The card's title block: what this unit is, and what is in it.
 */
export function UnitHeading({
  name,
  sub,
  aside,
}: {
  name: string;
  sub?: string | null;
  aside?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="truncate text-sm font-bold text-[var(--color-brand-fg)]">{name}</h2>
        {sub && (
          <p className="mt-0.5 truncate text-xs text-[var(--color-brand-muted)]">{sub}</p>
        )}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
  );
}

/**
 * The actions under a card.
 *
 * Exactly one is `primary`. Four buttons of equal weight is the same
 * as none: the farmer has to read all four to find the one they came
 * for. The primary is the thing this vertical does most often, which
 * differs per vertical and is the caller's decision.
 */
export function CardActions({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>;
}

export function CardAction({
  children,
  onClick,
  href,
  primary = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  primary?: boolean;
}) {
  const cls = cn(
    'inline-flex h-9 items-center rounded-lg px-3 text-[0.78125rem] font-semibold transition-colors',
    primary
      ? 'bg-[var(--color-vertical-fill)] text-white hover:opacity-90'
      : 'text-[var(--color-vertical-deep)] hover:bg-[var(--color-vertical-accent)]',
  );
  if (href) {
    return (
      <a href={href} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {children}
    </button>
  );
}
