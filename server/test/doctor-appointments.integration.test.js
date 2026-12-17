const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor appointment list, detail and transactional authorization', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, ActivityLog } = models;
  const accounts = await User.create(['doctor', 'doctor', 'doctor', 'patient', 'admin'].map((role) => ({
    name: 'Test ' + role, email: randomUUID() + '@example.test', password: 'unused', role,
  })));
  const [firstUser, secondUser, inactiveUser, patientUser, adminUser] = accounts;
  const department = await Department.create({ name: 'General Medicine' });
  const doctor = (user, name, isActive = true) => Doctor.create({ userId: user._id, name, specialization: 'General',
    qualification: 'MD', experience: 2, phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100, isActive });
  const [first, second] = await Promise.all([doctor(firstUser, 'Doctor One'), doctor(secondUser, 'Doctor Two'), doctor(inactiveUser, 'Inactive', false)]);
  const [ada, ben] = await Patient.create([
    { name: 'Ada Example', age: 42, gender: 'Female', phone: 'PRIVATE ADA PHONE' },
    { name: 'Ben Example', age: 30, gender: 'Male', phone: 'PRIVATE BEN PHONE' },
  ]);
  const token = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
  const get = async (path, user) => {
    const response = await fetch(baseUrl + path, { headers: user ? { Authorization: 'Bearer ' + token(user) } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const patch = (id, status) => fetch(baseUrl + '/api/appointments/' + id + '/status', {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token(firstUser), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  const root = '/api/doctor/appointments';
  assert.equal((await get(root)).status, 401);
  assert.equal((await get(root, adminUser)).status, 403);
  assert.equal((await get(root, patientUser)).status, 403);
  assert.equal((await get(root, inactiveUser)).status, 403);
  const empty = await get(root, firstUser);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(empty.body.pagination, { page: 1, limit: 10, total: 0, totalPages: 0 });
  assert.deepEqual(empty.body.data, []);
  for (const query of ['?page=0', '?page=10001', '?limit=101', '?limit=-1', '?limit=1&limit=2', '?scope=unknown',
    '?status=Done', '?from=2026-02-30', '?from=2026-02-02&to=2026-02-01', '?search=%0A', '?extra=1']) {
    assert.equal((await get(root + query, firstUser)).status, 400, query);
  }
  assert.equal((await get(root + '/bad', firstUser)).status, 400);
  assert.equal((await get(root + '/' + new mongoose.Types.ObjectId(), firstUser)).status, 404);

  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const after = new Date(today.getTime() + 2 * 86_400_000);
  const make = (doctorId, patientId, date, status, startTime) => ({ doctor: doctorId, patient: patientId,
    department: department._id, bookedBy: adminUser._id, appointmentDate: date, startTime, endTime: '23:59',
    type: 'In-Person', status, reason: 'PRIVATE REASON', consultationNotes: 'PRIVATE CONSULTATION NOTES',
    cancellationReason: 'PRIVATE CANCEL REASON', createdAt: new Date(), updatedAt: new Date() });
  const inserted = await Appointment.collection.insertMany([
    make(first._id, ada._id, today, 'Pending', '09:00'),
    make(first._id, ada._id, today, 'Confirmed', '09:00'),
    make(first._id, ben._id, tomorrow, 'Pending', '10:00'),
    make(first._id, ben._id, after, 'Completed', '11:00'),
    make(first._id, ada._id, yesterday, 'Completed', '08:00'),
    make(first._id, ada._id, new Date(tomorrow.getTime() - 1), 'Rejected', '12:00'),
    make(first._id, ada._id, tomorrow, 'LegacyStatus', '13:00'),
    make(second._id, ben._id, tomorrow, 'Pending', '10:00'),
  ]);
  const ids = Object.values(inserted.insertedIds);
  const todayList = await get(root + '?scope=today', firstUser);
  assert.equal(todayList.status, 200, JSON.stringify(todayList.body));
  assert.equal(todayList.body.pagination.total, 3);
  assert.equal(todayList.body.data.length, 3);
  assert.equal(todayList.body.data[0].id, String(ids[0]));
  assert.equal(todayList.body.data[1].id, String(ids[1]));
  assert.ok(todayList.body.data.every((row) => row.patient.name === 'Ada Example'));
  assert.equal((await get(root + '?scope=today&status=Pending', firstUser)).body.pagination.total, 1);
  assert.equal((await get(root + '?scope=all&status=Unknown', firstUser)).body.pagination.total, 1);
  assert.equal((await get(root + '?scope=all&from=' + today.toISOString().slice(0, 10) + '&to=' + today.toISOString().slice(0, 10), firstUser)).body.pagination.total, 3);
  assert.equal((await get(root + '?scope=all&to=' + yesterday.toISOString().slice(0, 10), firstUser)).body.pagination.total, 1);
  assert.equal((await get(root + '?scope=all&from=' + tomorrow.toISOString().slice(0, 10), firstUser)).body.pagination.total, 3);
  assert.equal((await get(root + '?scope=all&search=ADA', firstUser)).body.pagination.total, 5);
  assert.equal((await get(root + '?scope=all&search=example', firstUser)).body.pagination.total, 7);
  assert.equal((await get(root + '?scope=all&search=%2E%2A', firstUser)).body.pagination.total, 0);
  const pageOne = await get(root + '?scope=all&page=1&limit=2', firstUser);
  const pageTwo = await get(root + '?scope=all&page=2&limit=2', firstUser);
  assert.deepEqual(pageOne.body.pagination, { page: 1, limit: 2, total: 7, totalPages: 4 });
  assert.equal(pageTwo.body.data.length, 2);
  assert.notEqual(pageOne.body.data[0].id, pageTwo.body.data[0].id);
  const defaultList = await get(root, firstUser);
  assert.equal(defaultList.status, 200, JSON.stringify(defaultList.body));
  assert.ok(defaultList.body.pagination.total >= 3);
  assert.equal((await get(root + '?scope=past', firstUser)).status, 200);
  const other = await get(root + '?scope=all', secondUser);
  assert.equal(other.body.pagination.total, 1);
  assert.equal(other.body.data[0].patient.name, 'Ben Example');
  assert.ok(!JSON.stringify(pageOne.body).includes('PRIVATE'));
  const detail = await get(root + '/' + ids[4], firstUser);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.patient.name, 'Ada Example');
  assert.equal(detail.body.data.patient.age, 42);
  assert.equal(detail.body.data.reason, 'PRIVATE REASON');
  assert.equal(detail.body.data.consultationNotes, 'PRIVATE CONSULTATION NOTES');
  assert.ok(!JSON.stringify(detail.body).includes('PRIVATE ADA PHONE'));
  assert.ok(!JSON.stringify(detail.body).includes('PRIVATE DOCTOR PHONE'));
  assert.equal((await get(root + '/' + ids[7], firstUser)).status, 404);
  assert.equal((await get(root + '/' + ids[0] + '?extra=1', firstUser)).status, 400);

  // Concurrent status requests must not create two audit events or bypass the
  // compare-and-set status transition.
  const competing = await Promise.all([patch(ids[0], 'Confirmed'), patch(ids[0], 'Rejected')]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [200, 409]);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: ids[0] }), 1);
  assert.equal((await Doctor.findById(first._id).select('bookingLock')).bookingLock, 1);

  // Force deactivation after request middleware, immediately before the
  // transaction's doctor lock. The appointment and audit must remain unchanged.
  const originalUpdate = Doctor.updateOne;
  let deactivated = false;
  Doctor.updateOne = function (filter, update, options) {
    if (!deactivated && update?.$inc?.bookingLock && String(filter._id) === String(first._id)) {
      deactivated = true;
      return Doctor.collection.updateOne({ _id: first._id }, { $set: { isActive: false } })
        .then(() => originalUpdate.call(this, filter, update, options));
    }
    return originalUpdate.call(this, filter, update, options);
  };
  try {
    const result = await patch(ids[2], 'Confirmed');
    assert.equal(result.status, 403);
  } finally { Doctor.updateOne = originalUpdate; }
  assert.equal((await Appointment.findById(ids[2]).select('status')).status, 'Pending');
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: ids[2] }), 0);
  assert.equal((await Doctor.findById(first._id).select('bookingLock')).bookingLock, 1);
  assert.equal((await get(root, firstUser)).status, 403);
});
