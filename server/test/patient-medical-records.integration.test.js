const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('patient medical records expose only owned released snapshots with UTC filters', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Consultation, MedicalRecordRelease } = models;
  const account = (role, name) => User.create({ name, email: randomUUID() + '@example.test',
    password: 'unused', role });
  const [ownerUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient', 'Record owner'), account('patient', 'Other patient'),
    account('doctor', 'Synthetic doctor'), account('admin', 'Administrator'),
  ]);
  const [owner, other, department, otherDepartment] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Record owner', age: 32, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: otherUser._id, name: 'Other patient', age: 38, gender: 'Other', phone: 'PRIVATE PHONE' }),
    Department.create({ name: 'Synthetic care' }), Department.create({ name: 'Other care' }),
  ]);
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. A+B', specialization: 'General',
    qualification: 'MD', experience: 4, phone: 'PRIVATE DOCTOR PHONE', department: department._id,
    consultationFee: 100 });
  const request = async (path, user = ownerUser) => {
    const response = await fetch(baseUrl + path, { headers: user ? {
      Authorization: 'Bearer ' + jwt.sign({ sub: user.id }, process.env.JWT_SECRET),
    } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const add = async (patient, date, dept = department, released = true) => {
    const appointment = await Appointment.create({ patient: patient._id, doctor: doctor._id,
      department: dept._id, bookedBy: admin._id, appointmentDate: new Date(date + 'T00:00:00.000Z'),
      startTime: '09:00', endTime: '09:30', reason: 'PRIVATE REASON', status: 'Completed',
      consultationNotes: 'PRIVATE NOTES' });
    const consultation = await Consultation.create({ appointment: appointment._id, patient: patient._id,
      doctor: doctor._id, department: dept._id, status: 'Finalized', diagnosis: 'Current diagnosis',
      clinicalNotes: 'PRIVATE CLINICAL NOTES', clinicalObservations: 'PRIVATE OBSERVATIONS',
      finalizedAt: new Date(), finalizedBy: doctorUser._id });
    if (!released) return { appointment, consultation };
    const release = await MedicalRecordRelease.create({ appointment: appointment._id,
      consultation: consultation._id, patient: patient._id, doctor: doctor._id, department: dept._id,
      snapshot: { diagnosis: 'Released diagnosis', treatmentRecommendations: 'Rest',
        prescriptions: [{ medicineName: 'Sample medicine', dosage: '5 mg', frequency: 'Daily',
          duration: '3 days', route: 'Oral', instructions: 'After food' }],
        followUpDate: new Date('2026-12-30T00:00:00.000Z') },
      releasedAt: new Date(date + 'T12:00:00.000Z'), releasedBy: doctorUser._id });
    return { appointment, consultation, release };
  };
  const rows = [];
  for (let day = 1; day <= 12; day++) rows.push(await add(owner, `2026-12-${String(day).padStart(2, '0')}`,
    day === 3 ? otherDepartment : department));
  const outsider = await add(other, '2026-12-13');
  const unreleased = await add(owner, '2026-12-14', department, false);

  assert.equal((await request('/api/patient/medical-records', null)).status, 401);
  assert.equal((await request('/api/patient/medical-records', doctorUser)).status, 403);
  assert.equal((await request('/api/patient/medical-records?limit=0')).status, 400);
  assert.equal((await request('/api/patient/medical-records?page=10001')).status, 400);
  assert.equal((await request('/api/patient/medical-records?limit=101')).status, 400);
  assert.equal((await request('/api/patient/medical-records?from=2026-02-30')).status, 400);
  assert.equal((await request('/api/patient/medical-records?to=2026-12-01&from=2026-12-02')).status, 400);
  assert.equal((await request('/api/patient/medical-records?departmentId=bad')).status, 400);
  assert.equal((await request('/api/patient/medical-records?extra=1')).status, 400);
  const list = await request('/api/patient/medical-records');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(list.body.pagination, { page: 1, limit: 10, total: 12, totalPages: 2 });
  assert.equal(list.body.data.length, 10);
  assert.equal(list.body.data[0].id, rows[11].release.id);
  assert.equal(list.body.data[9].id, rows[2].release.id);
  assert.equal((await request('/api/patient/medical-records?page=2')).body.data.length, 2);
  const detail = await request('/api/patient/medical-records/' + rows[0].release.id);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.data, {
    id: rows[0].release.id, appointmentId: rows[0].appointment.id,
    doctor: { id: doctor.id, name: 'Dr. A+B', specialization: 'General' },
    department: { id: department.id, name: 'Synthetic care' },
    consultationDate: '2026-12-01T00:00:00.000Z', releasedAt: '2026-12-01T12:00:00.000Z',
    diagnosis: 'Released diagnosis', treatmentRecommendations: 'Rest',
    prescriptions: [{ medicineName: 'Sample medicine', dosage: '5 mg', frequency: 'Daily',
      duration: '3 days', route: 'Oral', instructions: 'After food' }],
    followUpDate: '2026-12-30T00:00:00.000Z',
  });
  assert.ok(!JSON.stringify(list.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(detail.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(detail.body).includes('Current diagnosis'));
  assert.ok(!JSON.stringify(detail.body).includes('releasedBy'));
  assert.equal((await request('/api/patient/medical-records/' + outsider.release.id)).status, 404);
  assert.equal((await request('/api/patient/medical-records/' + unreleased.consultation.id)).status, 404);
  assert.equal((await request('/api/patient/medical-records/bad')).status, 400);
  assert.equal((await request('/api/patient/medical-records/' + rows[0].release.id + '?x=1')).status, 400);
  assert.equal((await request('/api/patient/medical-records?search=A%2BB')).body.pagination.total, 12);
  assert.equal((await request('/api/patient/medical-records?search=A.B')).body.pagination.total, 0);
  assert.equal((await request('/api/patient/medical-records?search=general')).body.pagination.total, 12);
  assert.equal((await request('/api/patient/medical-records?departmentId=' + otherDepartment.id)).body.pagination.total, 1);
  const dated = await request('/api/patient/medical-records?from=2026-12-03&to=2026-12-04');
  assert.equal(dated.body.pagination.total, 2);
  assert.deepEqual(dated.body.data.map((row) => row.consultationDate),
    ['2026-12-04T00:00:00.000Z', '2026-12-03T00:00:00.000Z']);
  await Patient.updateOne({ _id: owner._id }, { $set: { isArchived: true } });
  assert.equal((await request('/api/patient/medical-records')).status, 403);
  await Patient.updateOne({ _id: owner._id }, { $set: { isArchived: false } });
  assert.equal((await request('/api/patient/medical-records/' + rows[0].release.id)).status, 200);
  assert.equal((await request('/api/patient/medical-records', otherUser)).body.pagination.total, 1);

  const prescriptionFreeAppointment = await Appointment.create({ patient: owner._id, doctor: doctor._id,
    department: department._id, bookedBy: admin._id, appointmentDate: new Date('2026-12-15T00:00:00.000Z'),
    startTime: '09:00', endTime: '09:30', reason: 'PRIVATE REASON', status: 'Completed' });
  const prescriptionFreeConsultation = await Consultation.create({ appointment: prescriptionFreeAppointment._id,
    patient: owner._id, doctor: doctor._id, department: department._id, status: 'Finalized',
    diagnosis: 'PRIVATE CURRENT DIAGNOSIS', clinicalNotes: 'PRIVATE NOTES',
    finalizedAt: new Date(), finalizedBy: doctorUser._id });
  const prescriptionFree = await MedicalRecordRelease.create({ appointment: prescriptionFreeAppointment._id,
    consultation: prescriptionFreeConsultation._id, patient: owner._id, doctor: doctor._id,
    department: department._id, releasedBy: doctorUser._id,
    snapshot: { diagnosis: 'Released diagnosis without medicine', prescriptions: [] } });
  const prescriptionPath = '/api/patient/prescriptions';
  assert.equal((await request(prescriptionPath, null)).status, 401);
  assert.equal((await request(prescriptionPath, doctorUser)).status, 403);
  for (const query of ['?limit=0', '?limit=101', '?page=0', '?departmentId=bad',
    '?from=2026-02-30', '?from=2026-12-02&to=2026-12-01', '?extra=1']) {
    assert.equal((await request(prescriptionPath + query)).status, 400);
  }
  const prescriptions = await request(prescriptionPath);
  assert.equal(prescriptions.status, 200, JSON.stringify(prescriptions.body));
  assert.equal(prescriptions.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(prescriptions.body.pagination, { page: 1, limit: 10, total: 12, totalPages: 2 });
  assert.equal(prescriptions.body.data[0].id, rows[11].release.id);
  assert.equal(prescriptions.body.data.length, 10);
  assert.equal((await request(prescriptionPath + '?page=2')).body.data.length, 2);
  const prescriptionDetail = await request(prescriptionPath + '/' + rows[0].release.id);
  assert.equal(prescriptionDetail.status, 200);
  assert.deepEqual(prescriptionDetail.body.data, {
    id: rows[0].release.id, appointmentId: rows[0].appointment.id,
    doctor: { id: doctor.id, name: 'Dr. A+B', specialization: 'General' },
    department: { id: department.id, name: 'Synthetic care' },
    consultationDate: '2026-12-01T00:00:00.000Z', releasedAt: '2026-12-01T12:00:00.000Z',
    prescriptions: [{ medicineName: 'Sample medicine', dosage: '5 mg', frequency: 'Daily',
      duration: '3 days', route: 'Oral', instructions: 'After food' }],
    followUpDate: '2026-12-30T00:00:00.000Z',
  });
  assert.ok(!JSON.stringify(prescriptions.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(prescriptionDetail.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(prescriptionDetail.body).includes('diagnosis'));
  assert.equal((await request(prescriptionPath + '/' + prescriptionFree.id)).status, 404);
  assert.equal((await request(prescriptionPath + '/' + outsider.release.id)).status, 404);
  assert.equal((await request(prescriptionPath + '/' + unreleased.consultation.id)).status, 404);
  assert.equal((await request(prescriptionPath + '/bad')).status, 400);
  assert.equal((await request(prescriptionPath + '/' + rows[0].release.id + '?extra=1')).status, 400);
  assert.equal((await request(prescriptionPath + '?search=A%2BB')).body.pagination.total, 12);
  assert.equal((await request(prescriptionPath + '?search=A.B')).body.pagination.total, 0);
  assert.equal((await request(prescriptionPath + '?search=general')).body.pagination.total, 12);
  assert.equal((await request(prescriptionPath + '?departmentId=' + otherDepartment.id)).body.pagination.total, 1);
  const prescriptionDates = await request(prescriptionPath + '?from=2026-12-03&to=2026-12-04');
  assert.equal(prescriptionDates.body.pagination.total, 2);
  assert.deepEqual(prescriptionDates.body.data.map((row) => row.consultationDate),
    ['2026-12-04T00:00:00.000Z', '2026-12-03T00:00:00.000Z']);
  assert.equal((await request(prescriptionPath, otherUser)).body.pagination.total, 1);
});
