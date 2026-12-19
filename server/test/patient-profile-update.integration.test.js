const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient self-profile updates lock lifecycle, synchronize names and audit only changes', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Invoice, Consultation,
    MedicalRecordRelease, ActivityLog } = models;
  const account = (role, name) => User.create({ name, email: randomUUID() + '@example.test',
    password: 'unused', role });
  const [ownerUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient', 'Original patient'), account('patient', 'Other patient'),
    account('doctor', 'Doctor account'), account('admin', 'Admin account'),
  ]);
  const [owner, other] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Original patient', age: 30,
      gender: 'Other', phone: '555-0101' }),
    Patient.create({ userId: otherUser._id, name: 'Other patient', age: 31,
      gender: 'Female', phone: '555-0102' }),
  ]);
  const department = await Department.create({ name: 'Care' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Doctor',
    specialization: 'General', qualification: 'MD', experience: 2,
    phone: '555-0103', department: department._id, consultationFee: 100 });
  const appointment = await Appointment.create({ patient: owner._id, doctor: doctor._id,
    department: department._id, bookedBy: admin._id,
    appointmentDate: new Date('2026-12-10T00:00:00.000Z'),
    startTime: '09:00', endTime: '09:30', reason: 'Synthetic reason', status: 'Completed' });
  const invoice = await Invoice.create({ invoiceNumber: 'INV-ORIGINAL-PATIENT',
    appointment: appointment._id, patient: owner._id, doctor: doctor._id,
    department: department._id, issuedBy: admin._id,
    snapshot: { patientName: 'Original patient', doctorName: doctor.name,
      departmentName: department.name, appointmentDate: appointment.appointmentDate },
    lineItems: [{ type: 'Consultation', description: 'Consultation', amountPaise: 100 }],
    totalAmountPaise: 100 });
  const consultation = await Consultation.create({ appointment: appointment._id,
    patient: owner._id, doctor: doctor._id, department: department._id,
    status: 'Finalized', diagnosis: 'Historical diagnosis', clinicalNotes: 'Private note',
    finalizedAt: new Date('2026-12-10T09:30:00.000Z'), finalizedBy: doctorUser._id });
  const release = await MedicalRecordRelease.create({ consultation: consultation._id,
    appointment: appointment._id, patient: owner._id, doctor: doctor._id,
    department: department._id, releasedBy: doctorUser._id,
    snapshot: { diagnosis: 'Historical diagnosis', treatmentRecommendations: 'Rest' } });
  const token = (user, claims = {}) => jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET);
  const api = async (method, path, user, body, claims) => {
    const response = await fetch(baseUrl + path, { method, headers: user ? {
      Authorization: 'Bearer ' + token(user, claims),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const path = '/api/patient/profile';
  const put = (user = ownerUser, body, claims) => api('PUT', path, user, body, claims);
  assert.equal((await put(null, { name: 'Invalid' })).status, 401);
  assert.equal((await put(admin, { name: 'Invalid' })).status, 403);
  assert.equal((await put(doctorUser, { name: 'Invalid' })).status, 403);
  for (const body of [{}, [], { patientId: other.id }, { email: 'changed@example.test' },
    { role: 'admin' }, { isArchived: false }, { bookingVersion: 99 },
    { authTokenVersion: 0 }, { name: '' }, { name: 'x'.repeat(121) },
    { phone: 'abc' }, { phone: '1'.repeat(41) }, { age: -1 }, { age: 1.5 },
    { age: '30' }, { age: 151 }, { gender: 'Unknown' }]) {
    assert.equal((await put(ownerUser, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await api('PUT', path + '?patientId=' + other.id, ownerUser,
    { name: 'Invalid' })).status, 400);
  assert.equal(await ActivityLog.countDocuments({ module: 'Patient', action: 'Update' }), 0);
  const unchanged = await put(ownerUser, { name: 'Original patient', age: 30 });
  assert.equal(unchanged.status, 200);
  assert.equal(await ActivityLog.countDocuments({ module: 'Patient', action: 'Update' }), 0);
  assert.equal((await Patient.findById(owner.id)).bookingVersion, 0);

  const originalSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.module === 'Patient' && this.action === 'Update') throw new Error('Injected audit failure');
    return originalSave.apply(this, args);
  };
  try { assert.equal((await put(ownerUser, { name: 'Rolled back' })).status, 500); }
  finally { ActivityLog.prototype.save = originalSave; }
  assert.equal((await Patient.findById(owner.id)).name, 'Original patient');
  assert.equal((await User.findById(ownerUser.id)).name, 'Original patient');
  assert.equal((await Patient.findById(owner.id)).bookingVersion, 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Patient', action: 'Update' }), 0);

  const updated = await put(ownerUser, { name: 'Updated patient', phone: '+91 98765 43210',
    age: 32, gender: 'Male' });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(updated.body.data, { id: owner.id, name: 'Updated patient',
    phone: '+91 98765 43210', age: 32, gender: 'Male',
    email: ownerUser.email, role: 'patient' });
  assert.equal((await Patient.findById(owner.id)).name, 'Updated patient');
  assert.equal((await User.findById(ownerUser.id)).name, 'Updated patient');
  assert.equal((await Patient.findById(owner.id)).bookingVersion, 1);
  assert.equal((await Invoice.findById(invoice.id)).snapshot.patientName, 'Original patient');
  assert.equal((await MedicalRecordRelease.findById(release.id)).snapshot.diagnosis,
    'Historical diagnosis');
  const historicalRecord = await api('GET', '/api/patient/medical-records/' + release.id, ownerUser);
  assert.equal(historicalRecord.status, 200);
  assert.equal(historicalRecord.body.data.diagnosis, 'Historical diagnosis');
  assert.deepEqual((await api('GET', path, ownerUser)).body.data, updated.body.data);
  assert.equal((await put(ownerUser, { name: 'Updated patient', phone: '+91 98765 43210' })).status, 200);
  assert.equal(await ActivityLog.countDocuments({ module: 'Patient', action: 'Update' }), 1);
  const audit = await ActivityLog.findOne({ module: 'Patient', action: 'Update' }).lean();
  assert.ok(!JSON.stringify(audit).includes('Updated patient'));
  assert.ok(!JSON.stringify(audit).includes('+91'));

  // Archive and profile writes touch the same patient lock in their transactions.
  const [raceUpdate, raceArchive] = await Promise.all([
    put(otherUser, { name: 'Race patient' }),
    api('DELETE', '/api/patients/' + other.id, admin, {}),
  ]);
  assert.equal(raceArchive.status, 200, JSON.stringify(raceArchive.body));
  assert.ok([200, 403, 409].includes(raceUpdate.status), JSON.stringify(raceUpdate.body));
  const [racePatient, raceAccount] = await Promise.all([
    Patient.findById(other.id).lean(), User.findById(otherUser.id).lean(),
  ]);
  assert.equal(racePatient.isArchived, true);
  assert.equal(raceAccount.patientArchiveSuspended, true);
  assert.equal(racePatient.name === 'Race patient', raceAccount.name === 'Race patient');
  assert.equal((await put(otherUser, { name: 'Blocked' })).status, 403);
  assert.equal((await api('PATCH', '/api/patients/' + other.id + '/reactivate', admin, {})).status, 200);
  assert.equal((await put(otherUser, { name: 'Fresh' })).status, 401);
  assert.equal((await put(otherUser, { name: 'Fresh' }, { patientTokenVersion: 1 })).status, 200);
});
