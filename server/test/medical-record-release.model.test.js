const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const MedicalRecordRelease = require('../models/MedicalRecordRelease');
const Consultation = require('../models/Consultation');

const id = () => new mongoose.Types.ObjectId();
const snapshot = () => ({ diagnosis: 'Synthetic diagnosis', treatmentRecommendations: 'Rest',
  prescriptions: [{ medicineName: 'Synthetic medicine', dosage: '5 mg', frequency: 'Daily', duration: '7 days',
    route: 'Oral', instructions: 'After food' }], followUpDate: new Date('2026-12-24T00:00:00.000Z') });
const record = () => ({ consultation: id(), appointment: id(), patient: id(), doctor: id(),
  department: id(), releasedBy: id(), releasedAt: new Date('2026-12-18T12:00:00.000Z'), snapshot: snapshot() });
const invalid = async (value) => Boolean(await new MedicalRecordRelease(value).validate().then(() => null, (error) => error));

test('release stores only the bounded patient-facing clinical snapshot', async () => {
  const release = new MedicalRecordRelease(record());
  await release.validate();
  assert.deepEqual(Object.keys(release.snapshot.toObject()).sort(),
    ['diagnosis', 'followUpDate', 'prescriptions', 'treatmentRecommendations']);
  assert.deepEqual(Object.keys(release.snapshot.prescriptions[0].toObject()).sort(),
    ['dosage', 'duration', 'frequency', 'instructions', 'medicineName', 'route']);
  await new MedicalRecordRelease({ ...record(), snapshot: { diagnosis: 'Valid', prescriptions: [] } }).validate();
  const defaultTime = record(); delete defaultTime.releasedAt;
  await new MedicalRecordRelease(defaultTime).validate();
  assert.equal(Consultation.schema.path('diagnosis').options.maxlength,
    MedicalRecordRelease.schema.path('snapshot').schema.path('diagnosis').options.maxlength);
  assert.equal(Consultation.schema.path('prescriptions').options.validate.message,
    MedicalRecordRelease.schema.path('snapshot').schema.path('prescriptions').options.validate.message);
});

test('release requires references, valid release time and a complete bounded snapshot', async () => {
  for (const key of ['consultation', 'appointment', 'patient', 'doctor', 'department', 'releasedBy', 'snapshot']) {
    assert.equal(await invalid({ ...record(), [key]: null }), true, key);
  }
  for (const [key, value] of [
    ['diagnosis', ''], ['diagnosis', 'x'.repeat(2001)],
    ['treatmentRecommendations', 'x'.repeat(4001)],
    ['prescriptions', Array.from({ length: 31 }, () => ({}))],
    ['prescriptions', [{ medicineName: 'Synthetic medicine' }]],
    ['prescriptions', [{ medicineName: 'x'.repeat(161), dosage: '5 mg', frequency: 'Daily', duration: '7 days' }]],
    ['followUpDate', 'not-a-date'],
  ]) assert.equal(await invalid({ ...record(), snapshot: { ...snapshot(), [key]: value } }), true, key);
  assert.equal(await invalid({ ...record(), releasedAt: new Date('invalid') }), true);
  assert.equal(await invalid({ ...record(), releasedAt: '2026-12-18' }), true);
});

test('release rejects private and unknown snapshot fields', async () => {
  for (const field of ['clinicalNotes', 'clinicalObservations', 'symptoms', 'finalizedBy', 'patient']) {
    assert.equal(await invalid({ ...record(), snapshot: { ...snapshot(), [field]: 'private' } }), true, field);
  }
  assert.throws(() => new MedicalRecordRelease({ ...record(), extra: 'private' }), /strict mode|not in schema/i);
  assert.equal(await invalid({ ...record(), snapshot: { ...snapshot(), prescriptions: [
    { medicineName: 'Medicine', dosage: '5 mg', frequency: 'Daily', duration: '7 days', privateNote: 'secret' },
  ] } }), true);
});

test('release indexes and Mongoose mutations enforce one immutable snapshot', async () => {
  const indexes = MedicalRecordRelease.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.consultation === 1 && options.unique));
  assert.ok(indexes.some(([keys, options]) => keys.appointment === 1 && options.unique));
  assert.ok(indexes.some(([keys]) => keys.patient === 1 && keys.releasedAt === -1 && keys._id === -1));
  assert.equal(MedicalRecordRelease.schema.path('snapshot').options.immutable, true);
  const release = new MedicalRecordRelease(record());
  release.isNew = false;
  await assert.rejects(release.save(), /immutable/i);
  await assert.rejects(MedicalRecordRelease.updateOne({ _id: release._id }, { $set: { snapshot: snapshot() } }), /immutable/i);
  await assert.rejects(MedicalRecordRelease.deleteOne({ _id: release._id }), /immutable/i);
});
