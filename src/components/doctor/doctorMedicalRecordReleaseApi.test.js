import assert from 'node:assert/strict';
import test from 'node:test';
import { doctorReleaseRead, doctorReleaseSubmit, releaseEligible, releaseGate,
  releasePayload, releasePreview } from './doctorMedicalRecordReleaseApi.js';

const appointmentId = '507f1f77bcf86cd799439011';
const response = { success: true, data: { appointmentId,
  consultationId: '507f1f77bcf86cd799439012', released: false,
  releaseId: null, releasedAt: null, preview: { diagnosis: 'Diagnosis', treatmentRecommendations: 'Rest',
    prescriptions: [{ medicineName: 'Medicine', dosage: 'One', frequency: 'Daily', duration: 'Week',
      route: 'Oral', instructions: 'After meals' }], followUpDate: null,
    clinicalNotes: 'PRIVATE NOTE', clinicalObservations: 'PRIVATE OBSERVATION', symptoms: 'PRIVATE SYMPTOM' } } };

test('only completed finalized consultations are eligible', () => {
  assert.equal(releaseEligible({ status: 'Completed' }, { status: 'Finalized' }), true);
  assert.equal(releaseEligible({ status: 'Confirmed' }, { status: 'Finalized' }), false);
  assert.equal(releaseEligible({ status: 'Completed' }, { status: 'Draft' }), false);
});

test('patient-facing preview allowlists clinical fields and requires confirmation', () => {
  const preview = releasePreview(response.data);
  assert.deepEqual(Object.keys(preview).sort(), ['diagnosis', 'followUpDate', 'prescriptions', 'treatmentRecommendations']);
  assert.ok(!JSON.stringify(preview).includes('PRIVATE'));
  assert.deepEqual(releasePayload(true), { confirmRelease: true });
  assert.throws(() => releasePayload(false));
});

test('release gate prevents duplicate concurrent submission', async () => {
  const gate = releaseGate();
  let finish;
  const first = gate.run(() => new Promise((resolve) => { finish = resolve; }));
  assert.equal(await gate.run(() => 'duplicate'), null);
  finish('released');
  assert.equal(await first, 'released');
  assert.equal(gate.busy, false);
});

test('read and submit use exact backend contract', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, options) => {
      if (options.method === 'POST') {
        assert.deepEqual(JSON.parse(options.body), { confirmRelease: true });
        return { ok: true, status: 201, json: async () => ({ ...response, data: { ...response.data,
          released: true, releaseId: '507f1f77bcf86cd799439013', releasedAt: '2026-12-18T10:00:00Z' } }) };
      }
      return { ok: true, json: async () => response };
    };
    const read = await doctorReleaseRead(appointmentId, 'token', new AbortController().signal);
    assert.equal(read.released, false);
    assert.ok(!JSON.stringify(read).includes('PRIVATE'));
    assert.equal((await doctorReleaseSubmit(appointmentId, 'token')).released, true);
  } finally { globalThis.fetch = original; }
});

test('uncertain submission and conflict require authoritative status check', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; throw new TypeError('network'); };
    await assert.rejects(doctorReleaseSubmit(appointmentId, 'token'), (error) => error.uncertain);
    globalThis.fetch = async () => { calls++; return { ok: false, status: 409 }; };
    await assert.rejects(doctorReleaseSubmit(appointmentId, 'token'), (error) => error.status === 409);
    globalThis.fetch = async () => { calls++; return { ok: true, json: async () => response }; };
    assert.equal((await doctorReleaseRead(appointmentId, 'token', new AbortController().signal)).released, false);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = original; }
});
