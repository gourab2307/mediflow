const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient login, discovery, slot booking, doctor view and cancellation stay consistent', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, DoctorAvailability, Appointment, ActivityLog } = models;
  const password = 'Synthetic test password 123';
  const hash = await bcrypt.hash(password, 4);
  const makeUser = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: hash, role });
  const [ownerUser, competitorUser, doctorUser] = await Promise.all([
    makeUser('patient'), makeUser('patient'), makeUser('doctor'),
  ]);
  const [owner, competitor] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Synthetic owner', age: 30, gender: 'Other', phone: '555-0101' }),
    Patient.create({ userId: competitorUser._id, name: 'Synthetic competitor', age: 32, gender: 'Other', phone: '555-0102' }),
  ]);
  const department = await Department.create({ name: 'Synthetic care', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. Synthetic',
    specialization: 'General', qualification: 'MD', experience: 3, phone: 'PRIVATE DOCTOR PHONE',
    department: department._id, consultationFee: 500, availabilityStatus: 'Available', isActive: true });
  const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  const weeklyHours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  weeklyHours[day.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '10:00' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours, slotDurationMinutes: 30 });

  async function api(path, { token, method = 'GET', body } = {}) {
    const response = await fetch(baseUrl + path, { method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, headers: response.headers, body: await response.json() };
  }
  async function login(account) {
    const response = await api('/api/auth/login', { method: 'POST',
      body: { email: account.email, password } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data.token;
  }
  const ownerToken = await login(ownerUser);
  const competitorToken = await login(competitorUser);
  const doctorToken = await login(doctorUser);

  const departments = await api('/api/patient/departments', { token: ownerToken });
  assert.equal(departments.status, 200);
  assert.deepEqual(departments.body.data, [{ id: department.id, name: 'Synthetic care' }]);
  const directory = await api('/api/patient/doctors?departmentId=' + department.id, { token: ownerToken });
  assert.equal(directory.status, 200);
  assert.equal(directory.body.total, 1);
  assert.equal(directory.body.data[0].id, doctor.id);
  assert.equal(directory.body.data[0].department.id, department.id);
  const detail = await api('/api/patient/doctors/' + directory.body.data[0].id, { token: ownerToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.availabilityStatus, 'Available');
  assert.equal(detail.body.data.consultationFee, 500);

  const slotPath = '/api/doctors/' + doctor.id + '/available-slots?date=' + date;
  const before = await api(slotPath, { token: ownerToken });
  assert.equal(before.status, 200);
  assert.deepEqual(before.body.slots, [
    { startTime: '09:00', endTime: '09:30' }, { startTime: '09:30', endTime: '10:00' },
  ]);
  const selected = before.body.slots[0];
  const bookingBody = { doctor: detail.body.data.id, appointmentDate: date,
    ...selected, type: 'In-Person', reason: 'Patient-provided concern' };
  const booking = await api('/api/patient/appointments', { token: ownerToken, method: 'POST', body: bookingBody });
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  assert.equal(booking.headers.get('cache-control'), 'private, no-store');
  assert.equal(booking.body.appointment.status, 'Pending');
  assert.equal(booking.body.appointment.department._id, department.id);
  const appointmentId = booking.body.appointment._id;
  const stored = await Appointment.findById(appointmentId).lean();
  assert.equal(String(stored.patient), owner.id);
  assert.equal(String(stored.department), department.id);
  assert.equal(String(stored.bookedBy), ownerUser.id);

  const after = await api(slotPath, { token: ownerToken });
  assert.equal(after.status, 200);
  assert.deepEqual(after.body.slots, [{ startTime: '09:30', endTime: '10:00' }]);
  const overview = await api('/api/patient/overview', { token: ownerToken });
  assert.equal(overview.status, 200);
  assert.equal(overview.body.appointmentCounts.total, 1);
  assert.equal(overview.body.appointmentCounts.pending, 1);
  assert.equal(overview.body.appointmentCounts.upcoming, 1);
  assert.equal(overview.body.upcoming.next._id, appointmentId);
  const patientList = await api('/api/patient/appointments?scope=upcoming', { token: ownerToken });
  const patientDetail = await api('/api/patient/appointments/' + appointmentId, { token: ownerToken });
  assert.equal(patientList.status, 200);
  assert.equal(patientDetail.status, 200);
  assert.equal(patientList.body.pagination.total, overview.body.appointmentCounts.upcoming);
  assert.deepEqual(patientList.body.data[0], patientDetail.body.data);
  assert.deepEqual(patientDetail.body.data, overview.body.upcoming.next);
  assert.equal((await api('/api/patient/appointments/' + appointmentId,
    { token: competitorToken })).status, 404);
  const doctorList = await api('/api/doctor/appointments?scope=upcoming', { token: doctorToken });
  assert.equal(doctorList.status, 200);
  assert.equal(doctorList.body.pagination.total, 1);
  assert.equal(doctorList.body.data[0].id, appointmentId);
  assert.equal(doctorList.body.data[0].status, 'Pending');
  assert.equal(doctorList.body.data[0].patient.id, owner.id);

  const competing = await api('/api/patient/appointments', { token: competitorToken, method: 'POST', body: bookingBody });
  assert.equal(competing.status, 409);
  assert.equal(await Appointment.countDocuments(), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create', entityId: stored._id }), 1);
  assert.equal((await Patient.findById(competitor._id)).bookingVersion, 0);

  const cancellation = await api('/api/appointments/' + appointmentId + '/status', {
    token: ownerToken, method: 'PATCH', body: { status: 'Cancelled', cancellationReason: 'Cannot attend' },
  });
  assert.equal(cancellation.status, 200, JSON.stringify(cancellation.body));
  assert.equal(cancellation.body.appointment.status, 'Cancelled');
  const released = await api(slotPath, { token: competitorToken });
  assert.equal(released.status, 200);
  assert.deepEqual(released.body.slots, before.body.slots);
  const updated = await api('/api/patient/overview', { token: ownerToken });
  assert.equal(updated.body.appointmentCounts.total, 1);
  assert.equal(updated.body.appointmentCounts.pending, 0);
  assert.equal(updated.body.appointmentCounts.cancelled, 1);
  assert.equal(updated.body.appointmentCounts.upcoming, 0);
  assert.equal(updated.body.upcoming.next, null);
  assert.equal(updated.body.recentHistory.data[0]._id, appointmentId);
  const patientHistory = await api('/api/patient/appointments?scope=past&status=Cancelled', { token: ownerToken });
  const cancelledDetail = await api('/api/patient/appointments/' + appointmentId, { token: ownerToken });
  assert.equal(patientHistory.status, 200);
  assert.equal(cancelledDetail.status, 200);
  assert.equal(patientHistory.body.pagination.total, updated.body.appointmentCounts.cancelled);
  assert.deepEqual(patientHistory.body.data[0], cancelledDetail.body.data);
  assert.deepEqual(cancelledDetail.body.data, updated.body.recentHistory.data[0]);
  const doctorAfter = await api('/api/doctor/appointments?scope=all&status=Cancelled', { token: doctorToken });
  assert.equal(doctorAfter.body.pagination.total, 1);
  assert.equal(doctorAfter.body.data[0].id, appointmentId);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'StatusChange', entityId: stored._id }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Appointment', action: 'Create' }), 1);

  for (const response of [departments, directory, detail, before, booking, after, overview,
    patientList, patientDetail, doctorList, competing, cancellation, released, updated,
    patientHistory, cancelledDetail, doctorAfter]) {
    assert.ok(!JSON.stringify(response.body).includes('PRIVATE DOCTOR PHONE'));
    assert.ok(!JSON.stringify(response.body).includes('consultationNotes'));
    assert.ok(!JSON.stringify(response.body).includes('clinicalNotes'));
  }
  const audits = await ActivityLog.find({ module: 'Appointment' }).lean();
  assert.equal(audits.length, 2);
  assert.ok(!JSON.stringify(audits).includes('Patient-provided concern'));
  assert.ok(!JSON.stringify(audits).includes('Cannot attend'));
});
