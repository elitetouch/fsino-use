'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, Smartphone, Tablet, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { apiErrorMessage, endpoints, type PushDeviceDto } from '@/lib/api';
import { currentDeviceIdentifier } from '@/lib/push';

/**
 * Every device signed in to this account that can receive alerts.
 *
 * WHY THIS EXISTS. listPushDevices has been in the API and in the
 * frontend client all along, and no screen ever called it. One
 * account reached fourteen live push endpoints with nowhere to see
 * them and no way to remove one: a push endpoint outlives the
 * browser that made it, since accepting a notification while the app
 * is closed is the whole point, so none of them ever expired on
 * their own. The only way to drop a phone was to find it, open the
 * app and turn notifications off there.
 *
 * Two things this screen has to get right:
 *
 *   - Say WHICH row is the device in your hand. Otherwise removing
 *     one is a guess, and the obvious guess (the top one) is the one
 *     you are using.
 *   - Age rows by when they last OPENED the app, not by when we last
 *     pushed to them. The second marks every row as current, because
 *     we push to all of them.
 */
export function PushDeviceList() {
  const qc = useQueryClient();
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const devices = useQuery({
    // Keyed on the identifier: the isCurrent flags are only correct
    // for the device that asked, so a cached list from before the
    // endpoint was known must not be reused.
    queryKey: ['push-devices', thisDevice],
    queryFn: () => endpoints.listPushDevices(thisDevice ?? undefined),
  });

  useEffect(() => {
    let cancelled = false;

    void currentDeviceIdentifier().then((id) => {
      if (!cancelled) setThisDevice(id);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const forget = useCallback(
    async (device: PushDeviceDto) => {
      setBusyId(device.id);
      setError(null);
      try {
        await endpoints.forgetPushDevice(device.id);
        await qc.invalidateQueries({ queryKey: ['push-devices'], exact: false });
      } catch (e) {
        setError(apiErrorMessage(e));
      } finally {
        setBusyId(null);
      }
    },
    [qc],
  );

  if (devices.isLoading) {
    return (
      <p className="px-4 py-3.5 text-[0.75rem] text-[var(--color-brand-muted)]">
        Checking your devices…
      </p>
    );
  }

  const list = devices.data?.subscriptions ?? [];

  if (list.length === 0) {
    return (
      <p className="px-4 py-3.5 text-[0.75rem] text-[var(--color-brand-muted)]">
        No devices are set up for notifications yet.
      </p>
    );
  }

  return (
    <div>
      {list.length > 3 && (
        /*
         * Said plainly rather than left for the farmer to work out.
         * Fourteen rows with no explanation reads as a bug or a
         * breach; the real cause is mundane and worth one sentence.
         */
        <p className="border-b border-[var(--color-brand-border)] px-4 py-3 text-[0.71875rem] leading-relaxed text-[var(--color-brand-muted)]">
          {list.length} devices can receive your alerts. Each browser and
          phone you have signed in on is counted separately, and they stay
          on this list until you remove them. Remove any you no longer use.
        </p>
      )}

      <ul>
        {list.map((device) => {
          const isThis = device.isCurrent;

          return (
            <li
              key={device.id}
              className="flex items-center justify-between gap-3 border-b border-[var(--color-brand-border)] px-4 py-3.5 last:border-b-0"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]">
                <DeviceIcon platform={device.platform} label={device.device_label} />
              </span>

              <div className="min-w-0 flex-1">
                {/*
                  * Wraps rather than truncates. At 375px "Safari on
                  * iPhone (installed)" cut to "Safari on iPhone
                  * (insta…", losing the one word that distinguishes
                  * the Home Screen app from a browser tab, which on
                  * iOS is the difference between a device that can
                  * receive push and one that cannot.
                  */}
                <p className="text-[0.8125rem] font-semibold leading-snug text-[var(--color-brand-fg)]">
                  {device.device_label ?? 'Unnamed device'}
                  {isThis && (
                    <span className="ml-2 rounded-full bg-[var(--color-brand-accent)] px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-[var(--color-brand-primary-deep)]">
                      This one
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-[0.71875rem] text-[var(--color-brand-muted)]">
                  {lastSeenLabel(device)}
                </p>
              </div>

              {/*
                * No remove button on the device you are using. It
                * would work, and then the farmer would wonder why
                * their alerts stopped. Turning notifications off for
                * this device is what the card above is for, and it
                * says so.
                */}
              {isThis ? (
                <span className="shrink-0 text-right text-[0.6875rem] leading-tight text-[var(--color-brand-muted)]">
                  Use the switch above
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => void forget(device)}
                  disabled={busyId === device.id}
                  aria-label={`Remove ${device.device_label ?? 'this device'}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="ml-1.5">{busyId === device.id ? 'Removing…' : 'Remove'}</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p className="px-4 py-3 text-[0.71875rem] text-[var(--color-brand-danger)]">{error}</p>
      )}
    </div>
  );
}

function lastSeenLabel(device: PushDeviceDto): string {
  const seen = device.last_seen_at ?? device.created_at;
  if (!seen) return 'Added recently';

  const days = Math.floor((Date.now() - new Date(seen).getTime()) / 86_400_000);

  if (days <= 0) return 'Opened the app today';
  if (days === 1) return 'Opened the app yesterday';
  if (days < 30) return `Opened the app ${days} days ago`;
  if (days < 60) return 'Opened the app over a month ago';

  // Past two months, say it bluntly. This is the row worth removing
  // and a soft phrase buries it.
  return `Not opened in ${Math.floor(days / 30)} months`;
}

function DeviceIcon({
  platform,
  label,
}: {
  platform: PushDeviceDto['platform'];
  label: string | null;
}) {
  if (platform === 'android' || platform === 'ios') {
    return <Smartphone className="h-4 w-4" />;
  }
  if (label?.includes('iPad') || label?.includes('Tablet')) {
    return <Tablet className="h-4 w-4" />;
  }
  if (label?.includes('iPhone') || label?.includes('Android')) {
    return <Smartphone className="h-4 w-4" />;
  }

  return <Laptop className="h-4 w-4" />;
}
