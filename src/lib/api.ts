'use client';

import axios, { AxiosError } from 'axios';
import { clearToken, readToken } from './auth';
import { readCurrentFarmId } from './farm-context';
import type { FarmRole } from './permissions';

/**
 * NEXT_PUBLIC_API_BASE_URL is the API **host root** (e.g.
 * `https://api.fsinnovation.net`). The code prepends `/api/v1` itself.
 *
 * Defensive: if the env var was set the old way (with `/api/v1` already
 * appended), we strip it before re-adding — so a misconfigured Vercel
 * env doesn't double up to `/api/v1/api/v1/...`. Either form works.
 */
function resolveBase(): string {
  const raw = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://api.fsinnovation.net').trim();
  const trimmed = raw.replace(/\/+$/, '');
  // Strip a trailing /api/v1 (or /api) if present so we can safely re-add it.
  const host = trimmed.replace(/\/api(?:\/v\d+)?$/i, '');
  return `${host}/api/v1`;
}

export const api = axios.create({
  baseURL: resolveBase(),
  timeout: 25_000,
  headers: { Accept: 'application/json' },
});

// Attach bearer + current-farm-id on every request. SSR pages call
// client-side from useEffect/queries so this runs in the browser.
api.interceptors.request.use((config) => {
  const token = readToken();
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // X-Farm-ID is required by farm.context-protected routes (pens, flocks,
  // daily records). Routes that don't need it ignore the header safely.
  const farmId = readCurrentFarmId();
  if (farmId && config.headers && !config.headers['X-Farm-ID']) {
    config.headers['X-Farm-ID'] = farmId;
  }
  return config;
});

// Global 401 handler — token went stale or was revoked server-side.
api.interceptors.response.use(
  (r) => r,
  (err: AxiosError) => {
    if (err.response?.status === 401 && typeof window !== 'undefined') {
      clearToken();
      // Don't bounce mid-onboarding if the user is on a public route already.
      const pathname = window.location.pathname;
      if (!/^\/(login|register|verify|welcome|$)/.test(pathname)) {
        window.location.href = '/';
      }
    }
    return Promise.reject(err);
  },
);

/** Unwrap `{ data: ... }` envelope used by ApiController->success(). */
function unwrap<T>(promise: Promise<{ data: { data?: T } & T }>): Promise<T> {
  return promise.then((r) => (r.data?.data ?? r.data) as T);
}

/** Best-effort extraction of a human error message from any API failure. */
export function apiErrorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (err instanceof AxiosError) {
    const body = err.response?.data as
      | { message?: string; errors?: Record<string, string[]> }
      | undefined;
    if (body?.message) return body.message;
    const first = body?.errors ? Object.values(body.errors)[0] : undefined;
    if (first && first.length > 0) return first[0];
  }
  return fallback;
}

// -----------------------------------------------------------------------
// Auth endpoints — wired to the tenant API on /api/v1.
//
// Verified against:
//   POST /api/v1/register                          public
//   POST /api/v1/login                             public
//   POST /api/v1/auth/verify-email                 authenticated (bearer)
//   POST /api/v1/auth/resend-verification-code     authenticated (bearer)
//
// Backend rules (RegisterRequest):
//   name              required, max:255
//   email             required, email, unique
//   phone             required, digits_between:7,20, unique  (digits only!)
//   password          required, min:8, confirmed              (=> password_confirmation)
// -----------------------------------------------------------------------

export type RegisterPayload = {
  name: string;
  email: string;
  phone: string;
  password: string;
  password_confirmation: string;
};

export type AppUserDto = {
  id: string | number;
  name: string;
  email: string;
  phone?: string | null;
  emailVerifiedAt?: string | null;
  phoneVerifiedAt?: string | null;
  photoUrl?: string | null;
};

export type AuthSession = {
  user: AppUserDto;
  token: string;
};

/**
 * Strip every non-digit so the value satisfies digits_between:7,20.
 * Accepts inputs like "+234 701-234-5678" → "2347012345678".
 */
export function normalisePhone(input: string): string {
  return input.replace(/\D/g, '');
}

/**
 * A device registered for push.
 *
 * Note there is no endpoint/token field: the API deliberately never
 * returns the addressing material, since anyone holding a web push
 * endpoint can post to it.
 */
export type PushDeviceDto = {
  id: string;
  transport: 'webpush' | 'fcm';
  platform: 'web' | 'android' | 'ios' | null;
  device_label: string | null;
  last_used_at: string | null;
  /**
   * When this device last OPENED the app, as opposed to when we last
   * delivered to it.
   *
   * These diverge further than they look. A push endpoint keeps
   * accepting notifications long after anybody stops using the
   * browser that made it, so last_used_at says "today" for a profile
   * last opened in March. Showing that to a farmer trying to find
   * their old phone in a list of fourteen would mark every row as
   * current.
   */
  last_seen_at: string | null;
  /**
   * SHA-256 of this row's push endpoint.
   *
   * How a browser recognises its own row among fourteen similar
   * names, without anything sensitive travelling in either
   * direction. The endpoint itself is a capability and is never
   * sent; the browser hashes its own and compares.
   */
  fingerprint: string;
  created_at: string;
};

/**
 * A disease diagnosis result.
 *
 * `conclusive` is the field that matters. The model deliberately
 * declines to answer when its safety guards fire — a person in frame, a
 * blurry photo, or confidence below its per-class threshold — and that
 * refusal is a SUCCESS, not an error. Treating it as a failure would
 * mean showing a farmer a disease name for a photo of a bucket, and a
 * farmer may medicate a whole flock on that.
 */
export type DiagnosisDto = {
  id: string;
  conclusive: boolean;
  /** Disease name when conclusive, else null. */
  disease: string | null;
  /** Percentage, e.g. 94.21. Null when inconclusive. */
  confidence: number | null;
  /** Why the model declined. Null when conclusive. */
  reason: string | null;
  /** Per-class probabilities as formatted strings, e.g. "94.21%". */
  scores: Record<string, string>;
  diseaseInfo: {
    definition?: string;
    symptoms?: string;
    treatment?: string;
    dosage?: string;
    next_action?: string;
    photos?: string[];
  };
  /**
   * Reference photographs for the predicted disease.
   *
   * Rendered under "Does this match what you are seeing?" — as a CHECK
   * on the result, never as confirmation beneath the disease name. A
   * farmer shown photos under a verdict sees what they have been told
   * to see, and this model is wrong often enough to ship behind a beta
   * badge.
   *
   * Empty unless owned, captioned, credited images exist for the class.
   * Ordered early signs first: early is the only stage at which a
   * farmer can still change the outcome.
   */
  referenceImages: Array<{
    url: string;
    /** What to LOOK AT, not what the photo depicts. */
    caption: string;
    severity: 'early' | 'established' | 'terminal';
    credit: string;
  }>;

  /** Base64 JPEG showing where the model looked. */
  gradcamOverlay: string | null;
  createdAt: string;
  /** The cycle this check was attached to, if any. */
  flockId: string | null;
  /** Whether the farmer has put it in that cycle's report. */
  includeInReport: boolean;
};

export type DiagnosisHistoryDto = {
  id: string;
  flock_id: string | null;
  predicted_class: string | null;
  confidence: number | null;
  inconclusive_reason: string | null;
  user_feedback: 'agreed' | 'disagreed' | 'unsure' | null;
  created_at: string;
  /** Whether the farmer asked for a vet, and what came back. */
  vet_consultation_requested_at: string | null;
  vet_reply: string | null;
  vet_replied_at: string | null;
};

/**
 * The state of a vet consultation on one check.
 *
 * Deliberately narrow. The vet also records an internal label and candid
 * notes for retraining ("photo unreadable, model latched onto the
 * bucket") — the API hides both. What a farmer sees is `vetReply`, which
 * a person wrote to them.
 */
export type ConsultationDto = {
  id: string;
  consultationRequested: boolean;
  consultationRequestedAt: string | null;
  awaitingVetReply: boolean;
  vetReply: string | null;
  vetRepliedAt: string | null;
};

export const endpoints = {
  register: (payload: RegisterPayload) =>
    unwrap<AuthSession>(
      api.post('/register', { ...payload, phone: normalisePhone(payload.phone) }),
    ),

  login: (email: string, password: string) =>
    unwrap<AuthSession>(api.post('/login', { email, password })),

  logout: () => api.post('/logout'),

  /**
   * Ask for a reset code.
   *
   * Always resolves, whether or not the email is registered — the
   * server answers identically either way so the endpoint cannot be
   * used to find out who has an account here. Don't add client-side
   * "no such user" handling; there is nothing to handle.
   */
  forgotPassword: (email: string) =>
    unwrap<null>(api.post('/auth/forgot-password', { email })),

  /**
   * Exchange the code for a new password.
   *
   * Every failure — wrong code, expired, too many tries — comes back as
   * one 422 with the same message, deliberately. Show it as given.
   */
  resetPassword: (payload: {
    email: string;
    code: string;
    password: string;
    password_confirmation: string;
  }) => unwrap<null>(api.post('/auth/reset-password', payload)),

  /* ---------------------------------------------------------------- */
  /*  Disease diagnosis                                               */
  /* ---------------------------------------------------------------- */

  /**
   * Inference runs on CPU and takes roughly 9 seconds, so this overrides
   * the client's default timeout. Without that the request aborts at
   * the usual limit and the farmer is told it failed when the model was
   * still working.
   */
  diagnose: (image: File, flockId?: string) => {
    const form = new FormData();
    form.append('image', image);
    if (flockId) form.append('flock_id', flockId);

    return unwrap<{ diagnosis: DiagnosisDto }>(
      api.post('/diagnoses', form, { timeout: 90_000 }),
    );
  },

  listDiagnoses: (flockId?: string) =>
    unwrap<{ diagnoses: DiagnosisHistoryDto[] }>(
      api.get('/diagnoses', { params: flockId ? { flock_id: flockId } : {} }),
    ),

  /**
   * Put a check into its cycle's report, or take it back out.
   *
   * Separate from feedback deliberately — agreeing with a diagnosis and
   * wanting it on a document a bank reads are different decisions.
   */
  setDiagnosisInReport: (id: string, include: boolean) =>
    unwrap<{ diagnosis: DiagnosisHistoryDto }>(
      api.patch(`/diagnoses/${id}/report`, { include }),
    ),

  /**
   * Ask a vet to look at this check, or withdraw the request.
   *
   * Reversible on purpose: a farmer who works the problem out themselves
   * can take it back, which keeps the vet's queue honest. A queue padded
   * with requests nobody still wants stops being worked.
   */
  setDiagnosisConsultation: (id: string, requested: boolean) =>
    unwrap<{ diagnosis: ConsultationDto }>(
      api.patch(`/diagnoses/${id}/consultation`, { requested }),
    ),

  submitDiagnosisFeedback: (
    id: string,
    feedback: 'agreed' | 'disagreed' | 'unsure',
    actualDisease?: string,
  ) =>
    unwrap<{ diagnosis: DiagnosisHistoryDto }>(
      api.patch(`/diagnoses/${id}/feedback`, {
        feedback,
        ...(actualDisease ? { actual_disease: actualDisease } : {}),
      }),
    ),

  /* ---------------------------------------------------------------- */
  /*  Push notifications                                              */
  /*                                                                  */
  /*  Same contract the React Native app uses; `transport` is what     */
  /*  distinguishes a web-push endpoint from an FCM token. These sit   */
  /*  outside farm context on purpose — a device belongs to a person,  */
  /*  not to a farm, so a farmer with three farms registers one phone. */
  /* ---------------------------------------------------------------- */

  getVapidKey: () =>
    unwrap<{ publicKey: string; enabled: boolean }>(api.get('/push/vapid-key')),

  /**
   * No parameters, deliberately.
   *
   * This used to pass the device's push endpoint as a query
   * parameter. That endpoint is a capability, and query strings end
   * up in access logs, proxy logs and browser history. Each row now
   * carries a fingerprint the browser matches locally instead.
   */
  listPushDevices: () =>
    unwrap<{ subscriptions: PushDeviceDto[] }>(api.get('/push/subscriptions')),

  registerPushDevice: (payload: {
    transport: 'webpush' | 'fcm';
    identifier: string;
    keys?: { p256dh: string; auth: string };
    platform?: 'web' | 'android' | 'ios';
    device_label?: string;
  }) => unwrap<{ subscription: PushDeviceDto }>(api.post('/push/subscriptions', payload)),

  unregisterPushDevice: (identifier: string) =>
    api.delete('/push/subscriptions', { data: { identifier } }),

  /**
   * Test THIS device by default, named by its fingerprint.
   *
   * Without it the API fans out to every device the user owns,
   * which is what produced "Test sent to 14 devices" on a page
   * whose every other control says "this device".
   */
  sendTestPush: (payload?: { fingerprint?: string; scope?: 'device' | 'all' }) =>
    unwrap<{ delivered: number; scope: 'device' | 'all' }>(api.post('/push/test', payload ?? {})),

  /** Remove a device you are not holding, from the device list. */
  forgetPushDevice: (id: string) => api.delete(`/push/subscriptions/${id}`),

  profile: () => unwrap<AppUserDto>(api.get('/profile')),

  /**
   * PATCH /profile — text-only fields. Backend accepts `sometimes`,
   * so omit a key to leave it unchanged. Email/phone changes flip the
   * verified-at column to null on the server (the response carries
   * emailChanged / phoneChanged so the UI can prompt re-verification).
   */
  updateProfile: (payload: Partial<{ name: string; email: string; phone: string }>) =>
    unwrap<{ user: AppUserDto; emailChanged: boolean; phoneChanged: boolean }>(
      api.patch('/profile', payload),
    ),

  /**
   * Multipart PATCH /profile for photo. Backend reads `photo` (file) or
   * `remove_photo=1` (clear).
   *
   * Two non-obvious bits:
   *   1. We don't pass `Content-Type` — axios detects FormData and sets
   *      `multipart/form-data; boundary=...` itself. Setting it manually
   *      strips the boundary parameter, so the server fails to parse
   *      the body and the file appears absent (or 422s).
   *   2. `_method=PATCH` is Laravel's form-method spoofing — the actual
   *      HTTP verb is POST because browsers/curl can't send multipart
   *      with PATCH reliably, so Laravel reads this field to route to
   *      the PATCH handler.
   */
  uploadProfilePhoto: (file: File) => {
    const fd = new FormData();
    fd.append('photo', file);
    fd.append('_method', 'PATCH');
    return unwrap<{ user: AppUserDto }>(api.post('/profile', fd));
  },

  removeProfilePhoto: () =>
    unwrap<{ user: AppUserDto }>(
      api.patch('/profile', { remove_photo: true }),
    ),

  /**
   * Verify the email by submitting the 6-digit code emailed via
   * EmailVerificationCodeMail. Authenticated route — the bearer issued
   * by /register must be present (axios interceptor handles it).
   */
  verifyEmail: (code: string) =>
    unwrap<{ verified: boolean; user: AppUserDto }>(
      api.post('/auth/verify-email', { code }),
    ),

  /**
   * Trigger a fresh 6-digit code to the user's email. No body —
   * server already knows who the bearer belongs to.
   */
  resendVerificationCode: () =>
    api.post('/auth/resend-verification-code'),

  // ───────────── Farms ─────────────
  listFarms: () => unwrap<{ farms: FarmDto[] }>(api.get('/farms')),

  createFarm: (payload: CreateFarmPayload) =>
    unwrap<{ farm: FarmDto }>(api.post('/farms', payload)),

  showFarm: (id: string) =>
    unwrap<{ farm: FarmDto }>(api.get(`/farms/${id}`)),

  /**
   * PATCH /farms/{id} — owner-only on the backend. All fields are
   * `sometimes`, so the client can send just the deltas. Logo upload
   * uses the multipart helper below.
   */
  updateFarm: (id: string, payload: Partial<{
    name: string;
    state: string;
    address: string;
    lga: string;
    timezone: string;
    farm_type: string;
    primary_production: 'broiler' | 'layer' | 'mixed';
    estimated_capacity: number;
    target_market: string;
  }>) =>
    unwrap<{ farm: FarmDto }>(api.patch(`/farms/${id}`, payload)),

  uploadFarmLogo: (id: string, file: File) => {
    // Same multipart caveats as uploadProfilePhoto — don't set
    // Content-Type manually, and POST + _method=PATCH for spoofing.
    const fd = new FormData();
    fd.append('logo', file);
    fd.append('_method', 'PATCH');
    return unwrap<{ farm: FarmDto }>(api.post(`/farms/${id}`, fd));
  },

  removeFarmLogo: (id: string) =>
    unwrap<{ farm: FarmDto }>(api.patch(`/farms/${id}`, { remove_logo: true })),

  // ───────────── Pens (require X-Farm-ID — auto-injected) ─────────────
  listPens: () => unwrap<{ pens: PenDto[] }>(api.get('/pens')),

  createPen: (payload: CreatePenPayload) =>
    unwrap<{ pen: PenDto }>(api.post('/pens', payload)),


  // ───────────── Cold chain (require X-Farm-ID) ─────────────
  listColdRooms: () =>
    unwrap<{ rooms: ColdRoomDto[] }>(api.get('/cold-rooms')),

  getColdRoom: (id: string) =>
    unwrap<{ room: ColdRoomDto; presets: ColdChainPresetDto[] }>(
      api.get(`/cold-rooms/${id}`),
    ),

  listColdChainPresets: () =>
    unwrap<{ presets: ColdChainPresetDto[] }>(api.get('/cold-rooms/presets')),

  /**
   * Save the band and push it to the device.
   *
   * `pushed_to_device` is the field that matters: a band saved but not
   * acknowledged means the hardware is still enforcing the old one,
   * and the UI has to say so rather than show a success tick.
   */
  setColdRoomBand: (
    id: string,
    payload: { preset: ColdChainPresetKey; min_c?: number; max_c?: number },
  ) =>
    unwrap<{ room: ColdRoomDto; pushed_to_device: boolean }>(
      api.put(`/cold-rooms/${id}/band`, payload),
    ),

  listColdChainBatches: (params?: {
    pen_id?: string;
    status?: string;
    expiring?: boolean;
    days?: number;
  }) =>
    unwrap<{
      batches: ColdChainBatchDto[];
      /** Suppliers, customers and units already used on this farm,
       *  across every status — so the suggestion list survives the
       *  default in_store filter. */
      known: { suppliers: string[]; customers: string[]; units: string[] };
      summary: {
        count: number;
        /** Totalled in `currency` only; `value_mixed` says whether
         *  other currencies are also in store. */
        value_amount: number | null;
        currency: string | null;
        value_mixed: boolean;
        expiring_14d: number;
      };
    }>(api.get('/cold-chain/batches', { params })),

  createColdChainBatch: (payload: CreateBatchPayload) =>
    unwrap<{ batch: ColdChainBatchDto }>(api.post('/cold-chain/batches', payload)),

  updateColdChainBatch: (id: string, payload: Partial<CreateBatchPayload>) =>
    unwrap<{ batch: ColdChainBatchDto }>(api.patch(`/cold-chain/batches/${id}`, payload)),

  moveColdChainBatch: (id: string, penId: string) =>
    unwrap<{ batch: ColdChainBatchDto }>(
      api.post(`/cold-chain/batches/${id}/move`, { pen_id: penId }),
    ),

  closeColdChainBatch: (
    id: string,
    payload: {
      status: 'dispatched' | 'discarded';
      dispatched_to?: string;
      notes?: string;
      /** Optional; the server requires a currency alongside it. */
      sale_amount?: number;
      sale_currency?: string;
    },
  ) => unwrap<{ batch: ColdChainBatchDto }>(api.post(`/cold-chain/batches/${id}/close`, payload)),

  /**
   * Part of a consignment left; the rest stays in store.
   *
   * Returns both rows, because the screen has to show the operator
   * what is left as well as what went: the whole reason this is not a
   * close is that the remainder matters.
   */
  splitColdChainBatch: (
    id: string,
    payload: {
      quantity: number;
      status: 'dispatched' | 'discarded';
      dispatched_to?: string;
      notes?: string;
      sale_amount?: number;
      sale_currency?: string;
    },
  ) =>
    unwrap<{
      batch: ColdChainBatchDto;
      remaining: ColdChainBatchDto;
      /** How many excursion rows were carried onto the part that left. */
      exposures_carried: number;
    }>(api.post(`/cold-chain/batches/${id}/split`, payload)),

  coldChainReport: (params?: { from?: string; to?: string }) =>
    unwrap<{
      facility: { id: string; name: string };
      window: { from: string; to: string };
      summary: {
        excursions: number;
        critical: number;
        total_minutes: number;
        ongoing: number;
        batches_affected: number;
      };
      excursions: ColdChainExcursionDto[];
    }>(api.get('/cold-chain/report', { params })),

  coldChainBatchReport: (id: string) =>
    unwrap<{
      batch: ColdChainBatchDto & { room: string | null };
      summary: {
        excursions: number;
        total_minutes: number;
        worst_temp_c: number | null;
        verdict: string;
      };
      exposures: ColdChainExposureDto[];
    }>(api.get(`/cold-chain/batches/${id}/report`)),

  // ───────────── Flocks (require X-Farm-ID) ─────────────
  /**
   * List flocks for the current farm. By default returns active only.
   * Pass `pen_id` to scope to a single pen and `includeArchived` to get
   * the full history (used by the pen-detail page).
   */
  /**
   * POST /flocks/{id}/renew — extends the paid window.
   *
   * Takes no body: the server derives the extension from production type
   * (7 weeks broiler, 78 layer/dual) and debits one token per live bird.
   * Requires the `flocks.renew` permission.
   */
  renewFlock: (flockId: string) =>
    unwrap<{ flock: FlockDto }>(api.post(`/flocks/${flockId}/renew`)),

  listFlocks: (params?: { pen_id?: string; includeArchived?: boolean }) =>
    unwrap<{ flocks: FlockDto[] }>(
      api.get('/flocks', {
        params: {
          ...(params?.pen_id ? { pen_id: params.pen_id } : {}),
          ...(params?.includeArchived ? { include_archived: 1 } : {}),
        },
      }),
    ),

  createFlock: (payload: CreateFlockPayload) =>
    unwrap<{ flock: FlockDto }>(api.post('/flocks', payload)),

  /**
   * Greenhouse crop cycles.
   *
   * A crop cycle IS a flock row server-side — same table, same bay,
   * same events — but it goes through its own endpoints because the
   * flock ones require a poultry breed, a hatchery and a token tier,
   * none of which a greenhouse has. See CropCycleController.
   *
   * The index returns the crop catalogue alongside the cycles so a
   * picker can render bands and reasoning without a second request.
   */
  listCropCycles: () =>
    unwrap<{ cycles: CropCycleDto[]; crops: CropOptionDto[] }>(
      api.get('/crop-cycles'),
    ),

  createCropCycle: (payload: CreateCropCyclePayload) =>
    unwrap<{ cycle: CropCycleDto }>(api.post('/crop-cycles', payload)),

  /**
   * Archive a flock. Backend warns with 409 + FLOCK_ARCHIVE_WARNING if
   * the flock is still active (has birds or is in-date) unless `force`
   * is true — pass true once the user confirms.
   */
  archiveFlock: (id: string, opts: ArchiveFlockOpts = {}) => {
    const { force = false, ...body } = opts;
    return api.delete(`/flocks/${id}`, {
      params: force ? { force: 'true' } : undefined,
      // axios accepts a request body on DELETE via the `data` option
      data: Object.keys(body).length > 0 ? body : undefined,
    });
  },

  // ───────────── Daily records ─────────────

  /**
   * Pre-input guidance for the "Add Daily Record" wizard — usual
   * ranges (14-day rolling window), last-entry snapshots, and per-
   * section beige hint messages the form renders before the user
   * types. Backend computes everything; we just render.
   */
  getDailyRecordGuidance: (flockId: string) =>
    unwrap<DailyRecordGuidance>(
      api.get(`/flocks/${flockId}/daily-records/guidance`),
    ),

  /**
   * Calendar coloring for the date-picker step. White day = empty,
   * light-green = has records (dot-styled in the UI). Defaults to
   * the current month when `month` is omitted.
   */
  getDailyRecordCalendar: (flockId: string, month?: string) =>
    unwrap<{ month: string; days: DailyRecordCalendarDay[] }>(
      api.get(`/flocks/${flockId}/daily-records/calendar`, {
        params: month ? { month } : undefined,
      }),
    ),

  /**
   * List records for a flock. With `date`, returns just that day —
   * powers the wizard's EDIT mode (pre-fill from existing rows).
   * Without `date`, returns the last 30 records.
   */
  listDailyRecords: (flockId: string, date?: string) =>
    unwrap<{ records: DailyRecordDto[] }>(
      api.get(`/flocks/${flockId}/daily-records`, {
        params: date ? { date } : undefined,
      }),
    ),

  /**
   * Create a single daily-record event. The wizard fires one POST
   * per step (per the agreed "per-step POST with auto-skip" model).
   * Response includes the saved record plus a `warnings: []` array
   * the UI surfaces as soft "Are you sure?" anomaly messages.
   */
  /**
   * Standing biomass, the ration it implies, and the apparent FCR.
   *
   * Derived from the farmer's own records on every request, nothing
   * stored: correcting a feed entry moves the ratio, which a cached
   * figure would not.
   */
  pondBiomass: (flockId: string) =>
    unwrap<PondBiomassDto>(api.get(`/ponds/${flockId}/biomass`)),

  /**
   * The species a pond can be set to, with the oxygen floor each one
   * implies. Server-owned: the floors are husbandry, not UI copy, so
   * the list is fetched rather than duplicated here.
   */
  pondSpecies: () => unwrap<{ species: FishSpeciesOptionDto[] }>(api.get('/ponds/species')),

  /**
   * Set what is stocked in a pond.
   *
   * The route is named for the oxygen floor because that is what it
   * was built for, but the species is the field that matters: it
   * also drives the feeding ration, the growth curve and the harvest
   * forecast. doMinMgL is read only for the 'custom' species.
   */
  setPondSpecies: (penId: string, species: string, doMinMgL?: number) =>
    unwrap<{ pond: { id: string; name: string; species: string; species_label: string; do_min_mg_l: number; note: string | null } }>(
      api.put(`/ponds/${penId}/oxygen-floor`, {
        species,
        ...(doMinMgL === undefined ? {} : { do_min_mg_l: doMinMgL }),
      }),
    ),

  createDailyRecord: (flockId: string, payload: CreateDailyRecordPayload) =>
    unwrap<{ record: DailyRecordDto; flockCurrentBirds: number; warnings: DailyRecordWarning[] }>(
      api.post(`/flocks/${flockId}/daily-records`, payload),
    ),

  /**
   * Edit a previously-saved record. Backend freezes event_type,
   * record_date, birds_delta and bird-count payload counts — only
   * descriptive fields are editable. Staff may only edit records
   * they themselves created (owner/manager bypass).
   */
  updateDailyRecord: (flockId: string, recordId: string, payload: UpdateDailyRecordPayload) =>
    unwrap<{ record: DailyRecordDto }>(
      api.patch(`/flocks/${flockId}/daily-records/${recordId}`, payload),
    ),

  /**
   * Post an append-only correction against a daily record. Nothing on
   * the original mutates — the backend inserts a new row whose signed
   * offset lands the sum on the intended value.
   *
   * Callers compute the offset:
   *   birds_delta   = desired − original.birdsDelta   (mortality/sale)
   *   quantity      = desired − original.quantity     (feed/water/eggs/weight)
   *   amount        = desired − original.amount       (any monetary event)
   *
   * `reason` is required and stored on the correction row + in the CSV
   * export so a bank/co-op officer can read the audit story.
   */
  correctDailyRecord: (
    flockId: string,
    recordId: string,
    payload: {
      birds_delta?: number;
      quantity?: number;
      amount?: number;
      reason: string;
    },
  ) =>
    unwrap<{ record: DailyRecordDto; original_id: string }>(
      api.post(`/flocks/${flockId}/daily-records/${recordId}/correction`, payload),
    ),

  /**
   * Void a daily record — soft delete with a mandatory reason. The row
   * stays in the ledger (visible in the records CSV export) for audit
   * but is excluded from every aggregation and the wizard.
   *
   * Role gate on the backend:
   *   - Staff can void a row they created within 10 minutes of save.
   *   - Owner / manager can void any row anytime.
   *
   * For mortality / sale / bird_count rows, voiding reconciles
   * flock.current_birds in the same transaction so the running head-
   * count stays right.
   */
  voidDailyRecord: (flockId: string, recordId: string, payload: { reason: string }) =>
    unwrap<{ id: string; voided_at: string | null }>(
      api.delete(`/flocks/${flockId}/daily-records/${recordId}`, { data: payload }),
    ),

  // ───────────── Pen dashboard ─────────────

  /**
   * Aggregated dashboard for the active flock in a pen — every card
   * (feed/water/mortality/birdsSold/weight/eggs/vaccination) precomputed
   * server-side. Uses `flock.start_date` as the default window so the
   * card numbers reflect the entire cycle; pass `days` to trim.
   *
   * The cards.vaccination payload is the authoritative source for the
   * vaccination schedule UI — it's fuzzy-matched against the user's
   * logged vaccination + medication records, so a record logged as
   * "Lasota" satisfies the "Newcastle" schedule row, etc.
   */
  /**
   * Pen dashboard cards.
   *
   * `flockId` renders a SPECIFIC cycle rather than whichever flock is
   * active in the pen — required to open a completed cycle, which would
   * otherwise match the active-flock lookup server-side and come back
   * with every card in its empty state.
   */
  getPenDashboard: (penId: string, days?: number, flockId?: string) =>
    unwrap<PenDashboardDto>(
      api.get(`/pens/${penId}/dashboard`, {
        params: {
          ...(days != null ? { days } : {}),
          ...(flockId ? { flock_id: flockId } : {}),
        },
      }),
    ),

  // ───────────── Pen climate (PENKEEP IoT) ─────────────
  /**
   * Live climate readings + device status for a pen's PENKEEP unit.
   * Backend either proxies the device's /data endpoint over the
   * tenant's hub or reads the latest persisted reading. Either way,
   * the contract is the same — the page polls this every 30s.
   *
   * Returns 404 when no PENKEEP is paired with the pen, which the UI
   * treats as the empty / setup state rather than an error.
   */
  getPenClimate: (penId: string) =>
    unwrap<PenClimateDto>(api.get(`/pens/${penId}/climate`)),

  /**
   * Toggle a named relay (T1 / T2 / T3 / socket) on a specific station.
   * `deviceId` is optional so single-station pens can call without
   * knowing the id — the backend defaults to the pen's only device.
   */
  setPenClimateRelay: (penId: string, relay: string, on: boolean, deviceId?: string) =>
    unwrap<{ ok: true; device_id: string }>(
      api.post(`/pens/${penId}/climate/relay`, {
        relay,
        on,
        ...(deviceId ? { device_id: deviceId } : {}),
      }),
    ),

  /**
   * Verify a typed / scanned device id BEFORE the pair POST. Surfaces
   * "this device isn't yours" / "this device is deactivated" feedback
   * to the user before they commit to the pair.
   */
  lookupPenkeepDevice: (deviceId: string) =>
    unwrap<{
      device_id: string;
      label: string | null;
      status: string;
      paired_pen_id: string | null;
      billing_ends_at: string | null;
    }>(api.get(`/pen-climate/lookup`, { params: { device_id: deviceId } })),

  /**
   * Pair a PENKEEP device to a pen. `stationLabel` names the physical
   * spot inside the pen ("Front", "Back", "Aisle A") — nullable, and
   * only needed when the pen already has another device on it.
   */
  pairPenkeepDevice: (
    penId: string,
    deviceId: string,
    label?: string | null,
    stationLabel?: string | null,
  ) =>
    unwrap<{ paired: true; device_id: string }>(
      api.post(`/pens/${penId}/climate/pair`, {
        device_id: deviceId,
        label,
        ...(stationLabel !== undefined ? { station_label: stationLabel } : {}),
      }),
    ),

  /**
   * Force the paired PENKEEP on this pen to re-sync flock data
   * (subscription window, placement age, batch, firmware secret) with
   * the pen's current active flock. Useful when the device shows stale
   * numbers because it was offline during the last automatic push.
   *
   * `mqtt_published: false` means the broker couldn't be reached now —
   * the device will pick up the change on its next contact.
   */
  resyncPenkeep: (penId: string) =>
    unwrap<{ mqtt_published: boolean; device_id: string }>(
      api.post(`/pens/${penId}/climate/resync`),
    ),

  /**
   * Paginated climate readings for one flock. The backend scopes to
   * the flock's own cycle window (start_date → archived_at / valid_until
   * / now) so a farmer viewing "flock 42's log" never sees a stray
   * reading from the previous cycle on the same pen.
   */
  listFlockClimateReadings: (
    flockId: string,
    params?: {
      from?: string;
      to?: string;
      device_id?: string;
      status?: 'over' | 'all';
      per_page?: number;
      page?: number;
    },
  ) =>
    unwrap<FlockClimateReadingsResponse>(
      api.get(`/flocks/${flockId}/climate/readings`, { params }),
    ),

  /**
   * Fetch the flock climate CSV via axios so the bearer + X-Farm-ID
   * headers ride along. A plain <a href> can't carry them and the
   * server bounces to `login` (which doesn't exist in this API-only
   * app) and 500s.
   *
   * Returns the raw response Blob so the caller can trigger the
   * browser download via a synthetic anchor.
   */
  downloadFlockClimateReadingsCsv: (
    flockId: string,
    params?: { from?: string; to?: string; device_id?: string; status?: 'over' | 'all' },
  ) =>
    api.get<Blob>(`/flocks/${flockId}/climate/readings.csv`, {
      params,
      responseType: 'blob',
    }).then((r) => r.data),

  /**
   * Cycle-level report — one call returns KPIs, per-day timeline
   * and per-event-type breakdown. Powers the Reports page.
   */
  getFlockReportSummary: (flockId: string) =>
    unwrap<FlockReportSummary>(api.get(`/flocks/${flockId}/report/summary`)),

  /**
   * Daily-records CSV for a whole cycle — same bearer/blob dance as
   * the climate CSV export.
   */
  downloadFlockRecordsCsv: (flockId: string) =>
    api.get<Blob>(`/flocks/${flockId}/report/records.csv`, {
      responseType: 'blob',
    }).then((r) => r.data),

  /**
   * A4 PDF cycle report — same aggregations as getFlockReportSummary,
   * rendered server-side via dompdf. Farmers hand this to banks / co-ops
   * as loan or grant evidence.
   */
  downloadFlockReportPdf: (flockId: string) =>
    api.get<Blob>(`/flocks/${flockId}/report/summary.pdf`, {
      responseType: 'blob',
    }).then((r) => r.data),

  // ───────────── Early-warning alerts ─────────────
  /**
   * Alerts fired by the hourly rule engine — feed drops, mortality
   * spikes, climate stress, ammonia spikes, weight stalls. Server
   * dedups on (flock_id, rule_key) so the list never carries the same
   * alert twice; a persistent condition just refreshes the row.
   *
   * `status=active` is the default (what the bell should show).
   * The list is critical → high → medium → info → newest.
   */
  listAlerts: (params?: {
    status?: 'active' | 'resolved' | 'dismissed' | 'all';
    flock_id?: string;
    severity?: 'critical' | 'high' | 'medium' | 'info';
    per_page?: number;
  }) =>
    unwrap<{ alerts: FlockAlertDto[]; meta: AlertListMeta }>(
      api.get('/alerts', { params }),
    ),

  acknowledgeAlert: (id: string) =>
    unwrap<{ alert: FlockAlertDto }>(
      api.patch(`/alerts/${id}/acknowledge`),
    ),

  dismissAlert: (id: string, reason?: string) =>
    unwrap<{ alert: FlockAlertDto }>(
      api.patch(`/alerts/${id}/dismiss`, reason ? { reason } : {}),
    ),

  /**
   * ML label pipeline — helpful or false_alarm marks are the training
   * data for the eventual model upgrade. Every mark carries the actor
   * id + timestamp server-side.
   */
  submitAlertFeedback: (id: string, feedback: 'helpful' | 'false_alarm') =>
    unwrap<{ alert: FlockAlertDto }>(
      api.patch(`/alerts/${id}/feedback`, { feedback }),
    ),

  // ───────────── Support threads (tenant ↔ admin) ─────────────
  /**
   * Tenant-facing support inbox. Farm users open a thread, admins
   * reply from the super-admin portal. `is_internal` admin notes are
   * filtered server-side so tenant users never see them.
   */
  listSupportThreads: (params?: { status?: string; per_page?: number }) =>
    unwrap<{ threads: SupportThreadDto[]; meta: SupportThreadListMeta }>(
      api.get('/support/threads', { params }),
    ),

  createSupportThread: (payload: {
    subject: string;
    body: string;
    farm_id?: string | null;
    priority?: 'low' | 'normal' | 'high' | 'urgent';
  }) =>
    unwrap<{ thread: SupportThreadDto }>(api.post('/support/threads', payload)),

  getSupportThread: (id: string) =>
    unwrap<{ thread: SupportThreadDto; messages: SupportMessageDto[] }>(
      api.get(`/support/threads/${id}`),
    ),

  postSupportMessage: (id: string, body: string) =>
    unwrap<{ message: SupportMessageDto }>(
      api.post(`/support/threads/${id}/messages`, { body }),
    ),

  markSupportThreadRead: (id: string) =>
    unwrap<{ threadId: string }>(
      api.post(`/support/threads/${id}/read`, {}),
    ),

  // ───────────── Cycle finance / P&L ─────────────
  /**
   * Per-cycle P&L summary — placement cost, expenses by category,
   * revenue and margin. Backs the Finance tab on the cycle detail
   * page. Read gated by flocks.view (same as viewing the cycle).
   */
  getFlockFinance: (flockId: string) =>
    unwrap<FlockFinanceDto>(api.get(`/flocks/${flockId}/finance`)),

  /**
   * What this crop cycle has picked, how it compares with the
   * farm's own closed cycles, and where it is heading.
   *
   * Read gated by flocks.view, the same as viewing the cycle.
   */
  getHarvestReport: (flockId: string) =>
    unwrap<HarvestReportDto>(api.get(`/flocks/${flockId}/harvest`)),

  // ───────────── Expenses (money-out ledger) ─────────────
  /**
   * Farm-scoped expense ledger. Read is gated by `expenses.view`,
   * writes by `expenses.record`. Owner + Manager bypass both.
   *
   * A staff member invited with ONLY `expenses.record` (and `.view`)
   * is effectively the farm's "finance" account — they can log costs
   * without touching operational data.
   */
  listExpenses: (params?: {
    flock_id?: string;
    category?: ExpenseCategory;
    from?: string;
    to?: string;
    include_voided?: boolean;
    per_page?: number;
  }) =>
    unwrap<{ expenses: ExpenseDto[]; meta: ExpenseListMeta }>(
      api.get('/expenses', { params }),
    ),

  createExpense: (payload: {
    /**
     * Omitted on a farm with no cycles — a cold store has no flocks at
     * all, so the cost attaches to the farm instead.
     */
    flock_id?: string;
    category: ExpenseCategory;
    amount: number;
    currency: string;
    expense_date: string;
    vendor?: string;
    description?: string;
  }) =>
    unwrap<{ expense: ExpenseDto }>(api.post('/expenses', payload)),

  voidExpense: (id: string, reason: string) =>
    unwrap<{ expense: ExpenseDto }>(
      api.delete(`/expenses/${id}`, { data: { reason } }),
    ),

  // ───────────── Sales (money-in ledger) ─────────────
  /**
   * Counterpart to the expenses endpoints above, gated on sales.view /
   * sales.record so a finance-only member can record revenue without
   * holding flocks.records.* (which would also let them rewrite feed,
   * mortality and weight data).
   */
  listSales: (params?: {
    flock_id?: string;
    /** Only sales with birds but no amount — the finance work queue. */
    needs_pricing?: boolean;
    per_page?: number;
  }) =>
    unwrap<{ sales: SaleRow[]; meta: SaleListMeta }>(
      api.get('/sales', { params }),
    ),

  createSale: (flockId: string, payload: {
    birds_delta: number;
    amount: number;
    currency: string;
    record_date: string;
    note?: string;
  }) =>
    unwrap<{ record: DailyRecordDto }>(
      api.post(`/flocks/${flockId}/sales`, payload),
    ),

  /** Attach an amount to a sale that was logged without one. */
  priceSale: (flockId: string, recordId: string, amount: number) =>
    unwrap<{ sale: SaleRow }>(
      api.patch(`/flocks/${flockId}/sales/${recordId}/price`, { amount }),
    ),

  /**
   * This cycle's own protocol, vaccines and treatments both.
   *
   * Read by the record screen so a spoken "I gave them vitamin" can be
   * resolved to the row it means and saved under that row's own name.
   * The dashboard card carries the same rows, but fetching a whole
   * dashboard on a phone to name a vaccine is not a trade worth
   * making.
   */
  /**
   * Words taught to every app since it was built.
   *
   * Global and identical for every caller, so it needs no farm
   * context and caches hard. `version` changes when a word is added,
   * switched off or edited.
   */
  vocabulary: () =>
    unwrap<{ version: string; terms: Array<{ token: string; kind: string; value?: string }> }>(
      api.get('/vocabulary'),
    ),

  flockVaccinationSchedule: (flockId: string) =>
    unwrap<{ schedule: FlockScheduleItemDto[] }>(
      api.get(`/flocks/${flockId}/vaccination-schedule`),
    ),

  // ───────────── Farm vaccination-protocol extras ─────────────
  /**
   * Per-farm vaccination protocol extras. Backs the
   * "+ Add to my protocol" flow in the dashboard's vaccination card
   * (off-schedule rows + cross-cycle suggestions).
   *
   * Mutations invalidate the pen-dashboard cache on the consumer side
   * so the schedule list / off-schedule list update immediately —
   * see use-farm-extra-vaccinations hooks.
   */
  listFarmExtraVaccinations: () =>
    unwrap<{ extras: FarmExtraVaccinationDto[] }>(
      api.get('/vaccination-protocol/extras'),
    ),
  addFarmExtraVaccination: (payload: FarmExtraVaccinationPayload) =>
    unwrap<{ extra: FarmExtraVaccinationDto }>(
      api.post('/vaccination-protocol/extras', payload),
    ),
  removeFarmExtraVaccination: (id: string) =>
    unwrap<{ removed: boolean }>(
      api.delete(`/vaccination-protocol/extras/${id}`),
    ),

  // ───────────── Reference data ─────────────
  listBreeds: (params?: { production_type?: string; search?: string; country?: string }) =>
    unwrap<{ breeds: BreedDto[] }>(api.get('/breeds', { params })),

  listHatcheries: (params?: { country?: string; search?: string }) =>
    unwrap<{ hatcheries: HatcheryDto[] }>(api.get('/hatcheries', { params })),

  // ───────────── Billing — token wallet ─────────────
  listBalances: () =>
    unwrap<{ balances: TokenBalanceDto[]; freemium: { enabled: boolean; used: boolean } }>(
      api.get('/billing/balances'),
    ),

  listPrices: () => unwrap<{ prices: TokenPriceDto[] }>(api.get('/billing/prices')),

  /**
   * Claim a promo code for free tokens.
   *
   * Needs billing.manage, the same permission as buying, because it
   * credits the same balance. The server normalises the code, so what
   * the farmer typed can go straight through.
   */
  redeemPromoCode: (code: string) =>
    unwrap<{
      quantity: number;
      tokenType: string;
      tier: string;
      label: string | null;
      balance: number;
    }>(api.post('/billing/promo-codes/redeem', { code })),

  /**
   * PENKEEP subscription price + installation fee for the currently
   * active farm. Reads the pen_device_pricing / installation-fees
   * tables the super admin manages, scoped to the farm's country and
   * (when present) state — one source of truth for the quote the
   * farmer will be shown.
   *
   * Returns `offers: []` when no pricing is configured for the
   * farm's country — the /subscription page hides the hardware
   * section rather than showing a bogus number.
   */
  listDevicePrices: () =>
    unwrap<{ offers: DeviceOfferDto[] }>(api.get('/billing/device-prices')),

  listPurchases: () =>
    unwrap<{ purchases: TokenPurchaseDto[] }>(api.get('/billing/purchases')),

  showPurchase: (reference: string) =>
    unwrap<{ purchase: TokenPurchaseDto }>(api.get(`/billing/purchases/${reference}`)),

  /**
   * Start a token purchase. The existing /billing/purchases endpoint
   * historically returns snake_case keys (authorization_url, token_type,
   * etc.) — the list/show endpoints we added return camelCase. Normalise
   * snake → camel here so the rest of the app sees one shape regardless.
   */
  // ───────────── Team (members + invites) ─────────────
  listFarmMembers: (farmId: string) =>
    unwrap<{ members: FarmMemberDto[] }>(api.get(`/farms/${farmId}/members`)),

  updateFarmMember: (
    farmId: string,
    userId: string | number,
    payload: { role?: FarmRole; status?: 'invited' | 'active' | 'suspended'; permissions?: Record<string, true> | null },
  ) =>
    unwrap<{ member: FarmMemberDto }>(
      api.patch(`/farms/${farmId}/members/${userId}`, payload),
    ),

  /**
   * Soft-removes the member from the farm — pivot row stays with
   * status='removed' so audit history on records/expenses remains
   * joinable. A later re-activation is one PATCH to status='active'.
   */
  removeFarmMember: (farmId: string, userId: string | number) =>
    unwrap<{ userId: string | number; status: string }>(
      api.delete(`/farms/${farmId}/members/${userId}`),
    ),

  /*
   * Farm settings — applies to every member on the farm.
   * Read requires settings.view; write requires settings.update.
   * Owner & manager bypass both.
   */
  getFarmSettings: () =>
    unwrap<{ settings: FarmSettingsDto }>(api.get('/farm-settings')),
  updateFarmSettings: (payload: Partial<{
    daily_record_preset: 'easy' | 'expert' | 'custom';
    daily_record_config: Record<string, unknown>;
    notification_config: Record<string, unknown>;
  }>) =>
    unwrap<{ settings: FarmSettingsDto }>(api.patch('/farm-settings', payload)),

  /*
   * My preferences — per-user, per-farm. Any active member can change
   * their own. Backend deep-merges, so we always send minimal patches
   * (just the field that changed). The response includes:
   *   - dailyRecord            (my raw preferences)
   *   - farmDailyRecord        (what the farm allows — the ceiling)
   *   - effectiveDailyRecord   (the AND — what's actually applied)
   */
  getMyPreferences: () =>
    unwrap<{ preferences: MyPreferencesDto }>(api.get('/my-farm-preferences')),
  updateMyPreferences: (payload: Partial<{
    preset: 'easy' | 'expert' | 'custom';
    dashboard_config: Record<string, unknown>;
    notification_overrides: Record<string, unknown> | null;
  }>) =>
    unwrap<{ preferences: MyPreferencesDto }>(api.patch('/my-farm-preferences', payload)),

  listInvites: () => unwrap<{ invites: StaffInviteDto[] }>(api.get('/staff-invites')),

  createInvite: (payload: {
    email: string;
    role?: FarmRole;
    permissions?: Record<string, true>;
    expiresInHours?: number;
    channel?: string;
  }) => unwrap<{ invite: StaffInviteDto }>(api.post('/staff-invites', payload)),

  revokeInvite: (id: string) =>
    unwrap<{ inviteId: string }>(api.delete(`/staff-invites/${id}`)),

  previewInvite: (token: string) =>
    unwrap<InvitePreviewDto>(api.get(`/staff-invites/preview/${token}`)),

  acceptInvite: (token: string) =>
    unwrap<{ farmId: string }>(api.post('/staff-invites/accept', { token })),

  acceptAndRegister: (payload: {
    token: string;
    name: string;
    phone: string;
    password: string;
    password_confirmation: string;
  }) => unwrap<AuthSession>(api.post('/staff-invites/accept-and-register', payload)),

  initializePurchase: async (payload: InitializePurchasePayload): Promise<TokenPurchaseDto> => {
    const raw = await unwrap<Record<string, unknown>>(api.post('/billing/purchases', payload));
    const get = <T,>(k1: string, k2: string): T | undefined =>
      (raw[k1] ?? raw[k2]) as T | undefined;
    return {
      id: get<string>('id', 'id'),
      reference: get<string>('reference', 'reference') ?? '',
      provider: (get<TokenPurchaseDto['provider']>('provider', 'provider') ?? payload.provider),
      tokenType: (get<TokenType>('tokenType', 'token_type') ?? payload.token_type),
      tier: (get<TokenTier>('tier', 'tier') ?? payload.tier),
      quantity: Number(get('quantity', 'quantity') ?? payload.quantity),
      amountMinor: Number(get('amountMinor', 'amount_minor') ?? 0),
      feeMinor: get<number>('feeMinor', 'fee_minor') ?? null,
      totalChargedMinor: Number(
        get('totalChargedMinor', 'total_charged_minor') ?? get('amountMinor', 'amount_minor') ?? 0,
      ),
      currency: get<string>('currency', 'currency') ?? 'NGN',
      status: get<TokenPurchaseDto['status']>('status', 'status') ?? 'pending',
      authorizationUrl: get<string>('authorizationUrl', 'authorization_url') ?? null,
      createdAt: get<string>('createdAt', 'created_at') ?? null,
    };
  },
};

// ────────────── Billing DTOs ──────────────

/**
 * Token types that can actually be bought and spent.
 *
 * SHORTER THAN ProductionType on purpose: dual-purpose flocks have no
 * token of their own and are billed on the layer tier, so offering a
 * "dual_purpose" token in the wallet would sell something nobody can
 * spend. The backend's FlockType::TOKEN_TYPES is the authority; this
 * mirrors it.
 */
export const TOKEN_TYPES = ['broiler', 'cockerel', 'layer'] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];
export type TokenTier = 'basic' | 'premium';

/**
 * A renewal that failed because the wallet is short of tokens.
 *
 * Returned by POST /flocks/{id}/renew as a 422 carrying numbers rather
 * than only a sentence, so a client can send the farmer somewhere
 * instead of printing the problem in red and stopping.
 */
export type InsufficientTokens = {
  tokenType: TokenType;
  tier: TokenTier;
  /** Total cost of the renewal — one token per live bird. */
  required: number;
  available: number;
  /** required − available. The number to buy. */
  shortfall: number;
};

/**
 * Read the structured shortfall out of a failed renewal, if that is why
 * it failed.
 *
 * Returns null for every other error, so callers branch on it without
 * knowing anything about axios. Every field is checked rather than
 * cast: this drives a purchase amount, and a wrong number here asks a
 * farmer to buy the wrong thing.
 */
export function insufficientTokens(err: unknown): InsufficientTokens | null {
  if (!axios.isAxiosError(err)) return null;

  const errors = (err.response?.data as Record<string, unknown> | undefined)?.['errors'] as
    | Record<string, unknown>
    | undefined;

  const raw = errors?.['insufficientTokens'] as Record<string, unknown> | undefined;
  if (!raw) return null;

  const { tokenType, tier, required, available, shortfall } = raw;

  if (
    typeof tokenType !== 'string' ||
    !(TOKEN_TYPES as readonly string[]).includes(tokenType) ||
    (tier !== 'basic' && tier !== 'premium') ||
    typeof required !== 'number' ||
    typeof available !== 'number' ||
    typeof shortfall !== 'number'
  ) {
    return null;
  }

  return { tokenType: tokenType as TokenType, tier, required, available, shortfall };
}

export type TokenBalanceDto = {
  tokenType: TokenType;
  tier: TokenTier;
  balance: number;
  updatedAt?: string | null;
};

export type TokenPriceDto = {
  id?: string;
  tokenType: TokenType;
  tier: TokenTier;
  unitPriceMinor: number;
  currency: string;
};

/**
 * PENKEEP subscription + installation offer for the currently active
 * farm's country / state. Shape mirrors the super-admin managed
 * pen_device_pricing + pen_device_installation_fees tables so a
 * quote change on the admin side lands on the tenant without a
 * redeploy.
 */
export type DeviceOfferDto = {
  deviceType: string;                // 'penkeep'
  label: string;                     // 'PENKEEP pen climate station'
  subscription: {
    price: number;                   // major units (e.g. NGN 30000)
    currency: string;                // ISO 4217
    cycleWeeks: number;              // billing period, e.g. 6
  };
  installation: {
    fee: number;
    currency: string;
    /** 'state' when we matched the exact state row; 'country' when
        we fell back to the country-level '*' default. */
    scope: 'state' | 'country';
    stateName: string | null;        // populated only when scope='state'
  } | null;
  country: string;                   // ISO 3166-1 alpha-2, e.g. 'NG'
};

export type TokenPurchaseDto = {
  id?: string;
  reference: string;
  provider: 'paystack' | 'flutterwave';
  tokenType: TokenType;
  tier: TokenTier;
  quantity: number;
  amountMinor: number;
  feeMinor?: number | null;
  totalChargedMinor: number;
  currency: string;
  status: 'pending' | 'success' | 'failed' | 'abandoned';
  authorizationUrl?: string | null;
  createdAt?: string | null;
  failedAt?: string | null;
  succeededAt?: string | null;
};

export type InitializePurchasePayload = {
  token_type: TokenType;
  tier: TokenTier;
  quantity: number;
  provider: 'paystack' | 'flutterwave';
  currency?: string;
  callback_url?: string;
};

// ─────────────────────── DTOs ───────────────────────


/* ───────────────────────── Cold chain ─────────────────────────
 *
 * A cold room IS a pen on the server — same table, same pairing, same
 * telemetry. These types describe the COMPOSITE the cold-chain screens
 * need (room + latest reading + band + open alerts + what is inside),
 * which is why they are not just PenDto.
 */

export type ColdChainPresetKey =
  | 'vaccine'
  | 'chilled'
  | 'frozen'
  | 'produce'
  | 'custom';

export type ColdChainPresetDto = {
  key: ColdChainPresetKey;
  label: string;
  hint: string;
  min_c: number | null;
  max_c: number | null;
  low_side_critical: boolean;
};

export type ColdRoomAlertDto = {
  id: string;
  rule_key: string;
  severity: 'info' | 'medium' | 'high' | 'critical';
  headline: string;
  detail: string;
  fired_at: string | null;
  minutes_running: number | null;
};

export type ColdRoomDto = {
  id: string;
  name: string;
  type: string | null;
  temp_c: number | null;
  reading_at: string | null;
  /** A quiet room is a question, not a silence. */
  minutes_since_reading: number | null;
  band: {
    min_c: number | null;
    max_c: number | null;
    preset: ColdChainPresetKey | null;
    configured: boolean;
    /** Saved AND acknowledged by the device. */
    in_force: boolean;
    pushed_at: string | null;
  };
  in_band: boolean | null;
  severity: ColdRoomAlertDto['severity'] | null;
  severity_rank: number;
  alerts: ColdRoomAlertDto[];
  stock: {
    batches: number;
    /** Totalled in `currency` only; see `value_mixed`. */
    value_amount: number | null;
    currency: string | null;
    /** True when the room also holds stock valued in another
     *  currency, which this total deliberately excludes. */
    value_mixed: boolean;
  };
};

export type ColdChainBatchDto = {
  id: string;
  label: string;
  quantity: number | null;
  unit: string | null;
  stored_at: string | null;
  batch_code: string | null;
  supplier: string | null;
  customer: string | null;
  expires_at: string | null;
  days_to_expiry: number | null;
  value_amount: number | null;
  currency: string | null;
  /**
   * What it actually sold for, which is a different fact from
   * `value_amount` — that one is what the stock was booked in at and
   * drives value-at-risk on the breach report. The gap between the
   * two is the margin.
   */
  sale_amount?: number | null;
  sale_currency?: string | null;
  status: 'in_store' | 'dispatched' | 'discarded';
  dispatched_at: string | null;
  dispatched_to: string | null;
  notes: string | null;
  /**
   * The consignment this was broken off, when it was a part-draw.
   *
   * Lets the list show a dispatched part as a piece of something
   * rather than as stock that appeared out of nowhere.
   */
  split_from_id?: string | null;
  pen: { id: string | null; name: string | null };
};

export type ColdChainExposureDto = {
  id: string;
  room: string | null;
  started_at: string | null;
  ended_at: string | null;
  ongoing: boolean;
  minutes: number | null;
  peak_temp_c: number | null;
  direction: 'above' | 'below' | null;
  headline: string | null;
  severity: string | null;
  acknowledged_at: string | null;
};

export type ColdChainExcursionDto = {
  id: string;
  room: string;
  rule_key: string;
  severity: string;
  headline: string;
  detail: string;
  started_at: string | null;
  ended_at: string | null;
  ongoing: boolean;
  minutes: number | null;
  peak_temp_c: number | null;
  direction: 'above' | 'below' | null;
  acknowledged_at: string | null;
  stock_affected: Array<{
    batch_id: string;
    label: string | null;
    batch_code: string | null;
    minutes: number | null;
    peak_temp_c: number | null;
  }>;
  /** Totalled in `currency` only; see `value_mixed`. */
  value_at_risk: number | null;
  currency: string | null;
  value_mixed: boolean;
};

export type CreateBatchPayload = {
  pen_id: string;
  label: string;
  stored_at?: string;
  quantity?: number | null;
  unit?: string | null;
  batch_code?: string | null;
  supplier?: string | null;
  customer?: string | null;
  expires_at?: string | null;
  value_amount?: number | null;
  currency?: string | null;
  sale_amount?: number | null;
  sale_currency?: string | null;
  notes?: string | null;
};

export type FarmDto = {
  id: string;
  accountId: string;
  name: string;
  state?: string | null;
  address?: string | null;
  lga?: string | null;
  countryCode?: string | null;
  timezone?: string | null;
  farmType?: string | null;
  primaryProduction?: 'broiler' | 'layer' | 'mixed' | null;
  /**
   * Which vertical this farm is. Optional on the wire so an older
   * server simply reads as poultry rather than breaking the client —
   * see src/lib/vertical.ts, which mirrors FarmVertical.php.
   */
  vertical?: 'poultry' | 'greenhouse' | 'irrigation' | 'cold_chain' | 'aquaculture' | null;
  estimatedCapacity?: number | null;
  targetMarket?: string | null;
  isActive: boolean;
  logoUrl?: string | null;
  farmStat?: {
    activeFlocksCount?: number;
    activePensCount?: number;
    occupiedPensCount?: number;
    freePens?: number;
  };
  canCreateFlock?: boolean;
  /**
   * The pivot for the currently-authenticated user on this farm.
   * Returned by FarmResource when the row was fetched via the
   * user-scoped relation (e.g. /api/v1/farms). Absent on admin-side
   * fetches.
   */
  membership?: {
    role: 'owner' | 'manager' | 'staff' | null;
    status: 'invited' | 'active' | 'suspended' | null;
    permissions: Record<string, unknown> | null;
  } | null;
};

/**
 * Mirror of the backend's CreateFarmRequest::authorize() policy, used
 * to hide "New farm" / "Set up my farm" UI surfaces from users who'd
 * be 403'd anyway.
 *
 * A user MAY create a farm if either
 *   (a) they're already the owner of at least one farm (so an Account
 *       exists in their name — multi-farm operators land here), OR
 *   (b) they have zero farm memberships (the brand-new first-time
 *       signup where the controller auto-creates the Account).
 *
 * The bug this guards against: an invited staff member has farms in
 * their list but is NOT an owner of any. Without this check the UI
 * would offer them a "Create farm" CTA that the backend would 403.
 */
export function canCreateFarm(farms: FarmDto[] | undefined | null): boolean {
  if (!farms || farms.length === 0) return true;
  return farms.some((f) => f.membership?.role === 'owner');
}

export type CreateFarmPayload = {
  farm_name: string;
  state?: string;
  address?: string;
  lga?: string;
  timezone?: string;
  farm_type?: string;
  primary_production?: 'broiler' | 'layer' | 'mixed';
  estimated_capacity?: number;
  target_market?: string;
  /**
   * Which vertical this farm is. Omit and the server defaults to
   * poultry, which is what every client that predates this meant.
   */
  vertical?: 'poultry' | 'greenhouse' | 'irrigation' | 'cold_chain' | 'aquaculture';
};

export type PenDto = {
  id: string;
  farmId: string;
  name: string;
  penType?: string | null;
  capacity?: number | null;
  houseCode?: string | null;
  notes?: string | null;
  isActive: boolean;
  occupancy?: {
    status: 'free' | 'occupied';
    activeFlock?: null | {
      id: string;
      name: string;
      productionType: string;
      currentBirds: number;
      validUntil: string | null;
    };
  };
};

export type CreatePenPayload = {
  name: string;
  pen_type?: string;
  capacity?: number;
  house_code?: string;
  notes?: string;
};

/**
 * How a flock is farmed. Mirrors FlockType::TYPES on the backend.
 *
 * `cockerel` is a male layer-strain chick grown for meat — a separate
 * type rather than a broiler because he grows roughly three times more
 * slowly, and rating him against a broiler curve would tell every
 * cockerel farmer his birds are failing.
 */
export type ProductionType = 'broiler' | 'cockerel' | 'layer' | 'dual_purpose';

/**
 * Which token a flock of this type actually spends.
 *
 * Mirrors FlockType::tokenType() on the backend, and exists because
 * three parts of this system used to disagree about dual-purpose: this
 * client debited broiler tokens, a backend comment said layer, and the
 * backend code looked for a "dual_purpose" token that can never be
 * bought. Layer is correct — dual-purpose shares the layer's 78-week
 * window, so billing it at the broiler rate would sell eighteen months
 * of cycle at seven weeks' price.
 *
 * Cockerel has its own token. It must NOT fall through to layer: at the
 * layer rate a 7,000-bird cockerel batch costs ten times what it should.
 */
export function tokenTypeForProduction(productionType: ProductionType): TokenType {
  switch (productionType) {
    case 'broiler':
      return 'broiler';
    case 'cockerel':
      return 'cockerel';
    case 'layer':
    case 'dual_purpose':
      return 'layer';
  }
}

/** Human label for a production type, used by every picker. */
export function productionTypeLabel(productionType: ProductionType): string {
  switch (productionType) {
    case 'broiler':
      return 'Broiler';
    case 'cockerel':
      return 'Cockerel';
    case 'layer':
      return 'Layer';
    case 'dual_purpose':
      return 'Dual-purpose';
  }
}

export const PRODUCTION_TYPES: readonly ProductionType[] = [
  'broiler',
  'cockerel',
  'layer',
  'dual_purpose',
] as const;

export type FlockDto = {
  id: string;
  farmId: string;
  penId?: string | null;
  name?: string | null;
  productionType: ProductionType;
  breed: string;
  placedBirds: number;
  currentBirds: number | null;
  ageDays: number | null;
  cycleWeeks: number | null;
  startDate: string;
  validUntil?: string | null;
  isActive?: boolean;
  archivedAt?: string | null;
  /**
   * Close-out detail on an archived cycle, so it can be labelled
   * "Ended early" vs "Completed" without a second request. Undefined on
   * live cycles and on rows archived before close-out was captured.
   */
  outcome?: FlockOutcome;
  closeOutReason?: FlockCloseOutReason | null;

  /**
   * Paid-window state, from the backend's CycleWriteWindow.
   *
   * The server is the authority — it refuses the write regardless of what
   * the client thinks. This exists so the UI can warn during grace and
   * prompt to renew once locked, rather than letting someone fill in a
   * whole daily record and only discover the lock when the POST fails.
   *
   * Optional because older API builds don't send it; treat a missing
   * value as "writable" rather than locking someone out on a deploy skew.
   */
  writeWindow?: CycleWriteWindow;
};

export type CycleWriteWindowState = 'active' | 'grace' | 'locked' | 'closed';

export type CycleWriteWindow = {
  state: CycleWriteWindowState;
  allowsWrites: boolean;
  /** End of the paid period. Null on legacy flocks with no window. */
  validUntil: string | null;
  /** End of the 3-day grace that follows validUntil. */
  graceEndsAt: string | null;
  /** Whole days left in grace; null unless state is 'grace'. */
  graceDaysLeft: number | null;
};

/**
 * DELETE /flocks/{id} — close-out payload.
 * All fields optional so the legacy "archive with no context" call
 * still works. Server defaults outcome to 'completed' when unset.
 * `close_out_reason` is required when outcome === 'terminated' (backend validates).
 */
export type FlockOutcome = 'completed' | 'terminated';
export type FlockCloseOutReason =
  | 'disease_outbreak' | 'high_mortality' | 'poor_fcr'
  | 'market_conditions' | 'owner_decision' | 'other';
export interface ArchiveFlockOpts {
  force?: boolean;
  outcome?: FlockOutcome;
  close_out_reason?: FlockCloseOutReason;
  close_out_notes?: string;
  final_birds_sold?: number;
  final_avg_weight_g?: number;
}

export type CreateFlockPayload = {
  pen_id?: string;
  production_type: ProductionType;
  placed_birds: number;
  breed: string;
  breed_id?: string;
  hatchery_id?: string;
  age_when_placed: number;
  flock_price: number;
  start_date: string; // YYYY-MM-DD
  tier: 'basic' | 'premium';
};

/**
 * Greenhouse crops. Mirrors App\Domain\Verticals\GreenhouseCrop —
 * change one, change the other, the same rule as ProductionType and
 * ColdChainPresetKey.
 */
export type GreenhouseCropKey =
  | 'tomato'
  | 'sweet_pepper'
  | 'hot_pepper'
  | 'cucumber'
  | 'leafy_green'
  | 'mushroom';

/**
 * One crop in the picker, with the band it commits the bay to.
 *
 * `critical_high_c` is NOT the top of the comfort band — it is the
 * temperature at which the crop is lost rather than merely reduced
 * (pollen sterility for tomato and sweet pepper, bolting for lettuce,
 * green mould taking the bags for mushrooms). Worth showing
 * differently from `day_max_c`.
 *
 * `wants_night_drop` is false for mushrooms, which are a fungus and
 * want a steady temperature. Don't tell those growers their house
 * isn't cooling overnight.
 */
export type CropOptionDto = {
  key: GreenhouseCropKey;
  label: string;
  hint: string;
  cycle_weeks: number;
  day_min_c: number;
  day_max_c: number;
  night_min_c: number;
  night_max_c: number;
  rh_min_pct: number;
  rh_max_pct: number;
  critical_high_c: number;
  wants_night_drop: boolean;
  continuous_harvest: boolean;
};

export type CropCycleDto = {
  id: string;
  code: string;
  crop: string;
  crop_label: string;
  /**
   * False for a cycle whose production type is not a known crop — a
   * poultry flock left over from before the farm was switched to
   * greenhouse. Shown rather than hidden, but with nothing
   * crop-specific invented for it.
   */
  is_crop: boolean;
  bay: { id: string | null; name: string | null };
  variety: string | null;
  plants_placed: number;
  plants_now: number;
  start_date: string;
  harvest_due: string | null;
  /** Signed: negative means past the end of the cycle. */
  days_to_harvest: number | null;
  continuous_harvest: boolean | null;
  climate: {
    day_min_c: number;
    day_max_c: number;
    night_min_c: number;
    night_max_c: number;
    rh_min_pct: number;
    rh_max_pct: number;
    critical_high_c: number;
    wants_night_drop: boolean;
    hint: string;
  } | null;
};

export type CreateCropCyclePayload = {
  pen_id: string;
  crop: GreenhouseCropKey;
  /** Plants, or bags for mushrooms. */
  plants_placed: number;
  variety?: string;
  seedling_age_days?: number;
  /** Per unit, in kobo. */
  seedling_price?: number;
  /** YYYY-MM-DD. Transplant date, or spawning date for mushrooms. */
  start_date: string;
};

export type BreedDto = {
  id: string;
  name: string;
  productionType?: ProductionType;
  breederCompany?: string | null;
};

export type HatcheryDto = {
  id: string;
  name: string;
  country?: string;
};

// ────────────── Daily-record DTOs ──────────────

/**
 * One row in the daily-records table — what the wizard reads back
 * in EDIT mode and what each step's POST returns. Field naming
 * matches FlockDailyRecordResource exactly so we don't need a remap
 * layer on the client.
 */
export type DailyRecordDto = {
  id: string;
  farmId: string;
  flockId: string;
  penId: string | null;
  eventType: DailyRecordEventType;
  recordDate: string;          // ISO date (YYYY-MM-DD) — the day this row belongs to
  occurredAt: string;          // ISO timestamp — when it was actually logged
  birdsDelta: number | null;
  birdsSnapshot: number | null;
  quantity: number | null;
  unit: string | null;
  moment: 'morning' | 'evening' | 'entire_day' | null;
  itemType: string | null;     // feed type (starter/grower/finisher), etc.
  itemBrand: string | null;
  amount: number | null;
  currency: string | null;
  note: string | null;
  payload: Record<string, unknown> | null;
  createdByUser: { id: string | number; name: string | null } | null;
  updatedByUser: { id: string | number; name: string | null } | null;
  lastEditedAt: string | null;
  /**
   * Set on rows that are append-only corrections of another entry.
   * The tenant UI uses this to render a "Correction" badge and to
   * suppress the Correct action on rows that are themselves reversals
   * (chains of corrections are illegible).
   */
  correctionOfId: string | null;
  /** Farmer-supplied reason for the correction (min 3, max 500 chars). */
  correctionReason: string | null;
  /**
   * Soft-delete audit fields. `voidedAt` is null on live rows and set
   * once a row has been voided (soft deleted). Regular listing
   * endpoints already exclude trashed rows, so these usually surface
   * only in the records CSV export and admin views. Tenant UI uses
   * them to grey a row out and label the reason next to a "Voided"
   * badge when a withTrashed() consumer shows one.
   */
  voidedAt?: string | null;
  voidedByUserId?: string | number | null;
  voidReason?: string | null;
  metadata: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
};

/** The 10 event types the backend accepts in CreateFlockEventRequest. */
export type DailyRecordEventType =
  | 'feed' | 'water' | 'vaccination' | 'treatment' | 'weight' | 'eggs'
  | 'mortality' | 'bird_count' | 'sale'
  // A sale that moves no birds — eggs, manure. `sale` requires
  // birds_delta, so produce had no way to be recorded at all.
  | 'produce_sale'
  // What came off the plants. Greenhouse and irrigation only:
  // the server refuses one on a farm that keeps animals, and
  // enabledKinds declines it before it can be sent.
  | 'harvest'
  | 'note';

/**
 * One line of a harvest total: a crop, a unit, and how much.
 *
 * A line per (crop, unit) and never one number, because a count
 * and a weight do not add up. Pick 40 crates on Monday and 180kg
 * on Tuesday and you have not harvested 220 of anything: a
 * Nigerian tomato crate runs from about 25kg to about 50kg, so
 * any conversion would be wrong by more than the thing it
 * measures. The server keys the totals the same way.
 */
export type HarvestLineDto = {
  crop: string | null;
  unit: string;
  unit_kind: 'weight' | 'count' | string;
  quantity: number;
  records: number;
  describe: string;
};

export type HarvestForecastDto = {
  projected: number;
  low: number;
  high: number;
  spread: number;
  unit: string;
  crop: string | null;
  peers: number;
  picked_so_far: number;
  day_index: number;
  describe: string;
};

export type HarvestReportDto = {
  cycle: {
    id: string;
    name: string | null;
    crop: string | null;
    variety: string | null;
    start_date: string | null;
    day_index: number | null;
    closed: boolean;
  };
  totals: {
    lines: HarvestLineDto[];
    headline: HarvestLineDto | null;
    first_date: string | null;
    last_date: string | null;
    picking_days: number;
    records: number;
  };
  days_to_first_pick: number | null;
  peers: Array<{
    cycle_id: string;
    name: string | null;
    start_date: string | null;
    picked_by_this_day: number;
    finished_on: number;
    unit: string;
  }>;
  forecast: HarvestForecastDto | null;
  /**
   * Why there is no forecast. Shown to the grower as it is: a
   * missing number with no reason reads as a broken screen, and
   * "not enough history" is a fact about their farm they can act
   * on by finishing another cycle.
   */
  forecast_unavailable_because: string | null;
};

/**
 * Per-step payload for createDailyRecord. Backend validates per
 * event_type — see CreateFlockEventRequest::withValidator for the
 * specifics. The TypeScript shape stays permissive so each step
 * component can compose what it needs.
 */
/**
 * What is in the pond, what to feed it, and how the feed is
 * converting.
 *
 * EVERY BLOCK CARRIES ITS OWN CAVEATS, as strings the server writes
 * and the client shows verbatim. That is not politeness: a standing
 * biomass figure rests on a fish count nobody can verify, because a
 * dead fish sinks and is never counted, and a farmer who acts on the
 * number without that caveat feeds a pond for fish that are not
 * there. The caveat belongs next to the number, not in a tooltip.
 */
export type FishSpeciesOptionDto = {
  code: string;
  label: string;
  /** Null for 'custom', where the farmer supplies the figure. */
  oxygen_floor_mg_l: number | null;
  note: string | null;
};

export type PondBiomassDto = {
  batch: {
    id: string;
    name: string | null;
    stocked: number | null;
    estimated_now: number | null;
    days_in: number | null;
  };
  pond: {
    id: string;
    name: string;
    species: string | null;
    species_label: string | null;
  } | null;
  biomass:
    | { available: false; missing: string[] }
    | {
        available: true;
        average_g: number;
        count: number;
        /** 'estimated' in a pond, always. See the type docblock. */
        count_basis: 'estimated' | 'counted';
        standing_kg: number;
        stage: string;
        sample_age_days: number | null;
        sample_is_stale: boolean;
        ration: {
          low_kg: number;
          high_kg: number;
          percent_low: number;
          percent_high: number;
          guidance: string;
        } | null;
        caveats: string[];
      };
  conversion:
    | { available: false; reason: string }
    | {
        available: true;
        ratio: number;
        /** 'apparent'. A true FCR needs the weight of fish that died. */
        basis: string;
        feed_kg: number;
        gain_kg: number;
        alarming: boolean;
        reading: string;
        caveat: string;
      };
  /**
   * The harvest count against what the records predicted.
   *
   * Present only on a closed batch. The one moment a pond tells the
   * truth about how many fish were in it.
   */
  reconciliation: PondReconciliationDto | null;
  /**
   * The same figures for the last closed batch in this pond.
   *
   * The reason the reconciliation is worth computing: the closed
   * cycle cannot be changed, and the live one can.
   */
  previous_batch:
    | (PondReconciliationDto & { id: string; name: string | null; closed_at: string | null })
    | null;
  weigh_ins: {
    date: string;
    average_g: number;
    sample_count: number | null;
    sample_total_kg: number | null;
    /** False when the stored average contradicts the stored sample. */
    consistent: boolean;
  }[];
  feed_kg: number;
  /** Already recorded today, so a twice-a-day feeder does not double-log. */
  fed_today_kg: number;
  window_days: number;
};

export type PondReconciliationDto = {
  placed: number;
  /** What the records believed was left. */
  estimated: number;
  /** What was actually counted out. */
  counted: number;
  /** counted - estimated. Negative means the estimate ran high. */
  drift: number;
  drift_pct: number;
  survival_pct: number;
  /** Fish that died without ever being recorded. */
  unrecorded_losses: number;
  direction: 'tracked' | 'over_estimated' | 'under_estimated';
  tracked_closely: boolean;
  severe: boolean;
  /** One paragraph saying what to do about it. Shown verbatim. */
  reading: string;
};

export type CreateDailyRecordPayload = {
  event_type: DailyRecordEventType;
  /** Override the implicit "today"; format YYYY-MM-DD. */
  record_date?: string;
  /** Override now(); ISO timestamp. */
  occurred_at?: string;
  /** Defaults to flock.pen_id server-side. */
  pen_id?: string;
  /** feed/water/weight — numeric quantity. */
  quantity?: number;
  /** kg / liters / g / ml, etc. */
  unit?: string;
  /** For currency-bearing future events (sale, etc.). */
  amount?: number;
  currency?: string;
  /** mortality/sale — count of birds removed. */
  birds_delta?: number;
  /** Free-text user note. */
  note?: string;
  /** Event-specific structured data — see backend per-type validators. */
  payload?: Record<string, unknown>;
};

/**
 * Editable fields on a saved record. Backend freezes the bird-math
 * fields (event_type, birds_delta, bird_count payload counts) so
 * the audit trail and flock.current_birds stay coherent — UI should
 * only expose descriptive fields here.
 */
export type UpdateDailyRecordPayload = {
  note?: string;
  unit?: string;
  quantity?: number;
  moment?: 'morning' | 'evening' | 'entire_day';
  item_type?: string;
  item_brand?: string;
  payload?: Record<string, unknown>;
};

/**
 * Soft warnings the server returns alongside a successful POST.
 * Drives the "Are you sure?" red text on each step. Severity is
 * advisory — the record was saved either way.
 */
export type DailyRecordWarning = {
  code: string;
  message: string;
  severity?: 'info' | 'warning';
  context?: Record<string, unknown>;
};

/**
 * One day in the calendar endpoint response. The UI uses
 * `recordCount > 0` to colour days light-green. `eventTypes` lets
 * us show a tooltip "Logged: feed, water" if we want.
 */
// ─────────────  Pen dashboard DTOs ─────────────

/**
 * Full payload returned by GET /pens/{id}/dashboard. Every cycle card on
 * the home and cycle-detail pages reads from this single response. The
 * `cards` map is keyed by card name (matches the backend's
 * PenDashboardService::cards iteration order).
 */
export type PenDashboardDto = {
  pen: {
    id: string;
    name: string;
    penType: string | null;
    capacity: number | null;
    houseCode: string | null;
    isActive: boolean;
  };
  flock: {
    id: string;
    name: string | null;
    breed: string;
    productionType: 'broiler' | 'layer' | 'mixed';
    placedBirds: number;
    currentBirds: number;
    ageDays: number;
    startDate: string;
    validUntil: string | null;
    isActive: boolean;
  } | null;
  viewMode: 'easy' | 'expert';
  window: {
    days: number;
    from: string;
    to: string;
  };
  cards: PenDashboardCards;
  message?: string;        // present only when flock is null
};

export type PenDashboardCards = {
  feed?: FeedCardDto;
  water?: WaterCardDto;
  mortality?: MortalityCardDto;
  birdsSold?: BirdsSoldCardDto;
  weight?: WeightCardDto;
  eggCollection?: EggCollectionCardDto;
  eggSize?: EggSizeCardDto;
  eggWeight?: EggWeightCardDto;
  vaccination?: VaccinationCardDto;
  harvestForecast?: HarvestForecastCardDto;
  peerBenchmark?: PeerBenchmarkCardDto;
  costProjection?: CostProjectionCardDto;
};

/**
 * Cost projection — the finance twin of the peer/harvest cards.
 * Backend statuses map 1:1 to display copy so the UI never invents
 * numbers when the projector refused:
 *
 *   projected       — burn-per-day extrapolated to a cycle total.
 *   burn_only       — layers (no fixed market age); burn rate only.
 *   cycle_end       — past the breed's target age; show current as final.
 *   too_early       — < 3 days in; wait for the burn to stabilise.
 *   mixed_currency  — ledger mixes currencies; totals per-currency, no single sum.
 *   no_data         — no expenses AND no placement cost.
 */
export interface CostProjectionCardDto extends Omit<DashboardCardBase, 'window'> {
  key: 'costProjection';
  summary: {
    status: 'projected' | 'burn_only' | 'cycle_end' | 'too_early' | 'mixed_currency' | 'no_data';
    totalsByCurrency: Array<{ currency: string; spent: number }>;
    /** Set only on single-currency flocks. Null when mixed. */
    primaryCurrency: string | null;
    totalSpent: number | null;
    daysElapsed: number;
    daysRemaining: number | null;
    burnPerDay: number | null;
    projectedTotal: number | null;
    projectedPerBird: number | null;
    currentPerBird: number | null;
    expectedCycleDays: number | null;
    note: string;
  } | null;
  window?: DashboardCardBase['window'];
  series?: unknown;
}

/**
 * Broiler-only harvest-day projection. The `status` on `summary`
 * describes what the backend could / couldn't compute so the frontend
 * chooses copy honestly:
 *
 *   projected           — enough weigh-ins to fit a growth rate; projectedMarketAgeDays is set.
 *   ready               — birds already at/above target; harvest window is now.
 *   no_growth           — flat or declining weight trend; refuses to project.
 *   insufficient_history — only one weigh-in (or two same-day); needs more.
 *   no_weight           — no weight readings yet.
 *   no_target           — no breed market-weight target on file.
 *   beyond_horizon      — projection would exceed 90 days; suppress the date but still surface the rate.
 */
export interface HarvestForecastCardDto extends Omit<DashboardCardBase, 'window'> {
  key: 'harvestForecast';
  summary: {
    status: 'projected' | 'ready' | 'no_growth' | 'insufficient_history' | 'no_weight' | 'no_target' | 'beyond_horizon' | 'unavailable';
    projectedMarketAgeDays: number | null;
    daysRemaining: number | null;
    growthRateGPerDay: number | null;
    /** Breed-published expected daily gain at the current age. Null when
        no benchmark curve is available for this breed. Present since the
        rate-unification pass — older backends omit these three fields. */
    breedRateGPerDay?: number | null;
    projectedMarketAgeAtBreedRateDays?: number | null;
    daysRemainingAtBreedRate?: number | null;
    /** True when a consecutive pair of weigh-ins shows the birds losing
        weight. Broilers don't shrink — the frontend renders a
        "confirm these entries" nudge when this is true. */
    hasWeightAnomaly?: boolean;
    currentWeightG: number | null;
    targetWeightG: number | null;
    breedMarketAgeDays: number | null;
    /** Days ahead (-) or behind (+) the breed's typical market age. Null when the breed lacks a market-age standard. */
    deltaVsBreedDays: number | null;
    note: string;
  } | null;
  window?: DashboardCardBase['window'];
  series?: unknown;
}

/** One past cycle's snapshot at the same bird age the live flock is at now. Every field except birdAge/asOfDate is nullable so the UI never invents numbers. */
export interface PeerSnapshotDto {
  flockId: string;
  flockName: string;
  birdAge: number;
  asOfDate: string;
  cumulativeFeedKg: number | null;
  avgWeightG: number | null;
  latestWeightDate: string | null;
  birdCount: number;
  fcr: number | null;
  mortalityPct: number | null;
}

/**
 * Peer-benchmark card: compares this cycle against the farmer's own
 * past cycles of the same breed at the same bird age. Every peer
 * number is a real measurement from a real completed cycle. Comparisons
 * only render for metrics where the current cycle AND at least one
 * peer both have data.
 */
export interface PeerBenchmarkCardDto extends Omit<DashboardCardBase, 'window'> {
  key: 'peerBenchmark';
  summary: {
    birdAge: number;
    sampleSize: number;
    peers: PeerSnapshotDto[];
    current: {
      fcr: number | null;
      avgWeightG: number | null;
      mortalityPct: number | null;
    } | null;
    peerMedian: {
      fcr: number | null;
      avgWeightG: number | null;
      mortalityPct: number | null;
      fcrPeers: number;
      weightPeers: number;
      mortalityPeers: number;
    } | null;
    comparisons: {
      fcr: PeerComparisonDto | null;
      weight: PeerComparisonDto | null;
      mortality: PeerComparisonDto | null;
    } | null;
  } | null;
  window?: DashboardCardBase['window'];
  series?: unknown;
}

export interface PeerComparisonDto {
  status: 'better' | 'in_line' | 'worse';
  deltaPct: number;
  note: string;
}

/** Common envelope every card extends. */
export interface DashboardCardBase {
  key: string;
  state: 'empty' | 'partial' | 'ready';
  window: { days: number; from: string; to: string };
  insights: string[];
}

/** Daily/expert series shape used by feed/water/mortality/eggs. */
export type DashboardSeries =
  | {
      mode: 'easy';
      daily: Array<{ date: string; value: number | null }>;
      lastRecordDate?: string | null;
      daysSinceLastRecord?: number | null;
    }
  | {
      mode: 'expert';
      morning: Array<{ date: string; value: number | null }>;
      evening: Array<{ date: string; value: number | null }>;
      lastRecordDate?: string | null;
      daysSinceLastRecord?: number | null;
    }
  | {
      mode: 'daily';
      daily: Array<{ date: string; value: number | null }>;
    };

export type FeedCardDto = DashboardCardBase & {
  summary: {
    fcr: number | null;
    /** Backend benchmark — 'excellent' | 'good' | 'fair' | 'poor' etc. */
    rating: string | null;
    ratingLabel: string | null;
    /** % vs benchmark — positive = worse, negative = better. */
    deltaPct: number | null;
    metric: 'fcr' | 'kg_per_bird' | string;
    productionType: 'broiler' | 'layer' | 'mixed';
    unit: string;
    itemType: string | null;
    itemBrand: string | null;
    lifetimeTotal: number | null;
  };
  /**
   * The breed benchmark this verdict was measured against.
   *
   * `confidence` matters as much as `target` does. A Cobb 500 curve is
   * lifted from the breeder's own manual and is fair to judge tightly;
   * the dual-purpose curves are measured in one on-station trial under
   * intensive feeding; the cockerel curves are reasoned from adjacent
   * data because nobody publishes a cockerel standard at all. Telling
   * a farmer their flock is "poor" without saying which of those three
   * they are being compared with is how you lose their trust in the
   * numbers that are solid.
   */
  benchmark?: {
    stageLabel: string | null;
    target: number | null;
    thresholds?: { excellentMax: number; goodMax: number; fairMax: number } | null;
    targetWeightG?: number | null;
    targetLayRatePct?: number | null;
    source?: string | null;
    confidence?: 'manual' | 'trial' | 'derived' | null;
    isIndicative?: boolean | null;
    /** One sentence to show beside the verdict, or null when it needs none. */
    caveat?: string | null;
  } | null;
  breed?: string | null;
  weeksInLay?: number | null;
  series: DashboardSeries;
};

export type WaterCardDto = DashboardCardBase & {
  summary: {
    avgMlPerBirdPerDay: number | null;
    unit: string;
    lifetimeTotal: number | null;
  };
  series: DashboardSeries;
};

export type MortalityCardDto = DashboardCardBase & {
  summary: {
    totalDead: number;
    rate: number | null;       // percent
    rateLabel: string | null;  // "healthy" | "watch" | "concerning"
    primaryCause: string | null;
    placedBirds: number;
    currentBirds: number;
  };
  series: DashboardSeries;
};

export type BirdsSoldCardDto = DashboardCardBase & {
  summary: {
    totalSold: number;
    percentOfFlock: number | null; // 0–100
    revenue: number | null;
    currency: string | null;
    placedBirds: number;
  };
  series: DashboardSeries;
};

export type WeightCardDto = DashboardCardBase & {
  summary: {
    latestAvgWeightKg: number | null;
    status: string; // 'good' | 'flat' | 'poor'
    statusLabel: string; // "[good]" | "[flat]" | "[poor]"
    trend: string; // 'up' | 'flat' | 'down'
  };
  series: DashboardSeries;
};

/**
 * Each egg-collection series point ships the day's good count as
 * `value` AND the raw good/damaged breakdown so the card can render
 * the figma's "Good:" + "Damaged:" sub-rows under each Morning /
 * Evening section.
 */
export type EggSeriesPoint = {
  date: string;
  label: string;
  hasRecord: boolean;
  value: number | null;
  good?: number | null;
  damaged?: number | null;
  unit?: string;
};

export type EggCollectionSeries =
  | { mode: 'easy' | 'daily'; daily: EggSeriesPoint[] }
  | { mode: 'expert'; morning: EggSeriesPoint[]; evening: EggSeriesPoint[] };

export type EggCollectionCardDto = DashboardCardBase & {
  summary: {
    dailyAverage: number | null;
    lifetimeGood: number;
    lifetimeDamaged: number;
    layRate: number | null;
  };
  series?: EggCollectionSeries | null;
};

export type EggSizeCardDto = DashboardCardBase & {
  summary: {
    dominantSize: string | null;
    distribution: Record<string, number> | null;
  };
  series?: DashboardSeries | null;
};

export type EggWeightCardDto = DashboardCardBase & {
  summary: {
    avgWeightG: number | null;
    unit: string;
  };
  series?: DashboardSeries | null;
};

/**
 * The vaccination card is the safety-critical one — fuzzy-matched server
 * side against the farmer's logged vaccination + medication records.
 * Shape mirrors the backend's `Domain\Operations\Dashboard\Cards\VaccinationCard::build`.
 */
export type VaccinationCardDto = DashboardCardBase & {
  summary: {
    completed: number;
    totalScheduled: number;
    overdue: number;
    criticalOverdue: number;
    dueToday: number;
    upcoming: number;
    todayKey: string;
    nextDue: VaccinationItemDto | null;
    offScheduleCount: number;
  };
  items: VaccinationItemDto[];
  offSchedule?: VaccinationOffScheduleItemDto[];
  suggestions?: VaccinationSuggestionDto[];
};

/**
 * Records the farmer logged that didn't match any schedule row —
 * vaccines/treatments given off-protocol (their own practice).
 * Surfaced as a "Other vaccines you've given" section under the
 * main schedule list.
 */
export type VaccinationOffScheduleItemDto = {
  id: string;
  recordId: string;
  eventType: 'vaccination' | 'treatment' | 'medication';
  name: string;
  recordedDate: string;       // YYYY-MM-DD
  recordedDateLabel: string;  // "Mar 14"
  ageDays: number;            // bird age on the day the record was made
  note: string | null;
};

/**
 * Cross-cycle pattern suggestions — vaccines given off-protocol in
 * 2+ recent closed cycles. Tap "Add to my protocol" to call
 * POST /vaccination-protocol/extras with the suggested fields.
 */
export type VaccinationSuggestionDto = {
  name: string;
  eventType: 'vaccination' | 'treatment' | 'medication';
  ageDays: number;     // bird age the farmer typically gave it
  cycleCount: number;  // distinct past cycles the pattern was seen in
};

/**
 * One row of a flock's materialized protocol.
 *
 * Mirrors FlockVaccinationScheduleController::index. `kind` is the
 * backend's own word ('vaccine' / 'treatment' / 'medication'), not the
 * record event type, and `altNames` holds what farmers actually say:
 * "Oxytet", "Vitalyte", "Amprolium".
 */
export type FlockScheduleItemDto = {
  id: string;
  kind: string;
  name: string;
  diseaseTarget: string | null;
  vaccineStrain: string | null;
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

/**
 * Per-farm protocol extras — vaccines the farm added on top of the
 * global protocol. Returned by GET /vaccination-protocol/extras.
 */
export type FarmExtraVaccinationDto = {
  id: string;
  farmId: string;
  productionType: string;
  breedId: string | null;
  kind: string;
  name: string;
  diseaseTarget: string | null;
  ageDays: number;
  windowDays: number;
  critical: boolean;
  method: string | null;
  dosage: string | null;
  notes: string | null;
  createdAt?: string;
};

export type FarmExtraVaccinationPayload = {
  name: string;
  kind?: 'vaccination' | 'treatment' | 'medication';
  age_days: number;
  window_days?: number;
  critical?: boolean;
  disease_target?: string | null;
  method?: string | null;
  dosage?: string | null;
  production_type?: ProductionType | 'mixed' | 'all';
  source_record_id?: string | null;
  notes?: string | null;
};

export type VaccinationItemDto = {
  id: string;
  kind: string;
  name: string;
  diseaseTarget: string | null;
  vaccineStrain: string | null;
  method: string | null;
  dosage: string | null;
  /** Newcastle / Gumboro / Marek's class — flagged red when overdue. */
  critical: boolean;
  ageDays: number;
  scheduledDate: string;          // YYYY-MM-DD
  scheduledDateLabel: string;     // "Mar 14"
  windowDays: number;
  status: 'completed' | 'today' | 'overdue' | 'upcoming' | 'skipped';
  isToday: boolean;
  /** Negative = past, 0 = today, positive = future. */
  daysFromToday: number;
  completedAt: string | null;
  completedSource: string | null;
  completedRecordId: string | null;
  skipped: boolean;
  skipReason: string | null;
  notes: string | null;
};

export type DailyRecordCalendarDay = {
  date: string;                // YYYY-MM-DD
  recordCount: number;
  eventTypes: DailyRecordEventType[];
};

/**
 * The full guidance blob — per-section thresholds, last-entry
 * snapshots, and pre-input messages. Schema mirrors
 * DailyRecordGuidanceService::computeFor.
 */
export type DailyRecordGuidance = {
  flock: {
    id: string;
    production_type: 'broiler' | 'layer' | 'mixed';
    current_birds: number;
    placed_birds: number;
    current_age_days: number;
    current_age_weeks: number;
    cycle_weeks: number;
    start_date: string | null;
    timezone: string;
  };
  lookback_days: number;
  generated_at: string;
  sections: {
    feed: GuidanceSection;
    water: GuidanceSection;
    vaccination: GuidanceSection;
    treatment: GuidanceSection;
    bird_count: GuidanceSection;
    weight: GuidanceSection;
    eggs: GuidanceSection;
    egg_size: GuidanceSection;
  };
};

export type GuidanceSection = {
  enabled: boolean;
  living_birds?: number;
  history_days?: number;
  sample_size?: number;
  unit?: string;
  usual_quantity?: { low: number; high: number; avg: number } | null;
  last_entry?: Record<string, unknown> | null;
  messages: GuidanceMessage[];
};

export type GuidanceMessage = {
  code: string;
  text: string;
  context?: Record<string, unknown>;
};

// ────────────── Preferences DTOs ──────────────

/**
 * Farm-level settings. Affects every member of the farm. Mutating
 * requires settings.update; reading requires settings.view (both
 * bypassed by owner/manager). The `dailyRecordConfig` is the HARD
 * CEILING for what data the farm captures.
 */
export type FarmSettingsDto = {
  id: string;
  farmId: string;
  dailyRecordPreset: 'easy' | 'expert' | 'custom';
  dailyRecordConfig: Record<string, Record<string, boolean>>;
  notificationConfig: Record<string, boolean>;
  metadata?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
};

/**
 * User-level preferences for the current user on the current farm.
 * `dailyRecord` is what THE USER wants. `farmDailyRecord` is what the
 * FARM allows (the ceiling). `effectiveDailyRecord` is the AND — what
 * actually shows up in the UI. The backend already computes it so the
 * client doesn't have to.
 */
export type MyPreferencesDto = {
  id: string;
  userId: string | number;
  farmId: string;
  viewMode: 'easy' | 'expert';
  dailyRecordPreset: 'easy' | 'expert' | 'custom';
  dailyRecord: DailyRecordPrefs;
  farmDailyRecord: Record<string, Record<string, boolean>> | null;
  effectiveDailyRecord: DailyRecordPrefs;
  dashboard: { cards: Record<string, boolean> };
  finance: { enabled: boolean };
  notifications: Record<string, boolean>;
  notificationOverrides?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
};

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

// ────────────── Team / staff-invites DTOs ──────────────

export type FarmMemberDto = {
  userId: string | number;
  name: string;
  email: string;
  phone?: string | null;
  role: FarmRole;
  status: 'invited' | 'active' | 'suspended' | 'removed';
  permissions?: Record<string, true> | null;
  invitedAt?: string | null;
  joinedAt?: string | null;
};

export type StaffInviteDto = {
  id: string;
  farmId: string;
  email: string;
  role: FarmRole;
  permissions?: Record<string, true> | null;
  status: 'invited' | 'accepted' | 'revoked' | 'expired';
  expiresAt?: string | null;
  acceptedAt?: string | null;
  invitedByUser?: { id: number | string; name: string };
  acceptedByUser?: { id: number | string; name: string };
  createdAt?: string | null;
};

export type InvitePreviewDto = {
  invite: StaffInviteDto;
  farm: FarmDto | null;
  nextAction: { type: 'login' | 'register' | 'accept'; userExists?: boolean };
};

/* ───────────────────────── Pen climate (PENKEEP IoT) ───────────────────────── */

/**
 * Single temperature zone reading. The PENKEEP unit has three of these
 * (left / middle / right) so the page can flag a stratified pen — a
 * cold left side often means a draught the user can act on.
 */
export type PenClimateZone = {
  /** Current temperature, in the unit below. */
  current: number;
  /** User-set minimum threshold; below this triggers the heater. */
  min: number;
  /** User-set maximum threshold; above this is over-heat. */
  max: number;
  /** Derived bucket the device sends so the UI doesn't re-compute. */
  status: 'low' | 'normal' | 'high';
  /** Whether the heater wired to this zone is currently energised. */
  heaterOn: boolean;
  unit: 'celsius' | 'fahrenheit';
};

export type PenClimateRelay = {
  id: string;          // 'T1' | 'T2' | 'T3' (or labelled)
  label?: string;      // e.g. "Brooder", "Curtain motor"
  on: boolean;
};

export type FlockReportSummary = {
  flock: {
    id: string;
    penId: string | null;
    productionType: string;
    breed: string;
    startDate: string | null;
    archivedAt: string | null;
    placedBirds: number;
    currentBirds: number;
    placementCost: number;
    currency: string;
  };
  summary: {
    daysElapsed: number;
    birdsPlaced: number;
    birdsNow: number;
    mortalityCount: number;
    mortalityPct: number;
    /**
     * How mortality was derived. `events` = summed mortality entries.
     * `bird_count_delta` = inferred from the drop between birds placed
     * and the latest bird_count snapshot. UI should label the KPI so
     * the reader isn't misled about how the number was computed.
     */
    mortalitySource?: 'events' | 'bird_count_delta';
    soldCount: number;
    feedKg: number;
    weightGainKg: number;
    /** Per-bird gain in grams (latest weigh-in minus earliest). Null when
        only one weigh-in exists or no gain is measurable. */
    gainPerBirdG?: number | null;
    /** Latest per-bird weight in grams — used by the growth-verdict rating. */
    latestAvgBirdWeightG?: number | null;
    /** True when the weight-samples series shows a physiologically-impossible
        drop between consecutive weigh-ins. Frontend can render a
        "confirm these entries" nudge; the backend already emits a
        'data_quality' recommendation in the recommendations list. */
    hasWeightAnomaly?: boolean;
    /** Exact inputs the FCR came from — so a farmer or a bank reader
        can verify the calc by hand. Null when FCR itself is null (no
        FCR to explain the inputs of). Present since the "raw FCR"
        pass; older backends omit it. */
    fcrInputs?: {
      feedKg: number;
      gainKg: number;
      gainPerBirdG: number | null;
      birdCount: number;
      weighInCount: number;
    } | null;
    /** Breed-benchmark rating for the latest bird weight vs the target for
        the flock's actual age. Same shape the dashboard WeightCard uses. */
    weightBenchmark?: {
      rating: 'excellent' | 'good' | 'fair' | 'poor' | 'unavailable';
      ratingLabel: string;
      deltaPct: number | null;
      actualWeightG: number | null;
      targetWeightG: number | null;
      ageDays: number;
      breed: { id: string; name: string; slug: string; company: string | null } | null;
      benchmark: {
        stageLabel: string | null;
        ageWindow: { min: number; max: number };
        source: string | null;
      } | null;
    } | null;
    fcr: number | null;
    eggsCollected: number;
    revenue: number;
    /** See RevenueCompleteness — caveats the margin below. */
    revenueCompleteness?: RevenueCompleteness;
    expenses: number;
    placementCost: number;
    totalCost: number;
    margin: number;
    /**
     * Total correction entries across all event types on this cycle.
     * When > 0 the Reports page surfaces a subtle "N corrections
     * applied" chip so a bank/co-op reader knows to check the CSV for
     * the reasons. Aggregations in the summary already use the NET
     * (original + correction).
     */
    correctionsCount?: number;
  };
  /**
   * Discriminated by `available` — a false flag means the pen had no
   * PENKEEP or no readings during the cycle, and the reason explains
   * why so the UI can render an honest empty state instead of zeros.
   */
  climate:
    | {
        available: false;
        reason: string;
        window: { from: string; to: string };
        stations?: number;
        sampleIntervalSeconds?: number;
      }
    | {
        available: true;
        window: { from: string; to: string };
        stations: number;
        readingCount: number;
        sampleIntervalSeconds: number;
        /** 0-100: how full the reading stream was vs the theoretical max. */
        coveragePct: number;
        confidence: 'high' | 'medium' | 'low';
        /**
         * True when coverage is high enough to publish breach counts
         * honestly. Below the threshold every derived field
         * (zoneAverages / zoneBreachHours / airQualityBreachHours /
         * humidityAverage / humidityBreachHours) is null, which the
         * UI renders as "—" rather than a misleading "0 h".
         */
        trustworthy?: boolean;
        zoneAverages: {
          left: number | null;
          middle: number | null;
          right: number | null;
        };
        zoneBreachHours: {
          left: { low: number | null; high: number | null };
          middle: { low: number | null; high: number | null };
          right: { low: number | null; high: number | null };
        };
        airQualityBreachHours: { nh3: number | null; co2: number | null };
        humidityAverage: number | null;
        humidityBreachHours: { low: number | null; high: number | null };
        thresholds: {
          nh3PpmMax: number;
          co2PpmMax: number;
          humidityPctMin: number;
          humidityPctMax: number;
          note: string;
        };
        /**
         * Temperature vs the age-based comfort curve. Nested inside
         * climate because it's still climate data — reader flow is:
         * "how did the pen do → drill into temperature specifically →
         * see per-day rating and what to fix". Discriminated by
         * `available` so a pen without PENKEEP or with no readings
         * shows an honest empty state.
         */
        temperatureAdvisory?:
          | {
              available: false;
              reason: string;
            }
          | {
              available: true;
              /** Present when the backend is on the tri-state coverage
                  gate. Older backends omit these fields. */
              coveragePct?: number;
              /** True when 40% ≤ coverage < 60%. Frontend renders a
                  "may shift" badge but still shows the verdict. */
              tentative?: boolean;
              cycleAvgC: number | null;
              dayCounts: {
                excellent?: number;
                good?: number;
                fair?: number;
                poor?: number;
                unavailable?: number;
              };
              verdict: 'excellent' | 'good' | 'fair' | 'poor' | 'unavailable';
              verdictLabel: string;
              recommendation: string | null;
              series: Array<{
                date: string;
                ageDays: number;
                avgC: number;
                minC: number;
                maxC: number;
                readings: number;
                target: { min: number; max: number; mid: number } | null;
                rating: 'excellent' | 'good' | 'fair' | 'poor' | 'unavailable';
                ratingLabel: string;
                deltaC: number | null;
              }>;
            };
      };
  timeline: Array<{
    date: string;
    feedKg: number;
    mortality: number;
    eggs: number;
    expense: number;
    revenue: number;
    birdCountSnapshot: number | null;
  }>;
  breakdown: Array<{
    eventType: string;
    events: number;
    /** Number of correction (reversal) rows on this event type. */
    corrections?: number;
    totalAmount: number;
    totalQuantity: number;
  }>;
  /**
   * Per-vaccine log for the vaccination table on the report page.
   * Empty array when the cycle has no vaccinations. Original rows
   * only — correction / voided entries are excluded so bank readers
   * see the actual schedule.
   */
  vaccinations?: Array<FlockReportDetailedEntry>;
  /** Per-treatment log — antibiotics, coccidiostats, supplements. */
  treatments?: Array<FlockReportDetailedEntry>;
  /**
   * Disease checks the farmer explicitly approved for this report.
   *
   * OPT-IN PER CHECK. Nothing from the disease checker appears in a
   * report unless the farmer looked at the result, judged it against
   * their own birds, and chose to include it — this is a document a
   * lender reads as the farmer's own statement. Inconclusive results
   * are excluded by the server regardless of the flag.
   *
   * Undefined on older API builds; treat as empty.
   */
  diagnoses?: Array<{
    id: string;
    /** ISO timestamp of the check. */
    date: string | null;
    /** What the tool suggested. Never null here — refusals are filtered out. */
    disease: string | null;
    /** Percentage, e.g. 96.4. */
    confidence: number | null;
    /** The farmer's own verdict, which travels WITH the prediction. */
    farmerVerdict: 'agreed' | 'disagreed' | 'unsure' | null;
    /** What the farmer said it actually was, when they disagreed. */
    actualDisease: string | null;
    treatment: string | null;
  }>;
  /**
   * Punch list generated from the cycle's actual numbers. Each entry
   * names a specific problem, what to do about it, and whether the
   * fix is still actionable in the current cycle or a lesson for the
   * next placement. Ordered by severity when the backend builds it.
   */
  recommendations?: Array<{
    topic: string;
    severity: 'high' | 'medium' | 'low';
    headline: string;
    action: string;
    timing: 'current_cycle' | 'next_cycle';
  }>;
};

/**
 * Row in the vaccination / treatment tables. Same shape for both —
 * item_type carries the vaccine or drug name, item_brand its brand,
 * birdsDelta records "how many birds received it" for a treatment
 * given to a subset of the flock.
 */
export type FlockReportDetailedEntry = {
  id: string;
  recordDate: string | null;
  occurredAt: string | null;
  itemType: string | null;
  itemBrand: string | null;
  quantity: number | null;
  unit: string | null;
  birdsDelta: number | null;
  amount: number | null;
  currency: string | null;
  note: string | null;
};

/**
 * One row in the alerts list. Backend dedupes on (flock, rule) so
 * each visible alert represents a distinct problem; refreshing an
 * active alert just bumps lastSeenAt.
 */
export type FlockAlertDto = {
  id: string;
  farmId: string;
  flockId: string;
  penId: string | null;
  ruleKey: string;
  topic: string;
  severity: 'critical' | 'high' | 'medium' | 'info';
  headline: string;
  detail: string;
  evidence: Record<string, unknown> | null;
  status: 'active' | 'resolved' | 'dismissed';
  firedAt: string | null;
  lastSeenAt: string | null;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  dismissedAt: string | null;
  dismissedReason: string | null;
  userFeedback: 'helpful' | 'false_alarm' | null;
  createdAt?: string;
  updatedAt?: string;
};

/** Meta the list endpoint returns alongside the paginated alerts. */
export type AlertListMeta = {
  total: number;
  perPage: number;
  currentPage: number;
  lastPage: number;
  /**
   * Count of active alerts on the current farm, independent of the
   * filter — drives the unread badge on the topbar bell.
   */
  activeCount: number;
};

export type SupportThreadStatus = 'open' | 'pending' | 'resolved' | 'closed';

export interface SupportThreadDto {
  id: string;
  subject: string;
  subjectType: string;
  subjectId: string | null;
  openedBy: { type: string; id: string };
  farmId: string | null;
  assignedAdminUserId: number | null;
  status: SupportThreadStatus;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  tags: string[] | null;
  lastMessageAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  messagesCount?: number;
}

export interface SupportMessageDto {
  id: string;
  threadId: string;
  author: { type: string; id: string };
  body: string;
  isInternal: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type SupportThreadListMeta = {
  currentPage: number;
  perPage: number;
  total: number;
  lastPage: number;
};

/**
 * Expense categories — must match `Expense::categories()` server-side.
 * Adding a new one requires a paired backend change; the store request
 * validates against the same list and will 422 otherwise.
 */
export type ExpenseCategory =
  | 'birds' | 'feed' | 'vaccine' | 'treatment' | 'fuel' | 'utilities'
  | 'repairs' | 'wages' | 'equipment' | 'transport' | 'other';

export interface ExpenseDto {
  id: string;
  farmId: string;
  /** Null on a farm-wide cost — see createExpense's flock_id. */
  flockId: string | null;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  expenseDate: string | null;
  vendor: string | null;
  description: string | null;
  receiptUrl: string | null;
  createdByUserId: number | null;
  createdByName?: string | null;
  flockName?: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  voidedByUserId: number | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Per-cycle P&L payload. Every "amount" field is in the flock's
 * `primaryCurrency` (farm default, currently NGN). Rows logged in a
 * different currency are surfaced in the `secondaryCurrencies` arrays
 * so nothing gets silently converted or double-counted.
 */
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
  placement: {
    cost: number;
    currency: string;
    note: string;
  };
  expenses: {
    primaryCurrency: string;
    totalPrimary: number;
    byCategory: Array<{ category: ExpenseCategory; amount: number; count: number }>;
    secondaryCurrencies: Array<{ currency: string; amount: number }>;
    entryCount: number;
  };
  inlineCosts: {
    primaryCurrency: string;
    totalPrimary: number;
    byEvent: Array<{ eventType: string; currency: string; amount: number; count: number }>;
    note: string;
  };
  revenue: {
    primaryCurrency: string;
    totalPrimary: number;
    salesCount: number;
    birdsSold: number;
    secondaryCurrencies: Array<{ currency: string; amount: number }>;
    /**
     * Whether the revenue figure is complete. Birds can be recorded as
     * sold through the daily bird-count step, which captures the count
     * but not necessarily a price — when that happens the margin is a
     * floor, not a final result, and the UI must say so.
     */
    completeness?: RevenueCompleteness;
  };
  summary: {
    currency: string;
    placementCost: number;
    operatingExpenses: number;
    inlineDailyRecordCosts: number;
    totalCost: number;
    revenue: number;
    margin: number;
    note: string;
  };
  recentExpenses: ExpenseDto[];
}

/**
 * Emitted by the backend alongside every revenue figure. Drives the
 * "this margin is incomplete" caveat so an unlogged-revenue loss is
 * never presented as a real one — including in the PDF a farmer hands
 * to a loan officer.
 */
export interface RevenueCompleteness {
  birdsSoldTotal: number;
  birdsSoldPriced: number;
  birdsSoldUnpriced: number;
  hasUnpricedSales: boolean;
  /** Human-readable explanation; null when revenue is complete. */
  note: string | null;
}

/**
 * One row in the money-in ledger.
 *
 * Two record shapes surface here, which is why `source` exists:
 *   'sale'       — a proper sale record: birds AND money together
 *   'bird_count' — written by the daily-record wizard's Sold field,
 *                  which captures the count and only optionally a price
 *
 * `amount` is null (not 0) when no price is on file. That distinction —
 * "not priced yet" vs "sold for nothing" — is what drives `needsPricing`
 * and the incomplete-margin warnings across Finance and Reports.
 */
export interface SaleRow {
  id: string;
  source: 'sale' | 'bird_count';
  flockId: string;
  flockName: string | null;
  recordDate: string | null;
  birds: number;
  amount: number | null;
  currency: string | null;
  pricePerBird: number | null;
  needsPricing: boolean;
  note: string | null;
  createdByName: string | null;
  createdAt: string | null;
}

export type SaleListMeta = {
  total: number;
  perPage: number;
  currentPage: number;
  lastPage: number;
};

export type ExpenseListMeta = {
  total: number;
  perPage: number;
  currentPage: number;
  lastPage: number;
  /**
   * Sum of the CURRENT PAGE's expenses per currency. A farm mixing
   * currencies (rare — imported drugs in USD alongside NGN feed) will
   * see two rows here; the frontend renders them side-by-side rather
   * than pretending to add them.
   */
  pageTotals: Array<{ currency: string; amount: number }>;
};

export type FlockClimateReadingRow = {
  id: number | string;
  readingAt: string;
  deviceId: string | null;
  stationLabel: string | null;
  zones: {
    left: { temp: number; status: 'low' | 'normal' | 'high' | ''; heaterOn: boolean };
    middle: { temp: number; status: 'low' | 'normal' | 'high' | ''; heaterOn: boolean };
    right: { temp: number; status: 'low' | 'normal' | 'high' | ''; heaterOn: boolean };
  };
  humidity: number;
  aqi: number;
  nh3Ppm: number;
  co2Ppm: number;
  /**
   * The water probes, for a pond.
   *
   * The API has shipped these since the sensor columns landed on
   * 2026-12-04, and no client has ever read them, so a fish farm
   * with a paired unit had its oxygen readings arriving and going
   * nowhere. Same shape of gap as pens.fish_species.
   *
   * Nullable because a poultry unit has no water probes at all, and
   * because a pond unit may carry only some of them. Null means no
   * probe, which is not the same as a reading of zero: zero
   * dissolved oxygen is a dead pond, and must never be printed by
   * a missing sensor.
   */
  waterTempC: number | null;
  doMgL: number | null;
  waterPh: number | null;
  battery: { pct: number; voltage: number };
  socketOn: boolean;
};

export type FlockClimateReadingsResponse = {
  flock: { id: string; penId: string; startDate: string | null };
  window: { from: string; to: string };
  rows: FlockClimateReadingRow[];
  meta: { total: number; perPage: number; currentPage: number; lastPage: number };
};

export type PenClimateDeviceInfo = {
  deviceId: string;
  type: 'penkeep';
  version: string;          // firmware version
  serialNumber: string | null;
  status: 'online' | 'offline';
  lastSeenAt: string;       // ISO
};

export type PenClimateReading = {
  timestamp: string;
  zones: { left: PenClimateZone; middle: PenClimateZone; right: PenClimateZone };
  humidity: { value: number; unit: '%RH'; status: 'low' | 'normal' | 'high' };
  airQuality: {
    aqi: number;
    nh3Ppm: number;
    co2Ppm: number;
    status: 'good' | 'moderate' | 'poor' | 'error' | 'stabilising';
  };
  battery: {
    level: number;          // 0–100
    voltage: number;
    charging: boolean;
    healthPct: number;      // 0–100
  };
  network: {
    ssid: string;
    signal: 'excellent' | 'good' | 'fair' | 'poor';
    ipAddress: string;
  };
  location: { lat: number; lon: number } | null;
  relays: PenClimateRelay[];
  socket: { on: boolean };
};

/**
 * One physical measurement station inside a pen. Large houses can host
 * several PENKEEPs (front / middle / back). Small pens have exactly
 * one — the UI renders that as a single card without station chrome.
 */
export type PenClimateStation = {
  /** Farmer-facing name for the physical spot. Null on single-device pens. */
  stationLabel: string | null;
  /** Render order (0 = leftmost). Null on single-device pens. */
  stationOrder: number | null;
  device: PenClimateDeviceInfo;
  /** null when this station has never sent a reading. */
  current: PenClimateReading | null;
};

export type PenClimateDto = {
  pen: { id: string; name: string };
  /** One entry per PENKEEP paired with this pen, in station-order. */
  stations: PenClimateStation[];
  subscription: {
    startDate: string;
    endDate: string;
    daysRemaining: number;
  } | null;
  /** Flock age in days, when an active flock is in this pen. */
  flockAgeDays: number | null;
  /**
   * @deprecated Use `stations[0].device`. Retained during the multi-
   * station rollout so a cached bundle doesn't break for one deploy.
   */
  device?: PenClimateDeviceInfo | null;
  /**
   * @deprecated Use `stations[0].current`. See `device` above.
   */
  current?: PenClimateReading | null;
};
