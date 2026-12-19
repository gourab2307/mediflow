import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { blankPatientPassword, changePatientPasswordAndLogout, passwordChangeGate,
  patientPasswordChange, patientPasswordPayload, patientPasswordValidation } from './patientSettingsApi.js';

const form = { currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('backend-aligned password validation and safe two-field payload', () => {
  assert.deepEqual(blankPatientPassword(), { currentPassword: '', newPassword: '', confirmPassword: '' });
  assert.equal(patientPasswordValidation(form), '');
  assert.deepEqual(patientPasswordPayload({ ...form, accountId: 'protected' }),
    { currentPassword: 'old-secret', newPassword: 'new-secret' });
  assert.match(patientPasswordValidation({ ...form, currentPassword: '' }), /current/);
  assert.match(patientPasswordValidation({ ...form, newPassword: 'short' }), /8 characters/);
  assert.match(patientPasswordValidation({ ...form, newPassword: 'é'.repeat(40) }), /72 UTF-8 bytes/);
  assert.match(patientPasswordValidation({ ...form, newPassword: 'old-secret' }), /different/);
  assert.match(patientPasswordValidation({ ...form, confirmPassword: 'mismatch' }), /do not match/);
});
test('confirmed response sends only required fields and invokes logout once', async () => {
  let sent; let loggedOut = 0;
  globalThis.fetch = async (url, init) => { assert.match(url, /\/patient\/settings\/password$/);
    assert.equal(init.method, 'POST'); assert.equal(init.headers.Authorization, 'Bearer token');
    sent = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ success: true, message: 'Password changed.' }) }; };
  assert.equal(await changePatientPasswordAndLogout('token', form, new AbortController().signal,
    () => { loggedOut++; }), 'Password changed.');
  assert.deepEqual(sent, { currentPassword: 'old-secret', newPassword: 'new-secret' });
  assert.equal(loggedOut, 1);
});
test('duplicate concurrent attempts are blocked by gate', async () => {
  let release; let calls = 0;
  const gate = passwordChangeGate();
  const first = gate.run(() => { calls++; return new Promise((resolve) => { release = resolve; }); });
  assert.equal(gate.busy, true);
  assert.equal(await gate.run(() => { calls++; }), null);
  release('done');
  assert.equal(await first, 'done');
  assert.equal(gate.busy, false);
  assert.equal(calls, 1);
});
test('uncertain network, timeout-like and incomplete success never log out', async () => {
  let loggedOut = 0;
  const confirm = () => { loggedOut++; };
  globalThis.fetch = async () => { throw new TypeError('network'); };
  await assert.rejects(changePatientPasswordAndLogout('token', form, new AbortController().signal, confirm),
    (error) => error.uncertain === true);
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ success: false }) });
  await assert.rejects(changePatientPasswordAndLogout('token', form, new AbortController().signal, confirm),
    (error) => error.status === 503 && error.uncertain === true);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false }) });
  await assert.rejects(changePatientPasswordAndLogout('token', form, new AbortController().signal, confirm),
    (error) => error.uncertain === true);
  assert.equal(loggedOut, 0);
});
test('incorrect current password, conflicts and expired auth surface safe statuses', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ success: false }) });
  await assert.rejects(patientPasswordChange('token', form, new AbortController().signal),
    (error) => error.status === 403 && !error.uncertain);
  globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ success: false }) });
  await assert.rejects(patientPasswordChange('token', form, new AbortController().signal),
    (error) => error.status === 409);
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ success: false }) });
  await assert.rejects(patientPasswordChange('token', form, new AbortController().signal), { status: 401 });
});
