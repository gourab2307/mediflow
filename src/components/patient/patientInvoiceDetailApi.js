import { API_BASE_URL } from '../../api/config.js';
import { startReportDownload } from '../analytics/reportDownloads.js';
import { mapInvoice, PatientBillingError } from './patientBillingApi.js';

const ROOT = API_BASE_URL + '/api/patient/billing/invoices';
const ID = /^[a-f\d]{24}$/i;
const amount = (value) => Number.isSafeInteger(value) && value >= 0;
const validDate = (value) => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));

export function mapInvoiceDetail(body, id) {
  if (body?.success !== true || body.data?.id !== id) throw new PatientBillingError('Invoice details are incomplete. Retry.');
  const invoice = mapInvoice(body.data);
  const snapshot = body.data.snapshot;
  if (!snapshot || typeof snapshot.patientName !== 'string' ||
    typeof snapshot.doctorName !== 'string' || typeof snapshot.departmentName !== 'string' ||
    !validDate(snapshot.appointmentDate) || !Array.isArray(body.data.lineItems) ||
    !body.data.lineItems.every((item) => typeof item.type === 'string' &&
      typeof item.description === 'string' && amount(item.amountPaise))) {
    throw new PatientBillingError('Invoice details are incomplete. Retry.');
  }
  return { ...invoice, snapshot: { patientName: snapshot.patientName,
    doctorName: snapshot.doctorName, departmentName: snapshot.departmentName,
    appointmentDate: snapshot.appointmentDate },
  lineItems: body.data.lineItems.map((item) => ({ type: item.type,
    description: item.description, amountPaise: item.amountPaise })) };
}
function checkId(id) {
  if (!ID.test(id ?? '')) throw new PatientBillingError('Invalid invoice ID.', 400);
}
export async function patientInvoiceDetailRequest(id, token, signal) {
  checkId(id); signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(`${ROOT}/${id}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientBillingError(timeout.aborted ? 'Invoice request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientBillingError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 404 ? 'Invoice not found.' : 'Invoice details are unavailable. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted(); throw new PatientBillingError('Invoice response could not be read. Retry.');
  }
  signal.throwIfAborted();
  return mapInvoiceDetail(body, id);
}
export function invoicePdfFilename(header, invoiceNumber, id) {
  const fallback = `mediflow-invoice-${id}.pdf`;
  const match = /^attachment\s*;\s*filename="?([^";]+)"?\s*$/i.exec(header ?? '');
  const candidate = match?.[1];
  const safe = /^[a-z0-9][a-z0-9._-]{0,159}\.pdf$/i.test(candidate ?? '') && !candidate.includes('..');
  const expected = 'invoice-' + invoiceNumber.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 140).replace(/^-+|-+$/g, '') + '.pdf';
  return safe && candidate === expected ? candidate : fallback;
}
export function invoiceDownloadGate() {
  let busy = false;
  return { get busy() { return busy; }, async run(operation) {
    if (busy) return null;
    busy = true;
    try { return await operation(); } finally { busy = false; }
  } };
}
export async function requestPatientInvoicePdf(token, invoice, signal) {
  checkId(invoice?.id); signal.throwIfAborted();
  const timeout = AbortSignal.timeout(25000);
  let response;
  try {
    response = await fetch(`${ROOT}/${invoice.id}/pdf`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/pdf' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientBillingError(timeout.aborted ? 'Invoice PDF timed out. Retry.' : 'Could not reach PDF downloads. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    await response.json().catch(() => null);
    signal.throwIfAborted();
    const messages = { 401: 'Your session expired. Sign in again.', 403: 'Patient access is unavailable.',
      404: 'Invoice PDF not found.', 413: 'Invoice PDF exceeds the size limit.',
      422: 'The invoice PDF could not be generated from stored text or exceeds document limits.',
      503: 'PDF downloads are busy. Retry shortly.' };
    throw new PatientBillingError(messages[response.status] ?? 'Invoice PDF is unavailable. Retry.', response.status);
  }
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/pdf') throw new PatientBillingError('The server returned an unexpected file type.');
  const length = Number(response.headers.get('Content-Length'));
  if (Number.isFinite(length) && length > 10 * 1024 * 1024) throw new PatientBillingError('Invoice PDF exceeds the download size limit.');
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > 10 * 1024 * 1024 || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new PatientBillingError('The invoice PDF was incomplete or exceeded the size limit.');
  }
  signal.throwIfAborted();
  return { blob, filename: invoicePdfFilename(response.headers.get('Content-Disposition'), invoice.invoiceNumber, invoice.id) };
}
export async function downloadPatientInvoice(token, invoice, signal, environment) {
  const { blob, filename } = await requestPatientInvoicePdf(token, invoice, signal);
  signal.throwIfAborted();
  startReportDownload(blob, filename, environment);
  return filename;
}
