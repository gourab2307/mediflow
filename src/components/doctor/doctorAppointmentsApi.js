import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const time = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const statuses = ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected'];

export class DoctorAppointmentsError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function appointmentDateError(from, to) {
  const valid = (value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!valid(from) || !valid(to)) return 'Enter real UTC dates in YYYY-MM-DD format.';
  if (from && to && from > to) return 'From must be on or before To.';
  return '';
}

function validRow(row, allowMissingPatient = false) {
  return object(row) && id(row.id) && iso(row.appointmentDate) && time(row.startTime) && time(row.endTime)
    && typeof row.type === 'string' && typeof row.status === 'string'
    && ((allowMissingPatient && row.patient === null) || object(row.patient) && typeof row.patient.name === 'string')
    && ((allowMissingPatient && row.department === null) || object(row.department) && typeof row.department.name === 'string');
}

export function validAppointmentList(body) {
  const p = body?.pagination;
  return body?.success === true && object(body.filters) && body.filters.timezone === 'UTC'
    && Array.isArray(body.data) && object(p) && count(p.page) && p.page >= 1
    && count(p.limit) && p.limit >= 1 && p.limit <= 100 && count(p.total) && count(p.totalPages)
    && p.totalPages === Math.ceil(p.total / p.limit) && body.data.length <= p.limit
    && body.data.every(validRow);
}

export function validAppointmentDetail(body) {
  const row = body?.data;
  return body?.success === true && validRow(row, true) && typeof row.reason === 'string'
    && typeof row.consultationNotes === 'string' && (row.consultationSource === null || ['legacy', 'structured'].includes(row.consultationSource))
    && (row.patient === null || (count(row.patient.age) && typeof row.patient.gender === 'string'))
    && (row.structuredConsultation === null || object(row.structuredConsultation));
}

async function request(path, token, signal, init = {}) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { ...init, headers: { Authorization: `Bearer ${token}`,
      Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorAppointmentsError(timeout.aborted ? 'Appointment request timed out. Try again.' : 'Could not reach appointments. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the appointment filters or request.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 404: 'Appointment is no longer available.',
      409: 'Appointment changed. Refresh and try again.', 503: 'Appointments are busy. Retry shortly.' };
    throw new DoctorAppointmentsError(messages[response.status] ?? 'Appointment request failed. Try again.', response.status);
  }
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorAppointmentsError('Appointments returned an unreadable response.');
  }
  signal.throwIfAborted();
  return body;
}

export async function doctorAppointmentList(token, filters, signal) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== '' && value != null));
  const body = await request('/doctor/appointments?' + query, token, signal);
  if (!validAppointmentList(body)) throw new DoctorAppointmentsError('Appointments returned incomplete data.');
  return body;
}

export async function doctorAppointmentDetail(token, appointmentId, signal) {
  if (!id(appointmentId)) throw new DoctorAppointmentsError('Invalid appointment.', 400);
  const body = await request('/doctor/appointments/' + appointmentId, token, signal);
  if (!validAppointmentDetail(body)) throw new DoctorAppointmentsError('Appointment details returned incomplete data.');
  return body.data;
}

export async function doctorAppointmentDecision(token, appointmentId, status, signal) {
  if (!id(appointmentId) || !['Confirmed', 'Rejected'].includes(status)) throw new DoctorAppointmentsError('Unsupported appointment action.', 400);
  const body = await request('/appointments/' + appointmentId + '/status', token, signal,
    { method: 'PATCH', body: JSON.stringify({ status }) });
  if (body?.success !== true || body.appointment?.status !== status) throw new DoctorAppointmentsError('Appointment update returned incomplete data.');
  return body;
}

export { statuses };
