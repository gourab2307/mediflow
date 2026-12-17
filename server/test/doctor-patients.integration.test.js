const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

test('doctor patient reads deduplicate, isolate visits, and retain archived history', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { baseUrl, models } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, Consultation } = models;
  const [firstUser, secondUser, inactiveUser, missingUser, adminUser] = await User.create(['doctor', 'doctor', 'doctor', 'doctor', 'admin'].map((role) => ({
    name: role, email: randomUUID() + '@example.test', password: 'PRIVATE PASSWORD', role,
  })));
  const department = await Department.create({ name: 'General' });
  const makeDoctor = (user, isActive = true) => Doctor.create({ userId: user._id, name: 'Doctor', specialization: 'General',
    qualification: 'MD', experience: 1, phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100, isActive });
  const [first, second] = await Promise.all([makeDoctor(firstUser), makeDoctor(secondUser), makeDoctor(inactiveUser, false)]);
  const [shared, archived, unrelated] = await Patient.create([
    { name: 'Ada Shared', age: 40, gender: 'Female', phone: 'PRIVATE PHONE' },
    { name: 'Ben Archived', age: 60, gender: 'Male', phone: 'PRIVATE PHONE', isArchived: true },
    { name: 'Cory Unrelated', age: 20, gender: 'Other', phone: 'PRIVATE PHONE' },
  ]);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const make = (doctor, patient, appointmentDate, startTime, status, consultationNotes = '') => ({
    doctor: doctor._id, patient: patient._id, department: department._id, bookedBy: adminUser._id,
    appointmentDate, startTime, endTime: '23:59', type: 'In-Person', reason: 'PRIVATE REASON', status, consultationNotes,
  });
  await Appointment.create([
    make(first, shared, yesterday, '08:00', 'Completed', 'FIRST DOCTOR NOTE'),
    make(first, shared, tomorrow, '09:00', 'Confirmed'),
    make(first, shared, today, '00:00', 'Pending'),
    make(first, archived, yesterday, '09:00', 'Completed', 'ARCHIVED NOTE'),
    make(second, shared, yesterday, '10:00', 'Completed', 'SECOND DOCTOR NOTE'),
    make(second, unrelated, tomorrow, '11:00', 'Pending'),
  ]);
  const get = async (path, user) => {
    const response = await fetch(baseUrl + path, { headers: user ? { Authorization: 'Bearer ' + jwt.sign({ sub: user.id }, process.env.JWT_SECRET) } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const firstCompleted = await Appointment.findOne({ doctor: first._id, patient: shared._id, status: 'Completed' });
  const secondCompleted = await Appointment.findOne({ doctor: second._id, patient: shared._id, status: 'Completed' });
  const firstConfirmed = await Appointment.findOne({ doctor: first._id, patient: shared._id, status: 'Confirmed' });
  await Consultation.create([
    { appointment: firstCompleted._id, patient: shared._id, doctor: first._id, department: department._id,
      status: 'Finalized', diagnosis: 'Structured diagnosis', symptoms: 'Symptoms', clinicalObservations: 'Observations',
      clinicalNotes: 'FIRST STRUCTURED NOTE', treatmentRecommendations: 'Treatment',
      prescriptions: [{ medicineName: 'Medicine', dosage: '5 mg', frequency: 'Daily', duration: '7 days', route: 'Oral', instructions: 'After food' }],
      followUpDate: tomorrow, finalizedAt: new Date(), finalizedBy: firstUser._id, revision: 2 },
    { appointment: secondCompleted._id, patient: shared._id, doctor: second._id, department: department._id,
      status: 'Finalized', diagnosis: 'OTHER DOCTOR DIAGNOSIS', clinicalNotes: 'SECOND STRUCTURED NOTE',
      finalizedAt: new Date(), finalizedBy: secondUser._id, revision: 1 },
    { appointment: firstConfirmed._id, patient: shared._id, doctor: first._id, department: department._id,
      status: 'Draft', diagnosis: 'DRAFT DIAGNOSIS', clinicalNotes: 'DRAFT NOTE', revision: 1 },
  ]);
  const archivedCompleted = await Appointment.findOne({ doctor: first._id, patient: archived._id, status: 'Completed' });
  await Consultation.create({ appointment: archivedCompleted._id, patient: archived._id, doctor: first._id,
    department: department._id, status: 'Draft', diagnosis: 'HIDDEN DRAFT DIAGNOSIS', clinicalNotes: 'HIDDEN DRAFT NOTE' });
  const root = '/api/doctor/patients';
  assert.equal((await get(root)).status, 401);
  assert.equal((await get(root, adminUser)).status, 403);
  assert.equal((await get(root, inactiveUser)).status, 403);
  assert.equal((await get(root, missingUser)).status, 404);
  const list = await get(root, firstUser);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(list.body.pagination, { page: 1, limit: 10, total: 2, totalPages: 1 });
  assert.deepEqual(list.body.data.map((row) => row.name), ['Ada Shared', 'Ben Archived']);
  assert.equal(list.body.data[0].totalAppointments, 3);
  assert.equal(list.body.data[0].completedConsultations, 1);
  assert.equal(list.body.data[0].upcomingActiveAppointments, 1);
  assert.equal(list.body.data[0].latestCompletedAppointmentDate, yesterday.toISOString());
  assert.equal(list.body.data[1].isArchived, true);
  assert.ok(!JSON.stringify(list.body).includes('PRIVATE'));
  assert.equal((await get(root + '?search=ADA', firstUser)).body.pagination.total, 1);
  assert.equal((await get(root + '?search=%2E%2A', firstUser)).body.pagination.total, 0);
  assert.equal((await get(root + '?limit=1&page=2', firstUser)).body.data[0].name, 'Ben Archived');
  assert.equal((await get(root, secondUser)).body.pagination.total, 2);
  const detail = await get(root + '/' + archived.id, firstUser);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.isArchived, true);
  assert.equal(detail.body.data.totalAppointments, 1);
  assert.equal((await get(root + '/' + unrelated.id, firstUser)).status, 404);
  assert.equal((await get(root + '/' + new mongoose.Types.ObjectId(), firstUser)).status, 404);
  assert.equal((await get(root + '/bad', firstUser)).status, 400);
  const history = await get(root + '/' + shared.id + '/history?limit=2', firstUser);
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.deepEqual(history.body.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
  assert.equal(history.body.data.length, 2);
  const secondPage = await get(root + '/' + shared.id + '/history?limit=2&page=2', firstUser);
  assert.equal(secondPage.body.data.length, 1);
  assert.equal(secondPage.body.data[0].consultationNotes, 'FIRST DOCTOR NOTE');
  assert.equal(secondPage.body.data[0].consultationSource, 'structured');
  assert.equal(secondPage.body.data[0].structuredConsultation.diagnosis, 'Structured diagnosis');
  assert.equal(secondPage.body.data[0].structuredConsultation.prescriptions[0].medicineName, 'Medicine');
  assert.equal(secondPage.body.data[0].structuredConsultation.followUpDate, tomorrow.toISOString());
  assert.ok(!JSON.stringify(history.body).includes('SECOND DOCTOR NOTE'));
  assert.ok(!JSON.stringify(history.body).includes('OTHER DOCTOR DIAGNOSIS'));
  assert.ok(!JSON.stringify(history.body).includes('DRAFT DIAGNOSIS'));
  assert.equal(history.body.data[0].consultationSource, null);
  assert.equal(history.body.data[0].structuredConsultation, null);
  assert.ok(!JSON.stringify(history.body).includes('PRIVATE PHONE'));
  assert.ok(history.body.data.every((row) => !Object.hasOwn(row, 'consultationNotes')));
  const completed = await get(root + '/' + shared.id + '/history?status=Completed', firstUser);
  assert.equal(completed.body.pagination.total, 1);
  assert.equal(completed.body.data[0].consultationNotes, 'FIRST DOCTOR NOTE');
  assert.equal(completed.body.data[0].structuredConsultation.clinicalNotes, 'FIRST STRUCTURED NOTE');
  assert.equal(completed.body.data[0].structuredConsultation.symptoms, 'Symptoms');
  assert.equal(completed.body.data[0].structuredConsultation.clinicalObservations, 'Observations');
  assert.equal(completed.body.data[0].structuredConsultation.treatmentRecommendations, 'Treatment');
  assert.ok(completed.body.data[0].structuredConsultation.finalizedAt);
  const appointmentDetail = await get('/api/doctor/appointments/' + firstCompleted.id, firstUser);
  assert.equal(appointmentDetail.body.data.consultationSource, 'structured');
  assert.equal(appointmentDetail.body.data.structuredConsultation.prescriptions[0].dosage, '5 mg');
  assert.equal(appointmentDetail.body.data.consultationNotes, 'FIRST DOCTOR NOTE');
  const legacyDetail = await get('/api/doctor/appointments/' + (await Appointment.findOne({ doctor: first._id, patient: archived._id })).id, firstUser);
  assert.equal(legacyDetail.body.data.consultationSource, 'legacy');
  assert.equal(legacyDetail.body.data.structuredConsultation, null);
  assert.ok(!JSON.stringify(legacyDetail.body).includes('HIDDEN DRAFT'));
  const draftDetail = await get('/api/doctor/appointments/' + firstConfirmed.id, firstUser);
  assert.equal(draftDetail.body.data.consultationSource, null);
  assert.equal(draftDetail.body.data.structuredConsultation, null);
  const archivedHistory = await get(root + '/' + archived.id + '/history', firstUser);
  assert.equal(archivedHistory.body.data[0].consultationNotes, 'ARCHIVED NOTE');
  assert.equal(archivedHistory.body.data[0].consultationSource, 'legacy');
  assert.ok(!JSON.stringify(archivedHistory.body).includes('HIDDEN DRAFT'));
  assert.equal((await get(root + '/' + unrelated.id + '/history', firstUser)).status, 404);
  assert.equal((await get(root + '/' + shared.id + '/history?status=Rejected', firstUser)).body.pagination.total, 0);
  for (const query of ['?limit=101', '?page=0', '?search=%0A', '?search=a&search=b', '?extra=1']) {
    assert.equal((await get(root + query, firstUser)).status, 400, query);
  }
  assert.equal((await get(root + '/' + shared.id + '/history?status=bad', firstUser)).status, 400);
  assert.equal((await get(root + '/' + shared.id + '?extra=1', firstUser)).status, 400);
});
