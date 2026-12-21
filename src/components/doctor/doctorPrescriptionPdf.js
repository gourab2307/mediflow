import { API_BASE_URL } from '../../api/config.js';
import { startReportDownload } from '../analytics/reportDownloads.js';

const objectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

export class DoctorPrescriptionError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function canOpenFinalizedConsultation(appointmentStatus, source, record) {
  return appointmentStatus === 'Completed' && source === 'structured'
    && record !== null && typeof record === 'object' && !Array.isArray(record);
}

export function canDownloadPrescription(appointmentStatus, source, record) {
  return canOpenFinalizedConsultation(appointmentStatus, source, record)
    && (record.status === undefined || record.status === 'Finalized')
    && Array.isArray(record.prescriptions) && record.prescriptions.length > 0;
}

export function prescriptionFilename(header, appointmentId) {
  const fallback = `mediflow-prescription-${appointmentId}.pdf`;
  const match = /^attachment\s*;\s*filename="([a-z0-9][a-z0-9._-]{0,159}\.pdf)"\s*$/i.exec(header ?? '');
  const candidate = match?.[1];
  return candidate && !candidate.includes('..') && candidate === fallback ? candidate : fallback;
}

export async function requestDoctorPrescriptionPdf(token, appointmentId, signal) {
  if (!objectId(appointmentId)) throw new DoctorPrescriptionError('Invalid appointment.', 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(25000);
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/doctor/consultations/${appointmentId}/prescription/pdf`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/pdf' }, cache: 'no-store',
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorPrescriptionError(timeout.aborted ? 'Prescription download timed out. Retry.' : 'Could not reach prescription downloads. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    await response.json().catch(() => null);
    signal.throwIfAborted();
    const messages = { 401: 'Your session expired. Sign in again.', 403: 'Doctor access is unavailable.',
      404: 'This finalized prescription is unavailable. Refresh the record.',
      409: 'This consultation has no downloadable prescription. Refresh the record.',
      422: 'The PDF cannot display some stored text. The prescription was not downloaded.',
      413: 'The prescription exceeds the PDF size limit.',
      503: 'Prescription downloads are busy. Retry shortly.' };
    throw new DoctorPrescriptionError(messages[response.status] ?? 'Prescription PDF could not be generated. Retry.', response.status);
  }
  const contentType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/pdf') throw new DoctorPrescriptionError('The server returned an unexpected file type.');
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > 2 * 1024 * 1024 || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new DoctorPrescriptionError('The prescription PDF was incomplete or exceeded the size limit.');
  }
  signal.throwIfAborted();
  return { blob, filename: prescriptionFilename(response.headers.get('Content-Disposition'), appointmentId) };
}

export async function downloadDoctorPrescription(token, appointmentId, signal, environment) {
  const { blob, filename } = await requestDoctorPrescriptionPdf(token, appointmentId, signal);
  signal.throwIfAborted();
  startReportDownload(blob, filename, environment);
  return filename;
}
