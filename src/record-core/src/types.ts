/**
 * The API shapes this package reads and writes.
 *
 * Declared here rather than imported from an app, so the package has
 * no dependency on either client. They are structural types with no
 * runtime cost: anything with the same fields satisfies them, so an
 * app with a richer DTO of its own can pass it straight in.
 *
 * These mirror the API. If the API changes, change them here and both
 * apps see it at compile time.
 */

export type DailyRecordEventType =
  | 'feed' | 'water' | 'vaccination' | 'treatment' | 'weight' | 'eggs'
  | 'mortality' | 'bird_count' | 'sale' | 'produce_sale' | 'note'
  // Greenhouse and irrigation only. The server refuses one on a
  // poultry or aquaculture farm, so enabledKinds gates it too.
  | 'harvest';

export type ExpenseCategory =
  | 'birds' | 'feed' | 'vaccine' | 'treatment' | 'fuel' | 'utilities'
  | 'repairs' | 'wages' | 'equipment' | 'transport' | 'other';

/** Body for POST /flocks/{id}/daily-records. */
export type CreateDailyRecordPayload = {
  event_type: DailyRecordEventType;
  /** Override the implicit today; format YYYY-MM-DD. */
  record_date?: string;
  /** Override now; ISO timestamp. */
  occurred_at?: string;
  /** Defaults to flock.pen_id server side. */
  pen_id?: string;
  /** feed / water / weight: numeric quantity. */
  quantity?: number;
  /** kg, liters, g, ml, bags. */
  unit?: string;
  amount?: number;
  currency?: string;
  /** mortality / sale: count of birds removed. */
  birds_delta?: number;
  note?: string;
  /** Event-specific structured data. */
  payload?: Record<string, unknown>;
};

/** One row of a flock's materialized vaccination and treatment protocol. */
export type FlockScheduleItemDto = {
  id: string;
  /** 'vaccine' | 'treatment' | 'medication', the backend's own word. */
  kind: string;
  name: string;
  diseaseTarget: string | null;
  vaccineStrain: string | null;
  /** What farmers call it: "Oxytet", "Vitalyte", "Amprolium". */
  altNames: string[];
  method: string | null;
  dosage: string | null;
  ageDays: number;
  scheduledDate: string;
  windowDays: number;
  critical: boolean;
  completedAt: string | null;
  skipped: boolean;
};

/** Which record types a farm has switched on. */
export type DailyRecordPrefs = {
  feed?: { include: boolean; twice_a_day?: boolean };
  water?: { include: boolean; twice_a_day?: boolean };
  vaccination?: { include: boolean; capture_dosage?: boolean };
  treatment?: { include: boolean };
  bird_weight?: { include: boolean; auto_average?: boolean };
  bird_count?: { dead?: boolean; culled?: boolean; sold?: boolean; lost?: boolean };
  eggs?: { include: boolean; twice_a_day?: boolean; track_damaged?: boolean };
  egg_metrics?: { track_size?: boolean; track_weight?: boolean };
};

/** The cycle's money so far, for the impact line under the chips. */
export interface FlockFinanceDto {
  flock: {
    id: string;
    name: string | null;
    startDate: string | null;
    placedBirds: number;
    currentBirds: number;
    productionType: string;
  };
  primaryCurrency: string;
  placement: { cost: number; currency: string; note: string };
  expenses: {
    primaryCurrency: string;
    totalPrimary: number;
    byCategory: Array<{ category: ExpenseCategory; amount: number; count: number }>;
    secondaryCurrencies: Array<{ currency: string; amount: number }>;
    entryCount: number;
  };
}
