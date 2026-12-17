import test from 'node:test';
import assert from 'node:assert/strict';
import { appointmentDateError, doctorAppointmentDecision, doctorAppointmentDetail,
  doctorAppointmentList, validAppointmentDetail, validAppointmentList } from './doctorAppointmentsApi.js';

const id = '507f1f77bcf86cd799439011';
const row = { id, patient: { id, name: 'Ada Example', age: 42, gender: 'Female' },
  department: { id, name: 'General' }, appointmentDate: '2026-12-17T00:00:00.000Z',
  startTime: '09:00', endTime: '09:30', type: 'In-Person', status: 'Pending' };
const list = { success: true, generatedAt: '2026-12-17T08:00:00.000Z',
  filters: { scope: 'today', status: null, from: null, to: null, search: '', timezone: 'UTC' },
  data: [row], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } };
const detail = { success: true, data: { ...row, reason: 'Follow-up', consultationNotes: '', consultationSource: null,
  cancellationReason: '', structuredConsultation: null } };

test('doctor appointment contracts validate filtered totals and authorized detail', () => {
  assert.equal(validAppointmentList(list), true);
  assert.equal(validAppointmentDetail(detail), true);
  assert.equal(validAppointmentList({ ...list, pagination: { ...list.pagination, totalPages: 2 } }), false);
  assert.equal(validAppointmentDetail({ ...detail, data: { ...detail.data, patient: { ...row.patient, age: 'unknown' } } }), false);
  assert.equal(appointmentDateError('2026-12-01', '2026-12-17'), '');
  assert.match(appointmentDateError('2026-02-30', ''), /real UTC dates/);
  assert.match(appointmentDateError('2026-12-17', '2026-12-01'), /on or before/);
});

test('list and detail use authenticated server-side reads', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url);
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.cache, 'no-store');
    if (parsed.pathname === '/api/doctor/appointments') {
      assert.deepEqual(Object.fromEntries(parsed.searchParams), { scope: 'today', search: 'Ada', page: '1', limit: '10' });
      return Response.json(list);
    }
    assert.equal(parsed.pathname, '/api/doctor/appointments/' + id);
    return Response.json(detail);
  });
  assert.deepEqual(await doctorAppointmentList('token', { scope: 'today', search: 'Ada', page: 1, limit: 10, status: '' }, new AbortController().signal), list);
  assert.deepEqual(await doctorAppointmentDetail('token', id, new AbortController().signal), detail.data);
});

test('decisions send only supported status and surface conflicts safely', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/appointments/' + id + '/status');
    assert.equal(options.method, 'PATCH');
    assert.deepEqual(JSON.parse(options.body), { status: 'Confirmed' });
    return Response.json({ success: true, appointment: { status: 'Confirmed' } });
  });
  await doctorAppointmentDecision('token', id, 'Confirmed', new AbortController().signal);
  fetch.mock.restore();
  await assert.rejects(doctorAppointmentDecision('token', id, 'Completed', new AbortController().signal), { status: 400 });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE' }, { status: 409 }));
  await assert.rejects(doctorAppointmentDecision('token', id, 'Rejected', new AbortController().signal),
    (error) => error.status === 409 && !error.message.includes('PRIVATE'));
});

test('cancelled list response cannot replace newer filters', async (t) => {
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = doctorAppointmentList('token', { scope: 'today' }, controller.signal);
  controller.abort();
  release(Response.json(list));
  await assert.rejects(pending, { name: 'AbortError' });
});
