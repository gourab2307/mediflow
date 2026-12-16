const assert = require('node:assert/strict');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('dashboard overview authorization, UTC data, safety and validation', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, HospitalSettings, ActivityLog } = models;
  const admin = await User.create({ name: 'Admin', email: randomUUID() + '@example.test', password: 'unused', role: 'admin' });
  const inactive = await User.create({ name: 'Inactive', email: randomUUID() + '@example.test', password: 'unused', role: 'admin', isActive: false });
  const patientUser = await User.create({ name: 'Patient', email: randomUUID() + '@example.test', password: 'unused', role: 'patient' });
  const token = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
  const query = 'from=2026-01-01&to=2026-01-02';
  const get = async (path, user) => {
    const response = await fetch(baseUrl + path, { headers: user ? { Authorization: 'Bearer ' + token(user) } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const path = '/api/dashboard/overview';
  assert.equal((await get(path)).status, 401);
  assert.equal((await get(path, patientUser)).status, 403);
  assert.equal((await get(path, inactive)).status, 403);
  for (const invalid of ['from=2026-01-01', 'from=2026-02-30&to=2026-03-01', 'interval=weekly', 'x=1', 'from=2026-01-03&to=2026-01-01']) {
    assert.equal((await get(path + '?' + invalid, admin)).status, 400, invalid);
  }
  const empty = await get(path + '?' + query, admin);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');
  assert.equal(empty.body.currentSnapshot.patients.active, 0);
  assert.equal(empty.body.currentSnapshot.today.scheduledCount, 0);
  assert.deepEqual(empty.body.currentSnapshot.today.schedule, []);
  assert.equal(empty.body.currentSnapshot.hospitalName, 'MediFlow');
  assert.equal(empty.body.selectedPeriod.metrics.appointments.scheduled, 0);
  assert.equal(empty.body.alerts.inventory.total, 0);
  assert.equal(empty.body.alerts.appointments.count, 0);
  assert.deepEqual(empty.body.recentActivity.data, []);

  const department = await Department.create({ name: 'Emergency', isActive: true });
  const doctor = await Doctor.create({ userId: admin.id, name: 'Doctor One', specialization: 'General', qualification: 'MD',
    experience: 3, phone: '0000000000', department: department.id, consultationFee: 100, isActive: true });
  const patient = await Patient.create({ name: 'PRIVATE PATIENT', age: 30, gender: 'Other', phone: 'PRIVATE PHONE' });
  await HospitalSettings.create({ name: 'Configured Hospital' });
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  await Appointment.create({ patient: patient.id, doctor: doctor.id, department: department.id, bookedBy: admin.id,
    appointmentDate: today, startTime: '09:00', endTime: '09:30', type: 'In-Person', reason: 'PRIVATE REASON',
    consultationNotes: 'PRIVATE NOTES', status: 'Pending' });
  await Appointment.collection.insertOne({ patient: patient._id, doctor: doctor._id, department: department._id,
    appointmentDate: new Date('2026-01-01T00:00:00.000Z'), createdAt: new Date('2026-01-01T00:00:00.000Z'), status: 'Confirmed' });
  await ActivityLog.create({ actor: admin._id, actorRole: 'admin', module: 'Clinical', action: 'DepartmentCreate',
    entityType: 'Department', entityId: department._id, summary: 'Department created' });
  const populated = await get(path + '?' + query, admin);
  assert.equal(populated.status, 200, JSON.stringify(populated.body));
  const overview = await get('/api/analytics/overview?' + query, admin);
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.equal(populated.body.currentSnapshot.patients.active, 1);
  assert.equal(populated.body.currentSnapshot.doctors.active, 1);
  assert.equal(populated.body.currentSnapshot.departments.active, 1);
  assert.equal(populated.body.currentSnapshot.hospitalName, 'Configured Hospital');
  assert.equal(populated.body.currentSnapshot.today.scheduledCount, 1);
  assert.equal(populated.body.alerts.appointments.count, 1);
  assert.equal(populated.body.selectedPeriod.metrics.appointments.scheduled, 1);
  assert.deepEqual(populated.body.selectedPeriod.metrics.financial, overview.body.periodMetrics.financial);
  assert.deepEqual(populated.body.currentSnapshot.financial, overview.body.currentSnapshot.financial);
  assert.deepEqual(populated.body.selectedPeriod.appointmentOutcomes, overview.body.breakdowns.appointmentOutcomes);
  assert.equal(populated.body.recentActivity.data[0].module, 'Clinical');
  assert.ok(!JSON.stringify(populated.body).includes('PRIVATE'));

  await Appointment.collection.insertMany(Array.from({ length: 11 }, (_, index) => ({
    patient: patient._id, doctor: doctor._id, department: department._id,
    appointmentDate: today, startTime: '08:' + String(index).padStart(2, '0'), endTime: '08:30',
    status: 'Confirmed', reason: 'PRIVATE REASON',
  })));
  const bounded = await get(path + '?' + query, admin);
  assert.equal(bounded.status, 200, JSON.stringify(bounded.body));
  assert.equal(bounded.body.currentSnapshot.today.scheduledCount, 12);
  assert.equal(bounded.body.currentSnapshot.today.schedule.length, 10);
  assert.equal(bounded.body.alerts.appointments.count, 1);
  assert.equal(bounded.body.alerts.appointments.data.length, 1);
  assert.equal(bounded.body.alerts.appointments.data[0].startTime, '09:00');
  assert.equal(bounded.body.selectedPeriod.metrics.appointments.scheduled, 1);
});
