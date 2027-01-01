import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(process.cwd(), 'src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

/**
 * Static guards on the screens. vitest collects only .test.ts here, so
 * there are no component tests at all; these read the source text.
 */
describe('no screen renders a silent probe as a measurement', () => {
  it('the greenhouse dashboard reads humidity and CO2 through the checks', () => {
    const src = read('app/(app)/greenhouse/page.tsx');
    expect(src).toMatch(/readHumidityPct\(reading\?\.humidity\.value\)/);
    expect(src).toMatch(/readCo2Ppm\(/);
    // the bug: `??` cannot catch a 0 the API types as non-nullable
    expect(src).not.toMatch(/reading\?\.humidity\.value \?\? null/);
    expect(src).not.toMatch(/reading\?\.airQuality\.co2Ppm \?\? null/);
  });

  it('the greenhouse dashboard drops a dead zone out of the warmest-probe max', () => {
    const src = read('app/(app)/greenhouse/page.tsx');
    expect(src).toMatch(/readTempC\(reading\.zones\.left\.current\)/);
    // Math.max over the three raw values returned 0 when all were dead
    expect(src).not.toMatch(/Math\.max\(\s*reading\.zones\.left\.current/);
  });

  it('the climate tab reads all three air figures through the checks', () => {
    const src = read('components/app/pen-climate.tsx');
    expect(src).toMatch(/const humidityPct = readHumidityPct\(/);
    expect(src).toMatch(/const co2Ppm = readCo2Ppm\(/);
    expect(src).toMatch(/const nh3Ppm = readNh3Ppm\(/);
    expect(src).not.toMatch(/Math\.round\(activeCurrent\.humidity\.value\)/);
    expect(src).not.toMatch(/activeCurrent\.airQuality\.co2Ppm\.toLocaleString\(\)/);
  });

  /**
   * The worst of the set. Every threshold test is a greater-than, a
   * silent probe reports 0, 0 trips none of them, so the verdict fell
   * through to a green "All good" for a pen with no working sensor.
   */
  it('the overall verdict does not call a silent pen All good', () => {
    const src = read('components/app/pen-climate.tsx');
    expect(src).toMatch(/label: 'No reading'/);
    expect(src).toMatch(/!anyZoneReported/);
    expect(src).not.toMatch(/current\.airQuality\.nh3Ppm > 25/);
    expect(src).not.toMatch(/current\.airQuality\.co2Ppm > 5000/);
  });

  it('the muted tone is drawn muted, not left to the green fall-through', () => {
    const src = read('components/app/pen-climate.tsx');
    expect(src).toMatch(/tone\?: 'mint' \| 'amber' \| 'rose' \| 'muted'/);
    /**
     * Asserts the muted BRANCH AND ITS CLASS together. A looser check
     * for `tone === 'muted'` passed even with this branch deleted,
     * because `overallStatus.tone === 'muted'` elsewhere in the file
     * contains the same substring.
     */
    expect(src).toMatch(
      /tone === 'muted'\s*\n?\s*\? 'bg-\[var\(--color-brand-surface-soft\)\] text-\[var\(--color-brand-muted\)\]'/,
    );
  });

  it('silence is not drawn as an alarm', () => {
    const src = read('components/app/pen-climate.tsx');
    expect(src).toMatch(/HelpCircle/);
  });
});
