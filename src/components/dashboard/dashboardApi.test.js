import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { dashboardRequest, validDashboard } from './dashboardApi.js';

const range = { from: '2026-01-01', to: '2026-01-02', interval: 'daily' };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const payload = () => ({ success: true, generatedAt: '2026-01-02T12:00:00.000Z', range: { ...range, timezone: 'UTC' },
  currentSnapshot: { hospitalName: 'Hospital', patients: { active: 0 }, doctors: { active: 2 }, departments: { active: 1 },
    today: { date: '2026-01-02', timezone: 'UTC', scheduledCount: 0, schedule: [] }, financial: { totalCollectedPaise: 101, totalOutstandingPaise: null },
    inventory: { lowStockItemCount: 0, valuation: { usableCostPaise: null } } },
  selectedPeriod: { metrics: { appointments: { scheduled: 0, booked: 0 }, financial: { collectedPaise: 101, billedPaise: 0 } }, trends: [],
    appointmentOutcomes: { Pending: 0, Confirmed: 0, Completed: 0, Cancelled: 0, Rejected: 0, Unknown: 0 },
    departments: { rows: [], other: null, unattributed: null } },
  alerts: { inventory: { total: 0, data: [] }, appointments: { count: 0, data: [] } },
  recentActivity: { limit: 5, data: [] } });

test('validates current and period data without treating unavailable amounts as zero', () => {
  assert.equal(validDashboard(payload(), range), true);
  const bad = payload(); bad.currentSnapshot.patients.active = undefined;
  assert.equal(validDashboard(bad, range), false);
  const wrong = payload(); wrong.range.to = '2026-01-03';
  assert.equal(validDashboard(wrong, range), false);
  const malformed = payload(); malformed.alerts.inventory.data = null;
  assert.equal(validDashboard(malformed, range), false);
});

test('uses authenticated, no-store request and accepts the live contract', async () => {
  globalThis.fetch = async (url, options) => {
    assert.match(url, /\/api\/dashboard\/overview\?/);
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.cache, 'no-store');
    return { ok: true, json: async () => payload() };
  };
  assert.equal((await dashboardRequest(range, 'token', new AbortController().signal)).currentSnapshot.hospitalName, 'Hospital');
});

test('rejects unsupported ranges and preserves authorization errors', async () => {
  await assert.rejects(dashboardRequest({ ...range, interval: 'weekly' }, 'token', new AbortController().signal), { status: 400 });
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  await assert.rejects(dashboardRequest(range, 'token', new AbortController().signal), { status: 403 });
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(dashboardRequest(range, 'token', new AbortController().signal), { status: 401 });
});
