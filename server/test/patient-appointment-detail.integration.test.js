const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient appointment detail and cancellation enforce ownership, transition and audit safety', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, DoctorAvailability, Appointment, ActivityLog } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [ownerUser, otherUser, missingUser, admin, doctorUser] = await Promise.all([
    account('patient'), account('patient'), account('patient'), account('admin'), account('doctor'),
  ]);
  const [owner, other] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Owner', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: otherUser._id, name: 'Other', age: 35, gender: 'Other', phone: 'PRIVATE PHONE' }),
  ]);
  const department = await Department.create({ name: 'Synthetic care', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. Synthetic', specialization: 'General',
    qualification: 'MD', experience: 2, phone: 'PRIVATE DOCTOR PHONE', department: department._id,
    consultationFee: 100, availabilityStatus: 'Available', isActive: true });
  const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  week[day.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '12:00' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  const create = (patient, startTime, status = 'Pending') => Appointment.create({
    patient, doctor: doctor._id, department: department._id, bookedBy: admin._id,
    appointmentDate: day, startTime,
    endTime: startTime.slice(0, 3) + (startTime.endsWith('00') ? '30' : '59'), type: 'In-Person', status,
    reason: 'Patient-provided reason', consultationNotes: 'PRIVATE CLINICAL NOTES',
    cancellationReason: 'PRIVATE INTERNAL CANCELLATION',
  });
  const [pending, confirmed, completed, rejected, cancelled, unrelated, concurrent, statusRace] = await Promise.all([
    create(owner._id, '09:00'), create(owner._id, '09:30', 'Confirmed'),
    create(owner._id, '10:00', 'Completed'), create(owner._id, '10:30', 'Rejected'),
    create(owner._id, '11:00', 'Cancelled'), create(other._id, '11:30'), create(owner._id, '08:00'),
    create(owner._id, '08:30'),
  ]);
  const token = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
  const request = async (path, user, method = 'GET', body) => {
    const response = await fetch(baseUrl + path, { method,
      headers: user ? { Authorization: 'Bearer ' + token(user), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const detail = (id, user = ownerUser) => request('/api/patient/appointments/' + id, user);
  const cancel = (id, user = ownerUser, body = {}) => request('/api/patient/appointments/' + id + '/cancel', user, 'PATCH', body);
  assert.equal((await detail(pending.id, null)).status, 401);
  assert.equal((await detail(pending.id, admin)).status, 403);
  assert.equal((await detail(pending.id, doctorUser)).status, 403);
  assert.equal((await detail(pending.id, missingUser)).status, 404);
  assert.equal((await detail(unrelated.id)).status, 404);
  assert.equal((await cancel(unrelated.id)).status, 404);
  assert.equal((await detail(new mongoose.Types.ObjectId())).status, 404);
  assert.equal((await detail('bad')).status, 400);
  assert.equal((await detail(pending.id + '?extra=1')).status, 400);
  const view = await detail(pending.id);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(view.body.data).sort(), ['_id', 'appointmentDate', 'department', 'doctor',
    'endTime', 'reason', 'startTime', 'status', 'type']);
  assert.equal(view.body.data._id, pending.id);
  assert.equal(view.body.data.doctor.name, 'Dr. Synthetic');
  assert.ok(!JSON.stringify(view.body).includes('PRIVATE'));
  for (const body of [{ status: 'Cancelled' }, { patient: other.id }, { cancellationReason: 5 },
    { cancellationReason: 'x'.repeat(501) }, []]) {
    assert.equal((await cancel(pending.id, ownerUser, body)).status, 400);
  }
  assert.equal((await cancel('bad')).status, 400);
  assert.equal((await request('/api/patient/appointments/' + pending.id + '/cancel?extra=1', ownerUser,
    'PATCH', {})).status, 400);
  for (const row of [completed, rejected, cancelled]) {
    assert.equal((await cancel(row.id)).status, 409);
  }
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange' }), 0);

  // The old slot is occupied until cancellation; cancellation makes it bookable again.
  const slotPath = '/api/doctors/' + doctor.id + '/available-slots?date=' + date;
  const before = await request(slotPath, ownerUser);
  assert.equal(before.status, 200);
  assert.ok(!before.body.slots.some((slot) => slot.startTime === '09:00'));
  const changed = await cancel(pending.id, ownerUser, { cancellationReason: 'Cannot attend' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.headers.get('cache-control'), 'private, no-store');
  assert.equal(changed.body.appointment.status, 'Cancelled');
  assert.ok(!JSON.stringify(changed.body).includes('PRIVATE'));
  const after = await request(slotPath, ownerUser);
  assert.equal(after.status, 200);
  assert.ok(after.body.slots.some((slot) => slot.startTime === '09:00'));
  assert.equal((await Appointment.findById(pending.id)).cancellationReason, 'Cannot attend');
  assert.equal((await cancel(pending.id)).status, 409);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: pending._id }), 1);

  const optional = await request('/api/patient/appointments/' + confirmed.id + '/cancel', ownerUser, 'PATCH');
  assert.equal(optional.status, 200);
  assert.equal(optional.body.appointment.status, 'Cancelled');
  assert.equal((await Appointment.findById(confirmed.id)).cancellationReason, '');

  const simultaneous = await Promise.all([cancel(concurrent.id), cancel(concurrent.id)]);
  assert.deepEqual(simultaneous.map((result) => result.status).sort(), [200, 409]);
  assert.equal((await Appointment.findById(concurrent.id)).status, 'Cancelled');
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: concurrent._id }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange' }), 3);
  const doctorReject = () => request('/api/appointments/' + statusRace.id + '/status', doctorUser,
    'PATCH', { status: 'Rejected' });
  const statusChange = await Promise.all([cancel(statusRace.id), doctorReject()]);
  assert.equal(statusChange.filter((result) => result.status === 200).length, 1);
  assert.ok(statusChange.every((result) => [200, 400, 409].includes(result.status)));
  assert.ok(['Cancelled', 'Rejected'].includes((await Appointment.findById(statusRace.id)).status));
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: statusRace._id }), 1);
  await Patient.updateOne({ _id: owner._id }, { $set: { isArchived: true } });
  assert.equal((await detail(pending.id)).status, 403);
  assert.equal((await cancel(pending.id)).status, 403);
});
