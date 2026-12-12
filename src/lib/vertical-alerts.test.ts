import { describe, expect, it } from 'vitest';

import { VERTICALS, type Vertical } from './vertical';

/**
 * What Settings promises, against what the alert engine sends.
 *
 * The notifications page described the alert set in one hard-coded
 * sentence shown to every farm: "Sudden mortality, feed drop, heat
 * stress, ammonia spike, stalled growth." Three of those five never
 * reach a pond. Heat stress reads a breed brooding curve and ammonia
 * reads an air sensor in ppm, so the API gates both to poultry, and
 * low oxygen, which a pond DOES get and which is the one most likely
 * to save a harvest, went unmentioned.
 *
 * A farmer who is promised an alert and does not get it concludes the
 * alerts do not work, and then ignores the ones that do arrive.
 *
 * These assertions are deliberately about the WORDS, because the
 * words are the promise. Keep in step with app/Domain/Alerts in the
 * API.
 */

const ALL = Object.keys(VERTICALS) as Vertical[];

describe('every vertical declares what it will actually be sent', () => {
  it.each(ALL)('%s says something specific', (vertical) => {
    const sent = VERTICALS[vertical].alertsSent;

    expect(sent.length).toBeGreaterThan(20);
    expect(sent.endsWith('.')).toBe(true);
  });

  it('gives no two verticals the same sentence', () => {
    // Identical copy across verticals is the tell that one was
    // written and the rest inherited it, which is how this broke.
    const sentences = ALL.map((v) => VERTICALS[v].alertsSent);

    expect(new Set(sentences).size).toBe(ALL.length);
  });
});

describe('poultry-only alerts are not promised elsewhere', () => {
  // Gated to poultry in the API: ClimateStressRule reads a breed
  // temperature curve, AmmoniaSpikeRule reads air NH3 in ppm.
  const poultryOnly = ['heat stress', 'ammonia'];

  it.each(ALL.filter((v) => v !== 'poultry'))('%s promises neither', (vertical) => {
    const sent = VERTICALS[vertical].alertsSent.toLowerCase();

    for (const phrase of poultryOnly) {
      expect(sent).not.toContain(phrase);
    }
  });

  it('still promises both to poultry, where they are real', () => {
    const sent = VERTICALS.poultry.alertsSent.toLowerCase();

    for (const phrase of poultryOnly) {
      expect(sent).toContain(phrase);
    }
  });
});

describe('a pond is told about the alert that matters most to it', () => {
  it('names dissolved oxygen', () => {
    // LowOxygenRule is the pond's equivalent of the poultry alerts
    // above, and a crashing pond is savable for hours, not days.
    expect(VERTICALS.aquaculture.alertsSent.toLowerCase()).toContain('oxygen');
  });

  it('does not talk about birds or pens to a fish farm', () => {
    const sent = VERTICALS.aquaculture.alertsSent.toLowerCase();

    expect(sent).not.toContain('bird');
    expect(sent).not.toContain('pen');
  });
});

describe('vaccination is only offered where it exists', () => {
  it('is poultry and nothing else', () => {
    // A pond farm was shown a "Vaccination reminders" switch, on by
    // default, for a reminder the API gates to poultry. A switch
    // that does nothing teaches farmers the switches mean nothing.
    for (const vertical of ALL) {
      expect(VERTICALS[vertical].hasVaccination).toBe(vertical === 'poultry');
    }
  });
});

describe('the copy reads as written, not generated', () => {
  it('uses no em dashes', () => {
    for (const vertical of ALL) {
      expect(VERTICALS[vertical].alertsSent).not.toContain('—');
    }
  });
});
