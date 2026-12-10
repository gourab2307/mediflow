import test from 'node:test';
import assert from 'node:assert/strict';
import { hospitalError, passwordError, profileError, settingsRequest, validHospital, validProfile } from './settingsApi.js';

const profile = { id: '507f1f77bcf86cd799439011', name: 'Admin', email: 'admin@example.test', role: 'admin', updatedAt: '2026-01-02T00:00:00.000Z' };
const hospital = { name: 'Hospital', address: 'Test Road', phone: '+91 12345', email: 'hello@example.test', updatedAt: null };

test('safe profile and hospital shapes reject credentials and incomplete responses', () => {
  assert.equal(validProfile(profile), true);
  assert.equal(validHospital(hospital), true);
  assert.equal(validProfile({ ...profile, role: 'patient' }), false);
  assert.equal(validHospital({ ...hospital, updatedAt: 'invalid' }), false);
  assert.equal(profileError({ name: ' ', email: 'admin@example.test' }).length > 0, true);
  assert.equal(profileError({ name: 'Admin', email: 'bad' }).length > 0, true);
  assert.equal(hospitalError({ ...hospital, name: '' }).length > 0, true);
  assert.equal(hospitalError({ ...hospital, phone: 'invalid!' }).length > 0, true);
  assert.equal(passwordError({ currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' }), '');
  assert.match(passwordError({ currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'different' }), /do not match/);
  assert.match(passwordError({ currentPassword: 'old-secret', newPassword: 'new-secret', confirmPassword: 'new-secret' + 'x'.repeat(80) }), /do not match/);
});

test('settings requests use authenticated endpoints and safe response contracts', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/settings/profile');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'PUT');
    assert.deepEqual(JSON.parse(options.body), { name: 'Admin' });
    return Response.json({ success: true, data: profile });
  });
  assert.deepEqual((await settingsRequest('test-token', 'profile', { method: 'PUT', body: { name: 'Admin' } })).data, profile);
  assert.equal(fetch.mock.callCount(), 1);
});

test('password response and errors do not expose server diagnostics', async (t) => {
  const good = t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, message: 'Password changed.' }));
  assert.equal((await settingsRequest('token', 'password', { method: 'POST', body: { currentPassword: 'old', newPassword: 'new' } })).success, true);
  good.mock.restore();
  for (const response of [Response.json({ message: 'PRIVATE SECRET' }, { status: 403 }), Response.json({ success: true })]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(settingsRequest('token', 'hospital'), (error) => !error.message.includes('PRIVATE'));
    fetch.mock.restore();
  }
});

test('aborted settings read cannot apply an obsolete response', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const pending = settingsRequest('token', 'hospital', { signal: controller.signal });
  controller.abort();
  release(Response.json({ success: true, data: hospital }));
  await assert.rejects(pending, { name: 'AbortError' });
});
