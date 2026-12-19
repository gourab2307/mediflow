const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient overview snapshot counts, safe bounded lists, UTC cutoff and authorization', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { patientOverview } = require('../patient/overview');
  const { User, Patient, Doctor, Department, Appointment } = models;
  const makeUser = (role, fields = {}) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role, ...fields });
  const [owner, other, empty, missing, archived, inactive, admin, doctorUser] = await Promise.all([
    makeUser('patient'), makeUser('patient'), makeUser('patient'), makeUser('patient'),
    makeUser('patient'), makeUser('patient', { isActive: false }), makeUser('admin'), makeUser('doctor'),
  ]);
  const department = await Department.create({ name: 'Synthetic department' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Synthetic doctor', specialization: 'General',
    qualification: 'MD', experience: 1, phone: '555-0100', department: department._id, consultationFee: 0 });
  const profile = (user, name, isArchived = false) => Patient.create({ userId: user._id, name, age: 30,
    gender: 'Other', phone: '555-0101', isArchived });
  const [self, stranger] = await Promise.all([
    profile(owner, 'Owner private'), profile(other, 'Other private'), profile(empty, 'Empty patient'),
    profile(archived, 'Archived patient', true), profile(inactive, 'Inactive patient'),
  ]);
  const token = (user, versions = {}) => jwt.sign({ sub: user.id, ...versions }, process.env.JWT_SECRET);
  const get = async (user, suffix = '', versions = {}) => {
    const response = await fetch(baseUrl + '/api/patient/overview' + suffix, {
      headers: user ? { Authorization: 'Bearer ' + token(user, versions) } : {},
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  assert.equal((await get()).status, 401);
  assert.equal((await get(admin)).status, 403);
  assert.equal((await get(doctorUser)).status, 403);
  assert.equal((await get(missing)).status, 404);
  assert.equal((await get(archived)).status, 403);
  assert.equal((await get(inactive)).status, 403);
  assert.equal((await get(owner, '?patient=' + stranger.id)).status, 400);
  const zero = await get(empty);
  assert.equal(zero.status, 200);
  assert.equal(zero.headers.get('cache-control'), 'private, no-store');
  assert.equal(zero.body.appointmentCounts.total, 0);
  for (const value of Object.values(zero.body.appointmentCounts)) assert.equal(value, 0);
  assert.deepEqual(zero.body.upcoming.data, []);
  assert.equal(zero.body.upcoming.next, null);
  assert.deepEqual(zero.body.recentHistory.data, []);
  assert.equal(zero.body.patient.email, empty.email);
  assert.deepEqual(Object.keys(zero.body.patient).sort(), ['age', 'email', 'gender', 'id', 'name', 'phone', 'role']);

  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const appointment = (patient, date, startTime, status, reason = 'Private reason') => ({
    patient, doctor: doctor._id, department: department._id, bookedBy: admin._id,
    appointmentDate: date, startTime, endTime: '23:59', type: 'In-Person', status, reason,
    consultationNotes: 'INTERNAL CLINICAL NOTES', cancellationReason: 'INTERNAL CANCELLATION',
  });
  await Appointment.collection.insertMany([
    ...Array.from({ length: 7 }, (_, i) => appointment(self._id, new Date(tomorrow.getTime() + i * 86_400_000),
      '09:0' + i, i === 0 ? 'Confirmed' : 'Pending')),
    ...Array.from({ length: 6 }, (_, i) => appointment(self._id, yesterday, '08:0' + i,
      ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Completed'][i])),
    appointment(stranger._id, tomorrow, '08:00', 'Pending', 'OTHER PATIENT SECRET'),
  ]);
  const populated = await get(owner);
  assert.equal(populated.status, 200, JSON.stringify(populated.body));
  assert.equal(populated.body.appointmentCounts.total, 13);
  assert.equal(populated.body.appointmentCounts.upcoming, 7);
  assert.equal(populated.body.appointmentCounts.pending, 7);
  assert.equal(populated.body.appointmentCounts.confirmed, 2);
  assert.equal(populated.body.appointmentCounts.completed, 2);
  assert.equal(populated.body.appointmentCounts.cancelled, 1);
  assert.equal(populated.body.appointmentCounts.rejected, 1);
  assert.equal(populated.body.upcoming.total, 7);
  assert.equal(populated.body.upcoming.limit, 5);
  assert.equal(populated.body.upcoming.data.length, 5);
  assert.equal(populated.body.upcoming.next._id, populated.body.upcoming.data[0]._id);
  assert.equal(populated.body.recentHistory.data.length, 5);
  assert.equal(populated.body.recentHistory.data[0].startTime, '08:05');
  assert.ok(populated.body.upcoming.data.every((row) => row.doctor.name === 'Synthetic doctor'));
  assert.ok(populated.body.upcoming.data.every((row) => row.department.name === 'Synthetic department'));
  assert.ok(!JSON.stringify(populated.body).includes('INTERNAL'));
  assert.ok(!JSON.stringify(populated.body).includes('OTHER PATIENT SECRET'));
  assert.ok(!JSON.stringify(populated.body).includes('Other private'));
  assert.equal((await get(other)).body.appointmentCounts.total, 1);

  // A fixed clock checks the strict UTC start-time boundary, including midnight rollover.
  const fixed = new Date('2026-01-02T09:00:00.000Z');
  await Appointment.collection.insertMany([
    appointment(self._id, new Date('2026-01-02T00:00:00.000Z'), '08:59', 'Pending'),
    appointment(self._id, new Date('2026-01-02T00:00:00.000Z'), '09:00', 'Pending'),
    appointment(self._id, new Date('2026-01-02T00:00:00.000Z'), '09:01', 'Pending'),
    appointment(self._id, new Date('2026-01-03T00:00:00.000Z'), '00:00', 'Confirmed'),
  ]);
  const boundary = await mongoose.connection.transaction((session) => patientOverview(owner, session, fixed),
    { readConcern: { level: 'snapshot' } });
  assert.ok(boundary.upcoming.data.some((row) => row.appointmentDate.toISOString().startsWith('2026-01-02') && row.startTime === '09:01'));
  assert.ok(!boundary.upcoming.data.some((row) => row.appointmentDate.toISOString().startsWith('2026-01-02') && row.startTime === '09:00'));
  assert.ok(boundary.upcoming.data.some((row) => row.appointmentDate.toISOString().startsWith('2026-01-03') && row.startTime === '00:00'));

  await User.updateOne({ _id: owner._id }, { $set: { patientTokenVersion: 1 } });
  assert.equal((await get(owner)).status, 401);
});
