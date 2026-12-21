import { API_BASE_URL } from '../../api/config.js';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const utcDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const list = (value) => object(value) && count(value.total) && count(value.limit) && value.limit <= 10
  && Array.isArray(value.data) && value.data.length <= value.limit && value.data.length <= value.total
  && value.data.every((row) => object(row) && typeof row.id === 'string'
    && object(row.patient) && typeof row.patient.name === 'string'
    && utcDay(row.appointmentDate?.slice?.(0, 10)) && typeof row.startTime === 'string'
    && typeof row.endTime === 'string' && typeof row.status === 'string');

export function validDoctorOverview(value) {
  const statuses = value?.today?.statusCounts;
  const buckets = value?.last7Days?.buckets;
  return value?.success === true && value.timezone === 'UTC' && Number.isFinite(Date.parse(value.generatedAt))
    && object(value.doctor) && typeof value.doctor.name === 'string'
    && typeof value.doctor.specialization === 'string'
    && ['Available', 'Unavailable'].includes(value.doctor.availabilityStatus)
    && object(value.today) && utcDay(value.today.date) && count(value.today.total)
    && object(statuses) && ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown'].every((key) => count(statuses[key]))
    && value.today.total === Object.values(statuses).reduce((sum, item) => sum + item, 0)
    && list(value.today.schedule) && list(value.upcoming) && list(value.pendingRequests)
    && object(value.last30Days) && utcDay(value.last30Days.from) && utcDay(value.last30Days.to)
    && count(value.last30Days.completedConsultations) && count(value.last30Days.distinctCompletedPatients)
    && object(value.last7Days) && Array.isArray(buckets) && buckets.length === 7
    && buckets.every((row) => object(row) && utcDay(row.date) && count(row.scheduled) && count(row.completed) && row.completed <= row.scheduled);
}

export class DoctorOverviewError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export async function doctorOverviewRequest(token, signal) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(API_BASE_URL + '/api/doctor/overview', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorOverviewError(timeout.aborted ? 'Doctor overview timed out. Try again.' : 'Could not reach the doctor overview. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 401: 'Your session expired. Sign in again.', 403: 'Doctor access is unavailable.',
      404: 'Your doctor profile could not be found.', 503: 'Doctor overview is busy. Retry shortly.' };
    throw new DoctorOverviewError(messages[response.status] ?? 'Could not load the doctor overview.', response.status);
  }
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorOverviewError('Doctor overview returned an unreadable response.');
  }
  signal.throwIfAborted();
  if (!validDoctorOverview(body)) throw new DoctorOverviewError('Doctor overview returned incomplete data.');
  return body;
}
