import { describe, it, expect } from 'vitest';
import { pickVoice, hasNigerianVoice, type Voice } from '@/lib/speech/voices';
import { detectTongue, readBack, readDose, readSaved } from '@/lib/speech/phrases';
import { parseQuickRecord } from '@/lib/quick-record/parse';

const v = (name: string, lang: string, localService = true): Voice =>
  ({ name, lang, localService });

describe('the voice can never cost a farmer anything', () => {
  // The rule the whole feature rests on. A remote voice is the same
  // API as a local one at the call site, silently streaming over a
  // connection the farmer pays for.
  it('never picks a voice that runs on a server', () => {
    const remoteOnly = [
      v('Google UK English Female', 'en-GB', false),
      v('Google US English', 'en-US', false),
    ];
    expect(pickVoice(remoteOnly)).toBeNull();
  });

  it('stays silent rather than going online', () => {
    expect(pickVoice([])).toBeNull();
    expect(pickVoice([v('Remote', 'en-NG', false)])).toBeNull();
  });

  it('takes the local voice even when a better remote one exists', () => {
    const mixed = [
      v('Google Nigeria', 'en-NG', false),
      v('Daniel', 'en-GB', true),
    ];
    expect(pickVoice(mixed)?.name).toBe('Daniel');
  });
});

describe('which English a Nigerian farmer hears', () => {
  it('prefers Nigerian, then the other African Englishes', () => {
    const all = [
      v('Samantha', 'en-US'), v('Daniel', 'en-GB'),
      v('Tessa', 'en-ZA'), v('Nigeria', 'en-NG'),
    ];
    expect(pickVoice(all)?.lang).toBe('en-NG');
    expect(pickVoice(all.filter((x) => x.lang !== 'en-NG'))?.lang).toBe('en-ZA');
    expect(pickVoice([v('Samantha', 'en-US'), v('Daniel', 'en-GB')])?.lang)
      .toBe('en-GB');
  });

  it('accepts an engine that reports the lang with an underscore', () => {
    expect(pickVoice([v('x', 'en_NG')])?.lang).toBe('en_NG');
  });

  it('falls back to any on-device English rather than silence', () => {
    expect(pickVoice([v('Generic', 'en')])?.name).toBe('Generic');
  });

  it('ignores voices that are not English at all', () => {
    expect(pickVoice([v('Amelie', 'fr-FR'), v('Yuna', 'ko-KR')])).toBeNull();
  });

  it('knows when the phone could sound Nigerian and does not', () => {
    expect(hasNigerianVoice([v('Daniel', 'en-GB')])).toBe(false);
    expect(hasNigerianVoice([v('Nigeria', 'en-NG')])).toBe(true);
    // An en-NG that only exists on a server is not installed.
    expect(hasNigerianVoice([v('Nigeria', 'en-NG', false)])).toBe(false);
  });
});

describe('which language it answers in', () => {
  // Grammar words, not vocabulary: two of them, so one stray word
  // cannot switch languages on someone writing English.
  it('answers pidgin in pidgin', () => {
    expect(detectTongue('30 birds don die and I give dem 2 bags of chop'))
      .toBe('pidgin');
    expect(detectTongue('e get 15 birds wey die')).toBe('pidgin');
  });

  it('answers English in English', () => {
    expect(detectTongue('30 birds died and I gave them 2 bags of feed'))
      .toBe('english');
    expect(detectTongue('')).toBe('english');
    expect(detectTongue(undefined)).toBe('english');
  });

  it('does not switch on one stray word', () => {
    // "Chop" alone is not enough to decide the whole sentence.
    expect(detectTongue('the birds chop 2 bags of feed')).toBe('english');
  });
});

describe('what it actually says', () => {
  const fields = (text: string) =>
    parseQuickRecord(text, { currentBirds: 480, today: '2026-11-29' }).fields;

  it('reads the record back, ending in the question', () => {
    const said = readBack(fields('30 birds died and I gave them 2 bags of feed'), 'english');
    expect(said).toBe('30 birds died. 2 bags of feed. Save?');
  });

  it('reads it back in pidgin when that is what was said', () => {
    const said = readBack(fields('30 birds don die and I give dem 2 bags of chop'), 'pidgin');
    expect(said).toBe('30 birds don die. 2 bags of chop. Make I save am?');
  });

  // The number is the whole point of reading it back.
  it('says a big number the way an engine reads it', () => {
    expect(readBack(fields('I bought feed for 45000'), 'english'))
      .toContain('45,000 naira');
  });

  it('says nothing at all when there is nothing to confirm', () => {
    expect(readBack([], 'english')).toBe('');
    expect(readBack(fields('hello'), 'english')).toBe('');
  });

  it('names the vaccine it is about to save', () => {
    expect(readBack(fields('gave them lasota'), 'english')).toBe('Lasota. Save?');
  });

  it('admits when a health record has no name yet', () => {
    expect(readBack(fields('I treated them'), 'english'))
      .toBe('a treatment, not yet named. Save?');
  });

  it('reads the dose verbatim, since it is a label and not a summary', () => {
    expect(readDose('Anticoccidial (Amprolium)', 'Amprolium 20% per label, 3-5 days', 'english'))
      .toBe('For Anticoccidial (Amprolium): Amprolium 20% per label, 3-5 days');
  });

  it('confirms the save in the same language', () => {
    expect(readSaved(1, 'english')).toBe('Saved.');
    expect(readSaved(3, 'english')).toBe('Saved 3 entries.');
    expect(readSaved(1, 'pidgin')).toBe('I don save am.');
  });
});
