const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient password changes lock lifecycle, invalidate JWTs and remain audit-safe', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Patient, ActivityLog } = models;
  const oldPassword = 'Old-password-123';
  const newPassword = 'New-password-456';
  const hash = await bcrypt.hash(oldPassword, 4);
  const account = (role, fields = {}) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: hash, role, ...fields });
  const [owner, other, missing, inactive, doctor, admin, concurrent] = await Promise.all([
    account('patient'), account('patient'), account('patient'),
    account('patient', { isActive: false }), account('doctor'), account('admin'), account('patient'),
  ]);
  const [profile, otherProfile, concurrentProfile] = await Promise.all([
    Patient.create({ userId: owner._id, name: 'Owner', age: 30, gender: 'Other', phone: '555-0101' }),
    Patient.create({ userId: other._id, name: 'Other', age: 31, gender: 'Other', phone: '555-0102' }),
    Patient.create({ userId: concurrent._id, name: 'Concurrent', age: 32, gender: 'Other', phone: '555-0103' }),
  ]);
  await Patient.create({ userId: inactive._id, name: 'Inactive', age: 33,
    gender: 'Other', phone: '555-0104' });
  const token = (user, claims = {}) => jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET);
  const path = '/api/patient/settings/password';
  const input = { currentPassword: oldPassword, newPassword };
  const request = async (jwtToken, body, endpoint = path) => {
    const response = await fetch(baseUrl + endpoint, { method: 'POST', headers: {
      ...(jwtToken ? { Authorization: 'Bearer ' + jwtToken } : {}),
      'Content-Type': 'application/json',
    }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  assert.equal((await request(null, input)).status, 401);
  for (const [user, expected] of [[admin, 403], [doctor, 403], [inactive, 403], [missing, 404]]) {
    assert.equal((await request(token(user), input)).status, expected);
  }
  const legacyToken = token(owner);
  for (const body of [{}, { currentPassword: oldPassword },
    { ...input, extra: 'x' }, { currentPassword: oldPassword, newPassword: oldPassword },
    { currentPassword: oldPassword, newPassword: 'short' },
    { currentPassword: oldPassword, newPassword: 12345678 }]) {
    assert.equal((await request(legacyToken, body)).status, 400);
  }
  assert.equal((await request(legacyToken, input, path + '?extra=1')).status, 400);
  assert.equal((await request(legacyToken, { ...input, currentPassword: 'wrong' })).status, 403);
  assert.equal((await Patient.findById(profile.id)).bookingVersion, 0);
  assert.equal(await ActivityLog.countDocuments({ action: 'PatientPasswordChange' }), 0);

  const originalSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'PatientPasswordChange') throw new Error('Injected audit failure');
    return originalSave.apply(this, args);
  };
  try { assert.equal((await request(legacyToken, input)).status, 500); }
  finally { ActivityLog.prototype.save = originalSave; }
  let stored = await User.findById(owner.id).select('+password');
  assert.equal(stored.authTokenVersion, 0);
  assert.equal(stored.patientTokenVersion, 0);
  assert.equal(await bcrypt.compare(oldPassword, stored.password), true);
  assert.equal((await Patient.findById(profile.id)).bookingVersion, 0);
  assert.equal(await ActivityLog.countDocuments({ action: 'PatientPasswordChange' }), 0);

  const changed = await request(legacyToken, input);
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(changed.body, { success: true,
    message: 'Password changed. Sign in again on all devices.' });
  stored = await User.findById(owner.id).select('+password');
  assert.equal(stored.authTokenVersion, 1);
  assert.equal(stored.patientTokenVersion, 0);
  assert.equal(await bcrypt.compare(newPassword, stored.password), true);
  assert.equal((await Patient.findById(profile.id)).bookingVersion, 1);
  assert.equal((await request(legacyToken, input)).status, 401);
  const login = async (password, user = owner) => {
    const response = await fetch(baseUrl + '/api/auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password }) });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await login(oldPassword)).status, 401);
  const fresh = await login(newPassword);
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal((await request(fresh.body.data.token,
    { currentPassword: 'wrong', newPassword: 'Another-password-789' })).status, 403);
  const audit = await ActivityLog.findOne({ action: 'PatientPasswordChange' }).lean();
  assert.equal(audit.actorRole, 'patient');
  assert.ok(!JSON.stringify(audit).includes(oldPassword));
  assert.ok(!JSON.stringify(audit).includes(newPassword));
  assert.ok(!JSON.stringify(changed.body).includes(oldPassword));
  assert.ok(!JSON.stringify(changed.body).includes(newPassword));

  const raceToken = token(concurrent);
  const race = await Promise.all([request(raceToken, input), request(raceToken, input)]);
  assert.equal(race.filter((response) => response.status === 200).length, 1);
  assert.ok(race.every((response) => [200, 401, 403, 409].includes(response.status)));
  assert.equal((await User.findById(concurrent.id)).authTokenVersion, 1);
  assert.equal((await Patient.findById(concurrentProfile.id)).bookingVersion, 1);
  assert.equal(await ActivityLog.countDocuments({ action: 'PatientPasswordChange' }), 2);

  const adminRequest = async (method, patientId) => {
    const response = await fetch(baseUrl + '/api/patients/' + patientId +
      (method === 'PATCH' ? '/reactivate' : ''), { method,
      headers: { Authorization: 'Bearer ' + token(admin), 'Content-Type': 'application/json' },
      body: '{}' });
    return response.status;
  };
  assert.equal(await adminRequest('DELETE', otherProfile.id), 200);
  assert.equal((await request(token(other), input)).status, 403);
  assert.equal(await adminRequest('PATCH', otherProfile.id), 200);
  assert.equal((await request(token(other), input)).status, 401);
  assert.equal((await request(token(other, { patientTokenVersion: 1 }), input)).status, 200);
  const afterReactivation = await User.findById(other.id).select('+password');
  assert.equal(afterReactivation.patientTokenVersion, 1);
  assert.equal(afterReactivation.authTokenVersion, 1);

  const archiveRaceToken = token(other, { patientTokenVersion: 1, authTokenVersion: 1 });
  const archiveRace = await Promise.all([
    request(archiveRaceToken, { currentPassword: newPassword, newPassword: 'Latest-password-789' }),
    adminRequest('DELETE', otherProfile.id),
  ]);
  assert.equal(archiveRace[1], 200);
  assert.ok([200, 401, 403, 409].includes(archiveRace[0].status));
  const finalAccount = await User.findById(other.id);
  const finalProfile = await Patient.findById(otherProfile.id);
  assert.equal(finalAccount.patientArchiveSuspended, true);
  assert.equal(finalProfile.isArchived, true);
  assert.equal(finalAccount.authTokenVersion, archiveRace[0].status === 200 ? 2 : 1);
  assert.equal(finalAccount.patientTokenVersion, 2);
  assert.equal(await ActivityLog.countDocuments({ action: 'PatientPasswordChange' }),
    archiveRace[0].status === 200 ? 4 : 3);
});
