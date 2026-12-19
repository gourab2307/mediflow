import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { formatPatientPaise } from './patientBillingApi.js';
import { downloadPatientInvoice, invoiceDownloadGate, invoicePdfFilename,
  mapInvoiceDetail, patientInvoiceDetailRequest, requestPatientInvoicePdf } from './patientInvoiceDetailApi.js';

const id = '507f1f77bcf86cd799439011';
const invoice = { id, invoiceNumber: 'INV-12', issuedAt: '2026-12-18T09:00:00.000Z',
  doctorName: 'Historical doctor', departmentName: 'Historical department', currency: 'INR',
  totalAmountPaise: 10001, amountPaidPaise: 1, outstandingBalancePaise: 10000,
  status: 'Issued', paymentStatus: 'Partially Paid', snapshot: {
    patientName: 'Historical patient', doctorName: 'Historical doctor',
    departmentName: 'Historical department', appointmentDate: '2026-12-15T00:00:00.000Z' },
  lineItems: [{ type: 'Consultation', description: 'Consultation fee', amountPaise: 10001 }] };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const pdf = () => new Blob(['%PDF-1.7\nbody'], { type: 'application/pdf' });
const headers = (values) => ({ get: (name) => values[name] ?? null });

test('detail allowlists historical snapshots and exact line items', () => {
  const mapped = mapInvoiceDetail({ success: true, data: { ...invoice, secret: 'private',
    snapshot: { ...invoice.snapshot, accountId: 'private' }, lineItems: [{ ...invoice.lineItems[0], internalNote: 'private' }] } }, id);
  assert.equal(mapped.snapshot.patientName, 'Historical patient');
  assert.equal(mapped.lineItems[0].amountPaise, 10001);
  assert.equal(formatPatientPaise(mapped.lineItems[0].amountPaise), '₹100.01');
  assert.equal(JSON.stringify(mapped).includes('private'), false);
  assert.equal(Object.hasOwn(mapped, 'issuer'), false);
  assert.throws(() => mapInvoiceDetail({ success: true, data: { ...invoice, lineItems: [{ ...invoice.lineItems[0], amountPaise: null }] } }, id));
});
test('zero-total paid and void historical payments remain exact', () => {
  const zero = mapInvoiceDetail({ success: true, data: { ...invoice, totalAmountPaise: 0,
    amountPaidPaise: 0, outstandingBalancePaise: 0, paymentStatus: 'Paid', lineItems: [] } }, id);
  assert.equal(formatPatientPaise(zero.outstandingBalancePaise), '₹0.00');
  const voided = mapInvoiceDetail({ success: true, data: { ...invoice, status: 'Void', paymentStatus: 'Void',
    outstandingBalancePaise: 0 } }, id);
  assert.equal(voided.amountPaidPaise, 1);
  assert.equal(voided.outstandingBalancePaise, 0);
});
test('detail request authenticates and handles 404', async () => {
  globalThis.fetch = async (url, options) => { assert.equal(url.endsWith('/' + id), true);
    assert.equal(options.headers.Authorization, 'Bearer token');
    return { ok: true, json: async () => ({ success: true, data: invoice }) }; };
  assert.equal((await patientInvoiceDetailRequest(id, 'token', new AbortController().signal)).invoiceNumber, 'INV-12');
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  await assert.rejects(patientInvoiceDetailRequest(id, 'token', new AbortController().signal), { status: 404 });
});
test('PDF validates type, signature, size and safe filename', async () => {
  globalThis.fetch = async (url, options) => { assert.equal(url.endsWith(`/${id}/pdf`), true);
    assert.equal(options.headers.Authorization, 'Bearer token');
    return { ok: true, headers: headers({ 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="invoice-INV-12.pdf"' }), blob: async () => pdf() }; };
  assert.equal((await requestPatientInvoicePdf('token', invoice, new AbortController().signal)).filename, 'invoice-INV-12.pdf');
  assert.equal(invoicePdfFilename('attachment; filename="../../bad.pdf"', 'INV-12', id), `mediflow-invoice-${id}.pdf`);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'text/html' }), blob: async () => pdf() });
  await assert.rejects(requestPatientInvoicePdf('token', invoice, new AbortController().signal), /unexpected file type/);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf' }),
    blob: async () => new Blob(['not a pdf']) });
  await assert.rejects(requestPatientInvoicePdf('token', invoice, new AbortController().signal), /incomplete/);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf', 'Content-Length': String(11 * 1024 * 1024) }), blob: async () => pdf() });
  await assert.rejects(requestPatientInvoicePdf('token', invoice, new AbortController().signal), /size limit/);
});
test('download gate prevents duplicates and object URL is revoked', async () => {
  let resolve; let runs = 0;
  const gate = invoiceDownloadGate();
  const first = gate.run(() => { runs++; return new Promise((done) => { resolve = done; }); });
  assert.equal(await gate.run(() => { runs++; }), null);
  resolve('done'); await first; assert.equal(runs, 1);
  globalThis.fetch = async () => ({ ok: true, headers: headers({ 'Content-Type': 'application/pdf' }), blob: async () => pdf() });
  let revoked = 0; let clicked = 0;
  const environment = { URL: { createObjectURL: () => 'blob:invoice', revokeObjectURL: () => { revoked++; } },
    document: { body: { append: () => {} }, createElement: () => ({ click: () => { clicked++; }, remove: () => {} }) },
    setTimeout: (callback) => callback() };
  await downloadPatientInvoice('token', invoice, new AbortController().signal, environment);
  assert.equal(clicked, 1); assert.equal(revoked, 1);
});
