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

/**
 * `pen` was missing from this list until a live walkthrough of the
 * aquaculture app showed "All pens" in a filter and "paired to this
 * pen" in an empty state. It is one of the three core nouns the
 * vertical config exists to supply — stock, cycle, UNIT — and the
 * guard was checking two of them.
 */
const POULTRY = /\b(bird|birds|flock|flocks|pen|pens|chicken|chickens|broiler|broilers|cockerel|cockerels|hatchery|hatcheries|coop|coops|poultry|brooding|day-old)\b/i;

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
  // A token IS one bird placed: the balance is a bird count, the tiers
  // are broiler and layer, the freemium grant is one flock. There is
  // nothing on these two to reword for a pond, so they are gated
  // instead — usesTokens in useVerticalRouteGuard, proved by
  // vertical-routes.test.ts rather than asserted here.
  { path: 'src/app/(app)/wallet/page.tsx', why: 'token wallet; gated on usesTokens' },
  {
    path: 'src/components/billing/buy-tokens-dialog.tsx',
    why: 'buys tokens; opens only from screens gated on usesTokens',
  },
  // /shop sells feeders, drinkers and brooders. It sits behind the
  // same usesTokens gate as /wallet, and its stock really is poultry
  // equipment, so the words are right for everyone who can reach it.
  { path: 'src/app/(app)/shop/page.tsx', why: 'poultry equipment; gated on usesTokens' },
  // The egg steps exist only when the eggs event kind is on, and the
  // farm settings toggle that turns it on is gated on hasEggs. Nothing
  // in them is about stock generally: it is lay rate, grading and
  // shell weight.
  {
    path: 'src/components/record/steps/egg-collection-step.tsx',
    why: 'eggs only; the enabling toggle is gated on hasEggs',
  },
  {
    path: 'src/components/record/steps/egg-size-weight-step.tsx',
    why: 'eggs only; the enabling toggle is gated on hasEggs',
  },
];

/**
 * Directories whose copy is correctly poultry's.
 *
 * Marketing and legal describe the company, which started in poultry.
 *
 * The disease checker is a model trained on photographs of CHICKENS.
 * Every screen in it talks about birds because every screen in it is
 * about birds, and the vertical config says so: hasDiseaseCheck is
 * poultry alone, useVerticalRouteGuard redirects anything else away
 * from /diagnose, and vertical-routes.test.ts holds both of those in
 * place. Rewording this directory would make the app's only
 * poultry-specific feature read as if it worked on fish.
 */
const EXCLUDED_DIRS = [
  'src/components/marketing',
  'src/app/(marketing)',
  'src/app/legal',
  'src/record-core',
  'src/components/diagnose',
  'src/app/(app)/diagnose',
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
    // `{/* ... */}` as well as `/* ... */`. The JSX form was missed,
    // and once the prose pass below started reading bare lines, every
    // multi-line {/* comment */} in the app reported itself as a leak
    // — including the comments explaining the leaks.
    if (trimmed.startsWith('/*') || trimmed.startsWith('{/*')) {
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
 * A line of JSX prose with no tag on it.
 *
 * THE BLIND SPOT THIS CLOSES, and why it is worth a second pass. The
 * patterns above are line-scoped, and the third one needs the opening
 * `>` on the same line as the text. Most real copy in this codebase is
 * a paragraph wrapped by the formatter:
 *
 *     <p className="...">
 *       Each day is rated against the target for the flock's age.
 *     </p>
 *
 * The `>` is on line 1 and the word "flock" is on line 2, so the guard
 * never saw it. That is not a corner case, it is most of the prose in
 * the app: the drawers, the explainers, the empty states. Reporting
 * "0 leaks" while skipping them would have been the same false comfort
 * as the browser sweep that found two leaks across twenty-seven
 * routes.
 *
 * Matched conservatively. A JSX text line carries no tag, no brace and
 * no assignment, which rules out attributes, expressions and ordinary
 * TypeScript. That misses interpolated prose like
 * `{stock} count is low`, which the third pattern does not catch
 * either; it is a known gap rather than a hidden one, and interpolated
 * copy is already reading from the config by definition.
 */
const JSX_PROSE = /^[A-Za-z][^<>{}=]*$/;

/**
 * What disqualifies a bare line from being prose.
 *
 * Tightened after the first run of the pass above reported 41 files,
 * nearly all of them import lists, destructured parameters, object
 * literals and type annotations — lines that happen to carry no
 * angle bracket. A guard that cries wolf on `icon: typeof Bird;` is
 * a guard someone switches off, and then the real leaks ship.
 *
 * Prose in this app has no quote characters, no colon or semicolon,
 * and does not end mid-expression on a comma or an opening brace.
 * Code almost always has at least one of those.
 */
function looksLikeProse(line: string): boolean {
  // Was `< 12`, which skipped "Place flock" — a button label, eleven
  // characters, on the screen a farmer uses to start a cycle. Button
  // and menu labels are the shortest copy in the app and the most
  // read; a floor tuned for paragraphs is the wrong floor for them.
  if (line.length < 6) return false;
  if (!JSX_PROSE.test(line)) return false;

  // Quotes mean a string literal, so an identifier or a key, not JSX
  // text. JSX text with an apostrophe uses &rsquo; in this codebase.
  if (/['"`]/.test(line)) return false;

  // A colon is a type annotation or an object key; a semicolon ends a
  // statement. Neither appears in the app's prose.
  if (/[:;]/.test(line)) return false;

  // Trailing comma or opening brace: a list or a block, continued on
  // the next line.
  if (/[,{([]$/.test(line)) return false;

  // Real prose is several words. "stockPlural" is one.
  if (line.split(/\s+/).length < 2) return false;

  // Reserved words at the head of the line are statements.
  return !/^(?:import|export|const|let|var|return|function|type|interface|if|else|for|while|switch|case|default|break|continue|throw|new|await|async|class|extends|implements|from|as|describe|it|expect)\b/.test(
    line,
  );
}

/**
 * Lines covered by a `poultry-copy:` marker.
 *
 * Read before comments are stripped, since the marker is a comment.
 *
 * COVERS THE ELEMENT, NOT TWO LINES. The first version of this covered
 * the marker's line and the one after, which is enough for a one-line
 * attribute and useless for the thing it is most often needed on: a
 * wrapped paragraph inside a gated branch. Marking
 *
 *     {poultry ? (
 *       // poultry-copy: gated on vertical === 'poultry'
 *       <p>
 *         FCR is how many kilograms of feed your birds eat for every
 *         kilogram of meat (broilers) they produce.
 *       </p>
 *
 * suppressed the `<p>` and reported line 4, so the leak looked
 * unresolved while the gate was right there above it.
 *
 * So the marker runs to the end of the element it introduces: the
 * first line that closes a tag, self-closes, or ends the expression.
 * Capped at MAX_SUPPRESSION_SPAN lines, because a marker that can
 * swallow a whole file is not a suppression, it is an off switch.
 */
const MAX_SUPPRESSION_SPAN = 14;

/**
 * Anchored at the start of the trimmed line, deliberately.
 *
 * An unanchored `</` matched the `</strong>` inside a sentence, so the
 * span ended mid-paragraph and the rest of the paragraph reported
 * itself. Only a line that BEGINS by closing something closes the
 * element the marker introduced.
 */
const CLOSES_ELEMENT = /^(?:<\/[A-Za-z]|\/>|\)\}|\) : \(|\);?$)/;

function suppressedLines(raw: string): Set<number> {
  const out = new Set<number>();
  const lines = raw.split('\n');

  lines.forEach((line, i) => {
    // A bare marker with no reason does not count: the reason is the
    // point, because it is what review checks.
    if (!/poultry-copy:\s*\S/.test(line)) return;

    out.add(i + 1);

    for (let j = i + 1; j < lines.length && j <= i + MAX_SUPPRESSION_SPAN; j += 1) {
      out.add(j + 1);
      if (CLOSES_ELEMENT.test(lines[j].trim())) break;
    }
  });

  return out;
}

/**
 * Text between a `>` and the next `<`, anywhere in the file.
 *
 * This is the pass that actually models what a user reads, and it
 * replaced two line-scoped ones that each missed a different half.
 *
 * The earlier version had a comment claiming interpolated copy was
 * "already reading from the config by definition". That was an
 * assumption, and driving the real aquaculture app disproved it in
 * about a minute: the cycle results page read
 *
 *     500 birds · 2 days old
 *     Log a bird weight to compute FCR from your feed entries.
 *
 * from `{cycle.placedBirds} birds · {age} days old`. Interpolating a
 * NUMBER while hard-coding the NOUN beside it is not a corner case,
 * it is the single most common shape of copy in this codebase, and
 * a line-scoped scan cannot see it: the `>` is lines above and the
 * braces break every "plain text line" heuristic.
 *
 * So the scan runs over the whole file, not line by line, and the
 * braces are stripped from the captured text rather than used to
 * reject it. What is left is approximately what renders.
 */
const JSX_TEXT = />([^<>]*)</g;

/**
 * Is this `>` the end of a tag, or just TypeScript?
 *
 * The first run of the whole-file scan reported about as many false
 * positives as real leaks, and every one of them started at the `>`
 * of an arrow function:
 *
 *     onClick={() => router.push(`/cycles/${id}`)}
 *
 * matched from that `>` to the next `<` several lines down, swept up
 * whatever was in between, and reported it as copy because the word
 * "flocks" appeared in a variable name along the way.
 *
 * A guard that reports a variable name as a copy leak trains the
 * reader to skim the failures, and then the real one in the list
 * gets skimmed too. These three rules cost nothing and remove all of
 * it: an arrow's `>` has `=` in front of it, real JSX text has no
 * semicolons or assignments in it, and a text run that spans more
 * than a handful of lines is a file, not a sentence.
 */
function isRenderedText(src: string, matchIndex: number, raw: string, stripped: string): boolean {
  if (src[matchIndex - 1] === '=') return false;      // `=>`

  /**
   * Test the STRIPPED text for statement punctuation, never the raw
   * match.
   *
   * THE HOLE THIS CLOSES, which a farmer found before the guard did.
   * The cycle header renders:
   *
   *     <p ...>
   *       {(cycle.currentBirds ?? cycle.placedBirds).toLocaleString()} birds
   *       {cycle.ageDays != null && (
   *
   * so a catfish cycle read "1,500 birds · 10 days old". The scanner
   * saw it, matched it, and then threw it away, because this check
   * ran against the raw match and `!= null` contains an `=`.
   *
   * That is not a rare shape. A conditional beside rendered text is
   * one of the most common things in this codebase, so the guard was
   * blind to a large share of exactly the copy it exists to police,
   * and reported 691 green while "birds" sat on a pond's header.
   *
   * Stripping first means the check sees only what a human reads.
   */
  if (/[;=]/.test(stripped)) return false;
  if (raw.split('\n').length > 8) return false;       // not a sentence

  return true;
}

/** Remove `{...}` groups, so only the literal text remains. */
function stripExpressions(text: string): string {
  let out = '';
  let depth = 0;

  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }

  return out.replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function findings(file: string): Array<{ line: number; text: string }> {
  const raw = readFileSync(file, 'utf8');
  const skip = suppressedLines(raw);
  const src = stripComments(raw);
  const hits: Array<{ line: number; text: string }> = [];

  // Attribute and toast copy, which is line-shaped.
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

  // Rendered text, which is not.
  JSX_TEXT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = JSX_TEXT.exec(src)) !== null) {
    const text = stripExpressions(m[1]);

    if (!isRenderedText(src, m.index, m[1], text)) continue;

    // Needs real words, not a stray `a > b` in ordinary TypeScript.
    if (text.length < 3 || !/[A-Za-z]{3}/.test(text)) continue;
    if (!POULTRY.test(text)) continue;

    // Report at the line the poultry word is actually on, so the
    // failure message points at the text and not at the opening tag
    // several lines above it.
    const offset = m.index + 1 + m[1].search(POULTRY);
    const line = src.slice(0, Math.max(0, offset)).split('\n').length;
    if (skip.has(line)) continue;
    if (hits.some((h) => h.line === line)) continue;

    hits.push({ line, text: text.slice(0, 80) });
  }

  return hits.sort((a, b) => a.line - b.line);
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
