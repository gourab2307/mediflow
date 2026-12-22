const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const { validNewPassword, validLoginPassword } = require('../validation/password');
const { passwordFields, SettingsError } = require('../settings/settingsValidation');

test('new passwords use eight Unicode characters and at most 72 UTF-8 bytes', () => {
  for (const value of ['12345678', 'a'.repeat(72), 'é'.repeat(36), '🙂'.repeat(8)]) {
    assert.equal(validNewPassword(value), true, value);
    assert.deepEqual(passwordFields({ currentPassword: 'old-secret', newPassword: value }),
      { currentPassword: 'old-secret', newPassword: value });
  }
  for (const value of ['1234567', 'a'.repeat(73), 'é'.repeat(37), '🙂'.repeat(7),
    null, 12345678, {}, ['12345678']]) {
    assert.equal(validNewPassword(value), false);
    assert.throws(() => passwordFields({ currentPassword: 'old-secret', newPassword: value }), SettingsError);
  }
  assert.equal(validLoginPassword('short'), true);
  assert.equal(validLoginPassword('x'.repeat(73)), true);
  assert.equal(validLoginPassword('x'.repeat(1025)), false);
  assert.equal(validLoginPassword({}), false);
  assert.throws(() => passwordFields({ currentPassword: 'x'.repeat(1025), newPassword: 'new-secret' }), SettingsError);
});

test('registration, login and doctor creation apply the appropriate password rules before expensive work', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret; });

  const admin = { _id: new mongoose.Types.ObjectId(), role: 'admin', isActive: true,
    name: 'Synthetic admin', email: 'admin@example.test', password: 'synthetic-hash' };
  const findOne = t.mock.method(User, 'findOne', ({ email }) => ({
    select: async () => email === admin.email ? admin : null,
    then: (resolve) => resolve(null),
  }));
  const findById = t.mock.method(User, 'findById', async () => admin);
  const exists = t.mock.method(User, 'exists', async () => false);
  const hash = t.mock.method(bcrypt, 'hash', async () => 'synthetic-hash');
  const compare = t.mock.method(bcrypt, 'compare', async () => true);
  const startSession = t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async () => {}, endSession: async () => {},
  }));
  const activity = require('../activity/recordMutation');
  t.mock.method(activity, 'recordMutation', async () => {});
  const authPath = require.resolve('../routes/auth');
  const savedAuth = require.cache[authPath];
  delete require.cache[authPath];
  const authRouter = require('../routes/auth');
  t.after(() => { if (savedAuth) require.cache[authPath] = savedAuth; else delete require.cache[authPath]; });
  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  app.use('/doctors', require('../routes/doctors'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function post(path, body, token) {
    const response = await fetch(origin + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const registration = (password) => post('/auth/register', { name: 'Synthetic patient',
    email: 'patient@example.test', password, age: 25, gender: 'Other', phone: '9876543210' });
  const doctorBody = (password) => ({ name: 'Synthetic doctor', email: 'doctor@example.test',
    password, specialization: 'General', qualification: 'MBBS', experience: 1,
    phone: '9876543210', consultationFee: 100 });
  const token = jwt.sign({ sub: String(admin._id), role: 'admin' }, secret);

  for (const password of ['short', 'x'.repeat(73), '🙂'.repeat(7), 12345678, {}]) {
    assert.equal((await registration(password)).status, 400);
    assert.equal((await post('/doctors', doctorBody(password), token)).status, 400);
  }
  assert.equal(findOne.mock.callCount(), 0);
  assert.equal(exists.mock.callCount(), 0);
  assert.equal(hash.mock.callCount(), 0);
  assert.equal(startSession.mock.callCount(), 0);

  // Login must accept existing short and 73-byte credentials for verification.
  for (const password of ['short', 'x'.repeat(73)]) {
    assert.equal((await post('/auth/login', { email: admin.email, password })).status, 200);
  }
  assert.equal(compare.mock.callCount(), 2);
  const priorLookups = findOne.mock.callCount();
  assert.equal((await post('/auth/login', { email: admin.email, password: 'x'.repeat(1025) })).status, 400);
  assert.equal(findOne.mock.callCount(), priorLookups);
  assert.equal(compare.mock.callCount(), 2);
  assert.equal(findById.mock.callCount() > 0, true);
});
