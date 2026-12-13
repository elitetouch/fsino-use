'use client';

import {
  SubPageHeader, Section, ToggleRow, ComingSoonRow, SectionSkeleton,
} from '@/components/settings/primitives';
import { useVertical } from '@/lib/vertical';
import { PushDeviceCard } from '@/components/settings/push-device-card';
import { PushDeviceList } from '@/components/settings/push-device-list';
import { useMyPreferences, useUpdateMyPreferences } from '@/lib/use-preferences';

/**
 * Push notifications — sub-page reached from /settings.
 *
 * TWO LAYERS, deliberately separated:
 *
 *   1. PushDeviceCard — does THIS handset ring at all? Permission is
 *      granted per browser, per device, and cannot follow the user
 *      anywhere.
 *   2. The category toggles — which things are worth ringing about.
 *      These are stored server-side and DO follow the user everywhere.
 *
 * Collapsing the two is why push settings confuse people: a farmer who
 * switched every category on and still hears nothing, because they never
 * granted permission on their phone, has no way to discover that from a
 * screen of category switches alone.
 *
 * PenKeep alerts and cycle reminders were "coming soon" rows until push
 * delivery existed. They are now the two most valuable notifications the
 * product sends, so they lead.
 *
 * These override the farm-wide notification defaults for THIS user
 * on this device. The farm defaults seed new members; you can turn
 * anything on or off here independently of what the farm picked.
 * (Unlike daily-record toggles, notifications aren't subject to a
 * hard farm ceiling — see PreferenceSchema::effectiveDailyRecord
 * for the asymmetry.)
 */
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export default function NotificationsPage() {
  const { stock, stockPlural, unit, hasVaccination, alertsSent } = useVertical();
  const prefs = useMyPreferences();
  const mutate = useUpdateMyPreferences();

  if (prefs.isLoading || !prefs.data) {
    return (
      <div>
        <SubPageHeader
          title="Push notifications"
          description="Reminders and alerts you get on this device."
        />
        <SectionSkeleton rows={4} />
      </div>
    );
  }

  const n = prefs.data.preferences.notifications;

  const flip = (key: string, value: boolean) =>
    mutate.mutate({ dashboard_config: { notifications: { [key]: value } } });

  return (
    <div>
      <SubPageHeader
        title="Push notifications"
        description="Reminders and alerts you get on this device. These override the farm's defaults. Turn any of them on or off, independently of the rest of the team."
      />

      <div className="space-y-4">
        <PushDeviceCard />

        <Section
          title="Farm alerts"
          hint={`Problems worth knowing about before they cost you ${stockPlural}.`}
        >
          <ToggleRow
            label={`${unit} alerts`}
            desc={alertsSent}
            checked={!!n.penkeep_alerts}
            onChange={(v) => flip('penkeep_alerts', v)}
          />
          <ToggleRow
            label="Cycle reminders"
            desc="A heads-up 7, 3 and 1 day before a cycle's tracking window closes."
            checked={!!n.cycle_reminders}
            onChange={(v) => flip('cycle_reminders', v)}
          />
        </Section>

        <Section title="Reminders" hint="Nudges to keep your daily records up to date.">
          <ToggleRow
            label="Add daily record reminders"
            desc="A daily ping if you haven't logged today's record yet."
            checked={!!n.daily_record_reminders}
            onChange={(v) => flip('daily_record_reminders', v)}
          />
          {/*
            * Only where the vertical actually vaccinates.
            *
            * A pond farm was shown this switch, on by default, for a
            * reminder that can never fire: there is no vaccination
            * schedule in aquaculture and the API gates the reminder
            * to poultry. A switch that does nothing teaches farmers
            * that the switches do not mean anything.
            */}
          {hasVaccination && (
            <ToggleRow
              label="Vaccination reminders"
              desc="Heads-up when an upcoming vaccination falls due."
              checked={!!n.vaccination_reminders}
              onChange={(v) => flip('vaccination_reminders', v)}
            />
          )}
          <ToggleRow
            label={`${cap(stock)} weighing reminders`}
            desc="Weekly nudge to record manual weigh-ins."
            checked={!!n.bird_weighing_reminders}
            onChange={(v) => flip('bird_weighing_reminders', v)}
          />
        </Section>

        {/*
          * Placed AFTER the per-alert switches, not beside the card
          * at the top. The question "which of my devices can get
          * these?" only occurs once you have decided which alerts
          * you want, and putting a list of fourteen devices above
          * the switches buries the thing most people came for.
          */}
        <Section
          title="Devices that get your alerts"
          hint="Every browser and phone you have signed in on. Remove any you no longer use."
        >
          <PushDeviceList />
        </Section>

        <Section
          title="More alerts"
          hint="Two we have not built yet. Everything above is live."
        >
          <ComingSoonRow
            label="Finance reminders"
            hint="A warning when a cycle's costs start outrunning its revenue, or your token balance runs low."
          />
          <ComingSoonRow
            label="Daily and weekly summary"
            hint="One email with yesterday's records or last week's totals, instead of checking each cycle."
          />
        </Section>
      </div>
    </div>
  );
}
