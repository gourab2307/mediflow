import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { canLeavePatientModule } from './patientNavigation.js';
import { mapPatientProfile, patientIdentityUpdate, patientProfileRead, patientProfileSave,
  profileDirty, profileForm, profileMatches, profilePayload, profileValidation,
  selectPatientTheme } from './patientSettingsApi.js';

const profile = { id: '507f1f77bcf86cd799439011', name: 'Asha Rao', phone: '+91 98765 43210',
  age: 35, gender: 'Female', email: 'asha@example.test', role: 'patient' };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('profile response and identity update exclude protected fields', () => {
  const safe = mapPatientProfile({ success: true, data: { ...profile, password: 'SECRET', isArchived: false } });
  assert.deepEqual(safe, profile);
  assert.deepEqual(patientIdentityUpdate(safe), { name: 'Asha Rao', email: 'asha@example.test' });
  assert.equal(JSON.stringify(safe).includes('SECRET'), false);
  assert.throws(() => mapPatientProfile({ success: true, data: { ...profile, age: null } }));
});
test('validation matches backend bounds and payload contains only editable fields', () => {
  const form = { ...profileForm(profile), name: ' Asha Rao ', phone: ' +91 98765 43210 ', age: '0', protected: 'SECRET' };
  assert.equal(profileValidation(form), '');
  assert.deepEqual(profilePayload(form), { name: 'Asha Rao', phone: '+91 98765 43210', age: 0, gender: 'Female' });
  assert.match(profileValidation({ ...form, age: '' }), /Age/);
  assert.match(profileValidation({ ...form, age: '2.5' }), /Age/);
  assert.match(profileValidation({ ...form, age: '151' }), /Age/);
  assert.match(profileValidation({ ...form, phone: 'abc' }), /phone/);
  assert.match(profileValidation({ ...form, name: 'x'.repeat(121) }), /Name/);
  assert.match(profileValidation({ ...form, gender: 'Unknown' }), /gender/);
});
test('dirty state, reset baseline and uncertain outcome comparison', () => {
  const form = profileForm(profile);
  assert.equal(profileDirty(form, profile), false);
  assert.equal(profileDirty({ ...form, name: 'New Name' }, profile), true);
  assert.equal(canLeavePatientModule(() => true, () => false), false);
  assert.equal(canLeavePatientModule(() => false, () => false), true);
  assert.equal(profileMatches(profile, profilePayload(form)), true);
  assert.equal(profileMatches(profile, { ...profilePayload(form), name: 'New Name' }), false);
});
test('authenticated read and update submit only supported fields', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options });
    return { ok: true, json: async () => ({ success: true, data: profile }) }; };
  assert.equal((await patientProfileRead('token', new AbortController().signal)).name, 'Asha Rao');
  await patientProfileSave('token', { ...profileForm(profile), email: 'forged@example.test' }, new AbortController().signal);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[1].options.method, 'PUT');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(calls[1].options.body), { name: 'Asha Rao', phone: '+91 98765 43210', age: 35, gender: 'Female' });
});
test('network update is uncertain; validation and authorization failures are distinct', async () => {
  const form = profileForm(profile);
  globalThis.fetch = async () => { throw new TypeError('network'); };
  await assert.rejects(patientProfileSave('token', form, new AbortController().signal), (error) => error.uncertain);
  globalThis.fetch = async () => ({ ok: false, status: 409 });
  await assert.rejects(patientProfileSave('token', form, new AbortController().signal), (error) => error.status === 409 && !error.uncertain);
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(patientProfileRead('token', new AbortController().signal), { status: 401 });
});
test('appearance selection accepts only the persisted global theme choices', () => {
  const choices = [];
  assert.equal(selectPatientTheme('dark', (value) => choices.push(value)), true);
  assert.equal(selectPatientTheme('light', (value) => choices.push(value)), true);
  assert.equal(selectPatientTheme('system', (value) => choices.push(value)), false);
  assert.deepEqual(choices, ['dark', 'light']);
});
