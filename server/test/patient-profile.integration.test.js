const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient self-profile authorization, isolation and archive lifecycle', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient } = models;
  const account = async (role, fields = {}) => User.create({
    name: 'Synthetic ' + role, email: randomUUID() + '@example.test', password: 'unused', role, ...fields,
  });
  const [first, second, missing, inactive, admin, doctor] = await Promise.all([
    account('patient'), account('patient'), account('patient'), account('patient', { isActive: false }),
    account('admin'), account('doctor'),
  ]);
  const [firstProfile, secondProfile] = await Promise.all([
    Patient.create({ userId: first._id, name: 'First synthetic patient', age: 32, gender: 'Other', phone: '555-0101' }),
    Patient.create({ userId: second._id, name: 'Second synthetic patient', age: 41, gender: 'Female', phone: '555-0102' }),
  ]);
  await Patient.create({ userId: inactive._id, name: 'Inactive synthetic patient', age: 20, gender: 'Male', phone: '555-0103' });
  const token = (user, versions = {}) => jwt.sign({ sub: user.id, role: user.role, ...versions }, process.env.JWT_SECRET);
  const get = async (user, versions, suffix = '') => {
    const response = await fetch(baseUrl + '/api/patient/profile' + suffix, {
      headers: user ? { Authorization: 'Bearer ' + token(user, versions) } : {},
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };

  assert.equal((await get()).status, 401);
  assert.equal((await get(admin)).status, 403);
  assert.equal((await get(doctor)).status, 403);
  assert.equal((await get(missing)).status, 404);
  assert.equal((await get(inactive)).status, 403);
  assert.equal((await get(first, {}, '?patientId=' + secondProfile.id)).status, 400);

  const one = await get(first);
  const two = await get(second);
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.equal(one.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(one.body.data).sort(), ['age', 'email', 'gender', 'id', 'name', 'phone', 'role']);
  assert.equal(one.body.data.id, firstProfile.id);
  assert.equal(two.body.data.id, secondProfile.id);
  assert.equal(one.body.data.email, first.email);
  assert.ok(!JSON.stringify(one.body).includes(secondProfile.phone));

  await User.updateOne({ _id: first._id }, { $set: { authTokenVersion: 1 } });
  assert.equal((await get(first)).status, 401);
  assert.equal((await get(first, { authTokenVersion: 1 })).status, 200);
  await User.updateOne({ _id: first._id }, { $set: { authTokenVersion: 0 } });

  await Patient.updateOne({ _id: firstProfile._id }, { $set: { isArchived: true } });
  assert.equal((await get(first)).status, 403);
  await Patient.updateOne({ _id: firstProfile._id }, { $set: { isArchived: false } });

  const adminToken = token(admin);
  const adminRequest = async (path) => {
    const response = await fetch(baseUrl + path, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
      body: '{}',
    });
    return response.status;
  };
  // Exercise the real archive and reactivation transaction, including token invalidation.
  const archive = await fetch(baseUrl + '/api/patients/' + firstProfile.id, {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(archive.status, 200);
  assert.equal((await get(first)).status, 403);
  assert.equal(await adminRequest('/api/patients/' + firstProfile.id + '/reactivate'), 200);
  assert.equal((await get(first)).status, 401);
  assert.equal((await get(first, { patientTokenVersion: 1 })).status, 200);
});
