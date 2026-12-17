const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const Consultation = require('../models/Consultation');

const id = () => new mongoose.Types.ObjectId();
const base = () => ({ appointment: id(), patient: id(), doctor: id(), department: id() });
const invalid = async (values) => Boolean(await new Consultation({ ...base(), ...values }).validate().then(() => null, (error) => error));

test('incomplete consultation drafts validate with optional prescriptions and follow-up', async () => {
  const draft = new Consultation(base());
  await draft.validate();
  assert.equal(draft.status, 'Draft');
  assert.equal(draft.revision, 0);
  assert.deepEqual(draft.prescriptions, []);
  assert.equal(draft.followUpDate, null);
});

test('finalization requirements permit optional prescriptions and follow-up', async () => {
  const finalized = { status: 'Finalized', diagnosis: 'Diagnosis', clinicalNotes: 'Clinical note', finalizedAt: new Date(), finalizedBy: id() };
  await new Consultation({ ...base(), ...finalized }).validate();
  await new Consultation({ ...base(), ...finalized, prescriptions: [{ medicineName: 'Medicine', dosage: '5 mg', frequency: 'Daily', duration: '7 days' }] }).validate();
  for (const field of ['diagnosis', 'clinicalNotes', 'finalizedAt', 'finalizedBy']) {
    assert.equal(await invalid({ ...finalized, [field]: field.endsWith('At') || field.endsWith('By') ? null : '' }), true, field);
  }
  assert.equal(await invalid({ ...finalized, prescriptions: [{ medicineName: 'Medicine' }] }), true);
  assert.equal(await invalid({ finalizedAt: new Date() }), true);
});

test('clinical text, prescriptions, references and revision are bounded', async () => {
  for (const [field, value] of [
    ['symptoms', 'x'.repeat(4001)], ['clinicalObservations', 'x'.repeat(4001)],
    ['diagnosis', 'x'.repeat(2001)], ['clinicalNotes', 'x'.repeat(10001)],
    ['treatmentRecommendations', 'x'.repeat(4001)], ['prescriptions', Array.from({ length: 31 }, () => ({}))],
    ['prescriptions', [{ medicineName: 'x'.repeat(161) }]], ['revision', -1],
    ['revision', 1.5], ['revision', Number.MAX_SAFE_INTEGER + 1], ['revision', '2'],
    ['appointment', null], ['status', 'Unknown'],
  ]) assert.equal(await invalid({ [field]: value }), true, field);
});

test('appointment uniqueness and history indexes are declared', () => {
  const indexes = Consultation.schema.indexes();
  assert.ok(indexes.some(([fields, options]) => fields.appointment === 1 && options.unique));
  assert.ok(indexes.some(([fields]) => fields.doctor === 1 && fields.patient === 1 && fields.createdAt === -1));
  assert.ok(indexes.some(([fields]) => fields.patient === 1 && fields.finalizedAt === -1));
});
