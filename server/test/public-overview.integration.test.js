const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('public overview returns safe defaults and exact active directory counts', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { HospitalSettings, Department, Doctor, User } = models;
  const get = async (query = '') => {
    const response = await fetch(`${baseUrl}/api/public/overview${query}`);
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  };
  const empty = await get();
  assert.equal(empty.status, 200);
  assert.equal(empty.cache, 'public, max-age=60');
  assert.deepEqual(empty.body, { success: true, data: {
    hospital: { name: 'MediFlow', address: '', phone: '', email: '' },
    counts: { activeDepartments: 0, activeDoctors: 0, availableDoctors: 0 },
  } });
  assert.equal((await get('?unused=1')).status, 400);

  await HospitalSettings.create({ name: 'Example Hospital', address: '1 Example Road',
    phone: '+91 5550000000', email: 'info@example.test' });
  const [active, second, closed] = await Promise.all([
    Department.create({ name: 'Active', isActive: true }),
    Department.create({ name: 'Second', isActive: true }),
    Department.create({ name: 'Closed', isActive: false }),
  ]);
  async function doctor(name, department, fields = {}) {
    const user = await User.create({ name, email: `${randomUUID()}@example.test`,
      password: 'PRIVATE PASSWORD', role: 'doctor' });
    return Doctor.create({ userId: user._id, name, specialization: 'General', qualification: 'MD',
      experience: 5, phone: 'PRIVATE DOCTOR PHONE', department, consultationFee: 500,
      availabilityStatus: 'Available', ...fields });
  }
  await doctor('Available one', active._id);
  await doctor('Available two', second._id);
  await doctor('Unavailable', active._id, { availabilityStatus: 'Unavailable' });
  await doctor('Inactive doctor', active._id, { isActive: false });
  await doctor('Closed department doctor', closed._id);
  await doctor('No department doctor', null);
  const populated = await get();
  assert.equal(populated.status, 200);
  assert.deepEqual(populated.body, { success: true, data: {
    hospital: { name: 'Example Hospital', address: '1 Example Road',
      phone: '+91 5550000000', email: 'info@example.test' },
    counts: { activeDepartments: 2, activeDoctors: 3, availableDoctors: 2 },
  } });
  assert.ok(!JSON.stringify(populated.body).includes('PRIVATE'));
  assert.equal((await get('?page=1')).status, 400);
});
