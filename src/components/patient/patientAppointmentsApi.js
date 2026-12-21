import { API_BASE_URL } from '../../api/config.js';
import { utcDay } from './patientSlotsApi.js';

export const appointmentScopes = Object.freeze(['all', 'upcoming', 'today', 'past']);
export const appointmentStatuses = Object.freeze(['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown']);
export const initialAppointmentFilters = Object.freeze({ scope: 'all', status: '', search: '', from: '', to: '', page: 1 });
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0;
export class PatientAppointmentsError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export function appointmentFilterError(filters) {
  if (filters.from && !utcDay(filters.from) || filters.to && !utcDay(filters.to)) return 'Use real UTC dates.';
  if (filters.from && filters.to && filters.from > filters.to) return 'From date must be on or before To date.';
  return '';
}
export function appointmentQuery(filters) {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: '10', scope: filters.scope ?? 'all' });
  if (filters.status) params.set('status', filters.status);
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params.toString();
}
export function appointmentStatusTone(status) {
  if (status === 'Pending') return 'bg-mf-warn-soft text-mf-warn';
  if (status === 'Confirmed') return 'bg-mf-info-soft text-mf-info';
  if (status === 'Completed') return 'bg-mf-success-soft text-mf-success';
  if (status === 'Cancelled' || status === 'Rejected') return 'bg-mf-danger-soft text-mf-danger';
  return 'bg-mf-soft text-mf-muted';
}
export function validAppointmentList(body, filters) {
  const page = body?.pagination;
  return body?.success === true && body.filters?.timezone === 'UTC'
    && body.filters.scope === filters.scope && body.filters.status === (filters.status || null)
    && body.filters.search === (filters.search?.trim() || '')
    && body.filters.from === (filters.from || null) && body.filters.to === (filters.to || null)
    && page?.page === filters.page && page.limit === 10 && nonnegative(page.total)
    && nonnegative(page.totalPages) && page.totalPages === Math.ceil(page.total / 10)
    && Array.isArray(body.data) && body.data.length <= 10
    && body.data.every((row) => typeof row._id === 'string' && typeof row.appointmentDate === 'string'
      && typeof row.startTime === 'string' && typeof row.endTime === 'string'
      && typeof row.status === 'string' && typeof row.type === 'string');
}
export async function patientAppointmentsRequest(filters, token, signal) {
  const validation = appointmentFilterError(filters);
  if (validation) throw new PatientAppointmentsError(validation, 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(API_BASE_URL + '/api/patient/appointments?' + appointmentQuery(filters), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientAppointmentsError(timeout.aborted ? 'Appointment request timed out. Retry.'
      : 'Could not connect. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientAppointmentsError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.' : 'Could not load appointments. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientAppointmentsError('Appointment response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (!validAppointmentList(body, filters)) throw new PatientAppointmentsError('Appointment list is incomplete. Retry.');
  return body;
}
