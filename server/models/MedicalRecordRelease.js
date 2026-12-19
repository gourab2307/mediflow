const mongoose = require('mongoose');
const { boundedText, prescriptionsField, followUpDateField, completePrescription } = require('./clinicalRecordFields');

const snapshotSchema = new mongoose.Schema({
  diagnosis: { ...boundedText(2000), required: true },
  treatmentRecommendations: boundedText(4000),
  prescriptions: prescriptionsField,
  followUpDate: followUpDateField,
}, { _id: false, strict: 'throw' });

snapshotSchema.pre('validate', function validatePatientSnapshot() {
  if (!this.diagnosis || !this.diagnosis.trim()) {
    this.invalidate('diagnosis', 'A released record requires a diagnosis.');
  }
  if (this.prescriptions?.some((item) => !completePrescription(item))) {
    this.invalidate('prescriptions', 'Each released prescription requires medicine name, dosage, frequency and duration.');
  }
});

const medicalRecordReleaseSchema = new mongoose.Schema({
  consultation: { type: mongoose.Schema.Types.ObjectId, ref: 'Consultation', required: true, immutable: true, cast: false },
  appointment: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true, immutable: true, cast: false },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, immutable: true, cast: false },
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, immutable: true, cast: false },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, immutable: true, cast: false },
  snapshot: { type: snapshotSchema, required: true, immutable: true },
  releasedAt: { type: Date, required: true, default: () => new Date(), immutable: true, cast: false,
    validate: { validator: (date) => date instanceof Date && Number.isFinite(date.getTime()),
      message: 'Release time must be a valid date.' } },
  releasedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true, cast: false },
}, { strict: 'throw', versionKey: false });

// A release is a single immutable patient-facing snapshot. Future corrections
// need a separate amendment workflow, never an ordinary update to this record.
medicalRecordReleaseSchema.index({ consultation: 1 }, { unique: true });
medicalRecordReleaseSchema.index({ appointment: 1 }, { unique: true });
medicalRecordReleaseSchema.index({ patient: 1, releasedAt: -1, _id: -1 });

function appendOnly() { throw new Error('Medical record releases are immutable.'); }
medicalRecordReleaseSchema.pre('save', function () { if (!this.isNew) appendOnly(); });
for (const operation of ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite']) medicalRecordReleaseSchema.pre(operation, appendOnly);

module.exports = mongoose.model('MedicalRecordRelease', medicalRecordReleaseSchema);
