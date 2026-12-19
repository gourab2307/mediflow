const Appointment = require('../models/Appointment');
const Consultation = require('../models/Consultation');
const MedicalRecordRelease = require('../models/MedicalRecordRelease');
const { activeDoctor } = require('./appointments');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');

class MedicalRecordReleaseError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function patientSnapshot(consultation) {
  return {
    diagnosis: consultation.diagnosis,
    treatmentRecommendations: consultation.treatmentRecommendations ?? '',
    prescriptions: (consultation.prescriptions ?? []).map((item) => ({
      medicineName: item.medicineName, dosage: item.dosage,
      frequency: item.frequency, duration: item.duration,
      route: item.route ?? '', instructions: item.instructions ?? '',
    })),
    followUpDate: consultation.followUpDate ?? null,
  };
}

function safeRelease(appointment, consultation, release) {
  return {
    appointmentId: appointment._id,
    consultationId: consultation._id,
    released: Boolean(release),
    releaseId: release?._id ?? null,
    releasedAt: release?.releasedAt ?? null,
    preview: release ? patientSnapshot(release.snapshot) : patientSnapshot(consultation),
  };
}

async function eligibleRecord(userId, appointmentId, session) {
  const doctorId = await activeDoctor(userId, session);
  const appointment = await Appointment.findOne({ _id: appointmentId, doctor: doctorId })
    .select('_id patient doctor department status').session(session).maxTimeMS(5000).lean();
  if (!appointment) throw new MedicalRecordReleaseError(404, 'Appointment not found.');
  if (appointment.status !== 'Completed') {
    throw new MedicalRecordReleaseError(409, 'Only completed appointments can have a medical record released.');
  }
  const consultation = await Consultation.findOne({ appointment: appointment._id })
    .select('_id appointment patient doctor department status diagnosis treatmentRecommendations prescriptions followUpDate')
    .session(session).maxTimeMS(5000).lean();
  if (!consultation || consultation.status !== 'Finalized' ||
    String(consultation.patient) !== String(appointment.patient) ||
    String(consultation.doctor) !== String(appointment.doctor) ||
    String(consultation.department) !== String(appointment.department)) {
    throw new MedicalRecordReleaseError(409, 'A matching finalized consultation is required.');
  }
  const snapshot = patientSnapshot(consultation);
  const candidate = new MedicalRecordRelease({ consultation: consultation._id, appointment: appointment._id,
    patient: appointment.patient, doctor: appointment.doctor, department: appointment.department,
    snapshot, releasedBy: userId });
  try { await candidate.validate(); } catch { throw new MedicalRecordReleaseError(409, 'Consultation is not eligible for release.'); }
  return { appointment, consultation, snapshot };
}

async function findExisting(appointment, consultation, session) {
  const release = await MedicalRecordRelease.findOne({ appointment: appointment._id })
    .select('_id consultation appointment patient doctor department snapshot releasedAt')
    .session(session).maxTimeMS(5000).lean();
  if (release && (String(release.consultation) !== String(consultation._id) ||
    String(release.patient) !== String(appointment.patient) ||
    String(release.doctor) !== String(appointment.doctor) ||
    String(release.department) !== String(appointment.department))) {
    throw new MedicalRecordReleaseError(409, 'Medical record release references are inconsistent.');
  }
  return release;
}

async function readMedicalRecordRelease(userId, appointmentId, session) {
  const { appointment, consultation } = await eligibleRecord(userId, appointmentId, session);
  const release = await findExisting(appointment, consultation, session);
  return safeRelease(appointment, consultation, release);
}

async function releaseMedicalRecord(user, appointmentId, session) {
  const { appointment, consultation, snapshot } = await eligibleRecord(user._id, appointmentId, session);
  const existing = await findExisting(appointment, consultation, session);
  if (existing) return { data: safeRelease(appointment, consultation, existing), created: false };

  // Schedule and profile writes share this doctor document. The write conflict
  // forces a concurrent release transaction to retry and observe the first one.
  await lockActiveDoctor(user._id, appointment.doctor, session);
  const [created] = await MedicalRecordRelease.create([{
    consultation: consultation._id, appointment: appointment._id, patient: appointment.patient,
    doctor: appointment.doctor, department: appointment.department,
    snapshot, releasedAt: new Date(), releasedBy: user._id,
  }], { session });
  await recordMutation(user, 'Clinical', 'MedicalRecordRelease', 'MedicalRecordRelease', created._id, session);
  return { data: safeRelease(appointment, consultation, created), created: true };
}

module.exports = { MedicalRecordReleaseError, readMedicalRecordRelease, releaseMedicalRecord };
