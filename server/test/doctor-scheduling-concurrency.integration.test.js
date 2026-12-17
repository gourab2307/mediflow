const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

test('booking, leave and weekly writes serialize under the doctor lock', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, DoctorAvailability, DoctorScheduleException, ActivityLog } = models;
  const [admin, doctorUser] = await User.create(['admin', 'doctor'].map((role) => ({ name: role,
    email: randomUUID() + '@example.test', password: 'unused', role })));
  const department = await Department.create({ name: 'General', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Doctor', specialization: 'General', qualification: 'MD',
    experience: 1, phone: 'PRIVATE', department: department._id, consultationFee: 100 });
  const patient = await Patient.create({ name: 'Patient', age: 30, gender: 'Other', phone: 'PRIVATE' });
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const dateAt = (offset) => new Date(today.getTime() + offset * 86_400_000);
  const day = (offset) => dateAt(offset).toISOString().slice(0, 10);
  const week = () => Array.from({ length: 7 }, (_, weekday) => ({ weekday,
    intervals: [{ startTime: '09:00', endTime: '12:00' }] }));
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week(), slotDurationMinutes: 30 });
  const request = async (method, path, actor, body) => {
    const response = await fetch(baseUrl + path, { method, headers: { Authorization: 'Bearer ' + jwt.sign({ sub: actor.id }, process.env.JWT_SECRET),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const book = (offset, startTime = '09:00', endTime = '09:30') => request('POST', '/api/appointments', admin, {
    patient: patient.id, doctor: doctor.id, department: department.id, appointmentDate: dateAt(offset).toISOString(),
    startTime, endTime, reason: 'PRIVATE REASON',
  });
  const leave = (offset, fullDay, intervals = []) => request('PUT', '/api/doctor/availability/exceptions/' + day(offset), doctorUser,
    { expectedRevision: 0, fullDay, blockedIntervals: intervals, reason: 'PRIVATE LEAVE REASON' });
  const updateWeek = (value, revision) => request('PUT', '/api/doctor/availability', doctorUser,
    { expectedRevision: revision, weeklyHours: value, slotDurationMinutes: 30 });
  const lockRace = async (bookingRequest, scheduleRequest, winner) => {
    const originalBookLock = Doctor.findOneAndUpdate;
    const originalScheduleLock = Doctor.updateOne;
    const entered = { booking: deferred(), schedule: deferred() };
    const release = { booking: deferred(), schedule: deferred() };
    let bookingHeld = false;
    let scheduleHeld = false;
    Doctor.findOneAndUpdate = function (filter, update, options) {
      if (!bookingHeld && String(filter?._id) === doctor.id && update?.$inc?.bookingLock === 1) {
        bookingHeld = true; entered.booking.resolve();
        return release.booking.promise.then(() => originalBookLock.call(this, filter, update, options));
      }
      return originalBookLock.call(this, filter, update, options);
    };
    Doctor.updateOne = function (filter, update, options) {
      if (!scheduleHeld && String(filter?._id) === doctor.id && update?.$inc?.bookingLock === 1) {
        scheduleHeld = true; entered.schedule.resolve();
        return release.schedule.promise.then(() => originalScheduleLock.call(this, filter, update, options));
      }
      return originalScheduleLock.call(this, filter, update, options);
    };
    try {
      const booking = bookingRequest();
      const schedule = scheduleRequest();
      await Promise.all([entered.booking.promise, entered.schedule.promise]);
      release[winner].resolve();
      const first = await (winner === 'booking' ? booking : schedule);
      release[winner === 'booking' ? 'schedule' : 'booking'].resolve();
      const second = await (winner === 'booking' ? schedule : booking);
      return winner === 'booking' ? { booking: first, schedule: second } : { booking: second, schedule: first };
    } finally {
      release.booking.resolve(); release.schedule.resolve();
      Doctor.findOneAndUpdate = originalBookLock;
      Doctor.updateOne = originalScheduleLock;
    }
  };

  for (const [offset, winner, fullDay] of [[1, 'booking', true], [2, 'schedule', true],
    [3, 'booking', false], [4, 'schedule', false]]) {
    const blocks = fullDay ? [] : [{ startTime: '09:00', endTime: '09:30' }];
    const result = await lockRace(() => book(offset), () => leave(offset, fullDay, blocks), winner);
    assert.equal(result.booking.status, winner === 'booking' ? 201 : 409, JSON.stringify(result));
    assert.equal(result.schedule.status, winner === 'schedule' ? 200 : 409, JSON.stringify(result));
    assert.equal(await Appointment.countDocuments({ doctor: doctor._id, appointmentDate: dateAt(offset) }), winner === 'booking' ? 1 : 0);
    assert.equal(await DoctorScheduleException.countDocuments({ doctor: doctor._id, date: dateAt(offset) }), winner === 'schedule' ? 1 : 0);
  }
  let availability = week(); availability[dateAt(5).getUTCDay()].intervals = [{ startTime: '10:00', endTime: '12:00' }];
  let result = await lockRace(() => book(5), () => updateWeek(availability, 0), 'booking');
  assert.equal(result.booking.status, 201, JSON.stringify(result));
  assert.equal(result.schedule.status, 409, JSON.stringify(result));
  assert.equal((await DoctorAvailability.findOne({ doctor: doctor._id })).revision, 0);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id, appointmentDate: dateAt(5) }), 1);
  availability = week(); availability[dateAt(6).getUTCDay()].intervals = [{ startTime: '10:00', endTime: '12:00' }];
  result = await lockRace(() => book(6), () => updateWeek(availability, 0), 'schedule');
  assert.equal(result.schedule.status, 200, JSON.stringify(result));
  assert.equal(result.booking.status, 409, JSON.stringify(result));
  assert.equal((await DoctorAvailability.findOne({ doctor: doctor._id })).revision, 1);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id, appointmentDate: dateAt(6) }), 0);
  assert.equal((await Appointment.findOne({ doctor: doctor._id, appointmentDate: dateAt(5) })).status, 'Pending');
  const firstProposal = structuredClone(availability);
  const secondProposal = structuredClone(availability);
  firstProposal[dateAt(6).getUTCDay()].intervals = [{ startTime: '10:00', endTime: '13:00' }];
  secondProposal[dateAt(6).getUTCDay()].intervals = [{ startTime: '10:00', endTime: '14:00' }];
  const [firstWeek, secondWeek] = await Promise.all([
    request('PUT', '/api/doctor/availability', doctorUser, { expectedRevision: 1, weeklyHours: firstProposal, slotDurationMinutes: 30 }),
    request('PUT', '/api/doctor/availability', doctorUser, { expectedRevision: 1, weeklyHours: secondProposal, slotDurationMinutes: 30 }),
  ]);
  assert.deepEqual([firstWeek.status, secondWeek.status].sort(), [200, 409]);
  assert.equal((await DoctorAvailability.findOne({ doctor: doctor._id })).revision, 2);
  const upserts = await ActivityLog.countDocuments({ module: 'Clinical', action: 'ScheduleExceptionUpsert' });
  assert.equal(upserts, 2);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'AvailabilityUpdate' }), 2);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 3);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id }), 3);
  const exceptionPath = '/api/doctor/availability/exceptions/' + day(2);
  const updateException = (startTime, endTime, revision) => request('PUT', exceptionPath, doctorUser,
    { expectedRevision: revision, fullDay: false, blockedIntervals: [{ startTime, endTime }], reason: 'PRIVATE LEAVE REASON' });
  const competingExceptions = await Promise.all([
    updateException('10:00', '10:30', 1), updateException('11:00', '11:30', 1),
  ]);
  assert.deepEqual(competingExceptions.map((entry) => entry.status).sort(), [200, 409]);
  assert.equal((await DoctorScheduleException.findOne({ doctor: doctor._id, date: dateAt(2) })).revision, 2);
  const beforeUpdateDelete = await ActivityLog.countDocuments({ module: 'Clinical',
    action: { $in: ['ScheduleExceptionUpsert', 'ScheduleExceptionDelete'] } });
  const updateDelete = await Promise.all([
    updateException('10:30', '11:00', 2),
    request('DELETE', exceptionPath + '?expectedRevision=2', doctorUser),
  ]);
  assert.deepEqual(updateDelete.map((entry) => entry.status).sort(), [200, 409]);
  const afterUpdateDelete = await DoctorScheduleException.findOne({ doctor: doctor._id, date: dateAt(2) });
  assert.ok(!afterUpdateDelete || afterUpdateDelete.revision === 3);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical',
    action: { $in: ['ScheduleExceptionUpsert', 'ScheduleExceptionDelete'] } }), beforeUpdateDelete + 1);

  const statusDate = dateAt(7);
  const slotPath = '/api/doctors/' + doctor.id + '/available-slots?date=' + day(7);
  const slots = () => request('GET', slotPath, admin);
  const hasSlot = (response) => response.body.slots.some((slot) => slot.startTime === '09:00' && slot.endTime === '09:30');
  assert.equal(hasSlot(await slots()), true);
  const pending = await book(7);
  assert.equal(pending.status, 201);
  assert.equal(hasSlot(await slots()), false);
  const cancelled = await request('PATCH', '/api/appointments/' + pending.body.appointment._id + '/status', admin,
    { status: 'Cancelled', cancellationReason: 'Schedule change' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled));
  assert.equal(hasSlot(await slots()), true);
  const nextPending = await book(7);
  assert.equal(nextPending.status, 201);
  assert.equal(hasSlot(await slots()), false);
  const rejected = await request('PATCH', '/api/appointments/' + nextPending.body.appointment._id + '/status', doctorUser,
    { status: 'Rejected' });
  assert.equal(rejected.status, 200, JSON.stringify(rejected));
  assert.equal(hasSlot(await slots()), true);
  assert.equal(await Appointment.countDocuments({ doctor: doctor._id, appointmentDate: statusDate }), 2);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), await Appointment.countDocuments());
  assert.ok(!JSON.stringify(await ActivityLog.find().lean()).includes('PRIVATE LEAVE REASON'));
});
