const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient doctor profile, active departments and guarded safe slots', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, DoctorAvailability, DoctorScheduleException, Appointment } = models;
  const user = (role, extra = {}) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'PRIVATE PASSWORD', role, ...extra });
  const [patientUser, missingUser, archivedUser, inactiveUser, admin, doctorUser] = await Promise.all([
    user('patient'), user('patient'), user('patient'), user('patient', { isActive: false }), user('admin'), user('doctor'),
  ]);
  const [patient, archived] = await Promise.all([
    Patient.create({ userId: patientUser._id, name: 'PRIVATE PATIENT', age: 35, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: archivedUser._id, name: 'Archived patient', age: 30, gender: 'Other', phone: 'PRIVATE PHONE', isArchived: true }),
    Patient.create({ userId: inactiveUser._id, name: 'Inactive patient', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' }),
  ]);
  assert.ok(archived);
  const [activeDepartment, closedDepartment] = await Promise.all([
    Department.create({ name: 'Cardiology', isActive: true, description: 'PRIVATE DEPARTMENT DETAIL' }),
    Department.create({ name: 'Closed', isActive: false }),
  ]);
  const makeDoctor = async (name, department, fields = {}) => Doctor.create({
    userId: fields.userId ?? doctorUser._id, name, specialization: 'Cardiology', qualification: 'MD',
    experience: 5, phone: 'PRIVATE DOCTOR PHONE', department, consultationFee: 500,
    bio: 'Professional bio', availabilityStatus: 'Available', isActive: true, bookingLock: 9, ...fields,
  });
  const [doctor, hidden, closed] = await Promise.all([
    makeDoctor('Dr. Active', activeDepartment._id),
    makeDoctor('Dr. Hidden', activeDepartment._id, { isActive: false, userId: (await user('doctor'))._id }),
    makeDoctor('Dr. Closed', closedDepartment._id, { userId: (await user('doctor'))._id }),
  ]);
  const token = (account) => jwt.sign({ sub: account.id }, process.env.JWT_SECRET);
  const get = async (path, account) => {
    const response = await fetch(baseUrl + path, { headers: account ? { Authorization: 'Bearer ' + token(account) } : {} });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const profilePath = '/api/patient/doctors/' + doctor.id;
  assert.equal((await get(profilePath)).status, 401);
  assert.equal((await get(profilePath, admin)).status, 403);
  assert.equal((await get(profilePath, doctorUser)).status, 403);
  assert.equal((await get(profilePath, missingUser)).status, 404);
  assert.equal((await get(profilePath, archivedUser)).status, 403);
  assert.equal((await get(profilePath, inactiveUser)).status, 403);
  assert.equal((await get('/api/patient/doctors/bad', patientUser)).status, 400);
  assert.equal((await get(profilePath + '?unexpected=1', patientUser)).status, 400);
  assert.equal((await get('/api/patient/doctors/' + new mongoose.Types.ObjectId(), patientUser)).status, 404);
  assert.equal((await get('/api/patient/doctors/' + hidden.id, patientUser)).status, 404);
  assert.equal((await get('/api/patient/doctors/' + closed.id, patientUser)).status, 404);

  const detail = await get(profilePath, patientUser);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(detail.body.data).sort(), ['availabilityStatus', 'bio', 'consultationFee', 'department',
    'experience', 'id', 'name', 'qualification', 'specialization']);
  assert.deepEqual(detail.body.data.department, { id: activeDepartment.id, name: 'Cardiology' });
  assert.equal(detail.body.data.consultationFee, 500);
  assert.ok(!JSON.stringify(detail.body).includes('PRIVATE'));
  const departments = await get('/api/patient/departments', patientUser);
  assert.equal(departments.status, 200);
  assert.equal(departments.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(departments.body.data, [{ id: activeDepartment.id, name: 'Cardiology' }]);
  assert.equal((await get('/api/patient/departments?extra=1', patientUser)).status, 400);

  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Unavailable' } });
  assert.equal((await get(profilePath, patientUser)).body.data.availabilityStatus, 'Unavailable');
  const tomorrow = new Date(); tomorrow.setUTCHours(0, 0, 0, 0); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const date = tomorrow.toISOString().slice(0, 10);
  const slotPath = '/api/doctors/' + doctor.id + '/available-slots?date=' + date;
  assert.equal((await get(slotPath, patientUser)).status, 409);
  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Available' } });
  const legacy = await get(slotPath, patientUser);
  assert.equal(legacy.status, 200);
  assert.deepEqual({ configured: legacy.body.configured, slots: legacy.body.slots, total: legacy.body.total },
    { configured: false, slots: [], total: 0 });
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  week[tomorrow.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '10:30' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  await DoctorScheduleException.create({ doctor: doctor._id, date: tomorrow, fullDay: false,
    blockedIntervals: [{ startTime: '09:00', endTime: '09:30' }], reason: 'PRIVATE LEAVE REASON' });
  await Appointment.create({ patient: patient._id, doctor: doctor._id, department: activeDepartment._id,
    bookedBy: admin._id, appointmentDate: tomorrow, startTime: '09:30', endTime: '10:00', status: 'Pending',
    reason: 'PRIVATE APPOINTMENT REASON' });
  assert.equal((await get(slotPath)).status, 401);
  assert.equal((await get(slotPath, doctorUser)).status, 403);
  assert.equal((await get(slotPath, missingUser)).status, 404);
  const archivedSlot = await get(slotPath, archivedUser);
  assert.equal(archivedSlot.status, 403);
  assert.equal(archivedSlot.headers.get('cache-control'), 'private, no-store');
  assert.equal((await get(slotPath, inactiveUser)).status, 403);
  const slots = await get(slotPath, patientUser);
  assert.equal(slots.status, 200, JSON.stringify(slots.body));
  assert.equal(slots.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(slots.body.slots, [{ startTime: '10:00', endTime: '10:30' }]);
  assert.deepEqual(Object.keys(slots.body).sort(), ['configured', 'date', 'slotDurationMinutes', 'slots',
    'success', 'timezone', 'total']);
  assert.ok(!JSON.stringify(slots.body).includes('PRIVATE'));
  assert.equal((await get(slotPath, admin)).status, 200);
  assert.equal((await get(slotPath + '&extra=1', patientUser)).status, 400);
  assert.equal((await get('/api/doctors/bad/available-slots?date=' + date, patientUser)).status, 400);
  assert.equal((await get('/api/doctors/' + hidden.id + '/available-slots?date=' + date, patientUser)).status, 404);
});
