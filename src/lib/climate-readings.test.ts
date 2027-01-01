import { describe, it, expect } from 'vitest';
import {
  readHumidityPct,
  readCo2Ppm,
  readNh3Ppm,
  readTempC,
  noReadingNote,
} from '@/lib/climate-readings';

/**
 * A live greenhouse dashboard showed "Humidity 0%" and "CO2 0 ppm"
 * beside a VPD of 4.65 kPa computed from the 0, then told the grower
 * to damp down or shade. These are the rules that stop a silent probe
 * being reported as a measurement.
 */
describe('humidity', () => {
  it('treats exactly 0 %RH as no reading', () => {
    // The case that shipped. 0 %RH does not occur in a greenhouse.
    expect(readHumidityPct(0)).toBeNull();
  });

  it('keeps a real reading', () => {
    expect(readHumidityPct(62)).toBe(62);
    expect(readHumidityPct(100)).toBe(100);
  });

  it('keeps an implausibly low but non-sentinel reading', () => {
    // Deliberate: discarding a real reading is its own kind of lie,
    // so only the impossible is rejected, not the merely surprising.
    expect(readHumidityPct(1)).toBe(1);
  });

  it('rejects the impossible', () => {
    expect(readHumidityPct(101)).toBeNull();
    expect(readHumidityPct(-5)).toBeNull();
    expect(readHumidityPct(NaN)).toBeNull();
    expect(readHumidityPct(Infinity)).toBeNull();
  });

  it('passes null and undefined through', () => {
    expect(readHumidityPct(null)).toBeNull();
    expect(readHumidityPct(undefined)).toBeNull();
  });
});

describe('CO2', () => {
  it('treats 0 ppm as no reading', () => {
    // Earth's atmosphere is near 420 ppm. 0 means no sensor.
    expect(readCo2Ppm(0)).toBeNull();
  });

  it('keeps a drawn-down reading, which is the interesting case', () => {
    // A sealed house in heavy photosynthesis genuinely reads low, and
    // that is exactly what a grower wants to see, so the floor is 0
    // and not some tidier number that would discard it.
    expect(readCo2Ppm(180)).toBe(180);
    expect(readCo2Ppm(420)).toBe(420);
  });

  it('honours the device saying it is not measuring', () => {
    expect(readCo2Ppm(1200, 'error')).toBeNull();
    expect(readCo2Ppm(1200, 'stabilising')).toBeNull();
  });

  it('keeps a reading the device calls good, moderate or poor', () => {
    expect(readCo2Ppm(1200, 'good')).toBe(1200);
    expect(readCo2Ppm(1200, 'moderate')).toBe(1200);
    expect(readCo2Ppm(6000, 'poor')).toBe(6000);
  });
});

describe('ammonia', () => {
  /**
   * The reason these checks are per metric rather than one shared
   * "is it zero" helper.
   */
  it('keeps 0 ppm, because that zero is the good news', () => {
    expect(readNh3Ppm(0)).toBe(0);
  });

  it('still honours the device saying it is not measuring', () => {
    expect(readNh3Ppm(0, 'error')).toBeNull();
    expect(readNh3Ppm(14, 'stabilising')).toBeNull();
  });

  it('rejects a negative', () => {
    expect(readNh3Ppm(-1)).toBeNull();
  });
});

describe('temperature', () => {
  it('keeps 0 C, because 0 C is a real temperature', () => {
    expect(readTempC(0)).toBe(0);
  });

  it('keeps an ordinary house reading', () => {
    expect(readTempC(31.6)).toBe(31.6);
  });

  it('rejects what no working probe can report', () => {
    expect(readTempC(-41)).toBeNull();
    expect(readTempC(91)).toBeNull();
    expect(readTempC(NaN)).toBeNull();
  });
});

describe('the reason a figure is missing', () => {
  it('says the probe has not reported, not that the app is broken', () => {
    expect(noReadingNote('humidity')).toBe('No humidity reading from the probe yet.');
  });
});

/**
 * The specific combination that reached production: every metric
 * silent at once, which is what a pen with no working probe looks
 * like.
 */
describe('a probe that reported nothing at all', () => {
  it('yields no humidity, no CO2 and therefore no VPD input', () => {
    const humidity = readHumidityPct(0);
    const co2 = readCo2Ppm(0, 'good');
    expect(humidity).toBeNull();
    expect(co2).toBeNull();
    // The page computes VPD only when BOTH temp and humidity are
    // non-null, so a null humidity is what suppresses the 4.65 kPa
    // figure and the "Too dry, damp down or shade" advice under it.
    expect(humidity === null).toBe(true);
  });
});
