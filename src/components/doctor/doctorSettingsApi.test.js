import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorPasswordChange, doctorProfileRead, doctorProfileSave, passwordValidation, profilePayload,
  profileValidation, validProfile } from './doctorSettingsApi.js';

const profile = { doctor: { name: 'Dr Asha Rao', phone: '9876543210', bio: 'General medicine',
  specialization: 'Medicine', qualification: 'MBBS', experience: 8, consultationFee: 500,
  availabilityStatus: 'Available', department: { name: 'Medicine' } },
account: { name: 'Dr Asha Rao', email: 'asha@example.test', role: 'doctor' } };

test('doctor profile uses only editable fields and validates backend bounds', () => {
  assert.equal(validProfile(profile), true);
  assert.deepEqual(profilePayload({ name: ' Dr Asha Rao ', phone: ' +91 9876543210 ', bio: ' Care ' }),
    { name: 'Dr Asha Rao', phone: '9876543210', bio: 'Care' });
  assert.match(profileValidation({ name: '', phone: '123', bio: '' }), /Name/);
  assert.match(profileValidation({ name: 'Doctor', phone: 'abc', bio: '' }), /Indian mobile number/);
  assert.match(profileValidation({ name: 'Doctor', phone: '9876543210', bio: 'x'.repeat(2001) }), /2,000/);
});

test('password validation matches character and UTF-8 byte limits', () => {
  const base = { currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' };
  assert.equal(passwordValidation(base), '');
  assert.match(passwordValidation({ ...base, newPassword: 'short' }), /8 characters/);
  assert.match(passwordValidation({ ...base, newPassword: 'é'.repeat(40) }), /72 UTF-8 bytes/);
  assert.match(passwordValidation({ ...base, newPassword: 'old-secret' }), /different/);
  assert.match(passwordValidation({ ...base, confirmPassword: 'mismatch' }), /do not match/);
});

test('profile read and update use authenticated endpoints and allowlisted payload', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200,
    json: async () => ({ success: true, data: profile }) }; };
  try {
    const signal = new AbortController().signal;
    assert.equal((await doctorProfileRead('token', signal)).doctor.name, 'Dr Asha Rao');
    await doctorProfileSave('token', { name: 'Dr Asha Rao', phone: '8765432109', bio: '' }, signal);
    assert.match(calls[0].url, /settings\/profile$/);
    assert.equal(calls[1].init.method, 'PUT');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(calls[1].init.body), { name: 'Dr Asha Rao', phone: '8765432109', bio: '' });
  } finally { globalThis.fetch = original; }
});

test('password request sends no confirmation field and requires confirmed success', async () => {
  const original = globalThis.fetch;
  let sent;
  globalThis.fetch = async (_, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200,
    json: async () => ({ success: true, message: 'Password changed.' }) }; };
  const form = { currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' };
  try {
    assert.equal(await doctorPasswordChange('token', form, new AbortController().signal), 'Password changed.');
    assert.deepEqual(sent, { currentPassword: 'old-secret', newPassword: 'new-secret' });
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false }) });
    await assert.rejects(() => doctorPasswordChange('token', form, new AbortController().signal), (error) => error.uncertain === true);
  } finally { globalThis.fetch = original; }
});

test('network and authorization failures preserve safe status without retry', async () => {
  const original = globalThis.fetch;
  const form = { currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' };
  try {
    globalThis.fetch = async () => { throw new TypeError('network'); };
    await assert.rejects(() => doctorPasswordChange('token', form, new AbortController().signal), (error) => error.uncertain === true);
    globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ success: false }) });
    await assert.rejects(() => doctorPasswordChange('token', form, new AbortController().signal), (error) => error.status === 403 && error.uncertain === false);
  } finally { globalThis.fetch = original; }
});
