import { describe, it, expect } from 'vitest';
import { sanitiseTerms, matchOverlay, overlayName } from './overlay';
import { parseQuickRecord } from './parse';
import { buildQuickRecordPayloads } from './to-payloads';

const TODAY = '2026-11-29';
const OPTS = { recordDate: TODAY, moment: 'entire_day' as const };

describe('what the server may teach the app', () => {
  it('takes a well formed term', () => {
    expect(sanitiseTerms([
      { token: 'bunguru', kind: 'vaccination', value: 'Gumboro (IBD)' },
    ])).toEqual([{ token: 'bunguru', kind: 'vaccination', value: 'Gumboro (IBD)' }]);
  });

  it('normalises the token the way the parser will see it', () => {
    expect(sanitiseTerms([{ token: '  LAST   SODA ', kind: 'vaccination' }])[0]?.token)
      .toBe('last soda');
  });

  it('tries the longest token first, whatever order it arrived in', () => {
    const terms = sanitiseTerms([
      { token: 'soda', kind: 'water' },
      { token: 'last soda', kind: 'vaccination' },
    ]);
    expect(terms[0]?.token).toBe('last soda');
    expect(matchOverlay('i gave them last soda', terms)?.kind).toBe('vaccination');
  });
});

describe('what the server may not do', () => {
  // The token is compared as plain text and never compiled, but it is
  // refused at the boundary as well, so there is no single mistake
  // that could turn one into a pattern.
  it('refuses anything that is not a plain word', () => {
    const terms = sanitiseTerms([
      { token: '(a+)+$', kind: 'feed' },
      { token: 'drug.*', kind: 'treatment' },
      { token: 'feed‮evil', kind: 'feed' },
      { token: 'x\u0000y', kind: 'feed' },
      { token: "marek's", kind: 'vaccination' },
    ]);
    expect(terms).toEqual([]);
  });

  it('refuses a kind the parser does not have', () => {
    expect(sanitiseTerms([
      { token: 'zobo', kind: 'delete_everything' },
      { token: 'zobo', kind: '__proto__' },
      { token: 'zobo', kind: 42 },
    ])).toEqual([]);
  });

  it('refuses a token that is too short or too long', () => {
    expect(sanitiseTerms([
      { token: 'a', kind: 'feed' },
      { token: 'x'.repeat(41), kind: 'feed' },
    ])).toEqual([]);
  });

  it('drops a name that is not a plain display name', () => {
    const [t] = sanitiseTerms([
      { token: 'bunguru', kind: 'vaccination', value: '<script>alert(1)</script>' },
    ]);
    expect(t?.token).toBe('bunguru');
    expect(t?.value).toBeUndefined();
  });

  it('ignores a name on a kind that has no name', () => {
    expect(sanitiseTerms([{ token: 'zobo', kind: 'feed', value: 'Anything' }])[0])
      .toEqual({ token: 'zobo', kind: 'feed' });
  });

  it('caps how much one response can carry', () => {
    const many = Array.from({ length: 900 }, (_, i) => ({
      token: `word${i}`, kind: 'feed',
    }));
    expect(sanitiseTerms(many)).toHaveLength(500);
  });

  it('survives rubbish instead of a list', () => {
    for (const bad of [null, undefined, 'terms', 42, { token: 'x' }]) {
      expect(sanitiseTerms(bad)).toEqual([]);
    }
    expect(sanitiseTerms([null, 7, 'x', { kind: 'feed' }])).toEqual([]);
  });

  it('keeps the first of a repeated token', () => {
    const terms = sanitiseTerms([
      { token: 'zobo', kind: 'feed' },
      { token: 'zobo', kind: 'water' },
    ]);
    expect(terms).toHaveLength(1);
    expect(terms[0]?.kind).toBe('feed');
  });

  it('matches whole words only', () => {
    const terms = sanitiseTerms([{ token: 'zobo', kind: 'feed' }]);
    expect(matchOverlay('gave them zobo', terms)).not.toBeNull();
    expect(matchOverlay('gave them zoboland', terms)).toBeNull();
    expect(matchOverlay('rezobo', terms)).toBeNull();
  });
});

describe('a word taught today, understood today', () => {
  const terms = sanitiseTerms([
    { token: 'bunguru', kind: 'vaccination', value: 'Gumboro (IBD)' },
    { token: 'kpomo', kind: 'feed' },
  ]);

  it('classifies a sentence the shipped tables do not know', () => {
    const f = parseQuickRecord('i gave them 2 bags of kpomo', { extraTerms: terms })
      .fields[0];
    expect(f?.kind).toBe('feed');
    expect(f?.value).toBe(2);
  });

  it('names the vaccine and saves it', () => {
    const p = buildQuickRecordPayloads(
      parseQuickRecord('i gave them bunguru', { extraTerms: terms }).fields,
      OPTS,
    )[0];
    expect(p?.event_type).toBe('vaccination');
    expect(p?.payload).toMatchObject({ vaccine_name: 'Gumboro (IBD)' });
  });

  // Authored by us, so it carries the weight of the shipped list. A
  // word a FARMER taught their own app is the one that gets flagged.
  it('is not flagged for confirmation', () => {
    const f = parseQuickRecord('i gave them bunguru', { extraTerms: terms }).fields[0];
    expect(f?.confidence).toBe('high');
    expect(f?.caution).toBeUndefined();
  });

  it('cannot shadow a word the app already knows', () => {
    const hostile = sanitiseTerms([{ token: 'died', kind: 'feed' }]);
    const f = parseQuickRecord('15 birds died', { extraTerms: hostile }).fields[0];
    expect(f?.kind).toBe('dead');
    expect(f?.value).toBe(15);
  });

  it('changes nothing when there is no overlay', () => {
    const withOut = parseQuickRecord('15 birds died and i gave them 2 bags of feed');
    const withEmpty = parseQuickRecord(
      '15 birds died and i gave them 2 bags of feed', { extraTerms: [] });
    expect(JSON.stringify(withEmpty)).toBe(JSON.stringify(withOut));
  });

  it('reads a name for the kind that asked for it, and no other', () => {
    expect(overlayName('i gave them bunguru', terms, 'vaccination'))
      .toBe('Gumboro (IBD)');
    expect(overlayName('i gave them bunguru', terms, 'treatment')).toBeUndefined();
  });
});

describe('a taught word still reaches the scheduled dose', () => {
  // The point of carrying a canonical name rather than only a kind:
  // "bunguru" resembles no protocol name, but "Gumboro (IBD)" does,
  // so the second pass lands the record on the dose the dashboard is
  // counting instead of on a generic label.
  const schedule = [{
    id: '55555555-5555-4555-8555-555555555555',
    kind: 'vaccine',
    name: 'Gumboro / Infectious Bursal Disease (intermediate)',
    diseaseTarget: 'gumboro',
    vaccineStrain: 'IBD intermediate (D78 / Bursine-2)',
    altNames: ['Gumboro', 'IBD', 'Bursine'],
    method: 'drinking_water',
    dosage: '1 dose per bird in withdrawn water (no chlorine)',
    ageDays: 7,
    scheduledDate: TODAY,
    windowDays: 1,
    critical: true,
    completedAt: null,
    skipped: false,
  }];

  it('upgrades the taught name to this flock\'s own row', () => {
    const terms = sanitiseTerms([
      { token: 'bunguru', kind: 'vaccination', value: 'Gumboro (IBD)' },
    ]);
    const p = buildQuickRecordPayloads(
      parseQuickRecord('i gave them bunguru', {
        extraTerms: terms, schedule, today: TODAY,
      }).fields,
      OPTS,
    )[0];
    expect(p?.payload).toMatchObject({
      vaccine_name: 'Gumboro / Infectious Bursal Disease (intermediate)',
      protocol_item_id: '55555555-5555-4555-8555-555555555555',
    });
  });
});
