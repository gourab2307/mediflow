const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient appointment list scopes, search, dates, ordering and safe pagination', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { patientAppointments, readPatientAppointmentFilters } = require('../patient/appointments');
  const { User, Patient, Doctor, Department, Appointment } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [owner, stranger, missing, admin, doctorUser, secondDoctorUser] = await Promise.all([
    account('patient'), account('patient'), account('patient'), account('admin'), account('doctor'), account('doctor'),
  ]);
  const [self, other] = await Promise.all([
    Patient.create({ userId: owner._id, name: 'Owner secret', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: stranger._id, name: 'Other secret', age: 35, gender: 'Other', phone: 'PRIVATE PHONE' }),
  ]);
  const department = await Department.create({ name: 'Synthetic care' });
  const doctor = (user, name, specialization) => Doctor.create({ userId: user._id, name,
    specialization, qualification: 'MD', experience: 2, phone: 'PRIVATE DOCTOR PHONE',
    department: department._id, consultationFee: 500 });
  const [first, second] = await Promise.all([
    doctor(doctorUser, 'Dr. Ada (A)', 'Heart care'), doctor(secondDoctorUser, 'Dr. Ben', 'General'),
  ]);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const after = new Date(today.getTime() + 2 * 86_400_000);
  const make = (patient, physician, date, startTime, status, reason = 'Patient reason') => ({
    patient, doctor: physician, department: department._id, bookedBy: admin._id,
    appointmentDate: date, startTime, endTime: '23:59', type: 'In-Person', status, reason,
    consultationNotes: 'PRIVATE CLINICAL NOTES', cancellationReason: 'PRIVATE INTERNAL CANCELLATION',
  });
  const inserted = await Appointment.collection.insertMany([
    make(self._id, first._id, yesterday, '08:00', 'Completed'),
    make(self._id, first._id, today, '00:00', 'Pending'),
    make(self._id, first._id, tomorrow, '09:00', 'Pending'),
    make(self._id, second._id, tomorrow, '10:00', 'Confirmed'),
    make(self._id, first._id, after, '11:00', 'Pending'),
    make(self._id, second._id, after, '12:00', 'Cancelled'),
    make(self._id, first._id, yesterday, '09:00', 'Rejected'),
    make(other._id, second._id, tomorrow, '07:00', 'Pending', 'OTHER PATIENT SECRET'),
  ]);
  const ids = Object.values(inserted.insertedIds).map(String);
  const token = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
  const get = async (user, query = '') => {
    const response = await fetch(baseUrl + '/api/patient/appointments' + query, {
      headers: user ? { Authorization: 'Bearer ' + token(user) } : {},
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  assert.equal((await get()).status, 401);
  assert.equal((await get(admin)).status, 403);
  assert.equal((await get(doctorUser)).status, 403);
  assert.equal((await get(missing)).status, 404);
  const all = await get(owner);
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.headers.get('cache-control'), 'private, no-store');
  assert.equal(all.body.pagination.total, 7);
  assert.equal(all.body.pagination.page, 1);
  assert.equal(all.body.pagination.limit, 10);
  assert.equal(all.body.filters.scope, 'all');
  assert.equal(all.body.filters.timezone, 'UTC');
  assert.equal(all.body.data[0]._id, ids[5]);
  assert.equal(all.body.data[1]._id, ids[4]);
  assert.ok(!JSON.stringify(all.body).includes('OTHER PATIENT SECRET'));
  assert.ok(!JSON.stringify(all.body).includes('PRIVATE'));
  assert.deepEqual(Object.keys(all.body.data[0]).sort(), ['_id', 'appointmentDate', 'department', 'doctor',
    'endTime', 'reason', 'startTime', 'status', 'type']);
  assert.equal(all.body.data[0].doctor.name, 'Dr. Ben');

  const upcoming = await get(owner, '?scope=upcoming');
  assert.equal(upcoming.body.pagination.total, 3);
  assert.deepEqual(upcoming.body.data.map((row) => row._id), [ids[2], ids[3], ids[4]]);
  const overview = await getOverview(owner);
  assert.equal(overview.appointmentCounts.upcoming, upcoming.body.pagination.total);
  assert.equal(overview.upcoming.next._id, upcoming.body.data[0]._id);
  assert.equal((await get(owner, '?scope=today')).body.pagination.total, 1);
  const past = await get(owner, '?scope=past');
  assert.equal(past.body.pagination.total, 4);
  assert.equal(past.body.data[0]._id, ids[5], 'Cancelled future appointment belongs to history');
  assert.equal((await get(owner, '?status=Completed')).body.pagination.total, 1);
  assert.equal((await get(owner, '?scope=upcoming&status=Confirmed')).body.pagination.total, 1);
  assert.equal((await get(owner, '?search=HEART')).body.pagination.total, 5);
  assert.equal((await get(owner, '?search=Dr.%20Ada%20%28A%29')).body.pagination.total, 5);
  assert.equal((await get(owner, '?search=%2E%2A')).body.pagination.total, 0);
  assert.equal((await get(owner, '?search=general&status=Confirmed')).body.pagination.total, 1);
  const from = yesterday.toISOString().slice(0, 10);
  const to = tomorrow.toISOString().slice(0, 10);
  assert.equal((await get(owner, '?from=' + from + '&to=' + from)).body.pagination.total, 2);
  assert.equal((await get(owner, '?from=' + to + '&to=' + to)).body.pagination.total, 2);
  assert.equal((await get(owner, '?from=' + from + '&to=' + to + '&scope=upcoming')).body.pagination.total, 2);
  const firstPage = await get(owner, '?scope=upcoming&page=1&limit=2');
  const secondPage = await get(owner, '?scope=upcoming&page=2&limit=2');
  assert.deepEqual(firstPage.body.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
  assert.deepEqual(firstPage.body.data.map((row) => row._id), [ids[2], ids[3]]);
  assert.deepEqual(secondPage.body.data.map((row) => row._id), [ids[4]]);
  assert.deepEqual((await get(owner, '?page=10&limit=2')).body.data, []);
  assert.equal((await get(stranger)).body.pagination.total, 1);

  for (const query of ['?page=0', '?page=10001', '?page=1.5', '?limit=0', '?limit=101',
    '?scope=unknown', '?status=Done', '?from=2026-02-30', '?from=' + to + '&to=' + from,
    '?search=a%0Ab', '?page=1&page=2', '?patient=' + other.id]) {
    assert.equal((await get(owner, query)).status, 400, query);
  }

  // Fixed time proves a start in the current minute is past, matching overview.
  const fixed = new Date('2026-01-02T09:00:00.000Z');
  await Appointment.collection.insertMany([
    make(self._id, first._id, new Date('2026-01-02T00:00:00.000Z'), '09:00', 'Pending'),
    make(self._id, first._id, new Date('2026-01-02T00:00:00.000Z'), '09:01', 'Pending'),
  ]);
  const boundary = await mongoose.connection.transaction((session) => patientAppointments(
    owner._id, readPatientAppointmentFilters({ scope: 'upcoming', limit: '100' }), session, fixed),
  { readConcern: { level: 'snapshot' } });
  assert.ok(boundary.data.some((row) => row.appointmentDate.toISOString().startsWith('2026-01-02') && row.startTime === '09:01'));
  assert.ok(!boundary.data.some((row) => row.appointmentDate.toISOString().startsWith('2026-01-02') && row.startTime === '09:00'));

  await Patient.updateOne({ _id: self._id }, { $set: { isArchived: true } });
  assert.equal((await get(owner)).status, 403);

  async function getOverview(user) {
    const response = await fetch(baseUrl + '/api/patient/overview', {
      headers: { Authorization: 'Bearer ' + token(user) },
    });
    assert.equal(response.status, 200);
    return response.json();
  }
});
