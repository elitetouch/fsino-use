import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The guard that stops poultry words leaking into other verticals.
 *
 * WHY THIS FILE EXISTS. A scan of user-visible copy found 198
 * hard-coded poultry strings across 55 files. The vertical config had
 * the right words the whole time: stock, stockPlural, cycle, unit.
 * The call sites simply never asked it, because the app was written
 * poultry-first and verticals were fitted afterwards, so poultry is
 * the fall-through everywhere nobody explicitly converted.
 *
 * Fixing 198 strings is a day's work. Keeping them fixed is not, and
 * that is the actual problem: the 199th gets written next sprint by
 * someone who has never read lib/vertical.ts, it reads fine on the
 * poultry farm they are testing against, and it ships.
 *
 * So this test is the thing that scales, not the fixes. Hard-code a
 * poultry noun in user-visible copy and the build fails with the file,
 * the line and the string.
 *
 * HOW TO SATISFY IT. Take the word from useVertical() —
 * stock / stockPlural for what is in the unit, unit / unitPlural for
 * what holds it, cycle / cyclePlural for a batch. If the copy is
 * genuinely poultry husbandry (egg collection, brooding temperatures,
 * broiler water intake) do NOT reword it for other verticals: gate it
 * behind the vertical so it does not render at all. Rewording a
 * stocking figure invents husbandry advice, which is worse than the
 * bug this file is about.
 *
 * HOW TO EXEMPT ONE LINE. Copy that only ever renders for poultry —
 * because the block around it is gated on the vertical — is correct
 * and should say "layer flock". Mark it:
 *
 *     // poultry-copy: section is gated on usesTokens above
 *     <Section title="Egg collection" hint="Layer flocks only." />
 *
 * The marker applies to that line and the next, and it must carry a
 * reason. It is a claim that the copy is gated, and review should
 * check the gate is really there.
 *
 * HOW TO EXEMPT A FILE. Add it to POULTRY_ONLY below with a reason.
 * That list is deliberately short and every entry has to argue for
 * itself in review.
 */

const POULTRY = /\b(bird|birds|flock|flocks|chicken|chickens|broiler|broilers|cockerel|cockerels|hatchery|hatcheries|coop|coops|poultry|brooding|day-old)\b/i;

/**
 * Files allowed to say "bird".
 *
 * Each entry is either poultry's own screen, which should say poultry
 * words, or a place where the word is a wire-format identifier rather
 * than copy a user reads.
 */
const POULTRY_ONLY: ReadonlyArray<{ path: string; why: string }> = [
  { path: 'src/lib/vertical.ts', why: "defines every vertical's words, poultry's included" },
  { path: 'src/lib/nav.ts', why: 'defines each vertical\'s own menu, poultry\'s included' },
  { path: 'src/lib/api.ts', why: 'DTO field names are the wire format, not copy' },
  { path: 'src/lib/permissions.ts', why: 'permission keys are identifiers, not copy' },
  { path: 'src/lib/diagnosis-copy.ts', why: 'the disease checker is poultry-only and gated in nav' },
  { path: 'src/components/app/stock-icon.tsx', why: 'maps the bird glyph for poultry' },
];

/** Marketing and legal describe the company, which started in poultry. */
const EXCLUDED_DIRS = [
  'src/components/marketing',
  'src/app/(marketing)',
  'src/app/legal',
  'src/record-core',
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === '__tests__') continue;
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(tsx|ts)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Blank out comments.
 *
 * A comment explaining why poultry is special is exactly the kind of
 * note this codebase should keep, so it must not trip the guard. An
 * earlier version of this logic masked block comments before checking
 * for the leading asterisk and produced 591 false positives, so the
 * state is tracked a line at a time.
 */
function stripComments(src: string): string {
  const out: string[] = [];
  let inBlock = false;

  for (const line of src.split('\n')) {
    const trimmed = line.trim();
    if (inBlock) {
      if (line.includes('*/')) inBlock = false;
      out.push('');
      continue;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
      out.push('');
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!line.includes('*/')) inBlock = true;
      out.push('');
      continue;
    }
    out.push(line);
  }

  return out.join('\n');
}

/** Positions whose contents a user actually reads. */
const COPY_PATTERNS: RegExp[] = [
  /(?:label|placeholder|title|description|heading|subtitle|message|hint|desc|emptyText|aria-label|alt|tooltip|confirmText|sectionLabel|eventLabel|cta)\s*=\s*["']([^"']{4,})["']/g,
  /(?:toast\.\w+|alert|setError|throw new Error)\s*\(\s*["']([^"']{4,})["']/g,
  />\s*([A-Z][^<>{}\n]{6,}?)\s*</g,
];

/**
 * Lines covered by a `poultry-copy:` marker.
 *
 * Read before comments are stripped, since the marker is a comment.
 * Covers the marker's own line and the one after it, so it can sit
 * above the JSX it describes.
 */
function suppressedLines(raw: string): Set<number> {
  const out = new Set<number>();

  raw.split('\n').forEach((line, i) => {
    // A bare marker with no reason does not count: the reason is the
    // point, because it is what review checks.
    if (/poultry-copy:\s*\S/.test(line)) {
      out.add(i + 1);
      out.add(i + 2);
    }
  });

  return out;
}

function findings(file: string): Array<{ line: number; text: string }> {
  const raw = readFileSync(file, 'utf8');
  const skip = suppressedLines(raw);
  const src = stripComments(raw);
  const hits: Array<{ line: number; text: string }> = [];

  src.split('\n').forEach((line, i) => {
    if (skip.has(i + 1)) return;
    for (const rx of COPY_PATTERNS) {
      rx.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(line)) !== null) {
        const text = m[1].trim();
        if (POULTRY.test(text)) hits.push({ line: i + 1, text: text.slice(0, 80) });
      }
    }
  });

  return hits;
}

describe('user-visible copy does not hard-code poultry vocabulary', () => {
  const exempt = new Set(POULTRY_ONLY.map((e) => e.path));

  const files = walk('src')
    .map((f) => relative(process.cwd(), f).replace(/\\/g, '/'))
    .filter((f) => !exempt.has(f))
    .filter((f) => !EXCLUDED_DIRS.some((d) => f.startsWith(d)));

  it('scans a meaningful number of files', () => {
    // Guards the guard. A refactor that moves src/ or breaks the walk
    // would otherwise turn this whole suite into a silent no-op that
    // passes forever.
    expect(files.length).toBeGreaterThan(100);
  });

  it.each(files)('%s', (file) => {
    const hits = findings(file);
    const report = hits.map((h) => `  line ${h.line}: "${h.text}"`).join('\n');

    expect(
      hits,
      hits.length === 0
        ? ''
        : `${file} hard-codes poultry words in copy a user reads:\n${report}\n\n` +
            `Take the word from useVertical() (stock / stockPlural / unit / cycle).\n` +
            `If it is genuinely poultry husbandry, gate it behind the vertical\n` +
            `rather than rewording it — a reworded stocking figure is invented advice.`,
    ).toEqual([]);
  });

  it('keeps the exemption list honest', () => {
    // An exemption for a file that no longer exists is a stale excuse,
    // and the next person reads it as precedent.
    for (const { path } of POULTRY_ONLY) {
      expect(() => statSync(path), `exempted file ${path} no longer exists`).not.toThrow();
    }
  });
});
