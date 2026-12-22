const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor settings are scoped, atomic and enforce availability on new bookings', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Patient, Department, Appointment, ActivityLog, DoctorAvailability } = models;
  const [admin, doctorUser, otherUser, inactiveUser, patientUser] = await User.create(['admin', 'doctor', 'doctor', 'doctor', 'patient'].map((role) => ({
    name: 'Original ' + role, email: randomUUID() + '@example.test', password: 'PRIVATE PASSWORD', role,
  })));
  const department = await Department.create({ name: 'General', isActive: true });
  const makeDoctor = (account, active = true) => Doctor.create({ userId: account._id, name: 'Dr Original', specialization: 'General', qualification: 'MD',
    experience: 4, phone: '+91 12345', bio: 'Original bio', department: department._id, consultationFee: 100, isActive: active });
  const [doctor, other, inactive] = await Promise.all([makeDoctor(doctorUser), makeDoctor(otherUser), makeDoctor(inactiveUser, false)]);
  const patient = await Patient.create({ userId: patientUser._id, name: 'Patient', age: 30, gender: 'Other', phone: 'PRIVATE PATIENT PHONE' });
  const request = async (method, path, actor, body) => {
    const response = await fetch(baseUrl + path, { method, headers: { ...(actor ? { Authorization: 'Bearer ' + jwt.sign({ sub: actor.id }, process.env.JWT_SECRET) } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const profilePath = '/api/doctor/settings/profile';
  const availabilityPath = '/api/doctor/settings/availability-status';
  assert.equal((await request('GET', profilePath)).status, 401);
  assert.equal((await request('GET', profilePath, admin)).status, 403);
  assert.equal((await request('GET', profilePath, patientUser)).status, 403);
  assert.equal((await request('GET', profilePath, inactiveUser)).status, 403);
  const initial = await request('GET', profilePath, doctorUser);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.headers.get('cache-control'), 'private, no-store');
  assert.equal(initial.body.data.doctor.name, 'Dr Original');
  assert.equal(initial.body.data.account.email, doctorUser.email);
  assert.equal(initial.body.data.account.role, 'doctor');
  assert.equal(initial.body.data.doctor.department.name, 'General');
  assert.ok(!JSON.stringify(initial.body).includes('PRIVATE PASSWORD'));
  assert.ok(!JSON.stringify(initial.body).includes('authTokenVersion'));
  for (const body of [{ email: 'new@example.test' }, { role: 'admin' }, { department: department.id }, { consultationFee: 1 },
    { isActive: false }, { name: '' }, { name: 'x'.repeat(121) }, { phone: 'bad phone' }, { bio: 'x'.repeat(2001) }, {}]) {
    assert.equal((await request('PUT', profilePath, doctorUser, body)).status, 400, JSON.stringify(body));
  }
  const changed = await request('PUT', profilePath, doctorUser, { name: 'Dr Updated', phone: '9876543210', bio: 'Updated bio' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.data.doctor.name, 'Dr Updated');
  assert.equal(changed.body.data.account.name, 'Dr Updated');
  assert.equal((await Doctor.findById(doctor.id)).name, 'Dr Updated');
  assert.equal((await User.findById(doctorUser.id)).name, 'Dr Updated');
  assert.equal((await Doctor.findById(other.id)).name, 'Dr Original');
  assert.equal((await User.findById(otherUser.id)).name, 'Original doctor');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfProfileUpdate' }), 1);
  assert.equal((await request('PUT', profilePath, doctorUser, { name: 'Dr Updated', phone: '9876543210', bio: 'Updated bio' })).status, 200);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfProfileUpdate' }), 1);
  const originalSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'DoctorSelfProfileUpdate') throw new Error('Injected audit failure');
    return originalSave.apply(this, args);
  };
  try { assert.equal((await request('PUT', profilePath, doctorUser, { name: 'Rolled Back' })).status, 500); }
  finally { ActivityLog.prototype.save = originalSave; }
  assert.equal((await Doctor.findById(doctor.id)).name, 'Dr Updated');
  assert.equal((await User.findById(doctorUser.id)).name, 'Dr Updated');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfProfileUpdate' }), 1);
  for (const body of [{ availabilityStatus: 'Away' }, { availabilityStatus: 'Unavailable', phone: 'x' }, {}]) {
    assert.equal((await request('PATCH', availabilityPath, doctorUser, body)).status, 400, JSON.stringify(body));
  }
  const tomorrow = new Date(); tomorrow.setUTCHours(0, 0, 0, 0); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [{ startTime: '09:00', endTime: '12:00' }] }));
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours: week, slotDurationMinutes: 30 });
  const booking = (startTime) => request('POST', '/api/appointments', admin, { patient: patient.id, doctor: doctor.id,
    department: department.id, appointmentDate: tomorrow.toISOString(), startTime, endTime: startTime === '09:00' ? '09:30' : '10:00', reason: 'PRIVATE REASON' });
  const before = await booking('09:00');
  assert.equal(before.status, 201, JSON.stringify(before.body));
  const unavailable = await request('PATCH', availabilityPath, doctorUser, { availabilityStatus: 'Unavailable' });
  assert.equal(unavailable.status, 200, JSON.stringify(unavailable.body));
  assert.equal(unavailable.body.data.doctor.availabilityStatus, 'Unavailable');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfAvailabilityChange' }), 1);
  assert.equal((await request('PATCH', availabilityPath, doctorUser, { availabilityStatus: 'Unavailable' })).status, 200);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfAvailabilityChange' }), 1);
  assert.equal((await booking('09:30')).status, 400);
  assert.equal((await request('GET', '/api/doctor/appointments/' + before.body.appointment._id, doctorUser)).status, 200);
  assert.equal((await request('PATCH', '/api/appointments/' + before.body.appointment._id + '/status', doctorUser, { status: 'Confirmed' })).status, 200);
  assert.equal((await Appointment.findById(before.body.appointment._id)).status, 'Confirmed');
  const originalAvailabilityAuditSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'DoctorSelfAvailabilityChange') throw new Error('Injected availability audit failure');
    return originalAvailabilityAuditSave.apply(this, args);
  };
  try { assert.equal((await request('PATCH', availabilityPath, doctorUser,
    { availabilityStatus: 'Available' })).status, 500); }
  finally { ActivityLog.prototype.save = originalAvailabilityAuditSave; }
  assert.equal((await Doctor.findById(doctor.id)).availabilityStatus, 'Unavailable');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfAvailabilityChange' }), 1);
  const available = await request('PATCH', availabilityPath, doctorUser, { availabilityStatus: 'Available' });
  assert.equal(available.status, 200, JSON.stringify(available.body));
  assert.equal((await booking('09:30')).status, 201);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfAvailabilityChange' }), 2);
  assert.ok(!JSON.stringify(await ActivityLog.find({ module: 'Clinical' }).lean()).includes('Updated bio'));
  assert.equal((await request('GET', profilePath + '?extra=1', doctorUser)).status, 400);
  const crowdedDate = new Date(tomorrow.getTime() + 9 * 86_400_000);
  await Appointment.collection.insertMany(Array.from({ length: 1001 }, () => ({ doctor: doctor._id,
    patient: patient._id, department: department._id, bookedBy: admin._id, appointmentDate: crowdedDate,
    startTime: '10:00', endTime: '10:30', status: 'Pending', reason: 'PRIVATE REASON' })));
  const crowdedDay = crowdedDate.toISOString().slice(0, 10);
  const slotLimit = await request('GET', `/api/doctors/${doctor.id}/available-slots?date=${crowdedDay}`, admin);
  assert.equal(slotLimit.status, 503, JSON.stringify(slotLimit.body));
  const lockBefore = (await Doctor.findById(doctor.id)).bookingLock;
  const availabilityAuditBefore = await ActivityLog.countDocuments({ module: 'Clinical', action: 'AvailabilityUpdate' });
  const scheduleLimit = await request('PUT', '/api/doctor/availability', doctorUser,
    { expectedRevision: 0, weeklyHours: week, slotDurationMinutes: 30 });
  assert.equal(scheduleLimit.status, 409, JSON.stringify(scheduleLimit.body));
  assert.equal((await Doctor.findById(doctor.id)).bookingLock, lockBefore);
  assert.equal((await DoctorAvailability.findOne({ doctor: doctor._id })).revision, 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'AvailabilityUpdate' }), availabilityAuditBefore);
  await User.updateOne({ _id: doctorUser._id }, { $set: { name: 'Legacy Mismatch' } });
  const resynchronized = await request('PUT', profilePath, doctorUser, { name: 'Dr Updated' });
  assert.equal(resynchronized.status, 200, JSON.stringify(resynchronized.body));
  assert.equal(resynchronized.body.data.account.name, 'Dr Updated');
  assert.equal((await Doctor.findById(doctor.id)).name, 'Dr Updated');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfProfileUpdate' }), 2);
  assert.equal((await request('PUT', profilePath, doctorUser, { name: 'Dr Updated' })).status, 200);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'DoctorSelfProfileUpdate' }), 2);
  assert.equal((await Doctor.findById(inactive.id)).isActive, false);
});
