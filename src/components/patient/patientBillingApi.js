import { API_BASE_URL } from '../../api/config.js';
import { formatPatientPaise } from './patientOverviewApi.js';

const ROOT = API_BASE_URL + '/api/patient/billing';
const STATUSES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const validAmount = (value) => Number.isSafeInteger(value) && value >= 0;
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value + 'T00:00:00.000Z')) &&
  new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;

export class PatientBillingError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export const initialInvoiceFilters = Object.freeze({ search: '', paymentStatus: '', from: '', to: '', page: 1 });
export function invoiceFilterError(filters) {
  if (!Number.isInteger(filters.page) || filters.page < 1 || filters.page > 10000) return 'Invalid page.';
  if (filters.search.length > 80 || [...filters.search].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return 'Invoice search must be at most 80 printable characters.';
  if (filters.paymentStatus && !STATUSES.includes(filters.paymentStatus)) return 'Choose a valid payment status.';
  if ((filters.from && !validDate(filters.from)) || (filters.to && !validDate(filters.to))) return 'Choose valid UTC dates.';
  if (filters.from && filters.to && filters.from > filters.to) return 'From date must be on or before to date.';
  return null;
}
export function invoiceQuery(filters) {
  const query = new URLSearchParams({ page: String(filters.page), limit: '10' });
  if (filters.search.trim()) query.set('search', filters.search.trim());
  if (filters.paymentStatus) query.set('paymentStatus', filters.paymentStatus);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  return query.toString();
}
export function mapBillingSummary(body) {
  const row = body?.data;
  if (body?.success !== true || row?.currency !== 'INR' ||
    !['totalBilledPaise', 'totalPaidPaise', 'totalOutstandingPaise'].every((key) => validAmount(row[key])) ||
    !['total', 'issued', 'void'].every((key) => validAmount(row.invoiceCounts?.[key])) ||
    !STATUSES.every((key) => validAmount(row.paymentStatuses?.[key]))) {
    throw new PatientBillingError('Billing summary is incomplete. Retry.');
  }
  return { currency: 'INR', totalBilledPaise: row.totalBilledPaise,
    totalPaidPaise: row.totalPaidPaise, totalOutstandingPaise: row.totalOutstandingPaise,
    invoiceCounts: { ...row.invoiceCounts }, paymentStatuses: { ...row.paymentStatuses } };
}
export function mapInvoice(row) {
  if (typeof row?.id !== 'string' || typeof row.invoiceNumber !== 'string' ||
    !Number.isFinite(Date.parse(row.issuedAt)) || row.currency !== 'INR' ||
    !['Issued', 'Void'].includes(row.status) || !STATUSES.includes(row.paymentStatus) ||
    !['totalAmountPaise', 'amountPaidPaise', 'outstandingBalancePaise'].every((key) => validAmount(row[key])) ||
    (row.status === 'Void' && (row.paymentStatus !== 'Void' || row.outstandingBalancePaise !== 0))) {
    throw new PatientBillingError('Invoice amounts are incomplete. Retry.');
  }
  return { id: row.id, invoiceNumber: row.invoiceNumber, issuedAt: row.issuedAt,
    doctorName: typeof row.doctorName === 'string' ? row.doctorName : null,
    departmentName: typeof row.departmentName === 'string' ? row.departmentName : null,
    totalAmountPaise: row.totalAmountPaise, amountPaidPaise: row.amountPaidPaise,
    outstandingBalancePaise: row.outstandingBalancePaise, status: row.status,
    paymentStatus: row.paymentStatus };
}
export function mapInvoiceList(body, filters) {
  const page = body?.pagination;
  if (body?.success !== true || body.filters?.timezone !== 'UTC' ||
    body.filters.search !== filters.search.trim() ||
    body.filters.paymentStatus !== (filters.paymentStatus || null) ||
    body.filters.from !== (filters.from || null) || body.filters.to !== (filters.to || null) ||
    page?.page !== filters.page || page.limit !== 10 || !validAmount(page.total) ||
    page.totalPages !== Math.ceil(page.total / 10) || !Array.isArray(body.data) || body.data.length > 10) {
    throw new PatientBillingError('Invoice list is incomplete. Retry.');
  }
  return { pagination: page, data: body.data.map(mapInvoice) };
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
    throw new PatientBillingError(timeout.aborted ? 'Billing request timed out. Retry.' : 'Could not connect. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientBillingError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.' : 'Billing information is unavailable. Retry.', response.status);
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientBillingError('Billing response could not be read. Retry.');
  }
  signal.throwIfAborted();
  return body;
}
export async function patientBillingSummaryRequest(token, signal) {
  return mapBillingSummary(await request('/summary', token, signal));
}
export async function patientInvoicesRequest(filters, token, signal) {
  const error = invoiceFilterError(filters);
  if (error) throw new PatientBillingError(error, 400);
  return mapInvoiceList(await request('/invoices?' + invoiceQuery(filters), token, signal), filters);
}
export function invoiceStatusLabel(invoice) {
  return invoice.status === 'Void' ? 'Void' : invoice.paymentStatus;
}
export { formatPatientPaise };
