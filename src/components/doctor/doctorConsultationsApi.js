import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/doctor/consultations/';
const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const textFields = { symptoms: 4000, clinicalObservations: 4000, diagnosis: 2000,
  clinicalNotes: 10000, treatmentRecommendations: 4000 };
export const prescriptionFields = { medicineName: 160, dosage: 120, frequency: 120,
  duration: 120, route: 80, instructions: 500 };
export const requiredPrescriptionFields = ['medicineName', 'dosage', 'frequency', 'duration'];
const date = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;

export class DoctorConsultationError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function formFromConsultation(consultation) {
  return Object.fromEntries(Object.keys(textFields).map((field) => [field, consultation?.[field] ?? '']).concat([
    ['followUpDate', consultation?.followUpDate?.slice(0, 10) ?? ''],
    ['prescriptions', (consultation?.prescriptions ?? []).map((item) =>
      Object.fromEntries(Object.keys(prescriptionFields).map((field) => [field, item[field] ?? ''])))],
  ]));
}

export function validateDraftForm(form) {
  for (const [field, limit] of Object.entries(textFields)) {
    if (typeof form[field] !== 'string' || form[field].length > limit) return `${field} must be at most ${limit.toLocaleString('en-IN')} characters.`;
  }
  if (form.followUpDate && !date(form.followUpDate)) return 'Follow-up date must be a real UTC calendar date.';
  if (!Array.isArray(form.prescriptions) || form.prescriptions.length > 30) return 'A draft supports at most 30 prescriptions.';
  for (const [index, item] of form.prescriptions.entries()) {
    if (!object(item) || Object.keys(item).some((key) => !Object.hasOwn(prescriptionFields, key))) return `Prescription ${index + 1} has unsupported fields.`;
    for (const [field, limit] of Object.entries(prescriptionFields)) {
      if (typeof item[field] !== 'string' || item[field].length > limit) return `Prescription ${index + 1} ${field} must be at most ${limit} characters.`;
    }
  }
  return '';
}

export function finalizationError(form, consultation, dirty) {
  if (!consultation || consultation.status !== 'Draft') return 'Save a consultation draft before finalization.';
  if (dirty) return 'Save all changes before finalization.';
  const draftError = validateDraftForm(form);
  if (draftError) return draftError;
  if (!form.diagnosis.trim() || !form.clinicalNotes.trim()) return 'Diagnosis and clinical notes are required for finalization.';
  for (const [index, item] of form.prescriptions.entries()) {
    if (requiredPrescriptionFields.some((field) => !item[field].trim())) {
      return `Prescription ${index + 1} needs medicine name, dosage, frequency and duration.`;
    }
  }
  return '';
}

export function finalizationState(read, expectedRevision) {
  const record = read?.consultation;
  if (read?.appointmentStatus === 'Completed' && record?.status === 'Finalized'
    && record.revision === expectedRevision + 1) return 'finalized';
  if (read?.appointmentStatus === 'Confirmed' && record?.status === 'Draft'
    && record.revision === expectedRevision) return 'retryable';
  return 'changed';
}

export function beginSubmission(lock) {
  if (lock.current) return false;
  lock.current = true;
  return true;
}

export function draftPayload(form, revision) {
  const problem = validateDraftForm(form);
  if (problem) throw new DoctorConsultationError(problem, 400);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw new DoctorConsultationError('Consultation revision is invalid.', 400);
  }
  return { expectedRevision: revision,
    ...Object.fromEntries(Object.keys(textFields).map((field) => [field, form[field]])),
    followUpDate: form.followUpDate || null,
    prescriptions: form.prescriptions.map((item) => Object.fromEntries(Object.keys(prescriptionFields)
      .map((field) => [field, item[field]]))) };
}

export function validConsultationRead(body) {
  const data = body?.data;
  const record = data?.consultation;
  return body?.success === true && object(data) && typeof data.appointmentStatus === 'string'
    && (record === null || object(record) && id(record.appointment) && Number.isSafeInteger(record.revision)
      && record.revision >= 0 && ['Draft', 'Finalized'].includes(record.status)
      && Object.keys(textFields).every((field) => typeof record[field] === 'string')
      && Array.isArray(record.prescriptions));
}

async function request(path, token, signal, init = {}) {
  if (!id(path.split('/')[0])) throw new DoctorConsultationError('Invalid appointment.', 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { ...init, headers: { Authorization: `Bearer ${token}`,
      Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorConsultationError(timeout.aborted ? 'Consultation request timed out. Try again.' : 'Could not reach consultations. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the consultation fields.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 404: 'This appointment is not assigned to you or is unavailable.',
      409: 'Consultation or appointment changed. Your edits were not saved. Review the latest record before trying again.',
      503: 'Consultations are busy. Retry shortly.' };
    throw new DoctorConsultationError(messages[response.status] ?? 'Consultation request failed. Try again.', response.status);
  }
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorConsultationError('Consultations returned an unreadable response.');
  }
  signal.throwIfAborted();
  return body;
}

export async function doctorConsultationRead(token, appointmentId, signal) {
  const body = await request(appointmentId, token, signal);
  if (!validConsultationRead(body)) throw new DoctorConsultationError('Consultation returned incomplete data.');
  return body.data;
}

export async function doctorConsultationSaveDraft(token, appointmentId, form, revision, signal) {
  const payload = draftPayload(form, revision);
  const body = await request(appointmentId + '/draft', token, signal, { method: 'PUT', body: JSON.stringify(payload) });
  if (body?.success !== true || !object(body.data) || body.data.status !== 'Draft'
    || !Number.isSafeInteger(body.data.revision) || body.data.revision !== revision + 1) {
    throw new DoctorConsultationError('Draft save returned incomplete data.');
  }
  return body.data;
}

export async function doctorConsultationFinalize(token, appointmentId, revision, signal) {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw new DoctorConsultationError('Consultation revision is invalid.', 400);
  }
  const body = await request(appointmentId + '/finalize', token, signal,
    { method: 'POST', body: JSON.stringify({ expectedRevision: revision }) });
  if (body?.success !== true || !object(body.data) || body.data.status !== 'Finalized'
    || body.data.revision !== revision + 1 || typeof body.replayed !== 'boolean') {
    throw new DoctorConsultationError('Finalization returned incomplete data.');
  }
  return { consultation: body.data, replayed: body.replayed };
}
