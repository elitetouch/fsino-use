'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useOnline } from '@/lib/offline';
import { describeLoadFailure } from '@/lib/load-failure';
import { cn } from '@/lib/utils';

/**
 * Shown in place of a screen's content when it could not be loaded.
 *
 * WHAT THIS REPLACES. Nothing. Fourteen pages had no error branch at
 * all, so a failed query fell through to `?? []` and rendered as an
 * empty farm: "Active birds: 0", "Pens: 0", and an invitation to
 * place your first flock. A farmer with two and a half thousand
 * birds was being shown that their stock was gone, with nothing on
 * screen to suggest the screen was wrong.
 *
 * It is deliberately NOT a full-page takeover. A page where one of
 * six queries failed still shows the five that worked; only the part
 * that has nothing to show is replaced. Hiding working figures
 * behind an error is the other way to get this wrong.
 */
export function LoadFailed({
  error,
  onRetry,
  what,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  /** What is missing, in the farmer's words: "your cycles". */
  what?: string;
  className?: string;
}) {
  const online = useOnline();
  const { title, detail, retryable } = describeLoadFailure(error, online);

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden />
        <div className="min-w-0">
          <p className="text-[0.8125rem] font-bold text-amber-900">
            {what ? `Could not load ${what}` : title}
          </p>
          <p className="mt-1 text-[0.78125rem] leading-snug text-amber-800">{detail}</p>
        </div>
      </div>

      {retryable && onRetry && (
        <div>
          <Button size="sm" variant="outline" className="h-9" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
