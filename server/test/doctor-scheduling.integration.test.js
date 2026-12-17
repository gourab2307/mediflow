const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor availability and exceptions remain isolated, conflict-safe and transactional', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, DoctorAvailability, DoctorScheduleException, ActivityLog } = models;
  const [doctorUser, otherUser, inactiveUser, admin] = await User.create(['doctor', 'doctor', 'doctor', 'admin'].map((role) => ({
    name: role, email: randomUUID() + '@example.test', password: 'unused', role,
  })));
  const department = await Department.create({ name: 'General' });
  const doctor = (user, isActive = true) => Doctor.create({ userId: user._id, name: 'Doctor', specialization: 'General',
    qualification: 'MD', experience: 1, phone: 'PRIVATE', department: department._id, consultationFee: 100, isActive });
  const [first, second] = await Promise.all([doctor(doctorUser), doctor(otherUser), doctor(inactiveUser, false)]);
  const patient = await Patient.create({ name: 'Patient', age: 30, gender: 'Other', phone: 'PRIVATE PATIENT PHONE' });
  const request = async (method, path, user, body) => {
    const response = await fetch(baseUrl + path, { method, headers: { ...(user ? { Authorization: 'Bearer ' + jwt.sign({ sub: user.id }, process.env.JWT_SECRET) } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const root = '/api/doctor/availability';
  const week = () => Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [{ startTime: '08:00', endTime: '18:00' }] }));
  const tomorrow = new Date(); tomorrow.setUTCHours(0, 0, 0, 0); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const day = tomorrow.toISOString().slice(0, 10);
  const appointment = await Appointment.create({ doctor: first._id, patient: patient._id, department: department._id,
    bookedBy: admin._id, appointmentDate: tomorrow, startTime: '10:00', endTime: '10:30', status: 'Confirmed', reason: 'PRIVATE REASON' });
  assert.equal((await request('GET', root)).status, 401);
  assert.equal((await request('GET', root, admin)).status, 403);
  assert.equal((await request('GET', root, inactiveUser)).status, 403);
  const empty = await request('GET', root, doctorUser);
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(empty.body.data, { configured: false, timezone: 'UTC', revision: 0, slotDurationMinutes: null, weeklyHours: null, updatedAt: null });
  assert.equal(await DoctorAvailability.countDocuments(), 0);
  const badWeek = week(); badWeek[tomorrow.getUTCDay()].intervals = [];
  const conflicting = await request('PUT', root, doctorUser, { expectedRevision: 0, weeklyHours: badWeek, slotDurationMinutes: 30 });
  assert.equal(conflicting.status, 409, JSON.stringify(conflicting.body));
  assert.equal(conflicting.body.conflict.appointmentId, appointment.id);
  assert.equal(conflicting.body.conflict.date, day);
  assert.ok(!JSON.stringify(conflicting.body).includes('PRIVATE'));
  assert.equal(await DoctorAvailability.countDocuments(), 0);
  assert.equal((await request('PUT', root, doctorUser, { expectedRevision: 0, weeklyHours: week(), slotDurationMinutes: 4 })).status, 400);
  assert.equal((await request('PUT', root, doctorUser, { expectedRevision: 0, weeklyHours: week(), slotDurationMinutes: 30, doctor: second.id })).status, 400);
  const configured = await request('PUT', root, doctorUser, { expectedRevision: 0, weeklyHours: week(), slotDurationMinutes: 30 });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  assert.equal(configured.body.data.revision, 1);
  assert.equal((await request('GET', root, otherUser)).body.data.configured, false);
  assert.equal((await request('PUT', root, doctorUser, { expectedRevision: 0, weeklyHours: week(), slotDurationMinutes: 20 })).status, 409);
  assert.equal((await request('PUT', root, doctorUser, { expectedRevision: 1,
    weeklyHours: week(), slotDurationMinutes: 20 })).status, 409);
  const revised = await request('PUT', root, doctorUser, { expectedRevision: 1, weeklyHours: week(), slotDurationMinutes: 30 });
  assert.equal(revised.status, 200, JSON.stringify(revised.body));
  assert.equal(revised.body.data.revision, 2);
  const originalAvailabilityAuditSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'AvailabilityUpdate') throw new Error('Injected availability audit failure');
    return originalAvailabilityAuditSave.apply(this, args);
  };
  try { assert.equal((await request('PUT', root, doctorUser, { expectedRevision: 2,
    weeklyHours: week(), slotDurationMinutes: 30 })).status, 500); }
  finally { ActivityLog.prototype.save = originalAvailabilityAuditSave; }
  assert.equal((await DoctorAvailability.findOne({ doctor: first._id })).revision, 2);
  assert.equal((await DoctorAvailability.findOne({ doctor: first._id })).slotDurationMinutes, 30);
  assert.equal((await Appointment.findById(appointment.id)).status, 'Confirmed');
  const exceptions = root + '/exceptions';
  assert.equal((await request('GET', exceptions + '?from=' + day + '&to=' + day, doctorUser)).body.data.length, 0);
  assert.equal((await request('GET', exceptions + '?from=2026-02-30', doctorUser)).status, 400);
  assert.equal((await request('GET', exceptions + '?from=2026-01-01&to=2028-01-01', doctorUser)).status, 400);
  assert.equal((await request('PUT', exceptions + '/' + day, doctorUser, { expectedRevision: 0, fullDay: true, reason: 'PRIVATE LEAVE REASON' })).status, 409);
  assert.equal((await request('PUT', exceptions + '/' + day, doctorUser, { expectedRevision: 0, fullDay: false,
    blockedIntervals: [{ startTime: '09:00', endTime: '11:00' }], reason: 'PRIVATE LEAVE REASON' })).status, 409);
  const allowed = await request('PUT', exceptions + '/' + day, doctorUser, { expectedRevision: 0, fullDay: false,
    blockedIntervals: [{ startTime: '13:00', endTime: '15:00' }], reason: 'PRIVATE LEAVE REASON' });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.data.date, day);
  assert.equal((await request('GET', exceptions + '?from=' + day + '&to=' + day, doctorUser)).body.data.length, 1);
  assert.equal((await request('GET', exceptions + '?from=' + day + '&to=' + day, otherUser)).body.data.length, 0);
  assert.equal((await request('PUT', exceptions + '/' + day, doctorUser, { expectedRevision: 1, fullDay: false,
    blockedIntervals: [{ startTime: '12:00', endTime: '13:00' }], reason: 'Updated' })).status, 200);
  assert.equal(await DoctorScheduleException.countDocuments({ doctor: first._id }), 1);
  assert.equal((await request('PUT', exceptions + '/' + day, doctorUser, { expectedRevision: 1,
    fullDay: false, blockedIntervals: [{ startTime: '15:00', endTime: '16:00' }] })).status, 409);
  assert.equal((await request('DELETE', exceptions + '/' + day + '?expectedRevision=1', doctorUser)).status, 409);
  assert.equal((await DoctorScheduleException.findOne({ doctor: first._id })).revision, 2);
  const audits = await ActivityLog.find({ module: 'Clinical', action: { $in: ['AvailabilityUpdate', 'ScheduleExceptionUpsert'] } }).lean();
  assert.equal(audits.length, 4);
  assert.ok(!JSON.stringify(audits).includes('PRIVATE LEAVE REASON'));
  const oldSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'ScheduleExceptionDelete') throw new Error('Injected audit failure');
    return oldSave.apply(this, args);
  };
  try { assert.equal((await request('DELETE', exceptions + '/' + day + '?expectedRevision=2', doctorUser)).status, 500); }
  finally { ActivityLog.prototype.save = oldSave; }
  assert.equal(await DoctorScheduleException.countDocuments({ doctor: first._id }), 1);
  assert.equal((await request('DELETE', exceptions + '/' + day + '?expectedRevision=2', doctorUser)).status, 200);
  assert.equal(await DoctorScheduleException.countDocuments({ doctor: first._id }), 0);
  assert.equal((await request('DELETE', exceptions + '/' + day + '?expectedRevision=2', doctorUser)).status, 404);
  assert.equal((await request('GET', exceptions + '?unexpected=1', doctorUser)).status, 400);
  assert.equal((await request('PUT', exceptions + '/bad', doctorUser, { expectedRevision: 0, fullDay: true })).status, 400);
});
