/**
 * The public surface of the record core.
 *
 * Import from the package root, not from individual files, so the
 * internals can be reorganised without breaking either app.
 */

// Parsing: one sentence in, confirmable fields out.
export {
  parseQuickRecord,
  MAX_INPUT,
  type ParsedField,
  type ParseContext,
  type ParseResult,
  type RejectedField,
} from './parse';

// Words the server taught the app since it was built.
export {
  sanitiseTerms,
  matchOverlay,
  overlayName,
  type VocabTerm,
} from './overlay';

// The farm's own protocol: what was said, matched to a scheduled dose.
export {
  matchProtocol,
  scheduleChoices,
  reasonForTarget,
  type ProtocolMatch,
} from './protocol';

// Fields to request bodies. Nothing else may build a payload.
export {
  buildQuickRecordPayloads,
  buildExpensePayloads,
  buildProduceSalePayloads,
  goodsDescription,
  brandVendor,
  MAX_NOTE,
  type ExpensePayload,
} from './to-payloads';

// Filling in what the sentence left out, from the last record.
export {
  applyCarryForward,
  lastFeedFromGuidance,
  type LastFeedEntry,
} from './carry-forward';

// What a spend means against the cycle so far.
export { moneyImpact } from './money-impact';

// Dropping record types this farm has switched off.
export { enabledKinds, notTrackedReason } from './enabled-kinds';

// The option lists a picker shows. Both apps must use these.
export {
  VACCINE_OPTIONS,
  TREATMENT_OPTIONS,
  TREATMENT_REASONS,
  VACCINE_LABELS,
  TREATMENT_LABELS,
} from './health-vocabulary';

// The vocabulary itself, for screens that need the labels.
//
// NUMBER_WORDS is exported for the learned-words feature each app
// keeps locally: a token that is a number word must never be promoted
// to an alias, or "two" becomes a permanent synonym for whatever the
// farmer happened to say first.
export {
  KEYWORDS,
  NUMBER_WORDS,
  FEED_BRANDS,
  FEED_TYPES,
  VACCINES,
  TREATMENT_TYPES,
  EXPENSE_CATEGORIES,
  BAG_WEIGHT_NOTE,
  type FieldKind,
} from './vocabulary';

export type {
  CreateDailyRecordPayload,
  DailyRecordEventType,
  DailyRecordPrefs,
  ExpenseCategory,
  FlockFinanceDto,
  FlockScheduleItemDto,
} from './types';
