import { describe, expect, it } from 'vitest';
import { MAX_SAMPLE_COUNT, readSample } from './sample';

describe('reading a netted sample', () => {
  it('divides the bucket by the fish in it', () => {
    const r = readSample('20', '4.6');

    expect(r.ok).toBe(true);
    expect(r.ok && r.sample.averageGrams).toBe(230);
  });

  it('says nothing while the fields are empty', () => {
    // A form that shows an error before anything is typed is a form
    // people stop using.
    for (const [c, t] of [['', ''], ['20', ''], ['', '4.6']]) {
      const r = readSample(c!, t!);
      expect(r.ok).toBe(false);
      expect(r.ok === false && r.reason).toBeNull();
    }
  });

  it('refuses a stocking count in the sample field', () => {
    // 5,000 here would make the average a fiftieth of its real value
    // and the pond badly underfed.
    const r = readSample('5000', '4.6');

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/stocking count/i);
  });

  it('refuses a standing biomass in the weight field', () => {
    const r = readSample('20', '900');

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/more than a sample/i);
  });

  it('catches a total typed in grams', () => {
    const r = readSample('20', '0.000001');

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/grams rather than kilograms/i);
  });

  it('refuses a fractional fish', () => {
    const r = readSample('20.5', '4.6');

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/whole number/i);
  });

  it('refuses zero, negative and non-numeric inputs', () => {
    for (const [c, t] of [
      ['0', '4.6'],
      ['-20', '4.6'],
      ['abc', '4.6'],
      ['20', '0'],
      ['20', '-4.6'],
      ['20', 'abc'],
    ]) {
      expect(readSample(c!, t!).ok).toBe(false);
    }
  });

  it('accepts the boundary', () => {
    expect(readSample(String(MAX_SAMPLE_COUNT), '100').ok).toBe(true);
    expect(readSample('1', '0.5').ok).toBe(true);
  });

  it('rounds the average to two places, not to a float tail', () => {
    // 1 kg over 3 fish. A farmer should see 333.33, not
    // 333.33333333333337.
    const r = readSample('3', '1');

    expect(r.ok && r.sample.averageGrams).toBe(333.33);
  });

  it('is pure', () => {
    expect(readSample('20', '4.6')).toEqual(readSample('20', '4.6'));
  });
});
