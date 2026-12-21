import { API_BASE_URL } from '../../api/config.js';
import { medicalRecordFilterError, medicalRecordQuery } from './patientMedicalRecordsApi.js';
import { prescriptionFilename } from '../doctor/doctorPrescriptionPdf.js';
import { startReportDownload } from '../analytics/reportDownloads.js';

const ROOT = API_BASE_URL + '/api/patient/prescriptions';
const ID = /^[a-f\d]{24}$/i;
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0;
export class PatientPrescriptionError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export function canDownloadReleasedPrescription(record) {
  return ID.test(record?.id ?? '') && Array.isArray(record.prescriptions) && record.prescriptions.length > 0;
}
export function prescriptionDownloadGate() {
  let busy = false;
  return { get busy() { return busy; }, async run(operation) {
    if (busy) return null;
    busy = true;
    try { return await operation(); } finally { busy = false; }
  } };
}
export function safePrescriptionRecord(row) {
  if (!ID.test(row?.id ?? '') || typeof row.consultationDate !== 'string' ||
      !Number.isFinite(Date.parse(row.consultationDate)) || typeof row.releasedAt !== 'string' ||
      !Number.isFinite(Date.parse(row.releasedAt)) || !Array.isArray(row.prescriptions) ||
      !row.prescriptions.length) throw new PatientPrescriptionError('Prescription record is incomplete. Retry.');
  return { id: row.id,
    doctor: row.doctor && typeof row.doctor === 'object'
      ? { name: String(row.doctor.name ?? ''), specialization: String(row.doctor.specialization ?? '') } : null,
    department: row.department && typeof row.department === 'object'
      ? { name: String(row.department.name ?? '') } : null,
    consultationDate: row.consultationDate, releasedAt: row.releasedAt,
    prescriptions: row.prescriptions.map((item) => ({ medicineName: String(item.medicineName ?? ''),
      dosage: String(item.dosage ?? ''), frequency: String(item.frequency ?? ''),
      duration: String(item.duration ?? ''), route: String(item.route ?? ''),
      instructions: String(item.instructions ?? '') })),
    followUpDate: row.followUpDate ?? null };
}
async function jsonRequest(path, token, signal) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientPrescriptionError(timeout.aborted ? 'Prescription request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientPrescriptionError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 404 ? 'Prescription not found.' : 'Could not load prescriptions. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientPrescriptionError('Prescription response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (body?.success !== true) throw new PatientPrescriptionError('Prescription response is incomplete. Retry.');
  return body;
}
export async function patientPrescriptionsRequest(filters, token, signal) {
  const problem = medicalRecordFilterError(filters);
  if (problem) throw new PatientPrescriptionError(problem, 400);
  const body = await jsonRequest('?' + medicalRecordQuery(filters), token, signal);
  const page = body.pagination;
  if (body.filters?.timezone !== 'UTC' || body.filters.search !== (filters.search?.trim() || '') ||
      body.filters.departmentId !== (filters.departmentId || null) ||
      body.filters.from !== (filters.from || null) || body.filters.to !== (filters.to || null) ||
      page?.page !== filters.page || page.limit !== 10 || !nonnegative(page.total) ||
      page.totalPages !== Math.ceil(page.total / 10) || !Array.isArray(body.data) || body.data.length > 10) {
    throw new PatientPrescriptionError('Prescription list is incomplete. Retry.');
  }
  return { pagination: page, data: body.data.map(safePrescriptionRecord) };
}
export async function patientPrescriptionDetailRequest(id, token, signal) {
  if (!ID.test(id)) throw new PatientPrescriptionError('Invalid prescription ID.', 400);
  const body = await jsonRequest('/' + id, token, signal);
  if (body.data?.id !== id) throw new PatientPrescriptionError('Prescription detail is incomplete. Retry.');
  return safePrescriptionRecord(body.data);
}
export async function requestPatientPrescriptionPdf(token, id, signal) {
  if (!ID.test(id)) throw new PatientPrescriptionError('Invalid prescription ID.', 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(25000);
  let response;
  try {
    response = await fetch(ROOT + '/' + id + '/pdf', { headers: { Authorization: `Bearer ${token}`,
      Accept: 'application/pdf' }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientPrescriptionError(timeout.aborted ? 'PDF download timed out. Retry.' : 'Could not reach PDF downloads. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    await response.json().catch(() => null);
    signal.throwIfAborted();
    const messages = { 401: 'Your session expired. Sign in again.', 403: 'Patient access is unavailable.',
      404: 'This released prescription is unavailable. Refresh the record.',
      409: 'Prescription changed. Refresh the record.', 422: 'Some stored text cannot be displayed in the PDF.',
      413: 'The prescription exceeds the PDF size limit.', 503: 'PDF downloads are busy. Retry shortly.' };
    throw new PatientPrescriptionError(messages[response.status] ?? 'Prescription PDF could not be generated. Retry.', response.status);
  }
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/pdf') throw new PatientPrescriptionError('The server returned an unexpected file type.');
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > 2 * 1024 * 1024 || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new PatientPrescriptionError('The prescription PDF was incomplete or exceeded the size limit.');
  }
  signal.throwIfAborted();
  return { blob, filename: prescriptionFilename(response.headers.get('Content-Disposition'), id) };
}
export async function downloadPatientPrescription(token, id, signal, environment) {
  const { blob, filename } = await requestPatientPrescriptionPdf(token, id, signal);
  signal.throwIfAborted();
  startReportDownload(blob, filename, environment);
  return filename;
}
