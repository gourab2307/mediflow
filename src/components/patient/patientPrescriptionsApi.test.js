import assert from 'node:assert/strict';
import test from 'node:test';
import { canDownloadReleasedPrescription, downloadPatientPrescription, patientPrescriptionDetailRequest,
  patientPrescriptionsRequest, prescriptionDownloadGate, requestPatientPrescriptionPdf,
  safePrescriptionRecord } from './patientPrescriptionsApi.js';
import { medicalRecordQuery } from './patientMedicalRecordsApi.js';

const id = '507f1f77bcf86cd799439011';
const record = { id, doctor: { name: 'Dr Ada', specialization: 'Care' }, department: { name: 'General' },
  consultationDate: '2026-12-01T00:00:00.000Z', releasedAt: '2026-12-03T09:00:00.000Z',
  prescriptions: [{ medicineName: 'Medicine', dosage: '5 mg', frequency: 'Daily', duration: 'Week',
    route: 'Oral', instructions: 'After food' }], followUpDate: null, clinicalNotes: 'PRIVATE' };
const filters = { page: 1, search: 'Dr. A+B', departmentId: '507f1f77bcf86cd799439012',
  from: '2026-12-01', to: '2026-12-31' };
const list = { success: true, filters: { search: filters.search, departmentId: filters.departmentId,
  from: filters.from, to: filters.to, timezone: 'UTC' }, data: [record],
  pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } };
const pdf = () => new Response(new Blob(['%PDF-1.7\nbody']), { headers: { 'Content-Type': 'application/pdf',
  'Content-Disposition': `attachment; filename="mediflow-prescription-${id}.pdf"` } });

test('filters and safe prescription projection retain released medicine instructions', () => {
  const query = new URLSearchParams(medicalRecordQuery(filters));
  assert.equal(query.get('search'), filters.search);
  assert.equal(query.get('departmentId'), filters.departmentId);
  assert.equal(query.get('from'), filters.from);
  assert.equal(query.get('to'), filters.to);
  const safe = safePrescriptionRecord(record);
  assert.equal(safe.prescriptions[0].instructions, 'After food');
  assert.ok(!JSON.stringify(safe).includes('PRIVATE'));
  assert.equal(canDownloadReleasedPrescription(safe), true);
  assert.equal(canDownloadReleasedPrescription({ ...safe, prescriptions: [] }), false);
  assert.throws(() => safePrescriptionRecord({ ...record, prescriptions: [] }));
});

test('prescription list and detail preserve actual pagination and safe fields', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => ({ ok: true, json: async () => url.endsWith('/' + id)
      ? { success: true, data: record } : list });
    const signal = new AbortController().signal;
    assert.equal((await patientPrescriptionsRequest(filters, 'token', signal)).pagination.total, 1);
    assert.equal((await patientPrescriptionDetailRequest(id, 'token', signal)).prescriptions.length, 1);
  } finally { globalThis.fetch = original; }
});

test('authenticated PDF read checks type, signature, size and safe filename', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, options) => { assert.equal(options.headers.Authorization, 'Bearer token'); return pdf(); };
    const result = await requestPatientPrescriptionPdf('token', id, new AbortController().signal);
    assert.equal(result.filename, `mediflow-prescription-${id}.pdf`);
    globalThis.fetch = async () => new Response('%PDF-', { headers: { 'Content-Type': 'text/plain' } });
    await assert.rejects(requestPatientPrescriptionPdf('token', id, new AbortController().signal), /unexpected file type/);
    globalThis.fetch = async () => new Response('not pdf', { headers: { 'Content-Type': 'application/pdf' } });
    await assert.rejects(requestPatientPrescriptionPdf('token', id, new AbortController().signal), /incomplete/);
    globalThis.fetch = async () => new Response(new Blob(['x'.repeat(2 * 1024 * 1024 + 1)]),
      { headers: { 'Content-Type': 'application/pdf' } });
    await assert.rejects(requestPatientPrescriptionPdf('token', id, new AbortController().signal), /size limit/);
  } finally { globalThis.fetch = original; }
});

test('download cleans up object URL and gate prevents duplicate requests', async () => {
  const original = globalThis.fetch;
  const events = [];
  const link = { click: () => events.push('click'), remove: () => events.push('remove') };
  const environment = { URL: { createObjectURL: () => { events.push('create'); return 'blob:fixture'; },
    revokeObjectURL: () => events.push('revoke') }, document: { createElement: () => link,
    body: { append: () => events.push('append') } }, setTimeout: (callback) => callback() };
  try {
    globalThis.fetch = async () => pdf();
    assert.equal(await downloadPatientPrescription('token', id, new AbortController().signal, environment),
      `mediflow-prescription-${id}.pdf`);
    assert.deepEqual(events, ['create', 'append', 'click', 'remove', 'revoke']);
    const gate = prescriptionDownloadGate();
    let resolve;
    const first = gate.run(() => new Promise((done) => { resolve = done; }));
    assert.equal(await gate.run(() => 'duplicate'), null);
    resolve('done');
    assert.equal(await first, 'done');
  } finally { globalThis.fetch = original; }
});

test('PDF errors and stale requests return no download', async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [401, 403, 404, 422, 503]) {
      globalThis.fetch = async () => Response.json({ message: 'PRIVATE' }, { status });
      await assert.rejects(requestPatientPrescriptionPdf('token', id, new AbortController().signal),
        (error) => error.status === status && !error.message.includes('PRIVATE'));
    }
    let resolve;
    globalThis.fetch = () => new Promise((done) => { resolve = done; });
    const controller = new AbortController();
    const pending = requestPatientPrescriptionPdf('token', id, controller.signal);
    controller.abort(); resolve(pdf());
    await assert.rejects(pending);
  } finally { globalThis.fetch = original; }
});
