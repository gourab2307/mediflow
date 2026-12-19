import assert from 'node:assert/strict';
import test from 'node:test';
import { medicalRecordFilterError, medicalRecordQuery, patientMedicalRecordDetailRequest,
  patientMedicalRecordsRequest, safeMedicalRecord } from './patientMedicalRecordsApi.js';

const id = '507f1f77bcf86cd799439011';
const record = { id, doctor: { id: '507f1f77bcf86cd799439012', name: 'Dr Ada', specialization: 'Care' },
  department: { id: '507f1f77bcf86cd799439013', name: 'General' },
  consultationDate: '2026-12-01T00:00:00.000Z', releasedAt: '2026-12-03T09:00:00.000Z',
  diagnosis: 'Released diagnosis', treatmentRecommendations: 'Rest',
  prescriptions: [{ medicineName: 'Medicine', dosage: '5 mg', frequency: 'Daily',
    duration: '1 week', route: 'Oral', instructions: 'After food' }], followUpDate: null,
  clinicalNotes: 'PRIVATE NOTE', clinicalObservations: 'PRIVATE OBSERVATION' };
const filters = { page: 2, search: 'Dr. A+B', departmentId: record.department.id,
  from: '2026-12-01', to: '2026-12-31' };
const list = { success: true, filters: { search: filters.search, departmentId: filters.departmentId,
  from: filters.from, to: filters.to, timezone: 'UTC' }, data: [record],
  pagination: { page: 2, limit: 10, total: 11, totalPages: 2 } };

test('filters encode literal doctor search, department and inclusive UTC dates', () => {
  const query = new URLSearchParams(medicalRecordQuery(filters));
  assert.equal(query.get('search'), filters.search);
  assert.equal(query.get('departmentId'), filters.departmentId);
  assert.equal(query.get('from'), filters.from);
  assert.equal(query.get('to'), filters.to);
  assert.equal(query.get('page'), '2');
  assert.equal(query.get('limit'), '10');
  assert.equal(medicalRecordFilterError(filters), '');
  assert.match(medicalRecordFilterError({ ...filters, from: '2026-02-30' }), /real UTC/);
  assert.match(medicalRecordFilterError({ ...filters, from: '2027-01-01' }), /on or before/);
});

test('safe projection excludes internal clinical fields and supports prescription-free records', () => {
  const safe = safeMedicalRecord(record);
  assert.equal(safe.diagnosis, 'Released diagnosis');
  assert.equal(safe.prescriptions[0].instructions, 'After food');
  assert.ok(!JSON.stringify(safe).includes('PRIVATE'));
  assert.deepEqual(safeMedicalRecord({ ...record, prescriptions: [], followUpDate: null }).prescriptions, []);
});

test('list and detail requests preserve totals and released snapshot values', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => ({ ok: true, json: async () => url.endsWith('/' + id)
      ? { success: true, data: record } : list });
    const signal = new AbortController().signal;
    const result = await patientMedicalRecordsRequest(filters, 'token', signal);
    assert.equal(result.pagination.total, 11);
    assert.equal(result.data[0].id, id);
    assert.equal((await patientMedicalRecordDetailRequest(id, 'token', signal)).releasedAt, record.releasedAt);
  } finally { globalThis.fetch = original; }
});

test('request failures and stale responses never fabricate records', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    await assert.rejects(patientMedicalRecordDetailRequest(id, 'token', new AbortController().signal),
      (error) => error.status === 404);
    let resolve;
    globalThis.fetch = () => new Promise((done) => { resolve = done; });
    const controller = new AbortController();
    const pending = patientMedicalRecordsRequest(filters, 'token', controller.signal);
    controller.abort();
    resolve({ ok: true, json: async () => list });
    await assert.rejects(pending);
  } finally { globalThis.fetch = original; }
});
