import assert from 'node:assert/strict';
import test from 'node:test';
import { appointmentFilterError, appointmentQuery, appointmentStatusTone,
  patientAppointmentsRequest, validAppointmentList } from './patientAppointmentsApi.js';

const filters = { scope: 'upcoming', status: 'Confirmed', search: ' heart & care ',
  from: '2026-12-01', to: '2026-12-31', page: 2 };
const row = { _id: '507f1f77bcf86cd799439011', appointmentDate: '2026-12-20T00:00:00.000Z',
  startTime: '09:00', endTime: '09:30', status: 'Confirmed', type: 'In-Person',
  doctor: { name: 'Dr Ada', specialization: 'Heart' }, department: { name: 'Cardiology' } };
const response = { success: true, filters: { scope: 'upcoming', status: 'Confirmed',
  search: 'heart & care', from: filters.from, to: filters.to, timezone: 'UTC' },
  data: [row], pagination: { page: 2, limit: 10, total: 11, totalPages: 2 } };

test('appointment filters encode literal search, status, UTC dates and page', () => {
  const query = new URLSearchParams(appointmentQuery(filters));
  assert.equal(query.get('scope'), 'upcoming');
  assert.equal(query.get('status'), 'Confirmed');
  assert.equal(query.get('search'), 'heart & care');
  assert.equal(query.get('from'), filters.from);
  assert.equal(query.get('to'), filters.to);
  assert.equal(query.get('page'), '2');
  assert.equal(query.get('limit'), '10');
  assert.equal(appointmentFilterError(filters), '');
  assert.match(appointmentFilterError({ ...filters, from: '2026-02-30' }), /real UTC/);
  assert.match(appointmentFilterError({ ...filters, from: '2027-01-01' }), /on or before/);
});

test('pagination totals and actual statuses are preserved', () => {
  assert.equal(validAppointmentList(response, filters), true);
  assert.equal(validAppointmentList({ ...response, pagination: { ...response.pagination, totalPages: 1 } }, filters), false);
  assert.equal(validAppointmentList({ ...response, data: [] }, filters), true);
  for (const status of ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown']) {
    assert.ok(appointmentStatusTone(status).includes('text-mf-'));
  }
  assert.notEqual(appointmentStatusTone('Pending'), appointmentStatusTone('Completed'));
});

test('request handles success, access denial, stale abort and no fallback data', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, options) => {
      assert.match(options.headers.Authorization, /^Bearer /);
      return { ok: true, json: async () => response };
    };
    assert.equal((await patientAppointmentsRequest(filters, 'token', new AbortController().signal)).pagination.total, 11);
    globalThis.fetch = async () => ({ ok: false, status: 403 });
    await assert.rejects(patientAppointmentsRequest(filters, 'token', new AbortController().signal),
      (error) => error.status === 403);
    let resolve;
    globalThis.fetch = () => new Promise((done) => { resolve = done; });
    const controller = new AbortController();
    const pending = patientAppointmentsRequest(filters, 'token', controller.signal);
    controller.abort();
    resolve({ ok: true, json: async () => response });
    await assert.rejects(pending);
  } finally { globalThis.fetch = original; }
});
