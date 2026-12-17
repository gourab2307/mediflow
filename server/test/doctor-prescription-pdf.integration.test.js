const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { pdfPages } = require('./helpers/report-export-fixtures');

test('doctor prescription PDF authorization, contents, pagination and rejection states', { skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' }, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Doctor, Department, Patient, Appointment, Consultation, HospitalSettings } = models;
  const [doctorUser, otherUser, admin] = await User.create(['doctor', 'doctor', 'admin'].map((role) => ({ name: role, email: randomUUID() + '@example.test', password: 'unused', role })));
  const department = await Department.create({ name: 'General' });
  const makeDoctor = (account) => Doctor.create({ userId: account._id, name: 'Dr Example', specialization: 'General Medicine', qualification: 'MD', experience: 5, phone: 'PRIVATE PHONE', department: department._id, consultationFee: 100 });
  const [doctor, otherDoctor] = await Promise.all([makeDoctor(doctorUser), makeDoctor(otherUser)]);
  const patient = await Patient.create({ name: 'Patient Example', age: 42, gender: 'Other', phone: 'PRIVATE PHONE' });
  await HospitalSettings.create({ name: 'Example Hospital', address: '1 Example Street', phone: '+91 12345', email: 'hospital@example.test' });
  const makeAppointment = (assignedDoctor, status) => Appointment.create({ doctor: assignedDoctor._id, patient: patient._id,
    department: department._id, bookedBy: admin._id, appointmentDate: new Date('2026-12-16T00:00:00Z'),
    startTime: '09:00', endTime: '10:00', type: 'In-Person', reason: 'PRIVATE REASON', status });
  const [completed, draftAppointment, legacy, noMedicines, other] = await Promise.all([
    makeAppointment(doctor, 'Completed'), makeAppointment(doctor, 'Confirmed'), makeAppointment(doctor, 'Completed'),
    makeAppointment(doctor, 'Completed'), makeAppointment(otherDoctor, 'Completed'),
  ]);
  const prescription = (appointment, assignedDoctor, values = {}) => Consultation.create({ appointment: appointment._id,
    patient: patient._id, doctor: assignedDoctor._id, department: department._id, status: 'Finalized',
    diagnosis: 'Diagnosis Example', clinicalNotes: 'PRIVATE NOTES', finalizedAt: new Date('2026-12-16T10:00:00Z'),
    finalizedBy: assignedDoctor.userId, prescriptions: [{ medicineName: 'Amoxicillin', dosage: '500 mg', frequency: 'Twice daily',
      duration: '7 days', route: 'Oral', instructions: 'Take after food' }], ...values });
  await prescription(completed, doctor, { treatmentRecommendations: 'Rest and hydrate', followUpDate: new Date('2026-12-23T00:00:00Z') });
  await Consultation.create({ appointment: draftAppointment._id, patient: patient._id, doctor: doctor._id,
    department: department._id, status: 'Draft', prescriptions: [{ medicineName: 'DRAFT MEDICINE' }] });
  await prescription(noMedicines, doctor, { prescriptions: [] });
  await prescription(other, otherDoctor);
  const path = (appointment) => '/api/doctor/consultations/' + appointment.id + '/prescription/pdf';
  const get = async (url, account) => {
    const response = await fetch(baseUrl + url, { headers: account ? { Authorization: 'Bearer ' + jwt.sign({ sub: account.id }, process.env.JWT_SECRET) } : {} });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes, headers: response.headers, json: response.headers.get('content-type')?.includes('json') ? JSON.parse(bytes) : null };
  };
  assert.equal((await get(path(completed))).status, 401);
  assert.equal((await get(path(completed), admin)).status, 403);
  assert.equal((await get(path(other), doctorUser)).status, 404);
  assert.equal((await get(path(draftAppointment), doctorUser)).status, 409);
  assert.equal((await get(path(legacy), doctorUser)).status, 404);
  assert.equal((await get(path(noMedicines), doctorUser)).status, 409);
  assert.equal((await get('/api/doctor/consultations/bad/prescription/pdf', doctorUser)).status, 400);
  assert.equal((await get('/api/doctor/consultations/' + new mongoose.Types.ObjectId() + '/prescription/pdf', doctorUser)).status, 404);
  const result = await get(path(completed), doctorUser);
  assert.equal(result.status, 200, result.json?.message);
  assert.equal(result.headers.get('content-type'), 'application/pdf');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  assert.match(result.headers.get('cache-control'), /private, no-store/);
  assert.match(result.headers.get('content-disposition'), /^attachment; filename="mediflow-prescription-[a-f0-9]{24}\.pdf"$/);
  assert.ok(result.bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const contents = pdfPages(result.bytes).join('\n');
  for (const value of ['MediFlow', 'Example Hospital', '1 Example Street', 'Dr Example', 'General Medicine',
    'Patient Example', 'Diagnosis Example', 'Amoxicillin', '500 mg', 'Take after food', 'Rest and hydrate',
    'Electronically generated record; not digitally signed', '16 Dec 2026, 10:00', '23 Dec 2026']) assert.match(contents, new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(contents, /PRIVATE NOTES|PRIVATE PHONE|PRIVATE REASON/);
  const longAppointment = await makeAppointment(doctor, 'Completed');
  const medicines = Array.from({ length: 30 }, (_, index) => ({ medicineName: 'Medicine ' + index,
    dosage: '10 mg', frequency: 'Daily', duration: '14 days', route: 'Oral', instructions: `Instruction ${index}: ` + 'Take after a meal. '.repeat(20) }));
  await prescription(longAppointment, doctor, { diagnosis: 'Long diagnosis '.repeat(80), prescriptions: medicines,
    treatmentRecommendations: 'Continue review. '.repeat(100) });
  const longPdf = await get(path(longAppointment), doctorUser);
  assert.equal(longPdf.status, 200, longPdf.json?.message);
  const pages = pdfPages(longPdf.bytes);
  assert.ok(pages.length > 1);
  assert.match(pages.join('\n'), /Medicine 29/);
  assert.ok(pages.every((page, index) => page.includes('Page ' + (index + 1))));
  assert.ok(pages.every((page) => page.includes('Electronically generated record; not digitally signed')));
  assert.ok(pages.slice(1).some((page) => page.includes('Frequency / Duration')));
  const unsupported = await makeAppointment(doctor, 'Completed');
  await prescription(unsupported, doctor, { prescriptions: [{ medicineName: 'Medicine', dosage: '10 mg', frequency: 'Daily', duration: '7 days', instructions: 'Take 🩺 daily' }] });
  assert.equal((await get(path(unsupported), doctorUser)).status, 422);
});
