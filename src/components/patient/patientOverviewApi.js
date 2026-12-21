import { API_BASE_URL } from '../../api/config.js';
const base = API_BASE_URL + '/api/patient';
export const overviewResources = Object.freeze({
  overview: '/overview', billing: '/billing/summary',
  records: '/medical-records?page=1&limit=1', prescriptions: '/prescriptions?page=1&limit=1',
});
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0;

export class PatientOverviewError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function mapPatientOverviewResource(key, body) {
  if (body?.success !== true) throw new PatientOverviewError('Patient data is incomplete. Retry.');
  if (key === 'overview') {
    const counts = body.appointmentCounts;
    if (body.timezone !== 'UTC' || typeof body.patient?.name !== 'string' ||
      !Number.isFinite(Date.parse(body.generatedAt)) ||
      !['total', 'upcoming', 'pending', 'confirmed', 'completed', 'cancelled', 'rejected']
        .every((field) => nonnegative(counts?.[field])) ||
      !nonnegative(body.upcoming?.total) || !Array.isArray(body.upcoming?.data) ||
      body.upcoming.data.length > 5 || !Array.isArray(body.recentHistory?.data) ||
      body.recentHistory.data.length > 5) {
      throw new PatientOverviewError('Patient overview is incomplete. Retry.');
    }
    return body;
  }
  if (key === 'billing') {
    if (body.data?.currency !== 'INR' || !nonnegative(body.data.totalOutstandingPaise)) {
      throw new PatientOverviewError('Billing summary is unavailable. Retry.');
    }
    return body.data;
  }
  if ((key === 'records' || key === 'prescriptions') &&
      body.pagination?.page === 1 && body.pagination?.limit === 1 &&
      nonnegative(body.pagination.total) && Array.isArray(body.data) && body.data.length <= 1) {
    return body.pagination.total;
  }
  throw new PatientOverviewError('Patient data is incomplete. Retry.');
}

export async function patientOverviewRequest(key, token, signal) {
  if (!Object.hasOwn(overviewResources, key)) throw new PatientOverviewError('Unknown overview resource.');
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(base + overviewResources[key], {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientOverviewError(timeout.aborted ? 'Request timed out. Retry.' : 'Could not connect. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const message = response.status === 401 ? 'Your session expired. Sign in again.'
      : response.status === 403 ? 'Patient access is unavailable.'
        : 'This information is unavailable. Retry.';
    throw new PatientOverviewError(message, response.status);
  }
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientOverviewError('The response could not be read. Retry.');
  }
  signal.throwIfAborted();
  return mapPatientOverviewResource(key, body);
}

export function formatPatientPaise(value) {
  if (!nonnegative(value)) return null;
  const rupees = BigInt(value) / 100n;
  const paise = String(BigInt(value) % 100n).padStart(2, '0');
  return `₹${new Intl.NumberFormat('en-IN').format(rupees)}.${paise}`;
}

export function formatPatientUtc(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(date) + ' UTC';
}
