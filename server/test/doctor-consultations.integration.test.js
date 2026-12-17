const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor consultation lifecycle, isolation, revisions, retry and billing eligibility', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, Consultation, ActivityLog } = models;
  const [user, otherUser, admin] = await User.create(['doctor', 'doctor', 'admin'].map((role) => ({ name: role, email: randomUUID() + '@example.test', password: 'unused', role })));
  const department = await Department.create({ name: 'General' });
  const makeDoctor = (account) => Doctor.create({ userId: account._id, name: 'Doctor', specialization: 'General', qualification: 'MD', experience: 1, phone: 'PRIVATE', department: department._id, consultationFee: 100 });
  const [doctor, otherDoctor] = await Promise.all([makeDoctor(user), makeDoctor(otherUser)]);
  const patient = await Patient.create({ name: 'Patient', age: 30, gender: 'Other', phone: 'PRIVATE' });
  const makeAppointment = (assignedDoctor, status = 'Confirmed') => Appointment.create({ doctor: assignedDoctor._id, patient: patient._id, department: department._id, bookedBy: admin._id,
    appointmentDate: new Date('2026-12-16T00:00:00Z'), startTime: '09:00', endTime: '10:00', type: 'In-Person', reason: 'PRIVATE', status });
  const [appointment, unrelated, pending] = await Promise.all([makeAppointment(doctor), makeAppointment(otherDoctor), makeAppointment(doctor, 'Pending')]);
  const request = async (method, path, account, body) => {
    const response = await fetch(baseUrl + path, { method, headers: { Authorization: 'Bearer ' + jwt.sign({ sub: account.id }, process.env.JWT_SECRET), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const root = '/api/doctor/consultations/' + appointment.id;
  assert.equal((await request('GET', root, admin)).status, 403);
  assert.equal((await request('GET', '/api/doctor/consultations/' + unrelated.id, user)).status, 404);
  assert.equal((await request('PUT', '/api/doctor/consultations/' + pending.id + '/draft', user, { expectedRevision: 0, diagnosis: 'X' })).status, 409);
  const empty = await request('GET', root, user);
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');
  assert.equal(empty.body.data.consultation, null);
  assert.equal((await request('PUT', root + '/draft', user, { expectedRevision: 0, patient: patient.id, diagnosis: 'X' })).status, 400);
  const draft = await request('PUT', root + '/draft', user, { expectedRevision: 0, diagnosis: 'Diagnosis' });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.data.revision, 1);
  assert.equal((await request('PUT', root + '/draft', user, { expectedRevision: 0, clinicalNotes: 'SECRET NOTE' })).status, 409);
  assert.equal((await request('POST', root + '/finalize', user, { expectedRevision: 1 })).status, 400);
  const update = await request('PUT', root + '/draft', user, { expectedRevision: 1, clinicalNotes: 'SECRET NOTE' });
  assert.equal(update.status, 200, JSON.stringify(update.body));
  assert.equal(update.body.data.revision, 2);
  assert.equal((await request('POST', root + '/finalize', user, { expectedRevision: 1 })).status, 409);
  const finalized = await request('POST', root + '/finalize', user, { expectedRevision: 2 });
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  assert.equal(finalized.body.data.status, 'Finalized');
  assert.equal(finalized.body.data.revision, 3);
  assert.equal((await Appointment.findById(appointment.id)).status, 'Completed');
  assert.equal((await Appointment.findById(appointment.id)).consultationNotes, 'SECRET NOTE');
  const eligible = await request('GET', '/api/billing/eligible-appointments', admin);
  assert.equal(eligible.status, 200);
  assert.ok(eligible.body.data.some((row) => String(row._id) === appointment.id));
  assert.equal((await request('POST', root + '/finalize', user, { expectedRevision: 2 })).body.replayed, true);
  assert.equal((await request('PUT', root + '/draft', user, { expectedRevision: 3, diagnosis: 'Changed' })).status, 409);
  assert.equal(await Consultation.countDocuments({ appointment: appointment._id }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'ConsultationFinalize', entityId: new mongoose.Types.ObjectId(finalized.body.data._id) }), 1);
  const audit = await ActivityLog.findOne({ entityId: new mongoose.Types.ObjectId(finalized.body.data._id) }).lean();
  assert.ok(!JSON.stringify(audit).includes('SECRET NOTE'));
  const legacy = await request('PATCH', '/api/appointments/' + pending.id + '/status', user, { status: 'Completed', consultationNotes: 'BYPASS' });
  assert.notEqual(legacy.status, 200);
  assert.equal((await Appointment.findById(pending.id)).status, 'Pending');
  const invalidPrescription = await makeAppointment(doctor);
  const invalidRoot = '/api/doctor/consultations/' + invalidPrescription.id;
  assert.equal((await request('PUT', invalidRoot + '/draft', user, { expectedRevision: 0, diagnosis: 'Dx', clinicalNotes: 'Notes', prescriptions: [{ medicineName: 'Medicine' }] })).status, 200);
  assert.equal((await request('POST', invalidRoot + '/finalize', user, { expectedRevision: 1 })).status, 400);
  assert.equal((await Appointment.findById(invalidPrescription.id)).status, 'Confirmed');

  const rollbackAppointment = await makeAppointment(doctor);
  const rollbackRoot = '/api/doctor/consultations/' + rollbackAppointment.id;
  assert.equal((await request('PUT', rollbackRoot + '/draft', user, { expectedRevision: 0, diagnosis: 'Dx', clinicalNotes: 'Notes' })).status, 200);
  const errorMessages = [];
  const originalErrorLog = console.error;
  console.error = (...args) => { errorMessages.push(args.map(String).join(' ')); };
  const originalSave = ActivityLog.prototype.save;
  ActivityLog.prototype.save = function (...args) {
    if (this.module === 'Clinical' && this.action === 'ConsultationFinalize') throw new Error('Injected audit failure');
    return originalSave.apply(this, args);
  };
  try { assert.equal((await request('POST', rollbackRoot + '/finalize', user, { expectedRevision: 1 })).status, 500); }
  finally { ActivityLog.prototype.save = originalSave; console.error = originalErrorLog; }
  assert.ok(!errorMessages.join(' ').includes('Notes'));
  assert.ok(!errorMessages.join(' ').includes('Dx'));
  assert.equal((await Appointment.findById(rollbackAppointment.id)).status, 'Confirmed');
  assert.equal((await Consultation.findOne({ appointment: rollbackAppointment._id })).status, 'Draft');
  assert.equal((await request('POST', rollbackRoot + '/finalize', user, { expectedRevision: 1 })).status, 200);

  const raceAppointment = await makeAppointment(doctor);
  const raceRoot = '/api/doctor/consultations/' + raceAppointment.id;
  assert.equal((await request('PUT', raceRoot + '/draft', user, { expectedRevision: 0, diagnosis: 'Dx', clinicalNotes: 'Notes' })).status, 200);
  const [finalizeRace, cancelRace] = await Promise.all([
    request('POST', raceRoot + '/finalize', user, { expectedRevision: 1 }),
    request('PATCH', '/api/appointments/' + raceAppointment.id + '/status', admin, { status: 'Cancelled', cancellationReason: 'Cancelled' }),
  ]);
  assert.deepEqual([finalizeRace.status, cancelRace.status].sort(), [200, 409]);
  const raceStatus = (await Appointment.findById(raceAppointment.id)).status;
  const raceConsultation = await Consultation.findOne({ appointment: raceAppointment._id });
  assert.equal(raceConsultation.status === 'Finalized', raceStatus === 'Completed');
  const cancelledAppointment = await makeAppointment(doctor);
  const cancelledRoot = '/api/doctor/consultations/' + cancelledAppointment.id;
  assert.equal((await request('PUT', cancelledRoot + '/draft', user, { expectedRevision: 0,
    diagnosis: 'PRIVATE DIAGNOSIS', clinicalNotes: 'PRIVATE CLINICAL TEXT' })).status, 200);
  assert.equal((await request('PATCH', '/api/appointments/' + cancelledAppointment.id + '/status', admin,
    { status: 'Cancelled', cancellationReason: 'Schedule change' })).status, 200);
  assert.equal((await request('POST', cancelledRoot + '/finalize', user, { expectedRevision: 1 })).status, 409);
  assert.equal((await Consultation.findOne({ appointment: cancelledAppointment._id })).status, 'Draft');
  assert.equal((await Appointment.findById(cancelledAppointment.id)).status, 'Cancelled');
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'ConsultationFinalize',
    entityId: (await Consultation.findOne({ appointment: cancelledAppointment._id }))._id }), 0);
  assert.ok(!JSON.stringify(await ActivityLog.find({ module: 'Clinical' }).lean()).includes('PRIVATE DIAGNOSIS'));
  assert.ok(!JSON.stringify(await ActivityLog.find({ module: 'Clinical' }).lean()).includes('PRIVATE CLINICAL TEXT'));
  assert.equal((await request('GET', root, otherUser)).status, 404);
  assert.equal((await request('GET', '/api/doctor/consultations/' + new mongoose.Types.ObjectId(), user)).status, 404);
});
