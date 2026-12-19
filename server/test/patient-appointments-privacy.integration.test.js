const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient appointment responses expose only owned, allowlisted information', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment } = models;
  const user = (role) => User.create({ name: 'Synthetic ' + role, email: randomUUID() + '@example.test', password: 'unused', role });
  const [owner, other, admin, doctorUser] = await Promise.all([user('patient'), user('patient'), user('admin'), user('doctor')]);
  const department = await Department.create({ name: 'Synthetic department', isActive: true });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Synthetic doctor', specialization: 'General',
    qualification: 'MD', experience: 2, phone: '555-0100', department: department._id, consultationFee: 100,
    isActive: true, availabilityStatus: 'Available' });
  const [self, stranger] = await Promise.all([
    Patient.create({ userId: owner._id, name: 'Owner secret', age: 35, gender: 'Other', phone: '555-0111' }),
    Patient.create({ userId: other._id, name: 'Other secret', age: 40, gender: 'Female', phone: '555-0222' }),
  ]);
  const date = new Date(); date.setUTCDate(date.getUTCDate() + 1); date.setUTCHours(0, 0, 0, 0);
  const first = await Appointment.create({ patient: self._id, doctor: doctor._id, department: department._id,
    bookedBy: admin._id, appointmentDate: date, startTime: '08:00', endTime: '08:30', status: 'Completed',
    reason: 'Owner-provided reason', consultationNotes: 'PRIVATE INTERNAL CLINICAL TEXT' });
  await Appointment.create({ patient: stranger._id, doctor: doctor._id, department: department._id,
    bookedBy: admin._id, appointmentDate: date, startTime: '09:00', endTime: '09:30', status: 'Completed',
    reason: 'Other patient reason', consultationNotes: 'OTHER PRIVATE NOTES' });
  const token = (account) => jwt.sign({ sub: account.id, role: account.role }, process.env.JWT_SECRET);
  const request = async (account, path, method = 'GET', body) => {
    const response = await fetch(baseUrl + path, { method, headers: { Authorization: 'Bearer ' + token(account),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const safe = (row) => {
    assert.deepEqual(Object.keys(row).sort(), ['_id', 'appointmentDate', 'department', 'doctor', 'endTime', 'reason', 'startTime', 'status', 'type']);
    assert.deepEqual(Object.keys(row.doctor).sort(), ['_id', 'name', 'specialization']);
    assert.deepEqual(Object.keys(row.department).sort(), ['_id', 'name']);
    assert.equal(row.doctor.name, 'Synthetic doctor');
    assert.equal(row.department.name, 'Synthetic department');
    assert.ok(!JSON.stringify(row).includes('PRIVATE'));
  };

  const list = await request(owner, '/api/appointments');
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.equal(list.body.count, 1);
  assert.equal(list.body.data[0]._id, first.id);
  safe(list.body.data[0]);
  assert.equal(list.body.data[0].reason, 'Owner-provided reason');
  assert.ok(!JSON.stringify(list.body).includes('Other secret'));
  const otherList = await request(other, '/api/appointments');
  assert.equal(otherList.body.count, 1);
  assert.notEqual(otherList.body.data[0]._id, first.id);
  assert.equal((await request(owner, '/api/appointments/' + otherList.body.data[0]._id + '/status', 'PATCH',
    { status: 'Cancelled', cancellationReason: 'Cannot attend' })).status, 403);
  assert.equal((await request(owner, '/api/appointments', 'POST', { patient: stranger.id, doctor: doctor.id,
    department: department.id, appointmentDate: date.toISOString().slice(0, 10), startTime: '10:00',
    endTime: '10:30', reason: 'Invalid self booking' })).status, 403);

  const booking = await request(owner, '/api/appointments', 'POST', { patient: self.id, doctor: doctor.id,
    department: department.id, appointmentDate: date.toISOString().slice(0, 10), startTime: '10:00',
    endTime: '10:30', reason: 'My reason' });
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  assert.equal(booking.headers.get('cache-control'), 'private, no-store');
  safe(booking.body.appointment);
  const cancel = await request(owner, '/api/appointments/' + booking.body.appointment._id + '/status', 'PATCH',
    { status: 'Cancelled', cancellationReason: 'Cannot attend' });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  assert.equal(cancel.headers.get('cache-control'), 'private, no-store');
  safe(cancel.body.appointment);
  assert.equal(cancel.body.appointment.status, 'Cancelled');

  const adminList = await request(admin, '/api/appointments');
  assert.equal(adminList.status, 200);
  assert.ok(adminList.body.data.some((row) => row.consultationNotes === 'PRIVATE INTERNAL CLINICAL TEXT'));
  await Patient.updateOne({ _id: self._id }, { $set: { isArchived: true } });
  assert.equal((await request(owner, '/api/appointments')).status, 403);
  assert.equal((await request(owner, '/api/appointments', 'POST', { patient: self.id })).status, 403);
  assert.equal((await request(owner, '/api/appointments/' + booking.body.appointment._id + '/status', 'PATCH',
    { status: 'Cancelled', cancellationReason: 'Again' })).status, 403);
});
