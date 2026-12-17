const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor password changes are authorized, atomic and invalidate old tokens',
  { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
    const { baseUrl, models } = await startIntegrationApp(t);
    const { User, Doctor, Department, ActivityLog } = models;
    const oldPassword = 'Old-password-123';
    const newPassword = 'New-password-456';
    const users = await User.create(await Promise.all(['admin', 'patient', 'doctor', 'doctor', 'doctor', 'doctor']
      .map(async (role) => ({ name: role, email: randomUUID() + '@example.test',
        password: await bcrypt.hash(oldPassword, 12), role }))));
    const [admin, patient, doctorUser, inactiveUser, missingUser, concurrentUser] = users;
    const department = await Department.create({ name: 'General', isActive: true });
    const makeDoctor = (user, isActive = true) => Doctor.create({ userId: user._id, name: 'Dr Test',
      specialization: 'General', qualification: 'MD', experience: 4, phone: '+91 12345', department: department._id,
      consultationFee: 100, isActive });
    await makeDoctor(doctorUser);
    await makeDoctor(inactiveUser, false);
    await makeDoctor(concurrentUser);
    const path = '/api/doctor/settings/password';
    const legacyToken = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
    const request = async (token, body, endpoint = path) => {
      const response = await fetch(baseUrl + endpoint, { method: 'POST', headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json',
      }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json(), headers: response.headers };
    };
    const input = { currentPassword: oldPassword, newPassword };
    assert.equal((await request(null, input)).status, 401);
    for (const user of [admin, patient, inactiveUser, missingUser]) {
      const response = await request(legacyToken(user), input);
      assert.equal(response.status, user === missingUser ? 404 : 403);
    }
    const token = legacyToken(doctorUser);
    for (const body of [{ ...input, extra: 'x' }, { currentPassword: oldPassword },
      { currentPassword: oldPassword, newPassword: oldPassword },
      { currentPassword: oldPassword, newPassword: 'short' }]) {
      assert.equal((await request(token, body)).status, 400);
    }
    assert.equal((await request(token, input, path + '?unused=1')).status, 400);
    assert.equal((await request(token, { ...input, currentPassword: 'wrong' })).status, 403);
    assert.equal(await ActivityLog.countDocuments({ action: 'DoctorPasswordChange' }), 0);

    const originalSave = ActivityLog.prototype.save;
    ActivityLog.prototype.save = function (...args) {
      if (this.action === 'DoctorPasswordChange') throw new Error('Injected audit failure');
      return originalSave.apply(this, args);
    };
    try { assert.equal((await request(token, input)).status, 500); }
    finally { ActivityLog.prototype.save = originalSave; }
    let stored = await User.findById(doctorUser.id).select('+password');
    assert.equal(stored.authTokenVersion, 0);
    assert.equal(await bcrypt.compare(oldPassword, stored.password), true);
    assert.equal(await ActivityLog.countDocuments({ action: 'DoctorPasswordChange' }), 0);

    const changed = await request(token, input);
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.headers.get('cache-control'), 'private, no-store');
    stored = await User.findById(doctorUser.id).select('+password');
    assert.equal(stored.authTokenVersion, 1);
    assert.equal(await bcrypt.compare(newPassword, stored.password), true);
    assert.equal((await request(token, input)).status, 401);
    const login = (password) => request(null, { email: doctorUser.email, password }, '/api/auth/login');
    assert.equal((await login(oldPassword)).status, 401);
    const freshLogin = await login(newPassword);
    assert.equal(freshLogin.status, 200, JSON.stringify(freshLogin.body));
    assert.equal((await request(freshLogin.body.data.token, { currentPassword: 'wrong', newPassword: 'Another-password-789' })).status, 403);

    const concurrentToken = legacyToken(concurrentUser);
    const results = await Promise.all([request(concurrentToken, input), request(concurrentToken, input)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 403]);
    assert.equal((await User.findById(concurrentUser.id)).authTokenVersion, 1);
    assert.equal(await ActivityLog.countDocuments({ action: 'DoctorPasswordChange' }), 2);
    const audits = await ActivityLog.find({ action: 'DoctorPasswordChange' }).lean();
    assert.ok(!JSON.stringify(audits).includes(oldPassword));
    assert.ok(!JSON.stringify(audits).includes(newPassword));
    assert.ok(!JSON.stringify(changed.body).includes(newPassword));
  });
