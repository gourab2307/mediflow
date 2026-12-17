const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('configured and legacy bookings honor slots, leave and transactional overlap', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, DoctorAvailability, DoctorScheduleException, ActivityLog } = models;
  const [admin, owner, otherOwner, doctorUser] = await User.create(['admin', 'patient', 'patient', 'doctor'].map((role) => ({
    name: role, email: randomUUID() + '@example.test', password: 'unused', role,
  })));
  const department = await Department.create({ name: 'General', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Doctor', specialization: 'General', qualification: 'MD',
    experience: 1, phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100 });
  const legacyDoctor = await Doctor.create({ userId: (await User.create({ name: 'Legacy', email: randomUUID() + '@example.test', password: 'unused', role: 'doctor' }))._id,
    name: 'Legacy', specialization: 'General', qualification: 'MD', experience: 1, phone: 'PRIVATE', department: department._id, consultationFee: 100 });
  const [patientOne, patientTwo] = await Patient.create([
    { userId: owner._id, name: 'Patient One', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' },
    { userId: otherOwner._id, name: 'Patient Two', age: 31, gender: 'Other', phone: 'PRIVATE PHONE' },
  ]);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const later = new Date(today.getTime() + 2 * 86_400_000);
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  week[tomorrow.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '10:00' }, { startTime: '11:00', endTime: '12:00' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  const request = async (account, patient, doctorId, date, startTime, endTime) => {
    const response = await fetch(baseUrl + '/api/appointments', { method: 'POST', headers: { Authorization: 'Bearer ' + jwt.sign({ sub: account.id }, process.env.JWT_SECRET),
      'Content-Type': 'application/json' }, body: JSON.stringify({ patient: patient.id, doctor: doctorId.id,
      department: department.id, appointmentDate: date.toISOString(), startTime, endTime, reason: 'PRIVATE REASON' }) });
    return { status: response.status, body: await response.json() };
  };
  const book = (account, patient, date, startTime, endTime, target = doctor) => request(account, patient, target, date, startTime, endTime);
  for (const [date, startTime, endTime] of [
    [tomorrow, '10:00', '10:30'], [tomorrow, '09:15', '09:45'], [tomorrow, '09:00', '09:45'],
    [later, '09:00', '09:30'], [new Date(today.getTime() + 91 * 86_400_000), '09:00', '09:30'],
  ]) {
    const result = await book(admin, patientOne, date, startTime, endTime);
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.ok(!JSON.stringify(result.body).includes('PRIVATE'));
  }
  assert.equal(await Appointment.countDocuments(), 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 0);
  await DoctorScheduleException.create({ doctor: doctor._id, date: tomorrow, fullDay: false,
    blockedIntervals: [{ startTime: '11:00', endTime: '11:30' }], reason: 'PRIVATE LEAVE REASON' });
  assert.equal((await book(owner, patientOne, tomorrow, '11:00', '11:30')).status, 409);
  assert.equal((await book(admin, patientOne, tomorrow, '11:30', '12:00')).status, 201);
  const first = await book(owner, patientOne, tomorrow, '09:00', '09:30');
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(String((await Appointment.findById(first.body.appointment._id)).bookedBy), owner.id);
  assert.equal((await book(admin, patientTwo, tomorrow, '09:00', '09:30')).status, 409);
  assert.equal((await book(admin, patientTwo, tomorrow, '09:30', '10:00')).status, 201);
  await DoctorScheduleException.updateOne({ doctor: doctor._id, date: tomorrow }, { $set: { fullDay: true, blockedIntervals: [] } });
  assert.equal((await book(admin, patientTwo, tomorrow, '11:00', '11:30')).status, 409);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id }), 3);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 3);
  await DoctorScheduleException.create({ doctor: legacyDoctor._id, date: tomorrow, fullDay: false,
    blockedIntervals: [{ startTime: '09:00', endTime: '10:00' }], reason: 'PRIVATE LEGACY LEAVE' });
  assert.equal((await book(admin, patientOne, tomorrow, '09:10', '09:40', legacyDoctor)).status, 409);
  assert.equal((await book(admin, patientOne, tomorrow, '13:10', '13:40', legacyDoctor)).status, 201);
  const noConfigBeyond = await book(admin, patientTwo, new Date(today.getTime() + 91 * 86_400_000), '13:10', '13:40', legacyDoctor);
  assert.equal(noConfigBeyond.status, 201, JSON.stringify(noConfigBeyond.body));
  const raceDate = new Date(today.getTime() + 3 * 86_400_000);
  week[raceDate.getUTCDay()].intervals = [{ startTime: '14:00', endTime: '15:00' }];
  await DoctorAvailability.updateOne({ doctor: doctor._id }, { $set: { weeklyHours: week } });
  const race = await Promise.all([book(admin, patientOne, raceDate, '14:00', '14:30'),
    book(admin, patientTwo, raceDate, '14:00', '14:30')]);
  assert.deepEqual(race.map((item) => item.status).sort(), [201, 409]);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id, appointmentDate: raceDate, startTime: '14:00' }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), await Appointment.countDocuments());
});
