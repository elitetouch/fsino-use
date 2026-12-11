import { describe, expect, it } from 'vitest';
import { BAG_KG, readFeed, rationVerdict } from '../feed-entry';

describe('readFeed', () => {
  it('reads kilograms straight through', () => {
    const r = readFeed('10', 'kg');
    expect(r.ok).toBe(true);
    expect(r.ok && r.quantity).toBe(10);
    expect(r.ok && r.kg).toBe(10);
  });

  it('converts bags at the same weight the server uses', () => {
    // If these two ever disagree the farmer enters 2 bags, the form
    // shows one number and the dashboard shows another.
    const r = readFeed('2', 'bags');
    expect(r.ok && r.kg).toBe(2 * BAG_KG);
    // What gets SENT stays in the unit they chose: the server does
    // its own conversion and we must not send it pre-converted or
    // the bag count is lost from the record.
    expect(r.ok && r.quantity).toBe(2);
    expect(r.ok && r.unit).toBe('bags');
  });

  it('says nothing about an empty field', () => {
    // Not yet typed is not a mistake. Complaining before the farmer
    // has done anything is how a form teaches people to ignore it.
    const r = readFeed('', 'kg');
    expect(r.ok).toBe(false);
    expect(r.reason).toBeNull();
  });

  it('rejects zero and negatives', () => {
    expect(readFeed('0', 'kg').ok).toBe(false);
    expect(readFeed('-5', 'kg').ok).toBe(false);
    expect(readFeed('0', 'kg').reason).toContain('how much feed');
  });

  it('rejects text', () => {
    const r = readFeed('two bags', 'kg');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('does not read as a number');
  });

  it('catches a figure that is nonsense at any farm size', () => {
    // 400 bags is ten tonnes in one entry. A wrong feed figure does
    // not just show a wrong total, it drags the conversion ratio
    // with it and makes the farm look like it is wasting feed it
    // never bought.
    const r = readFeed('400', 'bags');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('10,000 kg');
  });

  it('does not block a genuinely large farm', () => {
    // A farm holding 25 tonnes of fish feeds around 500 kg a day.
    // The first version of this capped at 1000 kg and would have
    // stopped them recording a real day's feed. Whether an amount
    // suits THIS pond is the ration band's question, not a constant's.
    expect(readFeed('500', 'kg').ok).toBe(true);
    expect(readFeed('80', 'bags').ok).toBe(true);
  });
});

describe('rationVerdict', () => {
  const ration = { low_kg: 8, high_kg: 12 };

  it('is silent when there is no ration to compare against', () => {
    // No species set. Saying nothing is correct: we have no basis.
    expect(rationVerdict(10, null)).toBeNull();
  });

  it('is silent before anything has been fed', () => {
    expect(rationVerdict(0, ration)).toBeNull();
  });

  it('recognises a day inside the band', () => {
    expect(rationVerdict(10, ration)?.tone).toBe('within');
  });

  it('flags under-feeding without blocking it', () => {
    const v = rationVerdict(4, ration);
    expect(v?.tone).toBe('under');
    expect(v?.text).toContain('8');
  });

  it('explains why over-feeding matters, not just that it happened', () => {
    // The reason a farmer should care is the oxygen, not the money.
    const v = rationVerdict(20, ration);
    expect(v?.tone).toBe('over');
    expect(v?.text).toContain('oxygen');
  });

  it('treats the band edges as inside it', () => {
    expect(rationVerdict(8, ration)?.tone).toBe('within');
    expect(rationVerdict(12, ration)?.tone).toBe('within');
  });
});
