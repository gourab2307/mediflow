import { API_BASE_URL } from '../../api/config.js';
import { createSubmissionGate } from './patientBookingApi.js';

const base = API_BASE_URL + '/api/patient/appointments/';
const idPattern = /^[a-f\d]{24}$/i;
export class PatientAppointmentDetailError extends Error {
  constructor(message, status = 0, uncertain = false) { super(message); this.status = status; this.uncertain = uncertain; }
}
export const canCancelAppointment = (status) => status === 'Pending' || status === 'Confirmed';
export const cancellationGate = createSubmissionGate;
export function cancellationPayload(reason) {
  if (typeof reason !== 'string' || reason.length > 500) {
    throw new PatientAppointmentDetailError('Cancellation reason must be at most 500 characters.', 400);
  }
  return reason.trim() ? { cancellationReason: reason.trim() } : {};
}
export function safePatientAppointment(row) {
  if (!idPattern.test(row?._id ?? '') || typeof row.appointmentDate !== 'string' ||
      typeof row.startTime !== 'string' || typeof row.endTime !== 'string' ||
      typeof row.status !== 'string' || typeof row.type !== 'string' || typeof row.reason !== 'string') {
    throw new PatientAppointmentDetailError('Appointment details are incomplete. Retry.');
  }
  const party = (value, fields) => value && typeof value === 'object'
    ? Object.fromEntries(fields.filter((key) => typeof value[key] === 'string').map((key) => [key, value[key]])) : null;
  return { _id: row._id, doctor: party(row.doctor, ['_id', 'name', 'specialization']),
    department: party(row.department, ['_id', 'name']), appointmentDate: row.appointmentDate,
    startTime: row.startTime, endTime: row.endTime, type: row.type, status: row.status, reason: row.reason };
}
export function appointmentDuration(startTime, endTime) {
  const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const duration = minutes(endTime) - minutes(startTime);
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export async function patientAppointmentDetailRequest(id, token, signal) {
  if (!idPattern.test(id)) throw new PatientAppointmentDetailError('Invalid appointment ID.', 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(base + id, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientAppointmentDetailError(timeout.aborted ? 'Appointment request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientAppointmentDetailError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 404 ? 'Appointment not found.' : 'Could not load appointment details. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientAppointmentDetailError('Appointment response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (body?.success !== true) throw new PatientAppointmentDetailError('Appointment response is incomplete. Retry.');
  return safePatientAppointment(body.data);
}

export async function cancelPatientAppointment(id, reason, token) {
  if (!idPattern.test(id)) throw new PatientAppointmentDetailError('Invalid appointment ID.', 400);
  const payload = cancellationPayload(reason);
  let response;
  try {
    response = await fetch(base + id + '/cancel', { method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      cache: 'no-store', body: JSON.stringify(payload) });
  } catch {
    throw new PatientAppointmentDetailError('Cancellation outcome is unknown. Verify the current appointment status before trying again.', 0, true);
  }
  if (!response.ok) {
    if (response.status === 409) throw new PatientAppointmentDetailError('Appointment status changed. Refresh current details.', 409);
    if (response.status === 401) throw new PatientAppointmentDetailError('Your session expired. Sign in again.', 401);
    if (response.status === 403) throw new PatientAppointmentDetailError('Patient access is unavailable.', 403);
    if (response.status === 404) throw new PatientAppointmentDetailError('Appointment not found.', 404);
    if (response.status === 400) throw new PatientAppointmentDetailError('Cancellation reason was rejected.', 400);
    throw new PatientAppointmentDetailError('Cancellation outcome is unknown. Verify the current appointment status before trying again.', response.status, true);
  }
  let body;
  try { body = await response.json(); } catch {
    throw new PatientAppointmentDetailError('Cancellation outcome is unknown. Verify the current appointment status before trying again.', 0, true);
  }
  if (response.status !== 200 || body?.success !== true) {
    throw new PatientAppointmentDetailError('Cancellation outcome is unknown. Verify the current appointment status before trying again.', 0, true);
  }
  const appointment = safePatientAppointment(body.appointment);
  if (appointment._id !== id || appointment.status !== 'Cancelled') {
    throw new PatientAppointmentDetailError('Cancellation outcome is unknown. Verify the current appointment status before trying again.', 0, true);
  }
  return appointment;
}
