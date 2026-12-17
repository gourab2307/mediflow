const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Consultation = require('../models/Consultation');
const { activeDoctor } = require('./appointments');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');

class ConsultationError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fields = ['symptoms', 'clinicalObservations', 'diagnosis', 'clinicalNotes', 'treatmentRecommendations', 'prescriptions', 'followUpDate'];
const prescriptionFields = ['medicineName', 'dosage', 'frequency', 'duration', 'route', 'instructions'];
const limits = { symptoms: 4000, clinicalObservations: 4000, diagnosis: 2000, clinicalNotes: 10000, treatmentRecommendations: 4000,
  medicineName: 160, dosage: 120, frequency: 120, duration: 120, route: 80, instructions: 500 };
const hasOnly = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).every((key) => keys.includes(key));

function expectedRevision(body, draft) {
  if (!hasOnly(body, draft ? ['expectedRevision', ...fields] : ['expectedRevision']) ||
    !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 ||
    body.expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new ConsultationError(400, 'Provide a valid expectedRevision and supported fields only.');
  }
  if (draft && Object.keys(body).length === 1) throw new ConsultationError(400, 'Provide at least one clinical field.');
  return body.expectedRevision;
}

function clinicalChanges(body) {
  const changes = {};
  for (const field of fields) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    if (field === 'prescriptions') {
      if (!Array.isArray(value) || value.length > 30 || value.some((item) => !hasOnly(item, prescriptionFields) ||
        Object.entries(item).some(([key, text]) => typeof text !== 'string' || text.length > limits[key]))) {
        throw new ConsultationError(400, 'Invalid prescriptions.');
      }
      changes[field] = value.map((item) => Object.fromEntries(Object.entries(item).map(([key, text]) => [key, text.trim()])));
    } else if (field === 'followUpDate') {
      if (value === null) changes[field] = null;
      else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const date = new Date(value + 'T00:00:00.000Z');
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ConsultationError(400, 'Invalid UTC follow-up date.');
        changes[field] = date;
      } else throw new ConsultationError(400, 'Follow-up date must be a UTC YYYY-MM-DD date or null.');
    } else {
      if (typeof value !== 'string' || value.length > limits[field]) throw new ConsultationError(400, `Invalid ${field}.`);
      changes[field] = value.trim();
    }
  }
  return changes;
}

async function assignedAppointment(userId, appointmentId, session) {
  const doctorId = await activeDoctor(userId, session);
  const appointment = await Appointment.findOne({ _id: appointmentId, doctor: doctorId })
    .select('_id patient doctor department status consultationNotes').session(session).maxTimeMS(5000).lean();
  if (!appointment) throw new ConsultationError(404, 'Appointment not found.');
  return appointment;
}

const projection = '_id appointment patient doctor department status symptoms clinicalObservations diagnosis clinicalNotes treatmentRecommendations prescriptions followUpDate revision finalizedAt finalizedBy createdAt updatedAt';
async function consultationRead(userId, appointmentId, session) {
  const appointment = await assignedAppointment(userId, appointmentId, session);
  const consultation = await Consultation.findOne({ appointment: appointment._id, doctor: appointment.doctor,
    patient: appointment.patient, department: appointment.department })
    .select(projection).session(session).maxTimeMS(5000).lean();
  return { appointmentStatus: appointment.status, consultation: consultation ?? null,
    legacyConsultationNotes: !consultation && appointment.status === 'Completed' ? appointment.consultationNotes ?? '' : undefined };
}

async function saveDraft(user, appointmentId, body, session) {
  const revision = expectedRevision(body, true);
  const changes = clinicalChanges(body);
  const appointment = await assignedAppointment(user._id, appointmentId, session);
  if (appointment.status !== 'Confirmed') throw new ConsultationError(409, 'Only confirmed appointments accept consultation drafts.');
  await lockActiveDoctor(user._id, appointment.doctor, session);
  const existing = await Consultation.findOne({ appointment: appointmentId, doctor: appointment.doctor,
    patient: appointment.patient, department: appointment.department }).select('status revision').session(session).lean();
  if (existing?.status === 'Finalized') throw new ConsultationError(409, 'Finalized consultations cannot be edited.');
  if (existing && existing.revision !== revision) throw new ConsultationError(409, 'Consultation revision is stale.');
  if (!existing && revision !== 0) throw new ConsultationError(409, 'Consultation revision is stale.');
  let result;
  if (existing) {
    result = await Consultation.findOneAndUpdate({ _id: existing._id, status: 'Draft', revision },
      { $set: changes, $inc: { revision: 1 } }, { returnDocument: 'after', runValidators: true, session, projection });
  } else {
    [result] = await Consultation.create([{ appointment: appointment._id, patient: appointment.patient,
      doctor: appointment.doctor, department: appointment.department, ...changes, revision: 1 }], { session });
  }
  if (!result) throw new ConsultationError(409, 'Consultation revision is stale.');
  return result;
}

async function finalize(user, appointmentId, body, session) {
  const revision = expectedRevision(body, false);
  const appointment = await assignedAppointment(user._id, appointmentId, session);
  const current = await Consultation.findOne({ appointment: appointmentId, doctor: appointment.doctor,
    patient: appointment.patient, department: appointment.department })
    .select(projection).session(session).lean();
  if (current?.status === 'Finalized') {
    if (current.revision === revision + 1 && appointment.status === 'Completed') return { consultation: current, replayed: true };
    throw new ConsultationError(409, 'Consultation is already finalized.');
  }
  if (appointment.status !== 'Confirmed') throw new ConsultationError(409, 'Only confirmed appointments can be finalized.');
  if (!current) throw new ConsultationError(409, 'Create a consultation draft before finalization.');
  if (current.revision !== revision) throw new ConsultationError(409, 'Consultation revision is stale.');
  if (!current.diagnosis?.trim() || !current.clinicalNotes?.trim()) {
    throw new ConsultationError(400, 'Diagnosis and clinical notes are required for finalization.');
  }
  const finalizedAt = new Date();
  const validated = Consultation.hydrate({ ...current, status: 'Finalized', finalizedAt, finalizedBy: user._id, revision: revision + 1 });
  try { await validated.validate(); } catch { throw new ConsultationError(400, 'Consultation does not meet finalization requirements.'); }
  await lockActiveDoctor(user._id, appointment.doctor, session);
  const consultation = await Consultation.findOneAndUpdate({ _id: current._id, status: 'Draft', revision },
    { $set: { status: 'Finalized', finalizedAt, finalizedBy: user._id }, $inc: { revision: 1 } },
    { returnDocument: 'after', runValidators: true, session, projection });
  if (!consultation) throw new ConsultationError(409, 'Consultation revision is stale.');
  const updated = await Appointment.updateOne({ _id: appointmentId, doctor: appointment.doctor, status: 'Confirmed' },
    { $set: { status: 'Completed', consultationNotes: current.clinicalNotes } }, { session, runValidators: true });
  if (updated.matchedCount !== 1) throw new ConsultationError(409, 'Appointment status changed.');
  await recordMutation(user, 'Clinical', 'ConsultationFinalize', 'Consultation', consultation._id, session);
  return { consultation, replayed: false };
}

module.exports = { ConsultationError, expectedRevision, clinicalChanges, consultationRead, saveDraft, finalize };
