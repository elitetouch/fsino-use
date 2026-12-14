'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, BellOff, Loader2, Send, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { endpoints, apiErrorMessage } from '@/lib/api';
import {
  enablePush, disablePush, getPushState, primeVapidKey, currentDeviceFingerprint, awaitPushReceipt, workerSupportsReceipts,
  activateWaitingWorker, type PushState,
} from '@/lib/push';

/**
 * Turn notifications on or off for THIS device.
 *
 * Separate from the category toggles below it, because they answer
 * different questions and failing to separate them is why push settings
 * confuse people. The category toggles are "which things do I care
 * about" and follow the user across every device they own. This card is
 * "does this particular handset ring", and it cannot follow them
 * anywhere — permission is granted per browser, per device.
 *
 * A farmer who switched every category on and still hears nothing
 * because they never granted permission on their phone is the exact
 * failure this card exists to make visible.
 */
export function PushDeviceCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * True once we know this device is running a worker too old to
   * report delivery. Drives the update button below: without a way
   * to act on it, "your app is out of date" is just another dead
   * end.
   */
  const [stale, setStale] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setState(await getPushState());
    } catch {
      // getPushState only throws if the service worker never becomes
      // ready, which is itself the answer: push cannot work here.
      setState({
        support: { supported: false, reason: 'The app is still starting up. Try again in a moment.' },
        permission: 'default',
        subscribed: false,
      });
    }
  }, []);

  useEffect(() => {
    void refresh();

    /**
     * Fetch the VAPID key NOW, not when the farmer taps enable.
     *
     * WebKit requires Notification.requestPermission() to run on a
     * live user gesture, and awaiting a network request between the
     * tap and that call loses the activation: iOS then resolves
     * 'denied' without ever showing the prompt, permanently. Priming
     * here means enablePush() has the key in hand and can ask
     * immediately.
     *
     * Deliberately not awaited and not surfaced. It is an
     * optimisation, enablePush() falls back to fetching inline, and a
     * failure here must not block the card from rendering.
     */
    void primeVapidKey();
  }, [refresh]);

  const onEnable = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await enablePush();
      await refresh();
      setNotice('Notifications are on for this device.');
    } catch (e) {
      setError(e instanceof Error ? e.message : apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onDisable = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await disablePush();
      await refresh();
      setNotice('This device will no longer receive notifications.');
    } catch (e) {
      setError(e instanceof Error ? e.message : apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /**
   * The test send is the only honest answer to "is this working?".
   *
   * It reports the DEVICE COUNT rather than just succeeding, because
   * "sent to 0 devices" is the diagnostic — it means the subscription
   * never reached the backend, which no amount of local state can tell
   * you.
   */
  /**
   * Test THIS device, which is what the rest of this card promises.
   *
   * It used to call the API with no identifier, which fans out to
   * every device on the account. A farmer pressed it on their phone
   * and read "Test sent to 14 devices", which answers a question
   * they did not ask: the phone in their hand might be the one of
   * the fourteen that is broken, and a success count cannot tell
   * them that.
   *
   * Falls back to the fan-out only when this device's own endpoint
   * cannot be read, since "we tested something" still beats
   * refusing to test at all.
   */
  /**
   * Take the waiting worker live, then reload onto it.
   *
   * A worker that has installed but not activated stays waiting
   * until every window of the app closes. Telling a farmer to
   * "close all tabs" is a instruction people get wrong; this does it
   * for them.
   */
  const onUpdate = async () => {
    setBusy(true);
    const activated = await activateWaitingWorker();

    if (!activated) {
      // Nothing waiting. A reload still picks up a new worker if one
      // is published, so it is not a wasted trip, but say what is
      // actually happening rather than promising an update.
      setError('No update is waiting on this device. Reloading to check for one.');
    }

    window.location.reload();
  };

  const onTest = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setStale(false);
    try {
      const fingerprint = await currentDeviceFingerprint();

      /*
       * Listening starts BEFORE the send. The worker can report back
       * faster than the HTTP response resolves, and a listener
       * attached afterwards would miss its own receipt and report
       * that nothing arrived.
       */
      const receipt = awaitPushReceipt('push-test');

      const { delivered, scope } = await endpoints.sendTestPush(
        fingerprint ? { fingerprint } : undefined,
      );

      if (delivered === 0) {
        setNotice(
          scope === 'device'
            ? 'This device did not accept the test. Turn notifications off and on again to renew it.'
            : 'The server accepted it but found no registered device. Try turning notifications off and on again.',
        );

        return;
      }

      if (scope !== 'device') {
        // Fan-out. The receipt only speaks for this device, so it
        // cannot answer for the others and claiming otherwise would
        // be worse than saying nothing.
        setNotice(`Test sent to all ${delivered} of your devices. It should arrive in a few seconds.`);

        return;
      }

      /*
       * "Sent" was never the answer the farmer wanted.
       *
       * The server reports delivered when the push service returns
       * 2xx, which is three steps short of their screen: the push
       * service still has to reach the browser, the browser has to
       * wake the worker, and the operating system has to agree to
       * draw it. Someone read "Test sent to this device", saw
       * nothing, and every log we had said success.
       *
       * These three outcomes have different fixes, and until the
       * worker started reporting back they were indistinguishable.
       */
      setNotice('Sent. Waiting for this device to confirm it arrived…');

      const result = await receipt;

      if (result.kind === 'created') {
        setNotice(
          'It arrived and this device built the notification. If you still cannot see it, '
            + 'your notifications are being blocked outside the browser: check this app in your '
            + "computer or phone's notification settings.",
        );
      } else if (result.kind === 'failed') {
        setError(`This device received the test but could not show it: ${result.error}`);
      } else {
        /*
         * Silence has two causes and they are not the same problem.
         *
         * A new worker does not take over while the app is open, so
         * for a long stretch after any deploy a page running new code
         * is talking to a worker that predates receipts. It will
         * never answer. Reporting "the push never arrived" there
         * sends someone hunting a delivery fault that does not
         * exist, and this is the COMMON case right after a release,
         * not an edge one.
         */
        const canReport = await workerSupportsReceipts();

        if (canReport) {
          setError(
            'Sent, but this device never received it. The notification was accepted for delivery '
              + 'and did not arrive, which usually means the browser was not reachable. Try again '
              + 'with the app open, and if it keeps happening turn notifications off and on to '
              + 'renew this device.',
          );
        } else {
          setStale(true);
          setError(
            'This device is running an older version of the app, which cannot confirm whether a '
              + 'notification arrived. Update it, then send another test.',
          );
        }
      }
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't send the test notification."));
    } finally {
      setBusy(false);
    }
  };

  if (!state) {
    return (
      <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] p-4">
        <div className="h-16 animate-pulse rounded-lg bg-[var(--color-brand-surface-soft)]" />
      </div>
    );
  }

  // Push is impossible on this browser. The reason is specific — most
  // usefully for iPhone users, who need Add to Home Screen, not a
  // settings change.
  if (!state.support.supported) {
    return (
      <Notice
        tone="warn"
        icon={<ShieldAlert className="h-4 w-4" />}
        title="Notifications aren't available here"
        body={state.support.reason}
      />
    );
  }

  // Permission was actively refused. requestPermission() can never
  // prompt again after this — only the browser's own site settings can
  // undo it, so offering an "Enable" button would be a button that
  // cannot work.
  if (state.permission === 'denied') {
    return (
      <Notice
        tone="warn"
        icon={<BellOff className="h-4 w-4" />}
        title="Notifications are blocked"
        body="You (or this browser) blocked notifications for this site. Open your browser's site settings, allow notifications for this app, then reload this page."
      />
    );
  }

  const on = state.subscribed && state.permission === 'granted';

  return (
    <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
      <div className="flex items-start gap-3 p-4">
        <span
          className={[
            'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
            on
              ? 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]'
              : 'bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]',
          ].join(' ')}
        >
          {on ? <BellRing className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-[0.84375rem] font-semibold text-[var(--color-brand-fg)]">
            {on ? 'Notifications are on for this device' : 'Turn on notifications for this device'}
          </p>
          <p className="mt-0.5 text-[0.75rem] text-[var(--color-brand-muted)]">
            {on
              ? 'Alerts will reach this device even when the app is closed. Choose which ones below.'
              : 'Your alert choices below only reach you once this device is switched on.'}
          </p>

          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant={on ? 'outline' : 'primary'} onClick={on ? onDisable : onEnable} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {on ? 'Turn off' : 'Turn on notifications'}
            </Button>

            {on && (
              <Button size="sm" variant="outline" onClick={onTest} disabled={busy}>
                <Send className="h-3.5 w-3.5" />
                Send a test
              </Button>
            )}

            {/*
              * Only once we know the worker is too old to report.
              * "Your app is out of date" with nothing to press is
              * another dead end, which is the thing this whole
              * change exists to stop.
              */}
            {stale && (
              <Button size="sm" variant="primary" onClick={onUpdate} disabled={busy}>
                Update this device
              </Button>
            )}
          </div>

          {error && (
            <p className="mt-2.5 text-[0.75rem] font-medium text-[var(--color-brand-danger)]">{error}</p>
          )}
          {notice && !error && (
            <p className="mt-2.5 text-[0.75rem] font-medium text-[var(--color-brand-primary-deep)]">{notice}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function Notice({
  tone, icon, title, body,
}: {
  tone: 'warn';
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  void tone;
  return (
    <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] p-4">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-surface)] text-[var(--color-brand-muted)]">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.84375rem] font-semibold text-[var(--color-brand-fg)]">{title}</p>
          <p className="mt-0.5 text-[0.75rem] leading-relaxed text-[var(--color-brand-muted)]">{body}</p>
        </div>
      </div>
    </div>
  );
}
