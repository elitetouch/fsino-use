'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  BreedSummaryCard, FeedConsumptionCard, WaterConsumptionCard,
  MortalityCard, BirdsSoldCard, BirdWeightCard,
  EggCollectionCard, EggSizeCard, EggWeightCard, VaccinationCard,
} from '@/components/app/cycle-cards';
import { CostProjectionCard, HarvestForecastCard, PeerBenchmarkCard } from '@/components/app/insight-cards';
import { HarvestYieldCard, DaysToFirstPickCard } from '@/components/app/harvest-cards';
import { endpoints, type FlockDto } from '@/lib/api';
import { useVertical } from '@/lib/vertical';

/**
 * Card grid for one active cycle.
 *
 * Lives in a standalone component so both /home (current cycle) and
 * /cycles/[id] (any cycle) can import it via a single path. (Previously
 * it was exported from /cycles/[id]/page.tsx which Next.js rejects at
 * build time — page files only allow `default`, `metadata`,
 * `generateMetadata`, etc. as named exports.)
 *
 * Wraps the pen-dashboard fetch so the call sites don't repeat the
 * query+invalidation plumbing. Cards render their own empty state if
 * the dashboard is still loading or the user hasn't logged records
 * yet, so the layout doesn't pop.
 *
 * Skips the dashboard fetch entirely when penId is missing — the
 * BreedSummaryCard still renders so the user sees breed + age + bird
 * count even without records.
 */
export function CycleCardsGrid({
  cycle,
  penId,
}: {
  cycle: FlockDto;
  /** Active flock's pen id. Required for the dashboard query. */
  penId: string | undefined;
}) {
  const router = useRouter();
  // Always scope to THIS cycle. Without the flock id the server
  // resolves the pen's active flock, so opening a completed cycle
  // returned "no active flock" and drew every card empty. The id is
  // part of the query key too, so two cycles in the same pen can't
  // share a cache entry.
  const dashboard = useQuery({
    queryKey: ['pen-dashboard', penId, cycle.id],
    queryFn: () => endpoints.getPenDashboard(penId!, undefined, cycle.id),
    enabled: !!penId,
    staleTime: 30_000,
  });

  const { hasEggs, stockDrinksWater, vertical, hasHarvest } = useVertical();

  /**
   * The harvest report, for a vertical that picks rather than sells
   * its stock. Keyed on the cycle, not the pen: two crops in the same
   * bay must not share a cache entry, for the same reason the pen
   * dashboard above is keyed on cycle.id.
   *
   * Only fetched where it will be rendered, so a poultry farm pays
   * nothing for it.
   */
  const harvest = useQuery({
    queryKey: ['harvest-report', cycle.id],
    queryFn: () => endpoints.getHarvestReport(cycle.id),
    enabled: hasHarvest,
    staleTime: 30_000,
  });
  const cards = dashboard.data?.cards;
  // FlockDto.productionType uses "dual_purpose" but the dashboard
  // payload uses "mixed"; tolerate both so the egg-collection card
  // surfaces for either naming convention.
  // hasEggs FIRST, then the production type.
  //
  // Today the egg cards happen not to render on a fish farm, but only
  // because production_type defaults to 'broiler' on every batch the
  // setup wizard does not ask about — so isLayerOrMixed is false by
  // accident. That is correctness resting on a bug: fix the stored
  // production_type, as someone eventually will, and a pond gets an
  // egg-collection card. The vertical says whether its stock lays.
  const isLayerOrMixed = hasEggs && (
    cycle.productionType === 'layer'
    || (cycle.productionType as string) === 'mixed'
    || cycle.productionType === 'dual_purpose'
  );

  // Card footers route to the same wizard the user adds with — the
  // wizard already handles edit-mode safely:
  //   - EntryPicker surfaces when >=2 records of the same event_type
  //     exist for the day, so we never silently overwrite another
  //     staff's entry.
  //   - Server-side UpdateFlockDailyRecord enforces "staff can only
  //     edit records they themselves created" — foreign rows 403
  //     with a clear toast.
  //   - Bird-count invariants (mortality/sale can't exceed current
  //     birds, etc.) are validated server-side, so partial edits
  //     can't corrupt the cycle's running totals.
  // We don't build a parallel "edit only" path — every safeguard
  // would have to be reimplemented and kept in sync.
  const openRecord = () => router.push(`/cycles/${cycle.id}/record`);

  // Backend reports `state` per card; cards in `not_applicable` (e.g.
  // egg cards for broilers) and `not_yet` (e.g. egg cards for pre-lay
  // layer flocks under ~16 weeks with no eggs ever logged) ship null
  // summaries and shouldn't render — they'd just paint as empty noise
  // on a dashboard the farmer can't act on yet. The cards reappear
  // automatically the moment the backend flips state to something
  // visible (any egg event logged, or the flock crosses the
  // point-of-lay threshold).
  const isVisible = (card?: { state?: string } | null) =>
    !!card && card.state !== 'not_applicable' && card.state !== 'not_yet';

  /**
   * A POND GETS ITS OWN SET, NOT THE POULTRY SET WITH HOLES IN IT.
   *
   * The grid below is the poultry cycle page, and for a while the
   * plan was to keep hiding pieces of it per vertical. Driving it on
   * a real catfish batch showed where that ends: the pond was shown
   * a Vaccination record card reading "No vaccination schedule
   * found. Set the flock's breed to auto-build one." Two wrong
   * things at once, and no wording fixes either, because fish here
   * follow no vaccination programme and a pond has no flock or
   * breed to set.
   *
   * Rewording would have made it worse. "No vaccination schedule
   * found for your fish" implies one exists and the farmer is
   * behind on it.
   *
   * Gating each card in place has a slower failure: the poultry grid
   * fills with negative conditions, and every card added later is a
   * fresh chance to leak, because the default is to render. Listing
   * the pond's cards explicitly inverts that. A new poultry card
   * does not reach a pond unless somebody puts it there.
   *
   * What a pond keeps is everything that is true of fish: what died,
   * what was sold, what they weigh, when they reach market, what the
   * cycle will cost, how it compares to the last one, and the feed
   * behind all of it. What it drops is vaccination, drinking water
   * and eggs.
   */
  /**
   * A crop keeps what is true of a plant under glass: what it has
   * yielded, when it started yielding, what died, what the run will
   * cost, how it compares with the last one, and the forecast.
   *
   * What it drops is every question that belongs to livestock. Before
   * this branch existed a greenhouse fell through to the poultry set
   * below and was asked for feed consumption and its conversion rate,
   * shown a "Plant weight" card, told "No plants sold from this bay
   * yet", and given a vaccination record, on tomatoes. Picking is
   * what a grower comes to this page for and was the one thing not on
   * it.
   *
   * Irrigation takes the same branch: it also has hasHarvest, also
   * grows a crop, and also has no stock to feed, weigh or vaccinate.
   */
  if (hasHarvest) {
    return (
      <div className="grid gap-3 lg:grid-cols-2">
        <BreedSummaryCard flock={cycle} />
        <HarvestYieldCard data={harvest.data} onEdit={openRecord} />
        <DaysToFirstPickCard data={harvest.data} />
        {/* A plant does die, and a grower does want the count. The
            card's own copy is what still needs the livestock taken
            out of it; the question itself is legitimate here. */}
        <MortalityCard data={cards?.mortality} onEdit={openRecord} />
        {stockDrinksWater && (
          <WaterConsumptionCard data={cards?.water} onEdit={openRecord} />
        )}
        {isVisible(cards?.harvestForecast) && (
          <HarvestForecastCard data={cards?.harvestForecast} />
        )}
        {isVisible(cards?.peerBenchmark) && (
          <PeerBenchmarkCard data={cards?.peerBenchmark} />
        )}
        {cards?.costProjection && <CostProjectionCard data={cards?.costProjection} />}
      </div>
    );
  }

  if (vertical === 'aquaculture') {
    return (
      <div className="grid gap-3 lg:grid-cols-2">
        <BreedSummaryCard flock={cycle} />
        <FeedConsumptionCard data={cards?.feed} onEdit={openRecord} />
        <MortalityCard data={cards?.mortality} onEdit={openRecord} />
        <BirdsSoldCard data={cards?.birdsSold} onEdit={openRecord} />
        <BirdWeightCard data={cards?.weight} onEdit={openRecord} />
        {isVisible(cards?.harvestForecast) && (
          <HarvestForecastCard data={cards?.harvestForecast} />
        )}
        {isVisible(cards?.peerBenchmark) && (
          <PeerBenchmarkCard data={cards?.peerBenchmark} />
        )}
        {cards?.costProjection && <CostProjectionCard data={cards?.costProjection} />}
      </div>
    );
  }

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <BreedSummaryCard flock={cycle} />
      <FeedConsumptionCard data={cards?.feed} onEdit={openRecord} />
      {/* No water step on a pond means no water card either: an
          empty "Water consumption" tile that can never be filled is
          just the same wrong question in a quieter voice. */}
      {stockDrinksWater && (
        <WaterConsumptionCard data={cards?.water} onEdit={openRecord} />
      )}
      <MortalityCard data={cards?.mortality} onEdit={openRecord} />
      <BirdsSoldCard data={cards?.birdsSold} onEdit={openRecord} />
      <BirdWeightCard data={cards?.weight} onEdit={openRecord} />
      {isLayerOrMixed && isVisible(cards?.eggCollection) && (
        <EggCollectionCard data={cards?.eggCollection} onEdit={openRecord} />
      )}
      {isLayerOrMixed && isVisible(cards?.eggSize) && (
        <EggSizeCard data={cards?.eggSize} onEdit={openRecord} />
      )}
      {isLayerOrMixed && isVisible(cards?.eggWeight) && (
        <EggWeightCard data={cards?.eggWeight} onEdit={openRecord} />
      )}
      {/* VaccinationCard's footer now matches every other card's
          Learn-more pattern — no edit slot; vaccinations are managed
          via the wizard step rather than a card-level edit jump. */}
      <VaccinationCard data={cards?.vaccination} />
      {/* Analytical cards. Each returns null internally when the
          backend can't compute anything worth showing — HarvestForecast
          is broiler-only (backend gates with state='not_applicable'
          for layers), PeerBenchmark hides until the farmer has at
          least one completed cycle of the same breed to compare
          against. Both refuse to fabricate numbers. */}
      {isVisible(cards?.harvestForecast) && (
        <HarvestForecastCard data={cards?.harvestForecast} />
      )}
      {isVisible(cards?.peerBenchmark) && (
        <PeerBenchmarkCard data={cards?.peerBenchmark} />
      )}
      {/* Cost projection renders as soon as any expense is logged.
          Backend returns state='empty' when the ledger is empty for
          this flock — isVisible() lets that through so the card can
          render its own "log some costs" empty state. */}
      {cards?.costProjection && (
        <CostProjectionCard data={cards?.costProjection} />
      )}
    </div>
  );
}
