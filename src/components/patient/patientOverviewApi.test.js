import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPatientPaise, mapPatientOverviewResource, overviewResources,
  patientOverviewRequest } from './patientOverviewApi.js';

const overview = { success: true, timezone: 'UTC', generatedAt: '2026-12-18T12:00:00.000Z',
  patient: { name: 'Test Patient' }, appointmentCounts: { total: 0, upcoming: 0, pending: 0,
    confirmed: 0, completed: 0, cancelled: 0, rejected: 0 },
  upcoming: { total: 0, data: [], next: null }, recentHistory: { data: [] } };

test('maps real zero counts and pagination totals', () => {
  assert.equal(mapPatientOverviewResource('overview', overview).appointmentCounts.total, 0);
  assert.equal(mapPatientOverviewResource('billing', { success: true,
    data: { currency: 'INR', totalOutstandingPaise: 0 } }).totalOutstandingPaise, 0);
  assert.equal(mapPatientOverviewResource('records', { success: true,
    pagination: { page: 1, limit: 1, total: 13 }, data: [{}] }), 13);
  assert.equal(mapPatientOverviewResource('prescriptions', { success: true,
    pagination: { page: 1, limit: 1, total: 0 }, data: [] }), 0);
  assert.match(overviewResources.records, /limit=1/);
  assert.match(overviewResources.prescriptions, /limit=1/);
});

test('rejects unavailable or incomplete metrics instead of converting them to zero', () => {
  assert.throws(() => mapPatientOverviewResource('overview', { ...overview, appointmentCounts: {} }));
  assert.throws(() => mapPatientOverviewResource('billing', { success: true, data: { currency: 'INR' } }));
  assert.throws(() => mapPatientOverviewResource('records', { success: true, pagination: { total: 0 } }));
  assert.equal(formatPatientPaise(undefined), null);
  assert.equal(formatPatientPaise(Number.MAX_SAFE_INTEGER), '₹9,00,71,99,25,47,409.91');
});

test('request reports access denial and cancellation without fallback data', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 403 });
    await assert.rejects(patientOverviewRequest('overview', 'token', new AbortController().signal),
      (error) => error.status === 403);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(patientOverviewRequest('overview', 'token', controller.signal));
  } finally { globalThis.fetch = original; }
});
