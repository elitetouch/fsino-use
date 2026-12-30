import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * No em dashes in copy a farmer reads.
 *
 * An em dash joining two clauses is the single clearest tell that a
 * sentence was written by a machine, and this app is sold on being
 * trustworthy about a farmer's own figures. Split the sentence, or
 * use a comma or a colon.
 *
 * WHY A GUARD AND NOT A GREP. Thirty-one of these were in the app
 * for months while a `grep '—'` over the repo came back clean,
 * because they were written as the HTML entity `&mdash;`. A rule
 * nobody can check is a rule that quietly stops applying.
 *
 * WHAT IS DELIBERATELY ALLOWED: a bare `'—'` standing in for a
 * figure that does not exist yet, as in `{value ?? '—'}`. That is a
 * typographic convention in a data cell, not a sentence, and there
 * are about ninety of them. Filling a table with "Not set" would
 * read worse. The shape this forbids is the PROSE one: a dash with
 * a space on each side, joining words.
 */

const EXCLUDED_DIRS = new Set(['node_modules', '.next', '__tests__', 'coverage']);

/** The entity form, which is how all thirty-one hid from grep. */
const ENTITY = /&mdash;/;

/** The prose form: " — " between words. A placeholder has no spaces. */
const PROSE_DASH = /\S\s—\s\S/;

function isComment(line: string): boolean {
  const t = line.trim();
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*') || t.startsWith('{/*');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (EXCLUDED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * Lines inside a block comment, which carry no copy. Tracked across
 * the file rather than per line, because a multi-line `/* ... *\/`
 * block's middle lines start with a word, not a star, in several
 * files here.
 */
function copyLines(source: string): Array<{ n: number; text: string }> {
  const out: Array<{ n: number; text: string }> = [];
  let inBlock = false;

  source.split('\n').forEach((line, i) => {
    const t = line.trim();
    const opens = t.includes('/*') || t.includes('{/*');
    const closes = t.includes('*/');

    if (inBlock) {
      if (closes) inBlock = false;
      return;
    }
    if (opens && !closes) {
      inBlock = true;
      return;
    }
    if (isComment(line)) return;

    /*
     * Strip what is not copy from a line that also holds code: a
     * trailing `// ...`, an inline `/* ... *\/`, and anything inside
     * a console call. A dash in a developer's note to another
     * developer is nobody's user-visible copy.
     */
    const code = line
      .replace(/\/\*[^*]*\*\//g, '')
      .replace(/\/\/.*$/, '');

    if (/\bconsole\.\w+\(/.test(code)) return;

    out.push({ n: i + 1, text: code });
  });

  return out;
}

describe('no em dashes in copy', () => {
  const files = walk('src');

  it('is actually reading the source', () => {
    expect(files.length).toBeGreaterThan(80);
  });

  it('uses no &mdash; entity anywhere', () => {
    const offenders: string[] = [];

    for (const file of files) {
      copyLines(readFileSync(file, 'utf8')).forEach(({ n, text }) => {
        if (ENTITY.test(text)) offenders.push(`${file}:${n}: ${text.trim()}`);
      });
    }

    expect(
      offenders,
      'An em dash written as &mdash;. It reads as machine-written, and a '
        + 'grep for the character will not find it. Split the sentence, or '
        + 'use a comma or a colon:\n'
        + offenders.join('\n'),
    ).toEqual([]);
  });

  it('joins no two clauses with a literal em dash', () => {
    const offenders: string[] = [];

    for (const file of files) {
      copyLines(readFileSync(file, 'utf8')).forEach(({ n, text }) => {
        if (PROSE_DASH.test(text)) offenders.push(`${file}:${n}: ${text.trim()}`);
      });
    }

    expect(
      offenders,
      'An em dash joining two clauses. A bare \'—\' standing in for a '
        + 'missing figure is fine; this is the prose shape:\n'
        + offenders.join('\n'),
    ).toEqual([]);
  });
});
