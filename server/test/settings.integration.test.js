const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('administrator settings on the disposable MongoDB replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' && 'Requires the dedicated local replica set.',
}, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const { User, ActivityLog, HospitalSettings } = models;
  const originalPassword = 'original-password';
  const admin = await User.create({ name: 'Dummy admin', email: randomUUID() + '@example.test',
    password: await bcrypt.hash(originalPassword, 4), role: 'admin' });
  const patient = await User.create({ name: 'Dummy patient', email: randomUUID() + '@example.test',
    password: 'dummy-hash', role: 'patient' });
  const token = (account) => jwt.sign({ sub: account.id, role: account.role }, process.env.JWT_SECRET);
  const initialToken = token(admin);
  let activeToken = initialToken;
  async function request(path, { method = 'GET', bearer = activeToken, body } = {}) {
    const response = await fetch(baseUrl + '/api/settings' + path, { method,
      headers: { ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  }

  await t.test('authorization and safe profile retrieval', async () => {
    assert.equal((await request('/profile', { bearer: null })).status, 401);
    assert.equal((await request('/profile', { bearer: token(patient) })).status, 403);
    const profile = await request('/profile');
    assert.equal(profile.status, 200);
    assert.deepEqual(Object.keys(profile.body.data).sort(), ['email', 'id', 'name', 'role', 'updatedAt']);
    assert(!JSON.stringify(profile.body).includes(originalPassword));
    assert.equal((await request('/hospital', { bearer: token(patient) })).status, 403);
    assert.equal((await request('/password', { method: 'POST', bearer: token(patient), body: {
      currentPassword: 'anything', newPassword: 'new-password' } })).status, 403);
  });

  await t.test('profile validation, persistence, uniqueness and no-op audit', async () => {
    assert.equal((await request('/profile', { method: 'PUT', body: { role: 'patient' } })).status, 400);
    assert.equal((await request('/profile', { method: 'PUT', body: { email: 'bad' } })).status, 400);
    assert.equal((await request('/profile', { method: 'PUT', body: { email: patient.email } })).status, 409);
    const updated = await request('/profile', { method: 'PUT', body: { name: '  Updated admin  ' } });
    assert.equal(updated.status, 200, updated.body.message);
    assert.equal(updated.body.data.name, 'Updated admin');
    assert.equal((await User.findById(admin.id)).name, 'Updated admin');
    assert.equal(await ActivityLog.countDocuments({ action: 'ProfileUpdate' }), 1);
    assert.equal((await request('/profile', { method: 'PUT', body: { name: 'Updated admin' } })).status, 200);
    assert.equal(await ActivityLog.countDocuments({ action: 'ProfileUpdate' }), 1);
  });

  await t.test('hospital singleton persists, validates and logs only changes', async () => {
    const empty = await request('/hospital');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.data.name, '');
    assert.equal((await request('/hospital', { method: 'PUT', body: { phone: 'invalid phone!' } })).status, 400);
    const body = { name: '  Dummy Hospital  ', address: '  1 Test Street  ', phone: '+91 12345 67890',
      email: ' HELLO@EXAMPLE.TEST ' };
    const updated = await request('/hospital', { method: 'PUT', body });
    assert.equal(updated.status, 200, updated.body.message);
    assert.equal(updated.body.data.name, 'Dummy Hospital');
    assert.equal(updated.body.data.email, 'hello@example.test');
    assert.equal((await request('/hospital')).body.data.name, 'Dummy Hospital');
    assert.equal(await HospitalSettings.countDocuments(), 1);
    assert.equal(await ActivityLog.countDocuments({ action: 'HospitalSettingsUpdate' }), 1);
    assert.equal((await request('/hospital', { method: 'PUT', body: { name: 'Dummy Hospital' } })).status, 200);
    assert.equal(await ActivityLog.countDocuments({ action: 'HospitalSettingsUpdate' }), 1);
  });

  await t.test('password change verifies current password and invalidates every prior token', async () => {
    await db.collection(User.collection.name).updateOne({ _id: admin._id }, { $unset: { authTokenVersion: '' } });
    assert.equal((await request('/profile')).status, 200, 'Existing version-zero tokens remain valid for legacy users.');
    assert.equal((await request('/password', { method: 'POST', body: {
      currentPassword: 'wrong-password', newPassword: 'replacement-password' } })).status, 403);
    assert.equal((await request('/password', { method: 'POST', body: {
      currentPassword: originalPassword, newPassword: 'short' } })).status, 400);
    const changed = await request('/password', { method: 'POST', body: {
      currentPassword: originalPassword, newPassword: 'replacement-password' } });
    assert.equal(changed.status, 200, changed.body.message);
    assert.equal((await request('/profile', { bearer: initialToken })).status, 401);
    assert.equal(await ActivityLog.countDocuments({ action: 'PasswordChange' }), 1);
    const stored = await User.findById(admin.id).select('+password');
    assert.equal(stored.authTokenVersion, 1);
    assert.equal(await bcrypt.compare('replacement-password', stored.password), true);
    assert.equal(await bcrypt.compare(originalPassword, stored.password), false);
    const oldLogin = await fetch(baseUrl + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: admin.email, password: originalPassword }) });
    assert.equal(oldLogin.status, 401);
    const newLogin = await fetch(baseUrl + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: admin.email, password: 'replacement-password' }) });
    assert.equal(newLogin.status, 200);
    const loginBody = await newLogin.json();
    assert.equal(jwt.decode(loginBody.data.token).authTokenVersion, 1);
    activeToken = loginBody.data.token;
    assert.equal((await request('/profile', { bearer: loginBody.data.token })).status, 200);
    const audit = await ActivityLog.findOne({ action: 'PasswordChange' }).lean();
    assert(!JSON.stringify(audit).includes(originalPassword));
    assert(!JSON.stringify(audit).includes('replacement-password'));
  });

  await t.test('failed password audit rolls back the hash and token version', async () => {
    const before = await User.findById(admin.id).select('+password');
    await db.command({ collMod: ActivityLog.collection.name,
      validator: { summary: { $ne: 'Administrator password changed' } } });
    try {
      assert.equal((await request('/password', { method: 'POST', body: {
        currentPassword: 'replacement-password', newPassword: 'another-password' } })).status, 500);
    } finally {
      await db.command({ collMod: ActivityLog.collection.name, validator: {} });
    }
    const after = await User.findById(admin.id).select('+password');
    assert.equal(after.password, before.password);
    assert.equal(after.authTokenVersion, before.authTokenVersion);
    assert.equal(await ActivityLog.countDocuments({ action: 'PasswordChange' }), 1);
    assert.equal((await request('/profile')).status, 200);
  });

  await t.test('audit insert rejection rolls back hospital settings', async () => {
    const before = await HospitalSettings.findById(HospitalSettings.singletonId).lean();
    await db.command({ collMod: ActivityLog.collection.name,
      validator: { summary: { $ne: 'Hospital settings updated' } } });
    try {
      assert.equal((await request('/hospital', { method: 'PUT', body: { name: 'Should roll back' } })).status, 500);
    } finally {
      await db.command({ collMod: ActivityLog.collection.name, validator: {} });
    }
    assert.equal((await HospitalSettings.findById(HospitalSettings.singletonId).lean()).name, before.name);
  });
});
