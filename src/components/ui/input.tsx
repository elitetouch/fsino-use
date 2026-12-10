'use client';

import * as React from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Underlined form input — matches the mobile design language. Soft
 * border at rest, primary-green border on focus, generous height for
 * thumb-tapping accuracy.
 */
export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'block h-10 w-full rounded-[10px] border border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] px-3 text-[0.875rem] text-[var(--color-brand-fg)] placeholder:text-[var(--color-brand-muted)]/70',
        'transition focus:border-[var(--color-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-primary)]/15',
        'disabled:cursor-not-allowed disabled:bg-[var(--color-brand-bg)] disabled:text-[var(--color-brand-muted)]',
        className,
      )}
      {...props}
    />
  );
});

/**
 * A password field with a show/hide control.
 *
 * Every password field in the app had no way to reveal what was
 * typed. On a phone, with a long password, a stray autocorrect or a
 * mis-hit key, the only feedback a farmer gets is "credentials do not
 * match" after the round trip, and no way to tell which character
 * went wrong.
 *
 * Deliberate choices:
 *
 * - The toggle is a `button type="button"`. Without the explicit
 *   type it would submit the form, so tapping the eye would attempt
 *   a login with whatever was typed so far.
 * - It is NOT in the tab order (tabIndex={-1}). Tabbing from the
 *   password field should reach the submit button, which is what
 *   someone filling the form in is reaching for. Screen-reader and
 *   switch users still get it through the accessibility tree, and
 *   aria-label says which state the press will produce.
 * - Revealing is per-field and resets on every mount, so a password
 *   is never left visible on a screen someone walks back to.
 * - `autoComplete` passes through, so a password manager still fills
 *   and saves the field.
 */
export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function PasswordInput({ className, ...props }, ref) {
  const [shown, setShown] = React.useState(false);

  return (
    <div className="relative">
      <Input
        ref={ref}
        type={shown ? 'text' : 'password'}
        // Room for the button so a long value never runs under it.
        className={cn('pr-10', className)}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        tabIndex={-1}
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        className={cn(
          'absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-r-[10px]',
          'text-[var(--color-brand-muted)] transition hover:text-[var(--color-brand-fg)]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)]/40',
        )}
      >
        {shown
          ? <EyeOff className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          : <Eye className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
      </button>
    </div>
  );
});

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(function Label({ className, ...props }, ref) {
  return (
    <LabelPrimitive.Root
      ref={ref}
      className={cn(
        'mb-1 block text-[0.75rem] font-semibold text-[var(--color-brand-fg-soft)]',
        className,
      )}
      {...props}
    />
  );
});

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1 text-[0.6875rem] font-medium text-[var(--color-brand-danger)]">
      {message}
    </p>
  );
}
