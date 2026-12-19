const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { pdfPages } = require('./helpers/report-export-fixtures');

test('patient prescription PDF uses only an owned released snapshot', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Consultation,
    MedicalRecordRelease, HospitalSettings } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [ownerUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient'), account('patient'), account('doctor'), account('admin'),
  ]);
  const [owner, other] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Owner Example', age: 42,
      gender: 'Other', phone: 'PRIVATE PATIENT PHONE' }),
    Patient.create({ userId: otherUser._id, name: 'Other Example', age: 38,
      gender: 'Other', phone: 'PRIVATE OTHER PHONE' }),
  ]);
  const department = await Department.create({ name: 'General' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr Example',
    specialization: 'General Medicine', qualification: 'MD', experience: 5,
    phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100 });
  await HospitalSettings.create({ name: 'Example Hospital', address: '1 Example Street',
    phone: '+91 12345', email: 'hospital@example.test' });
  const makeAppointment = (patient) => Appointment.create({ doctor: doctor._id, patient: patient._id,
    department: department._id, bookedBy: admin._id,
    appointmentDate: new Date('2026-12-16T00:00:00.000Z'), startTime: '09:00', endTime: '09:30',
    reason: 'PRIVATE REASON', status: 'Completed', consultationNotes: 'PRIVATE APPOINTMENT NOTES' });
  const makeConsultation = (appointment, patient) => Consultation.create({
    appointment: appointment._id, patient: patient._id, doctor: doctor._id, department: department._id,
    status: 'Finalized', diagnosis: 'LIVE WRONG DIAGNOSIS', clinicalNotes: 'PRIVATE CLINICAL NOTES',
    clinicalObservations: 'PRIVATE OBSERVATIONS', finalizedAt: new Date('2026-12-16T10:00:00.000Z'),
    finalizedBy: doctorUser._id, prescriptions: [{ medicineName: 'LIVE WRONG MEDICINE', dosage: '1 mg',
      frequency: 'Daily', duration: '1 day' }],
  });
  const makeRelease = async (patient, medicines) => {
    const appointment = await makeAppointment(patient);
    const consultation = await makeConsultation(appointment, patient);
    const release = await MedicalRecordRelease.create({ consultation: consultation._id,
      appointment: appointment._id, patient: patient._id, doctor: doctor._id,
      department: department._id, releasedBy: doctorUser._id,
      releasedAt: new Date('2026-12-17T11:30:00.000Z'),
      snapshot: { diagnosis: 'Released diagnosis', treatmentRecommendations: 'Rest and hydrate',
        prescriptions: medicines, followUpDate: new Date('2026-12-23T00:00:00.000Z') } });
    return { appointment, consultation, release };
  };
  const medicine = { medicineName: 'Released medicine', dosage: '500 mg',
    frequency: 'Twice daily', duration: '7 days', route: 'Oral', instructions: 'Take after food' };
  const owned = await makeRelease(owner, [medicine]);
  const empty = await makeRelease(owner, []);
  const foreign = await makeRelease(other, [medicine]);
  const unreleasedAppointment = await makeAppointment(owner);
  await makeConsultation(unreleasedAppointment, owner);
  const url = (id) => '/api/patient/prescriptions/' + id + '/pdf';
  const get = async (path, user, claims = {}) => {
    const response = await fetch(baseUrl + path, { headers: user ? {
      Authorization: 'Bearer ' + jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET),
    } : {} });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes, headers: response.headers };
  };
  assert.equal((await get(url(owned.release.id))).status, 401);
  assert.equal((await get(url(owned.release.id), doctorUser)).status, 403);
  assert.equal((await get(url(foreign.release.id), ownerUser)).status, 404);
  assert.equal((await get(url(empty.release.id), ownerUser)).status, 404);
  assert.equal((await get(url(unreleasedAppointment.id), ownerUser)).status, 404);
  assert.equal((await get(url('bad'), ownerUser)).status, 400);
  assert.equal((await get(url(owned.release.id) + '?extra=1', ownerUser)).status, 400);
  const prescriptionList = await get('/api/patient/prescriptions', ownerUser);
  const prescriptionDetail = await get('/api/patient/prescriptions/' + owned.release.id, ownerUser);
  assert.equal(prescriptionList.status, 200);
  assert.equal(prescriptionDetail.status, 200);
  const listBody = JSON.parse(prescriptionList.bytes);
  const detailBody = JSON.parse(prescriptionDetail.bytes);
  assert.equal(listBody.pagination.total, 1);
  assert.deepEqual(listBody.data, [detailBody.data]);
  assert.equal(detailBody.data.id, owned.release.id);
  assert.deepEqual(detailBody.data.prescriptions, [medicine]);
  assert.equal(detailBody.data.releasedAt, '2026-12-17T11:30:00.000Z');
  assert.equal((await get('/api/patient/prescriptions/' + empty.release.id, ownerUser)).status, 404);
  assert.equal((await get('/api/patient/prescriptions/' + unreleasedAppointment.id, ownerUser)).status, 404);
  const result = await get(url(owned.release.id), ownerUser);
  assert.equal(result.status, 200, result.bytes.toString('utf8'));
  assert.equal(result.headers.get('content-type'), 'application/pdf');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  assert.match(result.headers.get('cache-control'), /private, no-store/);
  assert.equal(result.headers.get('content-disposition'),
    `attachment; filename="mediflow-prescription-${owned.release.id}.pdf"`);
  assert.ok(result.bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const contents = pdfPages(result.bytes).join('\n');
  for (const value of ['MediFlow', 'Example Hospital', '1 Example Street', 'Dr Example',
    'General Medicine', 'Owner Example', 'Released diagnosis', 'Released medicine',
    '500 mg', 'Take after food', 'Rest and hydrate', '16 Dec 2026', '23 Dec 2026',
    'Released: 17 Dec 2026, 11:30', 'Electronically generated record; not digitally signed']) {
    assert.ok(contents.includes(value), `Missing PDF content: ${value}`);
  }
  for (const secret of ['LIVE WRONG DIAGNOSIS', 'LIVE WRONG MEDICINE', 'PRIVATE',
    'Other Example', 'Finalized:']) assert.ok(!contents.includes(secret), `Leaked: ${secret}`);
  await Consultation.collection.updateOne({ _id: owned.consultation._id }, {
    $set: { diagnosis: 'CHANGED LIVE DIAGNOSIS',
      'prescriptions.0.medicineName': 'CHANGED LIVE MEDICINE' },
  });
  const afterLiveChange = pdfPages((await get(url(owned.release.id), ownerUser)).bytes).join('\n');
  assert.ok(afterLiveChange.includes('Released diagnosis'));
  assert.ok(afterLiveChange.includes('Released medicine'));
  assert.ok(!afterLiveChange.includes('CHANGED LIVE'));

  const adminMutation = async (method, path) => {
    const response = await fetch(baseUrl + path, { method, headers: {
      Authorization: 'Bearer ' + jwt.sign({ sub: admin.id }, process.env.JWT_SECRET),
      'Content-Type': 'application/json',
    }, body: '{}' });
    return response.status;
  };
  assert.equal(await adminMutation('DELETE', '/api/patients/' + owner.id), 200);
  assert.equal((await get(url(owned.release.id), ownerUser)).status, 403);
  assert.equal((await get('/api/patient/prescriptions', ownerUser)).status, 403);
  assert.equal(await adminMutation('PATCH', '/api/patients/' + owner.id + '/reactivate'), 200);
  assert.equal((await get(url(owned.release.id), ownerUser)).status, 401);
  const restored = await get(url(owned.release.id), ownerUser, { patientTokenVersion: 1 });
  assert.equal(restored.status, 200);
  assert.ok(pdfPages(restored.bytes).join('\n').includes('Released medicine'));
  assert.equal((await get('/api/patient/prescriptions/' + owned.release.id,
    ownerUser, { patientTokenVersion: 1 })).status, 200);
});
