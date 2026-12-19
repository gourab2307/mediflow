import assert from 'node:assert/strict';
import test from 'node:test';
import { appointmentDuration, canCancelAppointment, cancellationGate, cancellationPayload,
  cancelPatientAppointment, patientAppointmentDetailRequest, safePatientAppointment } from './patientAppointmentDetailApi.js';

const id = '507f1f77bcf86cd799439011';
const row = { _id: id, doctor: { _id: '507f1f77bcf86cd799439012', name: 'Dr Ada', specialization: 'Care' },
  department: { _id: '507f1f77bcf86cd799439013', name: 'General' },
  appointmentDate: '2026-12-20T00:00:00.000Z', startTime: '09:00', endTime: '09:30',
  type: 'In-Person', status: 'Pending', reason: 'Patient reason', consultationNotes: 'PRIVATE' };

test('detail projection excludes clinical metadata and calculates UTC duration', () => {
  const safe = safePatientAppointment(row);
  assert.equal(safe.reason, 'Patient reason');
  assert.equal(safe.consultationNotes, undefined);
  assert.ok(!JSON.stringify(safe).includes('PRIVATE'));
  assert.equal(appointmentDuration('09:00', '09:30'), 30);
  assert.equal(appointmentDuration('09:30', '09:00'), null);
  for (const status of ['Pending', 'Confirmed']) assert.equal(canCancelAppointment(status), true);
  for (const status of ['Completed', 'Cancelled', 'Rejected', 'Unknown']) assert.equal(canCancelAppointment(status), false);
});

test('cancellation payload validates optional bounded reason and gate blocks duplicates', async () => {
  assert.deepEqual(cancellationPayload(''), {});
  assert.deepEqual(cancellationPayload('  Schedule changed  '), { cancellationReason: 'Schedule changed' });
  assert.throws(() => cancellationPayload('x'.repeat(501)));
  const gate = cancellationGate();
  let release;
  const first = gate.run(() => new Promise((done) => { release = done; }));
  assert.equal(await gate.run(() => 'duplicate'), null);
  release('done');
  assert.equal(await first, 'done');
});

test('GET detail and successful PATCH use the patient contract', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (url, options) => {
      calls++;
      assert.ok(url.endsWith('/' + id) || url.endsWith('/' + id + '/cancel'));
      if (options.method === 'PATCH') {
        assert.deepEqual(JSON.parse(options.body), { cancellationReason: 'Change' });
        return { ok: true, status: 200, json: async () => ({ success: true,
          appointment: { ...row, status: 'Cancelled' } }) };
      }
      return { ok: true, json: async () => ({ success: true, data: row }) };
    };
    assert.equal((await patientAppointmentDetailRequest(id, 'token', new AbortController().signal)).status, 'Pending');
    assert.equal((await cancelPatientAppointment(id, 'Change', 'token')).status, 'Cancelled');
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; }
});

test('conflict, uncertain outcome and stale detail are distinct', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 409 });
    await assert.rejects(cancelPatientAppointment(id, '', 'token'), (error) => error.status === 409 && !error.uncertain);
    globalThis.fetch = async () => { throw new TypeError('network'); };
    await assert.rejects(cancelPatientAppointment(id, '', 'token'), (error) => error.uncertain);
    let resolve;
    globalThis.fetch = () => new Promise((done) => { resolve = done; });
    const controller = new AbortController();
    const pending = patientAppointmentDetailRequest(id, 'token', controller.signal);
    controller.abort();
    resolve({ ok: true, json: async () => ({ success: true, data: row }) });
    await assert.rejects(pending);
  } finally { globalThis.fetch = original; }
});
