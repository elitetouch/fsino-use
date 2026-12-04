/**
 * A stand-in for the real API so the offline path can be exercised
 * with a working session and real-looking data.
 *
 * Without this there was no way to reproduce "loads offline but shows
 * zero" — a made-up token gets a genuine 401 from production, so every
 * local probe ran with an empty cache and the symptom never appeared.
 */
import { createServer } from 'node:http';

const FARM = {
  id: 'farm-1',
  accountId: 'acct-1',
  name: 'Vini Integrated Farm',
  isActive: true,
  primaryProduction: 'broiler',
  vertical: 'poultry',
  membership: { role: 'owner', permissions: {} },
};
const FLOCK = {
  id: 'cycle-1',
  name: 'Batch A',
  farmId: 'farm-1',
  penId: 'pen-1',
  currentBirds: 463,
  current_birds: 463,
  placedBirds: 500,
  placed_birds: 500,
  productionType: 'broiler',
  production_type: 'broiler',
  currentAge: 21,
  current_age: 21,
  ageDays: 52,
  startDate: '2026-10-04',
  archivedAt: null,
  writeWindow: { state: 'open' },
};
const PEN = { id: 'pen-1', name: 'Pen 1', farmId: 'farm-1', capacity: 600, currentFlockId: 'cycle-1' };

const routes = (path) => {
  if (path.startsWith('/api/v1/health')) return { ok: true };
  if (path.includes('/members')) {
    return { members: [
      { userId: 2, name: 'Peter Okonmah', email: 'peter@example.com',
        role: 'staff', status: 'active', permissions: { 'flocks.view': true } },
    ] };
  }
  if (path.startsWith('/api/v1/staff-invites')) return { invites: [] };
  if (path.startsWith('/api/v1/farms')) return { farms: [FARM] };
  if (path.startsWith('/api/v1/flocks/') && path.includes('/daily-records/calendar')) return { days: [] };
  // Before the generic /daily-records rule — the real path is
  // /flocks/<id>/daily-records/guidance, so order matters.
  if (path.startsWith('/api/v1/flocks/') && path.includes('guidance')) {
    return {
      flock: { id: FLOCK.id, current_birds: 480, production_type: 'broiler', current_age_days: 21 },
      // All eight sections the DTO declares. A real server sends them
      // all; omitting one here hid a crash rather than avoiding it.
      sections: {
        feed: { enabled: true, messages: [], last_entry: null, unit: 'bags' },
        water: { enabled: true, messages: [], usual_quantity: { low: 40, high: 80, avg: 60 } },
        vaccination: { enabled: true, messages: [] },
        treatment: { enabled: true, messages: [] },
        bird_count: { enabled: true, messages: [], living_birds: 480 },
        weight: { enabled: true, messages: [], usual_quantity: { low: 0.8, high: 1.6, avg: 1.2 } },
        eggs: { enabled: true, messages: [] },
        egg_size: { enabled: true, messages: [] },
      },
    };
  }
  if (path.startsWith('/api/v1/flocks/') && path.includes('/daily-records')) return { records: [] };
  // This cycle's protocol, rows copied from VaccinationProtocolSeeder
  // so the probe exercises the names a real farm actually has.
  if (path.startsWith('/api/v1/flocks/') && path.includes('/vaccination-schedule')) {
    const day = (n) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    return {
      schedule: [
        {
          id: '11111111-1111-4111-8111-111111111111', kind: 'treatment',
          name: 'Glucose + Multivitamin (anti-stress)', diseaseTarget: 'antistress',
          vaccineStrain: null, altNames: ['Vitalyte', 'Stress Pack', 'Anti-stress'],
          method: 'drinking_water', dosage: '50g glucose + 5g multivit per 5 L water',
          ageDays: 1, scheduledDate: day(0), windowDays: 0, critical: false,
          completedAt: null, skipped: false,
        },
        {
          id: '22222222-2222-4222-8222-222222222222', kind: 'vaccine',
          name: 'Newcastle Disease Booster (Lasota)', diseaseTarget: 'newcastle',
          vaccineStrain: 'Lasota', altNames: ['Lasota', 'NDV Lasota'],
          method: 'drinking_water', dosage: '1 dose per bird in withdrawn water',
          ageDays: 10, scheduledDate: day(-1), windowDays: 1, critical: true,
          completedAt: null, skipped: false,
        },
        {
          id: '55555555-5555-4555-8555-555555555555', kind: 'vaccine',
          name: 'Gumboro / Infectious Bursal Disease (intermediate)',
          diseaseTarget: 'gumboro', vaccineStrain: 'IBD intermediate (D78 / Bursine-2)',
          altNames: ['Gumboro', 'IBD', 'Bursine'], method: 'drinking_water',
          dosage: '1 dose per bird in withdrawn water (no chlorine)',
          ageDays: 7, scheduledDate: day(0), windowDays: 1, critical: true,
          completedAt: null, skipped: false,
        },
        {
          id: '33333333-3333-4333-8333-333333333333', kind: 'treatment',
          name: 'Anticoccidial (Amprolium)', diseaseTarget: 'coccidiosis',
          vaccineStrain: null, altNames: ['Amprolium', 'Embazin'],
          method: 'drinking_water', dosage: 'Amprolium 20% per label, 3-5 days',
          ageDays: 14, scheduledDate: day(7), windowDays: 1, critical: true,
          completedAt: null, skipped: false,
        },
      ],
    };
  }
  if (path.includes('/finance')) {
    return {
      flock: { id: 'cycle-1', name: 'Batch A', placedBirds: 500, currentBirds: 480, productionType: 'broiler' },
      primaryCurrency: 'NGN',
      placement: { cost: 250000, currency: 'NGN', note: '' },
      expenses: {
        primaryCurrency: 'NGN', totalPrimary: 185000,
        byCategory: [{ category: 'feed', amount: 185000, count: 4 }],
        secondaryCurrencies: [],
      },
    };
  }
  if (path.startsWith('/api/v1/flocks')) return { flocks: [FLOCK] };
  if (path.startsWith('/api/v1/pens')) return { pens: [PEN] };
  if (path.startsWith('/api/v1/billing/balances')) return { balances: [{ tokenType: 'broiler', tier: 'basic', balance: brollerBalance }], freemium: { enabled: false, used: true } };
  if (path.startsWith('/api/v1/alerts')) return { alerts: [] };
  // A word the shipped vocabulary does NOT know, so a probe can prove
  // the overlay reached the parser rather than something else did.
  if (path.startsWith('/api/v1/vocabulary')) {
    return {
      version: '2026-12-04T12:00:00Z',
      terms: [
        { token: 'zobo', kind: 'feed' },
        { token: 'gongoro basin', kind: 'vaccination', value: 'Gumboro (IBD)' },
      ],
    };
  }
  // One sale that left the pen with no price, for the inline pricer.
  if (path.startsWith('/api/v1/sales')) {
    return {
      sales: [{
        id: 'sale-1', flockId: 'cycle-1', flockName: 'BR-6603X', birds: 3,
        amount: null, currency: 'NGN', recordDate: '2026-12-04', needsPricing: true,
        createdByName: 'vinicius Okonmah', source: 'bird_count', note: null,
      }],
      meta: { total: 1, perPage: 25, currentPage: 1, lastPage: 1,
        revenueRecorded: 0, birdsPriced: 0, birdsAwaitingPrice: 3 },
    };
  }
  // The flock wizard cannot leave its breed step without these.
  if (path.startsWith('/api/v1/breeds')) {
    return { breeds: [
      { id: 'breed-1', name: 'Ross 308', slug: 'ross-308', productionType: 'broiler', production_type: 'broiler' },
      { id: 'breed-2', name: 'Cobb 500', slug: 'cobb-500', productionType: 'broiler', production_type: 'broiler' },
    ] };
  }
  // Expenses are served back from what was POSTed, so a probe can
  // check the LEDGER ROW and not merely the request body. A row that
  // posts correctly and renders blank is the bug this stub missed.
  if (path.startsWith('/api/v1/expenses')) {
    return {
      expenses: createdExpenses,
      // Shape copied from ExpenseController::index. The page reads
      // meta.pageTotals without a guard, so a stub that invents its
      // own envelope sends it to the error boundary and the probe
      // blames the feature.
      meta: {
        total: createdExpenses.length, perPage: 25, currentPage: 1, lastPage: 1,
        pageTotals: createdExpenses.length
          ? [{ currency: 'NGN', amount: createdExpenses.reduce((s, e) => s + e.amount, 0) }]
          : [],
      },
    };
  }
  if (path.includes('preferences')) {
    return {
      preferences: {
        effectiveDailyRecord: {
          feed: { include: true }, water: { include: true },
          bird_weight: { include: true, auto_average: false },
          eggs: { include: false }, mortality: { include: true },
          bird_count: { dead: true, culled: true, sold: true, lost: true },
          vaccination: { include: true }, treatment: { include: true },
        },
        dailyRecord: {
          feed: { include: true }, water: { include: true },
          bird_weight: { include: true, auto_average: false },
          eggs: { include: false }, mortality: { include: true },
          vaccination: { include: true }, treatment: { include: true },
        },
      },
    };
  }
  if (path.includes('report') || path.includes('summary')) {
    return { summary: { latestAvgWeightKg: 1.2, statusLabel: '[good]' }, series: [] };
  }
  if (path.includes('vocab-aliases')) return { aliases: [] };
  return {};
};

/**
 * Promo codes the stub will accept, and the refusals it can produce.
 * Keyed by what a farmer types, so a probe can exercise each branch.
 */
/** Moves when a promo code is claimed, so a probe can watch it. */
let brollerBalance = 900;

const PROMO = {
  'FSI-GOOD': { ok: true, quantity: 250, tokenType: 'broiler', tier: 'basic' },
  'FSI-USED': { status: 422, message: 'This farm has already claimed that code.' },
  'FSI-OLD': { status: 422, message: 'That code has expired.' },
};

/** Every write the server actually received — the point of the test. */
const writes = [];

/** POSTed expenses, shaped like ExpenseResource, for the list route. */
const createdExpenses = [];

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (req.url === '/__writes') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(writes));
  }
  if (req.url === '/__reset') {
    writes.length = 0;
    createdExpenses.length = 0;
    brollerBalance = 900;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('[]');
  }

  if (req.method !== 'GET') {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    return req.on('end', () => {
      writes.push({
        method: req.method,
        url: req.url,
        farm: req.headers['x-farm-id'] ?? null,
        auth: req.headers.authorization ? 'bearer present' : 'MISSING',
        body: (() => { try { return JSON.parse(raw); } catch { return raw.slice(0, 200); } })(),
      });
      const last = writes[writes.length - 1];
      const promoPath = req.url.split('?')[0];
      if (req.method === 'POST' && promoPath.endsWith('/billing/promo-codes/redeem')) {
        const typed = String(last?.body?.code ?? '');
        const hit = PROMO[typed];
        if (!hit) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: 'That code was not recognised. Check the spelling and try again.' }));
        }
        if (!hit.ok) {
          res.writeHead(hit.status, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: hit.message }));
        }
        brollerBalance += hit.quantity;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          message: `Added ${hit.quantity} ${hit.tier} ${hit.tokenType} tokens to your wallet.`,
          data: { ...hit, label: 'Launch promo', balance: 1000 + hit.quantity },
        }));
      }

      if (req.method === 'POST' && req.url.split('?')[0].endsWith('/api/v1/expenses')
          && last.body && typeof last.body === 'object') {
        createdExpenses.unshift({
          id: 'exp-' + (createdExpenses.length + 1),
          farmId: last.farm, flockId: last.body.flock_id ?? null,
          category: last.body.category, amount: Number(last.body.amount),
          currency: last.body.currency, expenseDate: last.body.expense_date,
          vendor: last.body.vendor ?? null,
          description: last.body.description ?? null,
          createdByName: 'vinicius Okonmah', voidedAt: null,
          createdAt: new Date().toISOString(),
        });
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { record: { id: 'rec-' + writes.length } } }));
    });
  }
  const body = routes(req.url.split('?')[0] + (req.url.includes('?') ? '?' + req.url.split('?')[1] : ''));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ data: body }));
}).listen(4000, () => console.log('stub api on :4000'));
