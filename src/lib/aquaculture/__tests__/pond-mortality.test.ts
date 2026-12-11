import { describe, expect, it } from 'vitest';
import { readDeaths } from '@/lib/aquaculture/mortality';

/**
 * The ceiling is the point of these.
 *
 * The server refuses more deaths than there are fish, and it is
 * right to, but its refusal arrives after the tap. A farmer who
 * means 120 and types 1200 should be stopped before being told
 * their pond is empty.
 */
describe('readDeaths', () => {
  it('says nothing about an empty box', () => {
    const r = readDeaths('', 500);

    expect(r.ok).toBe(false);
    // Not an error: the farmer has not typed yet. Shouting at a
    // blank field trains people to ignore the warning colour.
    expect(r.reason).toBeNull();
  });

  it('reads a plain count and reports what is left', () => {
    const r = readDeaths('12', 500);

    expect(r.ok).toBe(true);
    expect(r.count).toBe(12);
    expect(r.remaining).toBe(488);
  });

  it('refuses more fish than are believed to be in the pond', () => {
    const r = readDeaths('1200', 500);

    expect(r.ok).toBe(false);
    // The figure belongs in the message. "Too many" makes the
    // farmer guess what the app thinks is in there.
    expect(r.reason).toContain('500');
  });

  it('allows emptying the pond exactly, which is a real event', () => {
    // A total kill from an oxygen crash overnight. Rejecting this
    // would make the worst day of the cycle the one day the app
    // cannot record.
    const r = readDeaths('500', 500);

    expect(r.ok).toBe(true);
    expect(r.remaining).toBe(0);
  });

  it('refuses zero and negative counts', () => {
    expect(readDeaths('0', 500).ok).toBe(false);
    expect(readDeaths('-4', 500).ok).toBe(false);
  });

  it('refuses a fraction of a fish', () => {
    const r = readDeaths('2.5', 500);

    expect(r.ok).toBe(false);
    expect(r.reason).toContain('whole');
  });

  it('refuses text', () => {
    expect(readDeaths('lots', 500).ok).toBe(false);
  });

  it('accepts any count when the pond total is unknown', () => {
    // estimated_now can be null. Without a ceiling the client has
    // nothing to check against, so it defers to the server rather
    // than inventing a limit.
    const r = readDeaths('40', null);

    expect(r.ok).toBe(true);
    expect(r.remaining).toBeNull();
  });

  it('ignores surrounding spaces', () => {
    expect(readDeaths('  7  ', 500).count).toBe(7);
  });
});
