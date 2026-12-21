import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/doctor/patients';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const time = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export class DoctorPatientsError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function validPatient(row) {
  return object(row) && id(row.id) && typeof row.name === 'string' && count(row.age)
    && typeof row.gender === 'string' && typeof row.isArchived === 'boolean'
    && count(row.totalAppointments) && count(row.completedConsultations)
    && count(row.upcomingActiveAppointments)
    && (row.latestCompletedAppointmentDate === null || iso(row.latestCompletedAppointmentDate));
}

function validPagination(value, length) {
  return object(value) && count(value.page) && value.page >= 1 && count(value.limit)
    && value.limit >= 1 && value.limit <= 100 && count(value.total) && count(value.totalPages)
    && value.totalPages === Math.ceil(value.total / value.limit) && length <= value.limit && length <= value.total;
}

export function validPatientList(body) {
  return body?.success === true && body.filters?.timezone === 'UTC' && Array.isArray(body.data)
    && validPagination(body.pagination, body.data.length) && body.data.every(validPatient);
}

export function validPatientDetail(body) {
  return body?.success === true && validPatient(body.data);
}

function validVisit(row) {
  return object(row) && id(row.id) && iso(row.appointmentDate) && time(row.startTime) && time(row.endTime)
    && typeof row.type === 'string' && typeof row.status === 'string'
    && (row.reason === undefined || typeof row.reason === 'string')
    && object(row.department) && typeof row.department.name === 'string'
    && (row.consultationSource === null || ['legacy', 'structured'].includes(row.consultationSource))
    && (row.structuredConsultation === null || object(row.structuredConsultation))
    && (row.consultationNotes === undefined || typeof row.consultationNotes === 'string')
    && (row.status === 'Completed'
      ? row.consultationSource === 'structured' ? object(row.structuredConsultation) : row.consultationSource === 'legacy' && row.structuredConsultation === null
      : row.consultationSource === null && row.structuredConsultation === null && row.consultationNotes === undefined);
}

export function validPatientHistory(body) {
  return body?.success === true && validPatient(body.patient) && body.filters?.timezone === 'UTC'
    && Array.isArray(body.data) && validPagination(body.pagination, body.data.length)
    && body.data.every(validVisit);
}

async function read(path, token, signal) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorPatientsError(timeout.aborted ? 'Patient request timed out. Try again.' : 'Could not reach patient history. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the patient filters.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 404: 'Patient history is unavailable to your account.',
      503: 'Patient history is busy. Retry shortly.' };
    throw new DoctorPatientsError(messages[response.status] ?? 'Could not load patient history. Try again.', response.status);
  }
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorPatientsError('Patient history returned an unreadable response.');
  }
  signal.throwIfAborted();
  return body;
}

export async function doctorPatientList(token, filters, signal) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== '' && value != null));
  const body = await read('?' + query, token, signal);
  if (!validPatientList(body)) throw new DoctorPatientsError('Patient directory returned incomplete data.');
  return body;
}

export async function doctorPatientDetail(token, patientId, signal) {
  if (!id(patientId)) throw new DoctorPatientsError('Invalid patient.', 400);
  const body = await read('/' + patientId, token, signal);
  if (!validPatientDetail(body)) throw new DoctorPatientsError('Patient details returned incomplete data.');
  return body.data;
}

export async function doctorPatientHistory(token, patientId, filters, signal) {
  if (!id(patientId)) throw new DoctorPatientsError('Invalid patient.', 400);
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== '' && value != null));
  const body = await read('/' + patientId + '/history?' + query, token, signal);
  if (!validPatientHistory(body)) throw new DoctorPatientsError('Patient history returned incomplete data.');
  return body;
}
