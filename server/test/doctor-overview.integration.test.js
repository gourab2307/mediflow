const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor overview authorization, isolation, UTC counts and bounded lists', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Doctor, Patient, Department, Appointment, ActivityLog } = models;
  const [firstUser, secondUser, missingUser, inactiveUser, patientUser, admin] = await User.create(
    ['doctor', 'doctor', 'doctor', 'doctor', 'patient', 'admin'].map((role) => ({
      name: 'Synthetic ' + role, email: randomUUID() + '@example.test', password: 'unused', role,
    }))
  );
  const department = await Department.create({ name: 'Emergency', isActive: true });
  const doctor = (account, name, active = true) => Doctor.create({ userId: account._id, name,
    specialization: 'General', qualification: 'MD', experience: 4, phone: '0000000000',
    department: department._id, consultationFee: 100, isActive: active });
  const [first, second] = await Promise.all([
    doctor(firstUser, 'Doctor One'), doctor(secondUser, 'Doctor Two'), doctor(inactiveUser, 'Inactive Doctor', false),
  ]);
  const [patientOne, patientTwo] = await Patient.create([
    { userId: patientUser._id, name: 'PRIVATE NAME ONE', age: 33, gender: 'Other', phone: 'PRIVATE PHONE ONE' },
    { name: 'PRIVATE NAME TWO', age: 42, gender: 'Other', phone: 'PRIVATE PHONE TWO' },
  ]);
  const token = (account) => jwt.sign({ sub: account.id }, process.env.JWT_SECRET);
  const get = async (path, account) => {
    const response = await fetch(baseUrl + path, { headers: account ? { Authorization: 'Bearer ' + token(account) } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const route = '/api/doctor/overview';
  assert.equal((await get(route)).status, 401);
  assert.equal((await get(route, patientUser)).status, 403);
  assert.equal((await get(route, admin)).status, 403);
  assert.equal((await get(route, missingUser)).status, 404);
  assert.equal((await get(route, inactiveUser)).status, 403);
  assert.equal((await get(route + '?limit=100', firstUser)).status, 400);
  assert.equal((await get('/api/appointments', inactiveUser)).status, 403);

  const empty = await get(route, firstUser);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');
  assert.equal(empty.body.timezone, 'UTC');
  assert.equal(empty.body.doctor.name, 'Doctor One');
  assert.equal(empty.body.doctor.department.name, 'Emergency');
  assert.equal(empty.body.today.total, 0);
  assert.equal(empty.body.upcoming.total, 0);
  assert.equal(empty.body.pendingRequests.total, 0);
  assert.equal(empty.body.last30Days.completedConsultations, 0);
  assert.equal(empty.body.last7Days.buckets.length, 7);
  assert.ok(empty.body.last7Days.buckets.every((row) => row.scheduled === 0 && row.completed === 0));

  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const thirtyStart = new Date(today.getTime() - 29 * 86_400_000);
  const sevenStart = new Date(today.getTime() - 6 * 86_400_000);
  const appointment = (doctorId, patientId, date, status, startTime = '08:00') => ({ doctor: doctorId, patient: patientId,
    department: department._id, bookedBy: admin._id, appointmentDate: date, startTime, endTime: '23:59',
    type: 'In-Person', status, reason: 'PRIVATE REASON', consultationNotes: 'PRIVATE CLINICAL NOTES', createdAt: new Date() });
  const todayRows = Array.from({ length: 12 }, (_, index) => appointment(first._id, patientOne._id, today,
    index === 0 ? 'Confirmed' : 'Pending', '08:' + String(index).padStart(2, '0')));
  await Appointment.collection.insertMany([
    ...todayRows,
    appointment(first._id, patientOne._id, today, 'Completed', '12:00'),
    appointment(first._id, patientOne._id, thirtyStart, 'Completed'),
    appointment(first._id, patientOne._id, new Date(thirtyStart.getTime() - 1), 'Completed'),
    appointment(first._id, patientTwo._id, sevenStart, 'Completed'),
    appointment(first._id, patientTwo._id, new Date(sevenStart.getTime() - 1), 'Cancelled'),
    appointment(first._id, patientTwo._id, tomorrow, 'Pending'),
    appointment(first._id, patientTwo._id, today, 'LegacyStatus', '13:00'),
    appointment(second._id, patientTwo._id, today, 'Pending'),
    appointment(second._id, patientTwo._id, tomorrow, 'Completed'),
  ]);
  const populated = await get(route, firstUser);
  assert.equal(populated.status, 200, JSON.stringify(populated.body));
  assert.equal(populated.body.today.total, 14);
  assert.equal(populated.body.today.statusCounts.Pending, 11);
  assert.equal(populated.body.today.statusCounts.Confirmed, 1);
  assert.equal(populated.body.today.statusCounts.Completed, 1);
  assert.equal(populated.body.today.statusCounts.Unknown, 1);
  assert.equal(populated.body.today.schedule.total, 12);
  assert.equal(populated.body.today.schedule.data.length, 10);
  assert.equal(populated.body.today.schedule.data[0].startTime, '08:00');
  assert.equal(populated.body.pendingRequests.total, 12);
  assert.equal(populated.body.pendingRequests.data.length, 10);
  assert.ok(populated.body.upcoming.total >= 1);
  assert.equal(populated.body.last30Days.completedConsultations, 3);
  assert.equal(populated.body.last30Days.distinctCompletedPatients, 2);
  assert.equal(populated.body.last7Days.buckets[0].date, sevenStart.toISOString().slice(0, 10));
  assert.equal(populated.body.last7Days.buckets[0].completed, 1);
  assert.equal(populated.body.last7Days.buckets.at(-1).scheduled, 14);
  assert.equal(populated.body.last7Days.buckets.at(-1).completed, 1);
  assert.ok(!JSON.stringify(populated.body).includes('PRIVATE PHONE'));
  assert.ok(!JSON.stringify(populated.body).includes('PRIVATE REASON'));
  assert.ok(!JSON.stringify(populated.body).includes('PRIVATE CLINICAL NOTES'));
  const other = await get(route, secondUser);
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.equal(other.body.today.total, 1);
  assert.equal(other.body.pendingRequests.total, 1);
  assert.equal(other.body.last30Days.completedConsultations, 0);
  assert.ok(other.body.today.schedule.data.every((row) => row.patient.name === 'PRIVATE NAME TWO'));
  assert.equal((await get('/api/appointments', firstUser)).status, 200);
  assert.equal((await get('/api/appointments', admin)).status, 200);
  assert.equal((await get('/api/appointments', patientUser)).status, 200);
  const confirmedId = populated.body.today.schedule.data[0].id;
  const change = (account, appointmentId, status, notes) => fetch(baseUrl + '/api/appointments/' + appointmentId + '/status', {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token(account), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, ...(notes ? { consultationNotes: notes } : {}) }),
  });
  assert.equal((await change(secondUser, confirmedId, 'Completed', 'Synthetic notes')).status, 403);
  assert.equal((await change(firstUser, confirmedId, 'Completed', 'Synthetic notes')).status, 409);
  const consultation = async (method, suffix, body) => fetch(baseUrl + '/api/doctor/consultations/' + confirmedId + suffix, {
    method, headers: { Authorization: 'Bearer ' + token(firstUser), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal((await consultation('PUT', '/draft', { expectedRevision: 0, diagnosis: 'Synthetic diagnosis', clinicalNotes: 'Synthetic notes' })).status, 200);
  assert.equal((await consultation('POST', '/finalize', { expectedRevision: 1 })).status, 200);
  assert.equal((await ActivityLog.countDocuments({ module: 'Clinical', action: 'ConsultationFinalize' })), 1);
  const afterCompletion = await get(route, firstUser);
  assert.equal(afterCompletion.body.last30Days.completedConsultations, 4);
  await Doctor.updateOne({ _id: first._id }, { $set: { isActive: false } });
  assert.equal((await get(route, firstUser)).status, 403);
  assert.equal((await get('/api/appointments', firstUser)).status, 403);
  assert.equal((await change(firstUser, populated.body.today.schedule.data[1].id, 'Rejected')).status, 403);
  await Doctor.collection.updateOne({ _id: second._id }, { $unset: { isActive: '' } });
  assert.equal((await get(route, secondUser)).status, 403);
});
