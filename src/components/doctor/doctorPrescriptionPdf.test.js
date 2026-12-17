import test from 'node:test';
import assert from 'node:assert/strict';
import { canDownloadPrescription, canOpenFinalizedConsultation, downloadDoctorPrescription, prescriptionFilename,
  requestDoctorPrescriptionPdf } from './doctorPrescriptionPdf.js';

const id = '507f1f77bcf86cd799439011';
const record = { prescriptions: [{ medicineName: 'Medicine' }] };
const pdf = () => new Response(new Blob(['%PDF-1.7\nbody']), { headers: {
  'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="mediflow-prescription-${id}.pdf"`,
} });

test('prescription actions require completed structured records with medicines', () => {
  assert.equal(canOpenFinalizedConsultation('Completed', 'structured', { prescriptions: [] }), true);
  assert.equal(canDownloadPrescription('Completed', 'structured', { prescriptions: [] }), false);
  assert.equal(canOpenFinalizedConsultation('Completed', 'legacy', record), false);
  assert.equal(canDownloadPrescription('Completed', 'structured', record), true);
  assert.equal(canDownloadPrescription('Completed', 'structured', { ...record, status: 'Finalized' }), true);
  for (const input of [['Confirmed', 'structured', record], ['Completed', 'legacy', record],
    ['Completed', 'structured', { prescriptions: [] }], ['Completed', 'structured', { ...record, status: 'Draft' }]]) {
    assert.equal(canDownloadPrescription(...input), false);
  }
});

test('authenticated PDF read validates binary data and safe filename', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, `/api/doctor/consultations/${id}/prescription/pdf`);
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.headers.Accept, 'application/pdf');
    assert.equal(options.cache, 'no-store');
    return pdf();
  });
  const result = await requestDoctorPrescriptionPdf('token', id, new AbortController().signal);
  assert.equal(result.filename, `mediflow-prescription-${id}.pdf`);
  assert.equal(await result.blob.slice(0, 5).text(), '%PDF-');
  assert.equal(prescriptionFilename('attachment; filename="../../secret.pdf"', id), `mediflow-prescription-${id}.pdf`);
});

test('download releases its object URL and temporary anchor', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => pdf());
  const events = [];
  const link = { click: () => events.push('click'), remove: () => events.push('remove') };
  const environment = { URL: { createObjectURL: () => { events.push('create'); return 'blob:fixture'; },
    revokeObjectURL: () => events.push('revoke') }, document: { createElement: () => link,
    body: { append: () => events.push('append') } }, setTimeout: (callback) => callback() };
  assert.equal(await downloadDoctorPrescription('token', id, new AbortController().signal, environment), `mediflow-prescription-${id}.pdf`);
  assert.deepEqual(events, ['create', 'append', 'click', 'remove', 'revoke']);
});

test('PDF errors are safe and incomplete responses are rejected', async (t) => {
  for (const status of [401, 403, 404, 409, 422]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE CLINICAL TEXT' }, { status }));
    await assert.rejects(requestDoctorPrescriptionPdf('token', id, new AbortController().signal),
      (error) => error.status === status && !error.message.includes('PRIVATE'));
    mock.mock.restore();
  }
  const wrongType = t.mock.method(globalThis, 'fetch', async () => new Response('%PDF-', { headers: { 'Content-Type': 'text/plain' } }));
  await assert.rejects(requestDoctorPrescriptionPdf('token', id, new AbortController().signal), /unexpected file type/);
  wrongType.mock.restore();
  t.mock.method(globalThis, 'fetch', async () => new Response('not a pdf', { headers: { 'Content-Type': 'application/pdf' } }));
  await assert.rejects(requestDoctorPrescriptionPdf('token', id, new AbortController().signal), /incomplete/);
});

test('cancelled PDF response cannot start a download', async (t) => {
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = requestDoctorPrescriptionPdf('token', id, controller.signal);
  controller.abort();
  release(pdf());
  await assert.rejects(pending, { name: 'AbortError' });
});
