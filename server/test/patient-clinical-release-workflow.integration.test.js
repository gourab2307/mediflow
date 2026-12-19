const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('booked consultation stays private until explicit release and survives reactivation', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, DoctorAvailability, Appointment,
    Consultation, MedicalRecordRelease, ActivityLog } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [patientUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient'), account('patient'), account('doctor'), account('admin'),
  ]);
  const patient = await Patient.create({ userId: patientUser._id, name: 'Synthetic patient',
    age: 30, gender: 'Other', phone: 'PRIVATE PATIENT PHONE' });
  await Patient.create({ userId: otherUser._id, name: 'Another patient', age: 31,
    gender: 'Other', phone: 'PRIVATE OTHER PHONE' });
  const department = await Department.create({ name: 'Synthetic care' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. Synthetic',
    specialization: 'General', qualification: 'MD', experience: 2,
    phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100 });
  const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  const weeklyHours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
  weeklyHours[day.getUTCDay()].intervals = [{ startTime: '09:00', endTime: '10:00' }];
  await DoctorAvailability.create({ doctor: doctor._id, weeklyHours, slotDurationMinutes: 30 });

  const token = (user, claims = {}) => jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET);
  const api = async (method, path, user, body, claims) => {
    const response = await fetch(baseUrl + path, { method, headers: {
      Authorization: 'Bearer ' + token(user, claims),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const records = '/api/patient/medical-records';
  const patientGet = (path, claims) => api('GET', path, patientUser, undefined, claims);
  const assertPrivate = (response) => {
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const text = JSON.stringify(response.body);
    for (const secret of ['PRIVATE SYMPTOMS', 'PRIVATE OBSERVATIONS', 'PRIVATE CLINICAL NOTES',
      'clinicalNotes', 'clinicalObservations', 'releasedBy']) {
      assert.ok(!text.includes(secret), secret + ' appeared in a patient response');
    }
  };
  const initial = await patientGet(records);
  assert.equal(initial.status, 200);
  assert.equal(initial.body.pagination.total, 0);
  const booking = await api('POST', '/api/patient/appointments', patientUser, {
    doctor: doctor.id, appointmentDate: date, startTime: '09:00', endTime: '09:30',
    type: 'In-Person', reason: 'PRIVATE REASON',
  });
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  const appointmentId = booking.body.appointment._id;
  assert.equal((await Appointment.findById(appointmentId)).status, 'Pending');
  const confirmed = await api('PATCH', '/api/appointments/' + appointmentId + '/status', doctorUser,
    { status: 'Confirmed' });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const consultationPath = '/api/doctor/consultations/' + appointmentId;
  const draft = await api('PUT', consultationPath + '/draft', doctorUser, { expectedRevision: 0,
    diagnosis: 'Released diagnosis', symptoms: 'PRIVATE SYMPTOMS',
    clinicalObservations: 'PRIVATE OBSERVATIONS', clinicalNotes: 'PRIVATE CLINICAL NOTES',
    treatmentRecommendations: 'Rest and follow up',
    prescriptions: [{ medicineName: 'Sample medicine', dosage: '5 mg', frequency: 'Daily',
      duration: '3 days', route: 'Oral', instructions: 'After food' }],
    followUpDate: new Date(day.getTime() + 7 * 86400000).toISOString().slice(0, 10),
  });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  const privateDraft = await patientGet(records);
  assert.equal(privateDraft.body.pagination.total, 0);
  assertPrivate(privateDraft);
  const finalized = await api('POST', consultationPath + '/finalize', doctorUser,
    { expectedRevision: draft.body.data.revision });
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  assert.equal((await Appointment.findById(appointmentId)).status, 'Completed');
  const privateFinal = await patientGet(records);
  assert.equal(privateFinal.body.pagination.total, 0);
  assertPrivate(privateFinal);
  const patientAppointment = await patientGet('/api/patient/appointments/' + appointmentId);
  assert.equal(patientAppointment.status, 200);
  assertPrivate(patientAppointment);

  const releasePath = consultationPath + '/release';
  const preview = await api('GET', releasePath, doctorUser);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.data.released, false);
  const released = await api('POST', releasePath, doctorUser, { confirmRelease: true });
  assert.equal(released.status, 201, JSON.stringify(released.body));
  const releaseId = released.body.data.releaseId;
  const list = await patientGet(records);
  const detail = await patientGet(records + '/' + releaseId);
  assert.equal(list.status, 200);
  assert.equal(list.body.pagination.total, 1);
  assert.equal(detail.status, 200);
  assert.deepEqual(list.body.data, [detail.body.data]);
  assert.equal(detail.body.data.id, releaseId);
  assert.equal(detail.body.data.appointmentId, appointmentId);
  assert.equal(detail.body.data.diagnosis, 'Released diagnosis');
  assert.equal(detail.body.data.prescriptions[0].medicineName, 'Sample medicine');
  assert.deepEqual({ diagnosis: detail.body.data.diagnosis,
    treatmentRecommendations: detail.body.data.treatmentRecommendations,
    prescriptions: detail.body.data.prescriptions,
    followUpDate: detail.body.data.followUpDate }, released.body.data.preview);
  assertPrivate(list);
  assertPrivate(detail);
  assert.equal((await api('GET', records + '/' + releaseId, otherUser)).status, 404);
  assert.equal((await api('GET', records, otherUser)).body.pagination.total, 0);
  assert.equal((await api('POST', releasePath, doctorUser, { confirmRelease: true })).status, 200);
  const appointment = await Appointment.findById(appointmentId);
  assert.equal(await MedicalRecordRelease.countDocuments({ appointment: appointment._id }), 1);
  assert.equal(await ActivityLog.countDocuments({ module: 'Clinical', action: 'MedicalRecordRelease' }), 1);
  assert.equal(await Consultation.countDocuments({ appointment: appointmentId }), 1);

  const archive = await api('DELETE', '/api/patients/' + patient.id, admin, {});
  assert.equal(archive.status, 200, JSON.stringify(archive.body));
  assert.equal((await patientGet(records)).status, 403);
  assert.equal((await patientGet(records + '/' + releaseId)).status, 403);
  const reactivate = await api('PATCH', '/api/patients/' + patient.id + '/reactivate', admin, {});
  assert.equal(reactivate.status, 200, JSON.stringify(reactivate.body));
  assert.equal((await patientGet(records)).status, 401);
  const restored = await patientGet(records + '/' + releaseId, { patientTokenVersion: 1 });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body.data, detail.body.data);
  assertPrivate(restored);
});
