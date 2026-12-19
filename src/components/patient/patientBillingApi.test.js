import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { formatPatientPaise, initialInvoiceFilters, invoiceFilterError, invoiceQuery,
  invoiceStatusLabel, mapBillingSummary, mapInvoice, mapInvoiceList,
  patientBillingSummaryRequest, patientInvoicesRequest } from './patientBillingApi.js';

const summary = { success: true, data: { currency: 'INR', totalBilledPaise: 123456789, totalPaidPaise: 345,
  totalOutstandingPaise: 123456444, invoiceCounts: { total: 2, issued: 1, void: 1 },
  paymentStatuses: { Unpaid: 0, 'Partially Paid': 1, Paid: 0, Void: 1 } } };
const invoice = { id: 'abc', invoiceNumber: 'INV-1', issuedAt: '2026-12-18T00:00:00.000Z',
  doctorName: 'Doctor', departmentName: 'Care', currency: 'INR', totalAmountPaise: 12345,
  amountPaidPaise: 45, outstandingBalancePaise: 12300, status: 'Issued', paymentStatus: 'Partially Paid' };
const filters = { ...initialInvoiceFilters };
const list = { success: true, filters: { timezone: 'UTC', search: '', paymentStatus: null, from: null, to: null },
  pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }, data: [invoice] };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('formats exact safe integer paise and rejects unavailable amounts', () => {
  assert.equal(formatPatientPaise(123456789), '₹12,34,567.89');
  assert.equal(formatPatientPaise(Number.MAX_SAFE_INTEGER), '₹9,00,71,99,25,47,409.91');
  assert.equal(formatPatientPaise(undefined), null);
  assert.equal(formatPatientPaise(1.5), null);
});
test('maps overall summary separately and refuses incomplete money', () => {
  assert.equal(mapBillingSummary(summary).totalOutstandingPaise, 123456444);
  assert.throws(() => mapBillingSummary({ ...summary, data: { ...summary.data, totalPaidPaise: null } }));
});
test('represents payment states including zero-total and historical void payments', () => {
  assert.equal(invoiceStatusLabel(mapInvoice(invoice)), 'Partially Paid');
  assert.equal(invoiceStatusLabel(mapInvoice({ ...invoice, status: 'Issued', paymentStatus: 'Unpaid' })), 'Unpaid');
  assert.equal(invoiceStatusLabel(mapInvoice({ ...invoice, status: 'Issued', paymentStatus: 'Paid', totalAmountPaise: 0, amountPaidPaise: 0, outstandingBalancePaise: 0 })), 'Paid');
  assert.equal(invoiceStatusLabel(mapInvoice({ ...invoice, status: 'Void', paymentStatus: 'Void', outstandingBalancePaise: 0 })), 'Void');
  assert.throws(() => mapInvoice({ ...invoice, status: 'Void', paymentStatus: 'Void' }));
  assert.throws(() => mapInvoice({ ...invoice, amountPaidPaise: null }));
});
test('builds strict filters and validates pagination without changing overall summary', () => {
  const selected = { search: ' INV.1 ', paymentStatus: 'Void', from: '2026-01-01', to: '2026-01-31', page: 2 };
  assert.equal(invoiceFilterError(selected), null);
  assert.equal(invoiceQuery(selected), 'page=2&limit=10&search=INV.1&paymentStatus=Void&from=2026-01-01&to=2026-01-31');
  assert.match(invoiceFilterError({ ...selected, from: '2026-02-01' }), /on or before/);
  assert.match(invoiceFilterError({ ...selected, from: '2026-02-30' }), /valid UTC/);
  assert.equal(mapInvoiceList(list, filters).pagination.total, 1);
  assert.throws(() => mapInvoiceList({ ...list, pagination: { ...list.pagination, total: 21 } }, filters));
});
test('requests use authentication and surface 401, aborts and malformed responses', async () => {
  globalThis.fetch = async (url, options) => {
    assert.match(url, /\/billing\/summary$/);
    assert.equal(options.headers.Authorization, 'Bearer token');
    return { ok: true, json: async () => summary };
  };
  assert.equal((await patientBillingSummaryRequest('token', new AbortController().signal)).invoiceCounts.total, 2);
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(patientInvoicesRequest(filters, 'token', new AbortController().signal), { status: 401 });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(patientInvoicesRequest(filters, 'token', controller.signal));
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ...list, data: [{ ...invoice, amountPaidPaise: null }] }) });
  await assert.rejects(patientInvoicesRequest(filters, 'token', new AbortController().signal), /incomplete/);
});
