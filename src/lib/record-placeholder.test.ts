import { describe, expect, it } from 'vitest';

import { enabledKinds, parseQuickRecord } from '@/record-core';
import { VERTICALS, type Vertical } from './vertical';

/**
 * Every vertical's example sentence is one the reader actually
 * understands.
 *
 * AN EXAMPLE THE APP CANNOT READ IS WORSE THAN NO EXAMPLE. It
 * is printed in the box as the shape to copy, so a farmer who
 * copies it and gets "nothing in that one it could file" learns
 * that the feature does not work, and they are right to.
 *
 * This also catches the quieter version: a sentence the parser
 * reads into a kind the VERTICAL does not allow. That one is
 * worse, because the record is accepted locally and refused by
 * the server, and a 422 is permanent to the outbox: it sits in
 * the sync screen under a "Try again" button that refuses it
 * every time, and the farmer cannot clear it.
 */

const ALL = Object.keys(VERTICALS) as Vertical[];

/** The app's own vertical keys, as record-core spells them. */
const APP_VERTICAL: Record<Vertical, string> = {
  poultry: 'poultry',
  aquaculture: 'aquaculture',
  greenhouse: 'greenhouse',
  irrigation: 'irrigation',
  cold_chain: 'cold_chain',
};

describe('the example in the record box', () => {
  for (const v of ALL) {
    const sentence = VERTICALS[v].recordPlaceholder;

    it(`${v}: "${sentence}" is read`, () => {
      const fields = parseQuickRecord(sentence, {}).fields ?? [];

      expect(fields.length, 'the reader filed nothing from it').toBeGreaterThan(0);
    });

    it(`${v}: every kind it produces is one this vertical may record`, () => {
      const fields = parseQuickRecord(sentence, {}).fields ?? [];
      const allowed = enabledKinds(null, APP_VERTICAL[v]);

      for (const f of fields) {
        expect(
          allowed.has(f.kind),
          `"${sentence}" reads as ${f.kind}, which ${v} cannot record. ` +
            'The server refuses it and the rejection is permanent to the outbox.',
        ).toBe(true);
      }
    });
  }
});
