import test from 'node:test';
import assert from 'node:assert/strict';
import { beginSubmission, doctorConsultationFinalize, doctorConsultationRead, doctorConsultationSaveDraft,
  draftPayload, finalizationError, finalizationState, formFromConsultation,
  validConsultationRead, validateDraftForm } from './doctorConsultationsApi.js';

const appointmentId = '507f1f77bcf86cd799439011';
const consultation = { appointment: appointmentId, status: 'Draft', revision: 2,
  symptoms: 'Headache', clinicalObservations: '', diagnosis: '', clinicalNotes: '',
  treatmentRecommendations: '', followUpDate: null,
  prescriptions: [{ medicineName: 'Existing medicine', dosage: '5 mg', frequency: 'Daily', duration: '7 days' }] };
const read = { success: true, data: { appointmentStatus: 'Confirmed', consultation } };

test('draft validation uses model bounds and serializes edited prescriptions', () => {
  const form = formFromConsultation(consultation);
  assert.equal(form.symptoms, 'Headache');
  assert.equal(validateDraftForm(form), '');
  const payload = draftPayload({ ...form, followUpDate: '2026-12-31' }, 2);
  assert.equal(payload.expectedRevision, 2);
  assert.equal(payload.followUpDate, '2026-12-31');
  assert.deepEqual(payload.prescriptions, [{ medicineName: 'Existing medicine', dosage: '5 mg', frequency: 'Daily',
    duration: '7 days', route: '', instructions: '' }]);
  assert.equal(payload.prescriptions.length, 1);
  assert.match(validateDraftForm({ ...form, prescriptions: Array.from({ length: 31 }, () => form.prescriptions[0]) }), /30 prescriptions/);
  assert.match(validateDraftForm({ ...form, prescriptions: [{ ...form.prescriptions[0], medicineName: 'x'.repeat(161) }] }), /160/);
  assert.equal(draftPayload({ ...form, prescriptions: [] }, 2).prescriptions.length, 0);
  assert.match(validateDraftForm({ ...form, symptoms: 'x'.repeat(4001) }), /at most/);
  assert.match(validateDraftForm({ ...form, followUpDate: '2026-02-30' }), /real UTC/);
  assert.throws(() => draftPayload(form, -1), { status: 400 });
});

test('finalization requires a saved clean draft, diagnosis, notes and complete medicine entries', () => {
  const form = formFromConsultation(consultation);
  assert.match(finalizationError(form, null, false), /Save a consultation draft/);
  assert.match(finalizationError(form, consultation, true), /Save all changes/);
  assert.match(finalizationError(form, consultation, false), /Diagnosis and clinical notes/);
  const ready = { ...form, diagnosis: 'Migraine', clinicalNotes: 'Assessment and plan' };
  assert.equal(finalizationError(ready, consultation, false), '');
  assert.match(finalizationError({ ...ready, prescriptions: [{ ...ready.prescriptions[0], dosage: '' }] }, consultation, false), /Prescription 1/);
  assert.equal(finalizationError({ ...ready, prescriptions: [] }, consultation, false), '');
});

test('authoritative finalization state distinguishes replay, safe retry and changed record', () => {
  assert.equal(finalizationState({ appointmentStatus: 'Completed', consultation: { ...consultation, status: 'Finalized', revision: 3 } }, 2), 'finalized');
  assert.equal(finalizationState(read.data, 2), 'retryable');
  assert.equal(finalizationState({ appointmentStatus: 'Confirmed', consultation: { ...consultation, revision: 4 } }, 2), 'changed');
  assert.equal(finalizationState({ appointmentStatus: 'Cancelled', consultation }, 2), 'changed');
});

test('submission lock rejects a second save or finalization while the first is pending', () => {
  const lock = { current: false };
  assert.equal(beginSubmission(lock), true);
  assert.equal(beginSubmission(lock), false);
  lock.current = false;
  assert.equal(beginSubmission(lock), true);
});

test('consultation read accepts unstarted and finalized records', () => {
  assert.equal(validConsultationRead(read), true);
  assert.equal(validConsultationRead({ success: true, data: { appointmentStatus: 'Confirmed', consultation: null } }), true);
  assert.equal(validConsultationRead({ success: true, data: { appointmentStatus: 'Completed', consultation: { ...consultation, status: 'Finalized' } } }), true);
  assert.equal(validConsultationRead({ ...read, data: { ...read.data, consultation: { ...consultation, revision: '2' } } }), false);
});

test('consultation API sends authenticated reads and revision-aware draft writes', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.cache, 'no-store');
    if (options.method === 'PUT') {
      assert.equal(new URL(url).pathname, `/api/doctor/consultations/${appointmentId}/draft`);
      const payload = JSON.parse(options.body);
      assert.equal(payload.expectedRevision, 2);
      assert.equal(payload.prescriptions.length, 1);
      return Response.json({ success: true, data: { ...consultation, revision: 3 } });
    }
    assert.equal(new URL(url).pathname, `/api/doctor/consultations/${appointmentId}`);
    return Response.json(read);
  });
  assert.deepEqual(await doctorConsultationRead('token', appointmentId, new AbortController().signal), read.data);
  assert.equal((await doctorConsultationSaveDraft('token', appointmentId, formFromConsultation(consultation), 2, new AbortController().signal)).revision, 3);
});

test('finalization POST sends only saved expectedRevision and accepts replayed result', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, `/api/doctor/consultations/${appointmentId}/finalize`);
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { expectedRevision: 2 });
    return Response.json({ success: true, data: { ...consultation, status: 'Finalized', revision: 3 }, replayed: true });
  });
  const result = await doctorConsultationFinalize('token', appointmentId, 2, new AbortController().signal);
  assert.equal(result.replayed, true);
  assert.equal(result.consultation.status, 'Finalized');
});

test('revision conflict is safe and cancelled reads cannot become stale', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE' }, { status: 409 }));
  await assert.rejects(doctorConsultationSaveDraft('token', appointmentId, formFromConsultation(consultation), 2, new AbortController().signal),
    (error) => error.status === 409 && !error.message.includes('PRIVATE'));
  mock.mock.restore();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = doctorConsultationRead('token', appointmentId, controller.signal);
  controller.abort();
  release(Response.json(read));
  await assert.rejects(pending, { name: 'AbortError' });
});
