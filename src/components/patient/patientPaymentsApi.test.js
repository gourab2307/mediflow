import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { formatPatientPaise } from './patientBillingApi.js';
import { downloadPatientReceipt, formatPaymentUtc, initialPaymentFilters, mapPayment, mapPaymentList,
  patientPaymentDetailRequest, patientPaymentsRequest, paymentDownloadGate,
  paymentFilterError, paymentQuery, receiptPdfFilename, requestPatientReceiptPdf } from './patientPaymentsApi.js';

const id = '507f1f77bcf86cd799439011';
const invoiceId = '507f191e810c19729de860ea';
const payment = { id, receiptNumber: 'REC-12', invoice: { id: invoiceId, invoiceNumber: 'INV-1' },
  currency: 'INR', amountPaise: 9007199254740991, method: 'Bank Transfer',
  paymentDate: '2026-12-18T12:30:00.000Z', note: 'PRIVATE', idempotencyKey: 'PRIVATE' };
const filters = { ...initialPaymentFilters };
const list = { success: true, filters: { timezone: 'UTC', receiptNumber: '', method: null,
  invoiceId: null, from: null, to: null }, pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }, data: [payment] };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const headers = (values) => ({ get: (key) => values[key] ?? null });
const pdf = () => new Blob(['%PDF-1.7\nbody'], { type: 'application/pdf' });

test('filters methods, invoice IDs, UTC dates and exact server pagination', () => {
  const selected = { receiptNumber: ' REC.1 ', method: 'UPI', invoiceId, from: '2026-12-01', to: '2026-12-18', page: 2 };
  assert.equal(paymentFilterError(selected), null);
  assert.equal(paymentQuery(selected), `page=2&limit=10&receiptNumber=REC.1&method=UPI&invoiceId=${invoiceId}&from=2026-12-01&to=2026-12-18`);
  for (const method of ['Cash', 'UPI', 'Card', 'Bank Transfer']) assert.equal(paymentFilterError({ ...filters, method }), null);
  assert.match(paymentFilterError({ ...selected, from: '2026-12-19' }), /on or before/);
  assert.match(paymentFilterError({ ...selected, invoiceId: 'bad' }), /invoice/);
  assert.equal(mapPaymentList(list, filters).pagination.total, 1);
  assert.throws(() => mapPaymentList({ ...list, pagination: { ...list.pagination, totalPages: 2 } }, filters));
});
test('payment projection keeps exact paise and linked invoice without private fields', () => {
  const mapped = mapPayment(payment);
  assert.equal(mapped.amountPaise, Number.MAX_SAFE_INTEGER);
  assert.equal(formatPatientPaise(mapped.amountPaise), '₹9,00,71,99,25,47,409.91');
  assert.equal(mapped.invoice.id, invoiceId);
  assert.equal(mapped.invoice.invoiceNumber, 'INV-1');
  assert.match(formatPaymentUtc(mapped.paymentDate), /UTC$/);
  assert.equal(JSON.stringify(mapped).includes('PRIVATE'), false);
  assert.throws(() => mapPayment({ ...payment, amountPaise: null }));
});
test('list and detail requests authenticate, scope by ID and handle errors', async () => {
  globalThis.fetch = async (url, options) => { assert.equal(options.headers.Authorization, 'Bearer token');
    return { ok: true, json: async () => url.endsWith('/' + id) ? { success: true, data: payment } : list }; };
  assert.equal((await patientPaymentsRequest(filters, 'token', new AbortController().signal)).data[0].receiptNumber, 'REC-12');
  assert.equal((await patientPaymentDetailRequest(id, 'token', new AbortController().signal)).invoice.id, invoiceId);
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  await assert.rejects(patientPaymentDetailRequest(id, 'token', new AbortController().signal), { status: 404 });
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(patientPaymentsRequest(filters, 'token', new AbortController().signal), { status: 401 });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(patientPaymentsRequest(filters, 'token', controller.signal));
});
test('receipt PDF validates file type, signature, size, safe filename and errors', async () => {
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="receipt-REC-12.pdf"' }), blob: async () => pdf() });
  assert.equal((await requestPatientReceiptPdf('token', payment, new AbortController().signal)).filename, 'receipt-REC-12.pdf');
  assert.equal(receiptPdfFilename('attachment; filename="../../bad.pdf"', 'REC-12', id), `mediflow-receipt-${id}.pdf`);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'text/html' }), blob: async () => pdf() });
  await assert.rejects(requestPatientReceiptPdf('token', payment, new AbortController().signal), /unexpected file type/);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf' }), blob: async () => new Blob(['invalid']) });
  await assert.rejects(requestPatientReceiptPdf('token', payment, new AbortController().signal), /incomplete/);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf', 'Content-Length': String(11 * 1024 * 1024) }), blob: async () => pdf() });
  await assert.rejects(requestPatientReceiptPdf('token', payment, new AbortController().signal), /size limit/);
  globalThis.fetch = async () => ({ ok: false, status: 422, json: async () => ({ success: false }) });
  await assert.rejects(requestPatientReceiptPdf('token', payment, new AbortController().signal), { status: 422 });
});
test('duplicate receipt downloads are gated and object URLs are revoked', async () => {
  let release; let calls = 0;
  const gate = paymentDownloadGate();
  const first = gate.run(() => { calls++; return new Promise((resolve) => { release = resolve; }); });
  assert.equal(await gate.run(() => { calls++; }), null);
  release(); await first; assert.equal(calls, 1);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf' }), blob: async () => pdf() });
  let clicked = 0; let revoked = 0;
  const environment = { URL: { createObjectURL: () => 'blob:receipt', revokeObjectURL: () => { revoked++; } },
    document: { body: { append: () => {} }, createElement: () => ({ click: () => { clicked++; }, remove: () => {} }) },
    setTimeout: (callback) => callback() };
  await downloadPatientReceipt('token', payment, new AbortController().signal, environment);
  assert.equal(clicked, 1); assert.equal(revoked, 1);
});
