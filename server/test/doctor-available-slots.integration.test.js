const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('authenticated available slots respect UTC schedules, leave and bookings', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, DoctorAvailability, DoctorScheduleException } = models;
  const [admin, patientUser, doctorUser] = await User.create(['admin', 'patient', 'doctor'].map((role) => ({
    name: role, email: randomUUID() + '@example.test', password: 'unused', role,
  })));
  const department = await Department.create({ name: 'General', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Doctor', specialization: 'General', qualification: 'MD',
    experience: 1, phone: 'PRIVATE', department: department._id, consultationFee: 100, isActive: true, availabilityStatus: 'Available' });
  const patient = await Patient.create({ userId: patientUser._id, name: 'PRIVATE PATIENT', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' });
  const get = async (path, user) => {
    const response = await fetch(baseUrl + path, { headers: user ? { Authorization: 'Bearer ' + jwt.sign({ sub: user.id }, process.env.JWT_SECRET) } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const date = tomorrow.toISOString().slice(0, 10);
  const path = (day = date) => `/api/doctors/${doctor.id}/available-slots?date=${day}`;
  assert.equal((await get(path())).status, 401);
  assert.equal((await get(path(), doctorUser)).status, 403);
  assert.equal((await get(path(), admin)).status, 200);
  const unconfigured = await get(path(), patientUser);
  assert.equal(unconfigured.status, 200);
  assert.equal(unconfigured.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual({ configured: unconfigured.body.configured, slotDurationMinutes: unconfigured.body.slotDurationMinutes,
    slots: unconfigured.body.slots, total: unconfigured.body.total },
  { configured: false, slotDurationMinutes: null, slots: [], total: 0 });
  assert.equal(await DoctorAvailability.countDocuments(), 0);
  assert.equal((await get(`/api/doctors/bad/available-slots?date=${date}`, admin)).status, 400);
  assert.equal((await get(`/api/doctors/${new mongoose.Types.ObjectId()}/available-slots?date=${date}`, admin)).status, 404);
  assert.equal((await get(`/api/doctors/${doctor.id}/available-slots`, admin)).status, 400);
  assert.equal((await get(path() + '&extra=1', admin)).status, 400);
  assert.equal((await get(path('2026-02-30'), admin)).status, 400);
  assert.equal((await get(path(new Date(today.getTime() - 86_400_000).toISOString().slice(0, 10)), admin)).status, 400);
  assert.equal((await get(path(new Date(today.getTime() + 91 * 86_400_000).toISOString().slice(0, 10)), admin)).status, 400);
  assert.equal((await get(path(new Date(today.getTime() + 90 * 86_400_000).toISOString().slice(0, 10)), admin)).status, 200);
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  week[tomorrow.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '10:00' }, { startTime: '11:00', endTime: '12:00' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  const normal = await get(path(), admin);
  assert.equal(normal.status, 200, JSON.stringify(normal.body));
  assert.deepEqual(normal.body.slots, [
    { startTime: '09:00', endTime: '09:30' }, { startTime: '09:30', endTime: '10:00' },
    { startTime: '11:00', endTime: '11:30' }, { startTime: '11:30', endTime: '12:00' },
  ]);
  assert.equal(normal.body.total, 4);
  const makeAppointment = (startTime, endTime, status) => Appointment.create({ doctor: doctor._id, patient: patient._id,
    department: department._id, bookedBy: admin._id, appointmentDate: tomorrow, startTime, endTime, status, reason: 'PRIVATE REASON' });
  await makeAppointment('09:30', '10:00', 'Pending');
  await makeAppointment('10:00', '10:30', 'Confirmed');
  await makeAppointment('11:00', '11:30', 'Cancelled');
  const booked = await get(path(), patientUser);
  assert.deepEqual(booked.body.slots, [
    { startTime: '09:00', endTime: '09:30' }, { startTime: '11:00', endTime: '11:30' }, { startTime: '11:30', endTime: '12:00' },
  ]);
  assert.ok(!JSON.stringify(booked.body).includes('PRIVATE'));
  await DoctorScheduleException.create({ doctor: doctor._id, date: tomorrow, fullDay: false,
    blockedIntervals: [{ startTime: '11:15', endTime: '11:45' }], reason: 'PRIVATE LEAVE REASON' });
  const partial = await get(path(), admin);
  assert.deepEqual(partial.body.slots, [{ startTime: '09:00', endTime: '09:30' }]);
  assert.ok(!JSON.stringify(partial.body).includes('PRIVATE'));
  await DoctorScheduleException.updateOne({ doctor: doctor._id, date: tomorrow }, { $set: { fullDay: true, blockedIntervals: [] } });
  const leave = await get(path(), admin);
  assert.deepEqual(leave.body.slots, []);
  assert.equal(leave.body.total, 0);
  await DoctorScheduleException.deleteOne({ doctor: doctor._id, date: tomorrow });
  const sameDay = today.toISOString().slice(0, 10);
  const todayWeek = week.map((entry) => ({ weekday: entry.weekday, intervals: entry.weekday === today.getUTCDay() ?
    [{ startTime: '00:00', endTime: '23:59' }] : entry.intervals }));
  await DoctorAvailability.updateOne({ doctor: doctor._id }, { $set: { weeklyHours: todayWeek } });
  const todayResult = await get(path(sameDay), admin);
  assert.equal(todayResult.status, 200);
  assert.ok(todayResult.body.slots.every((slot) => new Date(today.getTime() +
    (Number(slot.startTime.slice(0, 2)) * 60 + Number(slot.startTime.slice(3, 5))) * 60_000) > new Date(todayResult.body.generatedAt ?? Date.now())));
  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Unavailable' } });
  assert.equal((await get(path(), admin)).status, 409);
  await Doctor.updateOne({ _id: doctor._id }, { $set: { availabilityStatus: 'Available' } });
  await Department.updateOne({ _id: department._id }, { $set: { isActive: false } });
  assert.equal((await get(path(), admin)).status, 409);
  await Department.updateOne({ _id: department._id }, { $set: { isActive: true } });
  await Doctor.updateOne({ _id: doctor._id }, { $set: { isActive: false } });
  assert.equal((await get(path(), admin)).status, 404);
});
