import { API_BASE_URL } from '../../api/config.js';
const base = API_BASE_URL + '/api/patient';
export class PatientDoctorsError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function doctorQuery(filters) {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: '10' });
  const search = filters.search?.trim();
  if (search) params.set('search', search);
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.availabilityStatus) params.set('availabilityStatus', filters.availabilityStatus);
  return params.toString();
}
export const canSelectDoctor = (doctor) => doctor?.availabilityStatus === 'Available';
export const doctorInitials = (name) => String(name || '').replace(/^Dr\.?\s+/i, '').trim()
  .split(/\s+/).filter(Boolean).slice(0, 2).map((part) => Array.from(part)[0]?.toLocaleUpperCase()).join('') || 'D';
export const doctorFee = (rupees) => Number.isFinite(rupees) && rupees >= 0
  ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(rupees) : 'Fee unavailable';
const validDoctor = (row) => row && typeof row.id === 'string' && typeof row.name === 'string'
  && typeof row.specialization === 'string' && typeof row.qualification === 'string'
  && Number.isFinite(row.experience) && row.experience >= 0
  && Number.isFinite(row.consultationFee) && row.consultationFee >= 0
  && typeof row.department?.name === 'string'
  && ['Available', 'Unavailable'].includes(row.availabilityStatus);

async function request(path, token, signal) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`,
      Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientDoctorsError(timeout.aborted ? 'Request timed out. Retry.' : 'Could not connect. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientDoctorsError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 404 ? 'Doctor profile is no longer available.' : 'Could not load doctors. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientDoctorsError('The response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (body?.success !== true) throw new PatientDoctorsError('Doctor data is incomplete. Retry.');
  return body;
}
export async function doctorsRequest(filters, token, signal) {
  const body = await request('/doctors?' + doctorQuery(filters), token, signal);
  if (!Number.isSafeInteger(body.page) || !Number.isSafeInteger(body.total) ||
      !Number.isSafeInteger(body.totalPages) || !Array.isArray(body.data) ||
      body.data.length > 10 || !body.data.every(validDoctor)) {
    throw new PatientDoctorsError('Doctor directory is incomplete. Retry.');
  }
  return body;
}
export async function departmentsRequest(token, signal) {
  const body = await request('/departments', token, signal);
  if (!Array.isArray(body.data) || !body.data.every((row) => typeof row.id === 'string'
    && typeof row.name === 'string')) throw new PatientDoctorsError('Departments are incomplete. Retry.');
  return body.data;
}
export async function doctorDetailRequest(id, token, signal) {
  const body = await request('/doctors/' + encodeURIComponent(id), token, signal);
  if (!validDoctor(body.data) || typeof body.data.bio !== 'string') {
    throw new PatientDoctorsError('Doctor profile is incomplete. Retry.');
  }
  return body.data;
}
