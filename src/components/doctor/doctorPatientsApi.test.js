import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorPatientDetail, doctorPatientHistory, doctorPatientList,
  validPatientDetail, validPatientHistory, validPatientList } from './doctorPatientsApi.js';

const id = '507f1f77bcf86cd799439011';
const patient = { id, name: 'Ada Example', age: 42, gender: 'Female', isArchived: true,
  totalAppointments: 2, completedConsultations: 2, upcomingActiveAppointments: 0,
  latestCompletedAppointmentDate: '2026-12-16T00:00:00.000Z' };
const pagination = { page: 1, limit: 10, total: 1, totalPages: 1 };
const list = { success: true, filters: { search: 'Ada', timezone: 'UTC' }, data: [patient], pagination };
const detail = { success: true, data: patient };
const visit = { id, appointmentDate: '2026-12-16T00:00:00.000Z', startTime: '09:00', endTime: '09:30',
  type: 'In-Person', status: 'Completed', reason: 'Follow-up', consultationNotes: 'Legacy note',
  consultationSource: 'structured', department: { id, name: 'General' },
  structuredConsultation: { diagnosis: 'Diagnosis', clinicalNotes: 'Final note', prescriptions: [{ medicineName: 'Medicine', dosage: '5 mg' }] } };
const history = { success: true, patient, filters: { status: 'Completed', timezone: 'UTC' }, data: [visit], pagination };

test('doctor patient contracts accept archived and structured history with exact totals', () => {
  assert.equal(validPatientList(list), true);
  assert.equal(validPatientDetail(detail), true);
  assert.equal(validPatientHistory(history), true);
  assert.equal(validPatientHistory({ ...history, data: [{ ...visit, consultationSource: 'legacy', structuredConsultation: null }] }), true);
  assert.equal(validPatientHistory({ ...history, data: [{ ...visit, status: 'Confirmed' }] }), false);
  assert.equal(validPatientList({ ...list, pagination: { ...pagination, totalPages: 2 } }), false);
  assert.equal(validPatientHistory({ ...history, data: [{ ...visit, startTime: '99:99' }] }), false);
});

test('patient list, detail and history use authenticated scoped reads', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url);
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.cache, 'no-store');
    if (parsed.pathname === '/api/doctor/patients') {
      assert.deepEqual(Object.fromEntries(parsed.searchParams), { search: 'Ada', page: '1', limit: '10' });
      return Response.json(list);
    }
    if (parsed.pathname.endsWith('/history')) {
      assert.deepEqual(Object.fromEntries(parsed.searchParams), { page: '1', limit: '10', status: 'Completed' });
      return Response.json(history);
    }
    assert.equal(parsed.pathname, '/api/doctor/patients/' + id);
    return Response.json(detail);
  });
  assert.deepEqual(await doctorPatientList('token', { search: 'Ada', page: 1, limit: 10 }, new AbortController().signal), list);
  assert.deepEqual(await doctorPatientDetail('token', id, new AbortController().signal), patient);
  assert.deepEqual(await doctorPatientHistory('token', id, { page: 1, limit: 10, status: 'Completed' }, new AbortController().signal), history);
});

test('unauthorized history and missing patients have safe errors', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE' }, { status: 403 }));
  await assert.rejects(doctorPatientHistory('token', id, {}, new AbortController().signal),
    (error) => error.status === 403 && !error.message.includes('PRIVATE'));
  mock.mock.restore();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE' }, { status: 404 }));
  await assert.rejects(doctorPatientDetail('token', id, new AbortController().signal),
    (error) => error.status === 404 && !error.message.includes('PRIVATE'));
});

test('cancelled history cannot return an obsolete page', async (t) => {
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = doctorPatientHistory('token', id, { page: 1 }, controller.signal);
  controller.abort();
  release(Response.json(history));
  await assert.rejects(pending, { name: 'AbortError' });
});
