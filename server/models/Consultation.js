const mongoose = require('mongoose');
const { boundedText, prescriptionsField, followUpDateField, completePrescription } = require('./clinicalRecordFields');

const consultationSchema = new mongoose.Schema({
  appointment: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true, immutable: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, immutable: true },
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, immutable: true },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, immutable: true },
  status: { type: String, enum: ['Draft', 'Finalized'], default: 'Draft', required: true, cast: false },
  symptoms: boundedText(4000),
  clinicalObservations: boundedText(4000),
  diagnosis: boundedText(2000),
  clinicalNotes: boundedText(10000),
  treatmentRecommendations: boundedText(4000),
  prescriptions: prescriptionsField,
  followUpDate: followUpDateField,
  finalizedAt: {
    type: Date, default: null, cast: false,
    validate: { validator: (date) => date == null || Number.isFinite(date.getTime()), message: 'Finalization time must be valid.' },
  },
  finalizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  revision: {
    type: Number, default: 0, required: true, min: 0, cast: false,
    validate: { validator: Number.isSafeInteger, message: 'Revision must be a safe integer.' },
  },
}, { timestamps: true, strict: 'throw' });

// Drafts may be incomplete. Finalization requires diagnosis and clinical notes;
// each supplied prescription must identify medicine, dosage, frequency and duration.
// Prescription and follow-up fields remain optional. The next transactional API step
// must verify appointment/patient/doctor/department consistency and enforce that
// finalized records cannot be changed through ordinary draft APIs.
consultationSchema.pre('validate', function validateFinalization() {
  if (this.status === 'Finalized') {
    if (!this.diagnosis || !this.clinicalNotes || !this.finalizedAt || !this.finalizedBy) {
      this.invalidate('status', 'Finalization requires diagnosis, clinical notes, finalizedAt and finalizedBy.');
    }
    if (this.prescriptions?.some((item) => !completePrescription(item))) {
      this.invalidate('prescriptions', 'Each finalized prescription requires medicine name, dosage, frequency and duration.');
    }
  } else if (this.status === 'Draft' && (this.finalizedAt || this.finalizedBy)) {
    this.invalidate('status', 'Drafts cannot have finalization metadata.');
  }
});

consultationSchema.index({ appointment: 1 }, { unique: true });
consultationSchema.index({ doctor: 1, patient: 1, createdAt: -1, _id: -1 });
consultationSchema.index({ patient: 1, finalizedAt: -1, _id: -1 });

module.exports = mongoose.model('Consultation', consultationSchema);
