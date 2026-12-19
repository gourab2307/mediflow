const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('public directories allow anonymous safe discovery with strict filters', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Doctor, Department } = models;
  const [cardiology, neurology, closed] = await Promise.all([
    Department.create({ name: 'Cardiology', description: 'Heart care', isActive: true }),
    Department.create({ name: 'Neurology', description: 'Brain care', isActive: true }),
    Department.create({ name: 'Closed', description: 'Private', isActive: false }),
  ]);
  async function doctor(name, department, fields = {}) {
    const user = await User.create({ name, email: `${randomUUID()}@example.test`, password: 'PRIVATE PASSWORD', role: 'doctor' });
    return Doctor.create({ userId: user._id, name, specialization: 'Cardiac care', qualification: 'MD',
      experience: 7, phone: 'PRIVATE PHONE', department, consultationFee: 800,
      availabilityStatus: 'Available', bio: 'Professional bio', ...fields });
  }
  const ava = await doctor('Dr. Ava', cardiology._id);
  const bea = await doctor('Dr. Bea', neurology._id, { availabilityStatus: 'Unavailable' });
  const hidden = await doctor('Dr. Hidden', cardiology._id, { isActive: false });
  const closedDoctor = await doctor('Dr. Closed', closed._id);
  const get = async (path) => {
    const response = await fetch(`${baseUrl}/api/public/${path}`);
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  };
  const all = await get('doctors');
  assert.equal(all.status, 200);
  assert.equal(all.cache, 'public, max-age=60');
  assert.equal(all.body.total, 2);
  assert.deepEqual(all.body.data.map((row) => row.id), [ava.id, bea.id]);
  assert.deepEqual(Object.keys(all.body.data[0]).sort(), ['availabilityStatus', 'bio', 'consultationFee', 'department',
    'experience', 'id', 'name', 'qualification', 'specialization']);
  assert.equal(all.body.data[0].consultationFee, 800);
  assert.ok(!JSON.stringify(all.body).includes('PRIVATE'));
  assert.equal((await get('doctors?search=Dr.%20.*')).body.total, 0);
  assert.equal((await get('doctors?search=ava')).body.total, 1);
  assert.equal((await get('doctors?availabilityStatus=Unavailable')).body.total, 1);
  assert.equal((await get(`doctors?departmentId=${cardiology.id}`)).body.total, 1);
  assert.deepEqual((await get('doctors?page=2&limit=1')).body.data.map((row) => row.id), [bea.id]);
  assert.equal((await get(`doctors/${bea.id}`)).body.data.availabilityStatus, 'Unavailable');
  assert.equal((await get(`doctors/${hidden.id}`)).status, 404);
  assert.equal((await get(`doctors/${closedDoctor.id}`)).status, 404);
  assert.equal((await get('doctors/not-an-id')).status, 400);
  for (const query of ['?limit=101', '?page=0', '?search=a%0Ab', '?extra=1', '?page=1&page=2']) {
    assert.equal((await get(`doctors${query}`)).status, 400, query);
  }
  const departments = await get('departments');
  assert.equal(departments.body.total, 2);
  assert.deepEqual(departments.body.data.map((row) => row.name), ['Cardiology', 'Neurology']);
  assert.deepEqual(Object.keys(departments.body.data[0]).sort(), ['description', 'id', 'name']);
  assert.equal((await get('departments?search=Card.')).body.total, 0);
  assert.equal((await get('departments?search=card')).body.total, 1);
  assert.deepEqual((await get('departments?page=2&limit=1')).body.data.map((row) => row.name), ['Neurology']);
  assert.equal((await get(`departments/${cardiology.id}`)).body.data.description, 'Heart care');
  assert.equal((await get(`departments/${closed.id}`)).status, 404);
  assert.equal((await get('departments/not-an-id')).status, 400);
  for (const query of ['?limit=101', '?page=0', '?search=a%0Ab', '?extra=1', '?page=1&page=2']) {
    assert.equal((await get(`departments${query}`)).status, 400, query);
  }
  assert.equal((await get(`doctors/${ava.id}?extra=1`)).status, 400);
  assert.equal((await get(`departments/${cardiology.id}?extra=1`)).status, 400);

  // Public discovery must not grant access to adjacent protected workflows.
  const protectedRequests = [
    ['/api/doctors/' + ava.id + '/available-slots?date=2099-01-01', 'GET'],
    ['/api/patient/appointments', 'POST'],
    ['/api/patient/appointments', 'GET'],
    ['/api/patient/medical-records', 'GET'],
    ['/api/patient/prescriptions', 'GET'],
    ['/api/patient/billing/summary', 'GET'],
    ['/api/activity-logs', 'GET'],
    ['/api/settings/hospital', 'GET'],
  ];
  for (const [path, method] of protectedRequests) {
    const response = await fetch(baseUrl + path, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? '{}' : undefined });
    assert.equal(response.status, 401, `${method} ${path}`);
    const text = await response.text();
    assert.ok(!/PRIVATE|stack|password|token/i.test(text), path);
  }
  for (const path of ['doctors/not-an-id', `doctors/${hidden.id}`, `departments/${closed.id}`]) {
    const response = await get(path);
    assert.ok(!/PRIVATE|stack|password|token/i.test(JSON.stringify(response.body)), path);
  }
});
