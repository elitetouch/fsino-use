'use client';

import { Wallet, TrendingUp, Receipt } from 'lucide-react';
import {
  SubPageHeader, Section, ToggleRow, ComingSoonRow, AlreadyOnRow, SectionSkeleton,
} from '@/components/settings/primitives';
import { useMyPreferences, useUpdateMyPreferences } from '@/lib/use-preferences';
import { useVertical } from '@/lib/vertical';

/**
 * Finance preferences — sub-page reached from /settings.
 *
 * Designed in the spirit of the figma (we don't have a finance frame
 * from the mocks, only the menu row). Keeps to what the backend
 * actually supports today, plus a couple of clearly-marked "Soon"
 * rows so the user knows what's coming.
 *
 * Backed by the user-pref `finance.enabled` flag — the only finance
 * preference the schema persists today. Anything else here is either
 * coming-soon or a UI hint with no server effect yet.
 */
export default function FinancePreferencesPage() {
  const prefs = useMyPreferences();
  const mutate = useUpdateMyPreferences();
  const { stockPlural } = useVertical();

  if (prefs.isLoading || !prefs.data) {
    return (
      <div>
        <SubPageHeader
          title="Finance preferences"
          description="Show or hide cost and revenue summaries on your dashboard."
        />
        <SectionSkeleton rows={3} />
      </div>
    );
  }

  const p = prefs.data.preferences;

  return (
    <div>
      <SubPageHeader
        title="Finance preferences"
        description="Show or hide cost and revenue summaries. Just for you."
      />

      <div className="space-y-4">
        <Section
          title="Finance section"
          hint="The cost-and-revenue block on your dashboard."
        >
          <ToggleRow
            label="Show finance section"
            desc={`Daily cost so far, revenue from ${stockPlural} sold, and per-cycle margin.`}
            checked={!!p.finance.enabled}
            onChange={(v) => mutate.mutate({ dashboard_config: { finance: { enabled: v } } })}
          />
        </Section>

        {/* Coming-soon rows — the schema doesn't store these yet but
            they're on the roadmap. Marked clearly so users understand
            they aren't broken toggles. */}
        <Section
          title="Cost breakdown"
          hint="Where your money goes. Everything you log is counted; the rows below are about how it is presented."
        >
          {/*
            * Medication cost is NOT coming soon. It has always been
            * counted: vaccine and treatment are ordinary expense
            * categories, the cost query filters none of them out, and
            * the Finance tab lists spend by category. Labelling it
            * "Soon" told farmers their margin was overstated and
            * their drug spend uncounted, which is a worse failure
            * than a missing feature.
            */}
          <AlreadyOnRow
            label="Medication cost"
            hint="Vaccines and treatments are already counted in your cycle total and listed by category."
            href="/expenses"
            linkLabel="See your expenses"
          />
          <ComingSoonRow
            label="Feed-cost trends"
            hint="Feed spend is already in your totals. What is missing is the day-by-day and week-by-week chart of it."
          />
          <ComingSoonRow
            label="Per-user currency"
            hint="Figures follow your farm's currency. A personal override, so you can read the same farm in another currency, is not built."
          />
        </Section>

        <Section
          title="Cycle margin"
          hint="Each cycle's margin is already worked out on its Finance tab. These two are about seeing further."
        >
          <ComingSoonRow
            label="Break-even forecast"
            hint="When this cycle is projected to turn profitable. Not built yet."
          />
          <ComingSoonRow
            label="Compare cycles"
            hint="Two or more cycles' margins side by side. Each one on its own is already there."
          />
        </Section>
      </div>

      {/* Tiny brand strip at the bottom — three icons to make the page
          feel finished even when most rows are soon. */}
      <div className="mt-6 flex items-center justify-center gap-6 text-[var(--color-brand-muted-soft)]">
        <Wallet className="h-3.5 w-3.5" />
        <TrendingUp className="h-3.5 w-3.5" />
        <Receipt className="h-3.5 w-3.5" />
      </div>
    </div>
  );
}
