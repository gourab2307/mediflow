const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fields, passwordFields, SettingsError } = require('../settings/settingsValidation');

test('profile and hospital fields allow only normalized bounded safe values', () => {
  assert.deepEqual(fields({ name: '  Hospital  ', email: ' ADMIN@EXAMPLE.TEST ' }, ['name', 'email']),
    { name: 'Hospital', email: 'admin@example.test' });
  assert.throws(() => fields({ name: 'a'.repeat(121) }, ['name', 'email'], { profile: true }), SettingsError);
  for (const body of [{ password: 'secret' }, { token: 'secret' }, { name: '' },
    { email: 'bad' }, { name: 'a'.repeat(161) }, { phone: 'private@example.test' }, []]) {
    assert.throws(() => fields(body, ['name', 'address', 'phone', 'email']), SettingsError);
  }
  assert.deepEqual(fields({ address: '', phone: '+91 1234-5678' }, ['name', 'address', 'phone', 'email']),
    { address: '', phone: '+91 1234-5678' });
});

test('password input requires current secret and a distinct bcrypt-safe replacement', () => {
  assert.deepEqual(passwordFields({ currentPassword: 'old-secret', newPassword: 'new-secret' }),
    { currentPassword: 'old-secret', newPassword: 'new-secret' });
  for (const body of [{ currentPassword: 'old-secret', newPassword: 'short' },
    { currentPassword: 'same-secret', newPassword: 'same-secret' },
    { currentPassword: 'old-secret', newPassword: 'a'.repeat(73) },
    { currentPassword: 'old-secret', newPassword: 'new-secret', token: 'private' },
    { currentPassword: '', newPassword: 'new-secret' }, {}]) {
    assert.throws(() => passwordFields(body), SettingsError);
  }
});
