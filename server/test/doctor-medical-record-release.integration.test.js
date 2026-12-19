const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor controls one safe immutable medical release with atomic idempotent audit', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Doctor, Patient, Department, Appointment, Consultation, MedicalRecordRelease, ActivityLog } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [doctorUser, otherUser, patientUser, admin] = await Promise.all([
    account('doctor'), account('doctor'), account('patient'), account('admin'),
  ]);
  const department = await Department.create({ name: 'Synthetic care' });
  const doctor = (user) => Doctor.create({ userId: user._id, name: 'Synthetic doctor', specialization: 'General',
    qualification: 'MD', experience: 2, phone: 'PRIVATE PHONE', department: department._id, consultationFee: 100 });
  const [assigned, other] = await Promise.all([doctor(doctorUser), doctor(otherUser)]);
  const patient = await Patient.create({ userId: patientUser._id, name: 'Synthetic patient', age: 30,
    gender: 'Other', phone: 'PRIVATE PATIENT PHONE' });
  const makeAppointment = (owner = assigned, status = 'Completed') => Appointment.create({
    doctor: owner._id, patient: patient._id, department: department._id, bookedBy: admin._id,
    appointmentDate: new Date('2026-12-16T00:00:00.000Z'), startTime: '09:00', endTime: '09:30',
    reason: 'PRIVATE REASON', status, consultationNotes: 'PRIVATE APPOINTMENT CLINICAL NOTES',
  });
  const makeConsultation = (appointment, values = {}) => Consultation.create({
    appointment: appointment._id, patient: patient._id, doctor: appointment.doctor,
    department: department._id, status: 'Finalized', diagnosis: 'Synthetic diagnosis',
    clinicalNotes: 'PRIVATE CLINICAL NOTES', clinicalObservations: 'PRIVATE OBSERVATIONS',
    treatmentRecommendations: 'Rest and return', prescriptions: [{ medicineName: 'Synthetic medicine',
      dosage: '5 mg', frequency: 'Daily', duration: '7 days', route: 'Oral', instructions: 'After food' }],
    followUpDate: new Date('2026-12-25T00:00:00.000Z'), finalizedAt: new Date(), finalizedBy: doctorUser._id,
    ...values,
  });
  const appointment = await makeAppointment();
  const consultation = await makeConsultation(appointment);
  const token = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
  const request = async (method, path, user, body) => {
    const response = await fetch(baseUrl + path, { method,
      headers: user ? { Authorization: 'Bearer ' + token(user),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const path = (row) => '/api/doctor/consultations/' + row.id + '/release';
  const get = (row = appointment, user = doctorUser) => request('GET', path(row), user);
  const post = (row = appointment, user = doctorUser, body = { confirmRelease: true }) => request('POST', path(row), user, body);
  assert.equal((await get(appointment, null)).status, 401);
  assert.equal((await get(appointment, patientUser)).status, 403);
  assert.equal((await get(appointment, admin)).status, 403);
  assert.equal((await get(appointment, otherUser)).status, 404);
  assert.equal((await post(appointment, otherUser)).status, 404);
  assert.equal((await request('GET', '/api/doctor/consultations/bad/release', doctorUser)).status, 400);
  assert.equal((await request('GET', path(appointment) + '?extra=1', doctorUser)).status, 400);
  for (const body of [{}, { confirmRelease: false }, { confirmRelease: true, diagnosis: 'Injected' },
    { confirmRelease: true, patient: patient.id }]) {
    assert.equal((await post(appointment, doctorUser, body)).status, 400);
  }
  const preview = await get();
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.headers.get('cache-control'), 'private, no-store');
  assert.equal(preview.body.data.released, false);
  assert.equal(preview.body.data.releaseId, null);
  assert.equal(preview.body.data.preview.diagnosis, 'Synthetic diagnosis');
  assert.equal(preview.body.data.preview.prescriptions[0].medicineName, 'Synthetic medicine');
  assert.equal(preview.body.data.preview.followUpDate, '2026-12-25T00:00:00.000Z');
  assert.ok(!JSON.stringify(preview.body).includes('PRIVATE'));

  const created = await post();
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.released, true);
  assert.equal(created.body.data.consultationId, consultation.id);
  assert.equal(created.body.data.appointmentId, appointment.id);
  assert.deepEqual(created.body.data.preview, preview.body.data.preview);
  assert.ok(!JSON.stringify(created.body).includes('PRIVATE'));
  const stored = await MedicalRecordRelease.findOne({ appointment: appointment._id }).lean();
  assert.equal(String(stored.consultation), consultation.id);
  assert.equal(String(stored.patient), patient.id);
  assert.equal(String(stored.doctor), assigned.id);
  assert.equal(String(stored.department), department.id);
  assert.equal(String(stored.releasedBy), doctorUser.id);
  assert.equal(stored.snapshot.diagnosis, 'Synthetic diagnosis');
  assert.ok(!JSON.stringify(stored).includes('PRIVATE'));
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'MedicalRecordRelease', entityId: stored._id }), 1);
  assert.equal((await post()).status, 200);
  const released = await get();
  assert.equal(released.body.data.releaseId, stored.id ?? String(stored._id));
  assert.deepEqual(released.body.data.preview, created.body.data.preview);
  assert.equal(await MedicalRecordRelease.countDocuments({ appointment: appointment._id }), 1);

  const [draftAppointment, legacy, inconsistent] = await Promise.all([
    makeAppointment(assigned, 'Confirmed'), makeAppointment(), makeAppointment(),
  ]);
  await Consultation.create({ appointment: draftAppointment._id, patient: patient._id, doctor: assigned._id,
    department: department._id, status: 'Draft', diagnosis: 'Draft only' });
  await makeConsultation(inconsistent, { patient: new mongoose.Types.ObjectId() });
  for (const row of [draftAppointment, legacy, inconsistent]) {
    assert.equal((await get(row)).status, 409);
    assert.equal((await post(row)).status, 409);
  }

  const rollbackAppointment = await makeAppointment();
  await makeConsultation(rollbackAppointment);
  const originalSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.action === 'MedicalRecordRelease') throw new Error('Injected audit failure');
    return originalSave.apply(this, args);
  };
  try { assert.equal((await post(rollbackAppointment)).status, 500); }
  finally { ActivityLog.prototype.save = originalSave; }
  assert.equal(await MedicalRecordRelease.countDocuments({ appointment: rollbackAppointment._id }), 0);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'MedicalRecordRelease' }), 1);
  assert.equal((await post(rollbackAppointment)).status, 201);

  const raceAppointment = await makeAppointment();
  await makeConsultation(raceAppointment);
  const race = await Promise.all([post(raceAppointment), post(raceAppointment)]);
  assert.deepEqual(race.map((response) => response.status).sort(), [200, 201]);
  assert.equal(await MedicalRecordRelease.countDocuments({ appointment: raceAppointment._id }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'MedicalRecordRelease' }), 3);
  const audit = await ActivityLog.find({ module: 'Clinical', action: 'MedicalRecordRelease' }).lean();
  assert.ok(!JSON.stringify(audit).includes('Synthetic diagnosis'));
  assert.ok(!JSON.stringify(audit).includes('PRIVATE'));
  const filtered = await request('GET', '/api/activity-logs?module=Clinical&action=MedicalRecordRelease', admin);
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.pagination.total, 3);
  await Doctor.updateOne({ _id: assigned._id }, { $set: { isActive: false } });
  assert.equal((await get()).status, 403);
  assert.equal((await post()).status, 403);
});
