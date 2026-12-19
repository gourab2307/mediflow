const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient self-booking enforces identity, exact configured slots and atomic conflicts', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, DoctorAvailability, DoctorScheduleException,
    Appointment, ActivityLog } = models;
  const user = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [owner, other, archivedUser, admin, doctorUser] = await Promise.all([
    user('patient'), user('patient'), user('patient'), user('admin'), user('doctor'),
  ]);
  const [patient, otherPatient, archivedPatient] = await Promise.all([
    Patient.create({ userId: owner._id, name: 'Private patient', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: other._id, name: 'Other private patient', age: 40, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: archivedUser._id, name: 'Archived patient', age: 40, gender: 'Other', phone: 'PRIVATE PHONE', isArchived: true }),
  ]);
  const department = await Department.create({ name: 'Synthetic department', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Synthetic doctor', specialization: 'General',
    qualification: 'MD', experience: 1, phone: 'PRIVATE DOCTOR PHONE', department: department._id,
    consultationFee: 500, availabilityStatus: 'Available', isActive: true });
  const tomorrow = new Date(); tomorrow.setUTCHours(0, 0, 0, 0); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const date = tomorrow.toISOString().slice(0, 10);
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  week[tomorrow.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '12:00' }];
  const token = (account) => jwt.sign({ sub: account.id }, process.env.JWT_SECRET);
  const booking = (startTime = '09:00', endTime = '09:30', extra = {}) => ({ doctor: doctor.id,
    appointmentDate: date, startTime, endTime, type: 'In-Person', reason: 'Patient-provided reason', ...extra });
  const post = async (account, body) => {
    const response = await fetch(baseUrl + '/api/patient/appointments', { method: 'POST',
      headers: account ? { Authorization: 'Bearer ' + token(account), 'Content-Type': 'application/json' }
        : { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };

  assert.equal((await post(null, booking())).status, 401);
  assert.equal((await post(admin, booking())).status, 403);
  assert.equal((await post(archivedUser, booking())).status, 403);
  for (const field of ['patient', 'department', 'status', 'consultationNotes', 'bookedBy', 'bookingVersion']) {
    assert.equal((await post(owner, booking('09:00', '09:30', { [field]: otherPatient.id }))).status, 400, field);
  }
  assert.equal((await post(owner, booking('09:00', '09:30', { doctor: 'invalid' }))).status, 400);
  assert.equal((await post(owner, booking('09:00', '09:30', { appointmentDate: '2026-02-30' }))).status, 400);
  assert.equal((await post(owner, booking('09:00', '09:30', { reason: '' }))).status, 400);
  assert.equal((await post(owner, booking())).status, 409, 'Unconfigured doctor cannot accept self-booking');
  assert.equal(await Appointment.countDocuments(), 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 0);

  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  const distant = new Date(tomorrow.getTime() + 90 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await post(owner, booking('09:00', '09:30', { appointmentDate: distant }))).status, 409);
  assert.equal((await post(owner, booking('09:00', '09:30', { appointmentDate: '2020-01-01' }))).status, 409);
  for (const [start, end] of [['08:30', '09:00'], ['09:15', '09:45'], ['09:00', '09:45'], ['12:00', '12:30']]) {
    assert.equal((await post(owner, booking(start, end))).status, 409, start + '-' + end);
  }
  const leave = await DoctorScheduleException.create({ doctor: doctor._id, date: tomorrow, fullDay: false,
    blockedIntervals: [{ startTime: '09:00', endTime: '09:30' }], reason: 'PRIVATE LEAVE REASON' });
  assert.equal((await post(owner, booking())).status, 409);
  await DoctorScheduleException.updateOne({ _id: leave._id }, { $set: { fullDay: true, blockedIntervals: [] } });
  assert.equal((await post(owner, booking('10:00', '10:30'))).status, 409);
  await DoctorScheduleException.deleteOne({ _id: leave._id });
  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Unavailable' } });
  assert.equal((await post(owner, booking())).status, 409);
  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Available' } });
  await Department.updateOne({ _id: department._id }, { $set: { isActive: false } });
  assert.equal((await post(owner, booking())).status, 409);
  await Department.updateOne({ _id: department._id }, { $set: { isActive: true } });
  assert.equal(await Appointment.countDocuments(), 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 0);
  assert.equal((await Patient.findById(patient._id)).bookingVersion, 0);

  const success = await post(owner, booking());
  assert.equal(success.status, 201, JSON.stringify(success.body));
  assert.equal(success.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(success.body.appointment).sort(), ['_id', 'appointmentDate', 'department', 'doctor',
    'endTime', 'reason', 'startTime', 'status', 'type']);
  assert.equal(success.body.appointment.status, 'Pending');
  assert.equal(success.body.appointment.department._id, department.id);
  assert.ok(!JSON.stringify(success.body).includes('PRIVATE'));
  const created = await Appointment.findById(success.body.appointment._id).lean();
  assert.equal(String(created.patient), patient.id);
  assert.equal(String(created.department), department.id);
  assert.equal(String(created.bookedBy), owner.id);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 1);
  assert.equal((await post(other, booking())).status, 409);
  assert.equal((await post(owner, booking())).status, 409);
  assert.equal(await Appointment.countDocuments(), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 1);

  // Two requests for an unused slot must commit at most one appointment and audit record.
  const race = await Promise.all([post(owner, booking('10:00', '10:30')), post(other, booking('10:00', '10:30'))]);
  assert.deepEqual(race.map((result) => result.status).sort(), [201, 409]);
  assert.equal(await Appointment.countDocuments({ startTime: '10:00' }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 2);
  assert.equal((await Patient.findById(otherPatient._id)).bookingVersion <= 1, true);
  assert.equal((await Patient.findById(archivedPatient._id)).bookingVersion, 0);
});
