import { API_BASE_URL } from '../../api/config.js';
import { utcDay } from './patientSlotsApi.js';

const ROOT = API_BASE_URL + '/api/patient/medical-records';
const ID = /^[a-f\d]{24}$/i;
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0;
export const initialMedicalRecordFilters = Object.freeze({ page: 1, search: '', departmentId: '', from: '', to: '' });
export class PatientMedicalRecordError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export function medicalRecordFilterError(filters) {
  if (filters.from && !utcDay(filters.from) || filters.to && !utcDay(filters.to)) return 'Use real UTC consultation dates.';
  if (filters.from && filters.to && filters.from > filters.to) return 'From date must be on or before To date.';
  return '';
}
export function medicalRecordQuery(filters) {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: '10' });
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params.toString();
}
export function safeMedicalRecord(row) {
  if (!ID.test(row?.id ?? '') || typeof row.consultationDate !== 'string' ||
      !Number.isFinite(Date.parse(row.consultationDate)) ||
      typeof row.releasedAt !== 'string' || !Number.isFinite(Date.parse(row.releasedAt)) ||
      typeof row.diagnosis !== 'string' || typeof row.treatmentRecommendations !== 'string' ||
      !Array.isArray(row.prescriptions)) throw new PatientMedicalRecordError('Medical record is incomplete. Retry.');
  return { id: row.id,
    doctor: row.doctor && typeof row.doctor === 'object'
      ? { name: String(row.doctor.name ?? ''), specialization: String(row.doctor.specialization ?? '') } : null,
    department: row.department && typeof row.department === 'object'
      ? { name: String(row.department.name ?? '') } : null,
    consultationDate: row.consultationDate, releasedAt: row.releasedAt,
    diagnosis: row.diagnosis, treatmentRecommendations: row.treatmentRecommendations,
    prescriptions: row.prescriptions.map((item) => ({ medicineName: String(item.medicineName ?? ''),
      dosage: String(item.dosage ?? ''), frequency: String(item.frequency ?? ''),
      duration: String(item.duration ?? ''), route: String(item.route ?? ''),
      instructions: String(item.instructions ?? '') })),
    followUpDate: row.followUpDate ?? null };
}
async function request(path, token, signal) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientMedicalRecordError(timeout.aborted ? 'Medical record request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientMedicalRecordError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 404 ? 'Medical record not found.' : 'Could not load medical records. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientMedicalRecordError('Medical record response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (body?.success !== true) throw new PatientMedicalRecordError('Medical record response is incomplete. Retry.');
  return body;
}
export async function patientMedicalRecordsRequest(filters, token, signal) {
  const problem = medicalRecordFilterError(filters);
  if (problem) throw new PatientMedicalRecordError(problem, 400);
  const body = await request('?' + medicalRecordQuery(filters), token, signal);
  const page = body.pagination;
  if (body.filters?.timezone !== 'UTC' || body.filters.search !== (filters.search?.trim() || '') ||
      body.filters.departmentId !== (filters.departmentId || null) ||
      body.filters.from !== (filters.from || null) || body.filters.to !== (filters.to || null) ||
      page?.page !== filters.page || page.limit !== 10 || !nonnegative(page.total) ||
      page.totalPages !== Math.ceil(page.total / 10) || !Array.isArray(body.data) || body.data.length > 10) {
    throw new PatientMedicalRecordError('Medical record list is incomplete. Retry.');
  }
  return { pagination: page, data: body.data.map(safeMedicalRecord) };
}
export async function patientMedicalRecordDetailRequest(id, token, signal) {
  if (!ID.test(id)) throw new PatientMedicalRecordError('Invalid medical record ID.', 400);
  const body = await request('/' + id, token, signal);
  if (body.data?.id !== id) throw new PatientMedicalRecordError('Medical record detail is incomplete. Retry.');
  return safeMedicalRecord(body.data);
}
