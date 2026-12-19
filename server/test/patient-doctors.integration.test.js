const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient doctor discovery authorization, filters, pagination and safe fields', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department } = models;
  const user = (role, extra = {}) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'PRIVATE PASSWORD', role, ...extra });
  const [patientUser, archivedUser, missingUser, inactiveUser, admin, doctorAccount] = await Promise.all([
    user('patient'), user('patient'), user('patient'), user('patient', { isActive: false }), user('admin'), user('doctor'),
  ]);
  await Promise.all([
    Patient.create({ userId: patientUser._id, name: 'Synthetic patient', age: 30, gender: 'Other', phone: '555-0000' }),
    Patient.create({ userId: archivedUser._id, name: 'Archived patient', age: 30, gender: 'Other', phone: '555-0000', isArchived: true }),
    Patient.create({ userId: inactiveUser._id, name: 'Inactive patient', age: 30, gender: 'Other', phone: '555-0000' }),
  ]);
  const [active, other, inactiveDepartment] = await Promise.all([
    Department.create({ name: 'Cardiology', isActive: true }),
    Department.create({ name: 'Neurology', isActive: true }),
    Department.create({ name: 'Closed department', isActive: false }),
  ]);
  const makeDoctor = (name, specialization, department, fields = {}) => Doctor.create({
    userId: fields.userId ?? doctorAccount._id, name, specialization, qualification: 'MD', experience: 8,
    phone: 'PRIVATE DOCTOR PHONE', department, consultationFee: 750, bio: 'Synthetic professional bio',
    availabilityStatus: 'Available', isActive: true, bookingLock: 11, ...fields,
  });
  const [ava, unavailable, beta, hidden, closed, noDepartment] = await Promise.all([
    makeDoctor('Dr. Ava', 'Heart care', active._id),
    makeDoctor('Dr. Bea', 'General', active._id, { availabilityStatus: 'Unavailable', userId: (await user('doctor'))._id }),
    makeDoctor('Dr. Cora', 'Heart care', other._id, { userId: (await user('doctor'))._id }),
    makeDoctor('Dr. Hidden', 'Heart care', active._id, { isActive: false, userId: (await user('doctor'))._id }),
    makeDoctor('Dr. Closed', 'Heart care', inactiveDepartment._id, { userId: (await user('doctor'))._id }),
    makeDoctor('Dr. Detached', 'Heart care', null, { userId: (await user('doctor'))._id }),
  ]);
  assert.ok(hidden && closed && noDepartment);
  const token = (account) => jwt.sign({ sub: account.id }, process.env.JWT_SECRET);
  const get = async (account, query = '') => {
    const response = await fetch(baseUrl + '/api/patient/doctors' + query, {
      headers: account ? { Authorization: 'Bearer ' + token(account) } : {},
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  assert.equal((await get()).status, 401);
  assert.equal((await get(admin)).status, 403);
  assert.equal((await get(doctorAccount)).status, 403);
  assert.equal((await get(missingUser)).status, 404);
  assert.equal((await get(archivedUser)).status, 403);
  assert.equal((await get(inactiveUser)).status, 403);

  const all = await get(patientUser);
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.headers.get('cache-control'), 'private, no-store');
  assert.equal(all.body.total, 3);
  assert.equal(all.body.page, 1);
  assert.equal(all.body.limit, 10);
  assert.equal(all.body.totalPages, 1);
  assert.deepEqual(all.body.data.map((row) => row.id), [ava.id, unavailable.id, beta.id]);
  assert.deepEqual(Object.keys(all.body.data[0]).sort(), ['availabilityStatus', 'bio', 'consultationFee', 'department',
    'experience', 'id', 'name', 'qualification', 'specialization']);
  assert.deepEqual(Object.keys(all.body.data[0].department).sort(), ['id', 'name']);
  assert.equal(all.body.data[0].consultationFee, 750);
  assert.equal(all.body.data[1].availabilityStatus, 'Unavailable');
  assert.ok(!JSON.stringify(all.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(all.body).includes('bookingLock'));

  const page = await get(patientUser, '?limit=1&page=2');
  assert.equal(page.body.total, 3);
  assert.equal(page.body.totalPages, 3);
  assert.deepEqual(page.body.data.map((row) => row.id), [unavailable.id]);
  assert.deepEqual((await get(patientUser, '?page=4&limit=1')).body.data, []);
  assert.equal((await get(patientUser, '?search=heart')).body.total, 2);
  assert.equal((await get(patientUser, '?search=DR.%20AVA')).body.total, 1);
  assert.equal((await get(patientUser, '?search=Dr.%20.*')).body.total, 0);
  assert.equal((await get(patientUser, '?availabilityStatus=Unavailable')).body.total, 1);
  assert.equal((await get(patientUser, '?departmentId=' + active.id)).body.total, 2);
  assert.equal((await get(patientUser, '?departmentId=' + other.id + '&search=heart')).body.total, 1);
  assert.equal((await get(patientUser, '?departmentId=' + inactiveDepartment.id)).body.total, 0);

  for (const query of ['?page=0', '?page=-1', '?page=1.5', '?limit=101', '?limit=0', '?page=10001',
    '?availabilityStatus=Busy', '?departmentId=nope', '?unknown=1', '?search=a%0Ab', '?page=1&page=2']) {
    assert.equal((await get(patientUser, query)).status, 400, query);
  }
});
