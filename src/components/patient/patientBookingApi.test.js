import assert from 'node:assert/strict';
import test from 'node:test';
import { bookingPayload, createSubmissionGate, submitPatientBooking } from './patientBookingApi.js';

const date = new Date().toISOString().slice(0, 10);
const confirmation = { doctor: { id: '507f1f77bcf86cd799439011', availabilityStatus: 'Available',
  name: 'Dr Test', department: { name: 'Care' } }, date,
slot: { startTime: '09:00', endTime: '09:30' }, slotDurationMinutes: 30 };
const payload = bookingPayload(confirmation, 'In-Person', ' Routine visit ');

test('payload allowlists fields and validates type, reason, doctor and UTC slot', () => {
  assert.deepEqual(payload, { doctor: confirmation.doctor.id, appointmentDate: date,
    startTime: '09:00', endTime: '09:30', type: 'In-Person', reason: 'Routine visit' });
  assert.deepEqual(Object.keys(bookingPayload(confirmation, 'Teleconsultation', 'Follow-up')), Object.keys(payload));
  for (const [value, type, reason] of [
    [confirmation, 'Other', 'Visit'], [confirmation, 'In-Person', ' '],
    [confirmation, 'In-Person', 'x'.repeat(501)],
    [{ ...confirmation, doctor: { ...confirmation.doctor, availabilityStatus: 'Unavailable' } }, 'In-Person', 'Visit'],
    [{ ...confirmation, slot: { startTime: '10:00', endTime: '09:30' } }, 'In-Person', 'Visit'],
  ]) assert.throws(() => bookingPayload(value, type, reason));
});

test('submission gate prevents concurrent duplicates', async () => {
  const gate = createSubmissionGate();
  let resolve;
  let calls = 0;
  const first = gate.run(() => { calls++; return new Promise((done) => { resolve = done; }); });
  assert.equal(await gate.run(() => { calls++; return 2; }), null);
  assert.equal(calls, 1);
  resolve('done');
  assert.equal(await first, 'done');
  assert.equal(gate.pending, false);
});

test('successful booking returns actual Pending appointment and exact body', async () => {
  const original = globalThis.fetch;
  const appointment = { _id: '507f1f77bcf86cd799439013', status: 'Pending',
    appointmentDate: date + 'T00:00:00.000Z', startTime: '09:00', endTime: '09:30',
    type: 'In-Person', doctor: { _id: confirmation.doctor.id }, department: { name: 'Care' } };
  try {
    globalThis.fetch = async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body), payload);
      return { ok: true, status: 201, json: async () => ({ success: true, appointment }) };
    };
    assert.deepEqual(await submitPatientBooking(payload, 'token'), appointment);
  } finally { globalThis.fetch = original; }
});

test('conflicts and uncertain outcomes remain distinct with no automatic retry', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return { ok: false, status: 409 }; };
    await assert.rejects(submitPatientBooking(payload, 'token'), (error) => error.status === 409 && !error.uncertain);
    globalThis.fetch = async () => { calls++; throw new TypeError('network'); };
    await assert.rejects(submitPatientBooking(payload, 'token'), (error) => error.uncertain && /My Appointments/.test(error.message));
    globalThis.fetch = async () => { calls++; return { ok: true, status: 201, json: async () => ({ success: true }) }; };
    await assert.rejects(submitPatientBooking(payload, 'token'), (error) => error.uncertain);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = original; }
});
