import { API_BASE_URL } from '../../api/config.js';
import { startReportDownload } from '../analytics/reportDownloads.js';
import { PatientBillingError } from './patientBillingApi.js';
import { invoiceDownloadGate } from './patientInvoiceDetailApi.js';

const ROOT = API_BASE_URL + '/api/patient/billing/payments';
const ID = /^[a-f\d]{24}$/i;
const METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer'];
const validAmount = (value) => Number.isSafeInteger(value) && value >= 0;
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) &&
  new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
export const initialPaymentFilters = Object.freeze({ receiptNumber: '', method: '', invoiceId: '', from: '', to: '', page: 1 });
export const paymentDownloadGate = invoiceDownloadGate;
export function formatPaymentUtc(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(date) + ' UTC';
}
export function paymentFilterError(filters) {
  if (!Number.isInteger(filters.page) || filters.page < 1 || filters.page > 10000) return 'Invalid page.';
  if (filters.receiptNumber.length > 80 || [...filters.receiptNumber].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return 'Receipt search must be at most 80 printable characters.';
  if (filters.method && !METHODS.includes(filters.method)) return 'Choose a valid payment method.';
  if (filters.invoiceId && !ID.test(filters.invoiceId)) return 'Choose a valid invoice.';
  if ((filters.from && !validDate(filters.from)) || (filters.to && !validDate(filters.to))) return 'Choose valid UTC dates.';
  if (filters.from && filters.to && filters.from > filters.to) return 'From date must be on or before to date.';
  return null;
}
export function paymentQuery(filters) {
  const query = new URLSearchParams({ page: String(filters.page), limit: '10' });
  if (filters.receiptNumber.trim()) query.set('receiptNumber', filters.receiptNumber.trim());
  if (filters.method) query.set('method', filters.method);
  if (filters.invoiceId) query.set('invoiceId', filters.invoiceId);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  return query.toString();
}
export function mapPayment(row) {
  if (!ID.test(row?.id ?? '') || typeof row.receiptNumber !== 'string' ||
    !ID.test(row.invoice?.id ?? '') || typeof row.invoice.invoiceNumber !== 'string' ||
    row.currency !== 'INR' || !validAmount(row.amountPaise) || !METHODS.includes(row.method) ||
    !Number.isFinite(Date.parse(row.paymentDate))) {
    throw new PatientBillingError('Payment record is incomplete. Retry.');
  }
  return { id: row.id, receiptNumber: row.receiptNumber, invoice: {
    id: row.invoice.id, invoiceNumber: row.invoice.invoiceNumber },
  amountPaise: row.amountPaise, method: row.method, paymentDate: row.paymentDate };
}
export function mapPaymentList(body, filters) {
  const page = body?.pagination;
  if (body?.success !== true || body.filters?.timezone !== 'UTC' ||
    body.filters.receiptNumber !== filters.receiptNumber.trim() ||
    body.filters.method !== (filters.method || null) || body.filters.invoiceId !== (filters.invoiceId || null) ||
    body.filters.from !== (filters.from || null) || body.filters.to !== (filters.to || null) ||
    page?.page !== filters.page || page.limit !== 10 || !validAmount(page.total) ||
    page.totalPages !== Math.ceil(page.total / 10) || !Array.isArray(body.data) || body.data.length > 10) {
    throw new PatientBillingError('Payment list is incomplete. Retry.');
  }
  return { pagination: page, data: body.data.map(mapPayment) };
}
async function request(path, token, signal, accept) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(accept === 'application/pdf' ? 25000 : 20000);
  let response;
  try {
    response = await fetch(ROOT + path, { headers: { Authorization: `Bearer ${token}`, Accept: accept },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientBillingError(timeout.aborted ? 'Payment request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    if (accept === 'application/pdf') await response.json().catch(() => null);
    signal.throwIfAborted();
    const messages = { 401: 'Your session expired. Sign in again.', 403: 'Patient access is unavailable.',
      404: 'Payment not found.', 413: 'Receipt exceeds the size limit.',
      422: 'Receipt PDF could not be generated from stored text or exceeds document limits.',
      503: 'Payment service is busy. Retry shortly.' };
    throw new PatientBillingError(messages[response.status] ?? 'Payment information is unavailable. Retry.', response.status);
  }
  return response;
}
export async function patientPaymentsRequest(filters, token, signal) {
  const error = paymentFilterError(filters);
  if (error) throw new PatientBillingError(error, 400);
  const response = await request('?' + paymentQuery(filters), token, signal, 'application/json');
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted(); throw new PatientBillingError('Payment response could not be read. Retry.');
  }
  signal.throwIfAborted();
  return mapPaymentList(body, filters);
}
export async function patientPaymentDetailRequest(id, token, signal) {
  if (!ID.test(id ?? '')) throw new PatientBillingError('Invalid payment ID.', 400);
  const response = await request('/' + id, token, signal, 'application/json');
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted(); throw new PatientBillingError('Payment response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (body?.success !== true || body.data?.id !== id) throw new PatientBillingError('Payment details are incomplete. Retry.');
  return mapPayment(body.data);
}
export function receiptPdfFilename(header, receiptNumber, id) {
  const fallback = `mediflow-receipt-${id}.pdf`;
  const match = /^attachment\s*;\s*filename="?([^";]+)"?\s*$/i.exec(header ?? '');
  const candidate = match?.[1];
  const expected = 'receipt-' + receiptNumber.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 140).replace(/^-+|-+$/g, '') + '.pdf';
  return candidate && /^[a-z0-9][a-z0-9._-]{0,159}\.pdf$/i.test(candidate) &&
    !candidate.includes('..') && candidate === expected ? candidate : fallback;
}
export async function requestPatientReceiptPdf(token, payment, signal) {
  if (!ID.test(payment?.id ?? '')) throw new PatientBillingError('Invalid payment ID.', 400);
  const response = await request('/' + payment.id + '/receipt/pdf', token, signal, 'application/pdf');
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/pdf') throw new PatientBillingError('The server returned an unexpected file type.');
  const length = Number(response.headers.get('Content-Length'));
  if (Number.isFinite(length) && length > 10 * 1024 * 1024) throw new PatientBillingError('Receipt exceeds the download size limit.');
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > 10 * 1024 * 1024 || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new PatientBillingError('The receipt PDF was incomplete or exceeded the size limit.');
  }
  signal.throwIfAborted();
  return { blob, filename: receiptPdfFilename(response.headers.get('Content-Disposition'), payment.receiptNumber, payment.id) };
}
export async function downloadPatientReceipt(token, payment, signal, environment) {
  const { blob, filename } = await requestPatientReceiptPdf(token, payment, signal);
  signal.throwIfAborted();
  startReportDownload(blob, filename, environment);
  return filename;
}
