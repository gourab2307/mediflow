const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { registerPdfDownloads } = require('../billing/pdfDownloads');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const User = require('../models/User');
const { readInvoicePdf, readReceiptPdf, MAX_PDF_PAYMENTS } = require('../billing/pdfRecords');
const { renderPdf } = require('../billing/renderPdf');

const when = '2026-03-04T08:30:00Z';
const invoice = {
  invoiceNumber: 'INV-20260304-' + 'A'.repeat(70),
  snapshot: {
    patientName: 'Historical Dummy Patient',
    doctorName: 'Historical Dummy Doctor',
    departmentName: 'Historical Dummy Department',
    appointmentDate: when,
  },
  issuedAt: when,
  lineItems: [
    { description: 'Consultation', amountPaise: 100000 },
    { description: 'Follow-up service ' + 'for testing '.repeat(15), amountPaise: 23456 },
  ],
  totalAmountPaise: 123456,
  amountPaidPaise: 12345,
  outstandingBalancePaise: 111111,
  paymentStatus: 'Partially Paid',
};
const payment = {
  receiptNumber: 'REC-20260304-' + 'B'.repeat(80),
  amountPaise: 12345, currency: 'INR', method: 'UPI', status: 'Successful', paymentDate: when,
  recorder: { name: 'Dummy Administrator' }, remarks: 'Dummy payment remarks',
  transactionReference: 'DUMMY-BANK-REFERENCE',
};

// Record text coordinates and approximate line wrapping without creating PDF bytes.
class LayoutProbe extends PassThrough {
  static latest;
  pages = [];
  activePage = -1;
  size = 10;

  constructor(options) {
    super();
    this.options = options;
    LayoutProbe.latest = this;
  }

  addPage() {
    this.activePage = this.pages.length;
    this.pages.push([]);
    this.emit('pageAdded');
  }

  font() { return this; }
  fontSize(value) { this.size = value; return this; }
  fillColor() { return this; }
  strokeColor() { return this; }
  lineWidth() { return this; }
  roundedRect() { return this; }
  rect() { return this; }
  fill() { return this; }
  moveTo() { return this; }
  lineTo() { return this; }
  stroke() { return this; }
  bufferedPageRange() { return { count: this.pages.length }; }
  switchToPage(page) { this.activePage = page; }

  heightOfString(value, options) {
    return Math.ceil(value.length * this.size / 1.8 / options.width) * (this.size + options.lineGap);
  }

  text(value, x, y, options) {
    assert.ok(x >= 42 && x + options.width <= 553);
    assert.ok(y + this.heightOfString(value, options) <= 812);
    this.pages[this.activePage].push(value);
    return this;
  }
}

test('invoice lookup takes one bounded snapshot with projected billing-only fields', async (t) => {
  const aggregate = t.mock.method(Invoice, 'aggregate', (pipeline) => ({
    readConcern(level) {
      assert.equal(level, 'snapshot');
      return this;
    },
    async option({ maxTimeMS }) {
      assert.equal(maxTimeMS, 5000);
      assert.deepEqual(pipeline[0], { $match: { _id: 'invoice' } });
      const lookup = pipeline[2].$lookup;
      assert.equal(lookup.from, Payment.collection.name);
      assert.equal(lookup.foreignField, 'invoice');
      assert.equal(lookup.pipeline[1].$limit, MAX_PDF_PAYMENTS + 1);
      assert.doesNotMatch(JSON.stringify(pipeline), /idempotencyKey|email|phone|consultationNotes/);
      return [{ ...invoice, history: [payment] }];
    },
  }));
  const result = await readInvoicePdf('invoice');
  assert.equal(result.invoiceNumber, invoice.invoiceNumber);
  assert.equal(aggregate.mock.callCount(), 1);
});

test('receipt lookup requires invoice ownership and projects recorder display name', async (t) => {
  const mongooseResult = [{ ...invoice }];
  t.mock.method(Invoice, 'aggregate', (pipeline) => ({
    readConcern(level) {
      assert.equal(level, 'snapshot');
      return this;
    },
    async option() {
      const lookup = pipeline[2].$lookup;
      assert.equal(lookup.localField, '_id');
      assert.equal(lookup.foreignField, 'invoice');
      assert.deepEqual(lookup.pipeline[0], { $match: { _id: 'receipt' } });
      assert.equal(lookup.pipeline[2].$lookup.from, User.collection.name);
      assert.deepEqual(lookup.pipeline[2].$lookup.pipeline, [{ $project: { _id: 0, name: 1 } }]);
      return mongooseResult;
    },
  }));
  assert.equal((await readReceiptPdf('invoice', 'receipt')).payment, undefined);
  mongooseResult[0].payment = payment;
  assert.equal((await readReceiptPdf('invoice', 'receipt')).payment.recorder.name, 'Dummy Administrator');
});

test('layout retains exact identifiers, monetary values and status on numbered invoice pages', async () => {
  for (const paymentStatus of ['Unpaid', 'Partially Paid', 'Paid', 'Void']) {
    const history = paymentStatus === 'Unpaid' ? [] : Array.from({ length: 85 }, (_, index) => ({
      ...payment, receiptNumber: payment.receiptNumber + index,
    }));
    await renderPdf(LayoutProbe, {
      invoice: { ...invoice, paymentStatus }, history, generatedAt: new Date(when),
    });
    const { pages, options } = LayoutProbe.latest;
    assert.equal(options.size, 'A4');
    assert.equal(pages.length > 1, history.length > 0);
    assert.ok(pages[0].includes(invoice.invoiceNumber));
    assert.ok(pages[0].includes(invoice.snapshot.doctorName));
    assert.ok(pages[0].includes('INR 1,234.56'));
    assert.ok(pages[0].includes(paymentStatus));
    assert.ok(pages.flat().includes(invoice.lineItems[1].description));
    for (const [index, page] of pages.entries()) assert.ok(page.includes('Page ' + (index + 1) + ' of ' + pages.length));
    if (history.length) assert.ok(pages.flat().includes(history.at(-1).receiptNumber));
  }
});

test('receipt layout includes recorded data and the external verification acknowledgement', async () => {
  await renderPdf(LayoutProbe, { invoice, payment, generatedAt: new Date(when) });
  const rows = LayoutProbe.latest.pages.flat();
  for (const value of [
    payment.receiptNumber, invoice.invoiceNumber, payment.recorder.name, payment.transactionReference,
    payment.remarks, 'INR 123.45',
  ]) assert.ok(rows.includes(value));
  assert.ok(rows.some((row) => row.includes('Verify any external bank, card or UPI transaction')));
});

test('malformed amounts and overlong source fields fail before PDF response', async () => {
  await assert.rejects(() => renderPdf(LayoutProbe, { invoice, payment: { ...payment, amountPaise: 0.1 } }), /Invalid PDF amount/);
  await assert.rejects(() => renderPdf(LayoutProbe, { invoice, payment: { ...payment, receiptNumber: 'A'.repeat(2001) } }), /Invalid PDF text/);
});

test('PDF download handlers validate IDs, scope receipts and send private attachment headers', async (t) => {
  class BillingError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  class MockDocument extends LayoutProbe {
    end() { return super.end('mock document bytes'); }
  }
  const handlers = new Map();
  registerPdfDownloads({ get: (route, handler) => handlers.set(route, handler) }, {
    PDFDocument: MockDocument,
    BillingError,
    validateId: (value) => { if (!Types.ObjectId.isValid(value)) throw new BillingError(400, 'Invalid ID.'); },
    invoiceBalance: (document, paid) => ({
      amountPaidPaise: paid, outstandingBalancePaise: document.totalAmountPaise - paid,
    }),
  });
  const invoiceId = '1'.repeat(24);
  const paymentId = '2'.repeat(24);
  const receiptHandler = handlers.get('/invoices/:id/payments/:paymentId/pdf');
  const invoiceHandler = handlers.get('/invoices/:id/pdf');
  let record;
  const aggregate = t.mock.method(Invoice, 'aggregate', () => ({
    readConcern() { return this; },
    async option() { return record ? [record] : []; },
  }));
  await assert.rejects(invoiceHandler({ params: { id: 'invalid' } }, {}), { status: 400 });
  await assert.rejects(receiptHandler({ params: { id: invoiceId, paymentId: 'invalid' } }, {}), { status: 400 });
  assert.equal(aggregate.mock.callCount(), 0);
  await assert.rejects(invoiceHandler({ params: { id: invoiceId } }, {}), { status: 404 });
  record = { ...invoice };
  await assert.rejects(receiptHandler({ params: { id: invoiceId, paymentId } }, {}), { status: 404 });
  record = { ...invoice, history: Array(MAX_PDF_PAYMENTS + 1).fill(payment) };
  await assert.rejects(invoiceHandler({ params: { id: invoiceId } }, {}), { status: 422 });
  record = {
    ...invoice,
    history: [payment],
    payment: { ...payment, receiptNumber: 'REC /\r\nDUMMY' },
  };
  let headers;
  const res = {
    status(code) { assert.equal(code, 200); return this; },
    set(values) { headers = values; return this; },
    end(bytes) { assert.equal(bytes.toString(), 'mock document bytes'); },
  };
  await invoiceHandler({ params: { id: invoiceId } }, res);
  assert.match(headers['Content-Disposition'], /^attachment; filename="invoice-.*\.pdf"$/);
  await receiptHandler({ params: { id: invoiceId, paymentId } }, res);
  assert.equal(headers['Content-Disposition'], 'attachment; filename="receipt-REC-DUMMY.pdf"');
  assert.equal(headers['Content-Type'], 'application/pdf');
  assert.equal(headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Access-Control-Expose-Headers'], 'Content-Disposition');
});

test('real PDFKit produces numbered A4 PDF files for every billing state and a receipt', async () => {
  const { PDFDocument } = require('pdfkit');
  for (const paymentStatus of ['Unpaid', 'Partially Paid', 'Paid', 'Void', 'Multi-page', 'Receipt']) {
    const history = paymentStatus === 'Unpaid' ? [] :
      Array.from({ length: paymentStatus === 'Multi-page' ? 110 : 1 }, (_, index) => ({
        ...payment, receiptNumber: payment.receiptNumber + index,
      }));
    const pdf = await renderPdf(PDFDocument, {
      invoice: { ...invoice, paymentStatus: paymentStatus === 'Multi-page' ? 'Partially Paid' : paymentStatus },
      history,
      payment: paymentStatus === 'Receipt' ? payment : undefined,
      generatedAt: new Date(when),
    });
    const body = pdf.toString('latin1');
    assert.match(body, /^%PDF-1\./);
    assert.match(body, /%%EOF\s*$/);
    assert.match(body, /\/MediaBox \[0 0 595\.28 841\.89\]/);
    const pages = [...body.matchAll(/\/Type \/Page\b/g)].length;
    assert.equal(pages > 1, paymentStatus === 'Multi-page');
  }
});

test('real PDFKit reports unsupported patient name characters', async () => {
  const { PDFDocument } = require('pdfkit');
  await assert.rejects(() => renderPdf(PDFDocument, {
    invoice: { ...invoice, snapshot: { ...invoice.snapshot, patientName: 'नमूना' } }, history: [],
  }), /patient name contains characters the PDF font cannot display/);
});

test('registered download endpoints enforce administrator access and return real PDF bytes', async (t) => {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const { randomBytes } = require('node:crypto');
  const { IncomingMessage, ServerResponse } = require('node:http');
  const { Duplex } = require('node:stream');
  const billing = require('../routes/billing');

  const app = express();
  app.use('/api/billing', billing);
  const secret = randomBytes(32).toString('hex');
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const users = [
    { _id: new Types.ObjectId(), role: 'admin', isActive: true },
    { _id: new Types.ObjectId(), role: 'admin', isActive: false },
    { _id: new Types.ObjectId(), role: 'doctor', isActive: true },
  ];
  t.mock.method(User, 'findById', async (id) => users.find((user) => user._id.equals(id)));
  const tokens = users.map((user) => jwt.sign({ sub: user._id.toString() }, secret));

  function request(path, token) {
    const chunks = [];
    const socket = new Duplex({ read() {}, write(chunk, _, done) { chunks.push(Buffer.from(chunk)); done(); } });
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/api/billing' + path;
    if (token) req.headers.authorization = 'Bearer ' + token;
    req.push(null);
    req.complete = true;
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PDF response timed out.')), 3000);
      res.once('error', (error) => { clearTimeout(timeout); reject(error); });
      res.once('finish', () => {
        clearTimeout(timeout);
        const response = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.getHeaders(), bytes: response.subarray(response.indexOf('\r\n\r\n') + 4) });
      });
      app(req, res);
    });
  }

  let result;
  const reads = t.mock.method(Invoice, 'aggregate', () => ({
    readConcern() { return this; },
    async option() { return result ? [result] : []; },
  }));
  const id = new Types.ObjectId();
  const linkedPayment = new Types.ObjectId();
  const invoicePath = '/invoices/' + id + '/pdf';
  const receiptPath = '/invoices/' + id + '/payments/' + linkedPayment + '/pdf';
  for (const path of [invoicePath, receiptPath]) {
    for (const [token, status] of [[undefined, 401], [tokens[1], 403], [tokens[2], 403]]) {
      assert.equal((await request(path, token)).status, status);
    }
  }
  assert.equal(reads.mock.callCount(), 0);
  assert.equal((await request('/invoices/' + id + '/payments/invalid/pdf', tokens[0])).status, 400);
  assert.equal((await request(invoicePath, tokens[0])).status, 404);
  result = { ...invoice, status: 'Issued', history: [payment] };
  assert.equal((await request(receiptPath, tokens[0])).status, 404);
  result.payment = payment;
  for (const [path, prefix] of [[invoicePath, 'invoice'], [receiptPath, 'receipt']]) {
    const response = await request(path, tokens[0]);
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'application/pdf');
    assert.equal(response.headers['cache-control'], 'private, no-store, max-age=0');
    assert.match(response.headers['content-disposition'], new RegExp('^attachment; filename="' + prefix + '-'));
    assert.equal(response.bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal(response.bytes.length, Number(response.headers['content-length']));
  }
  result.snapshot = { ...result.snapshot, patientName: 'नमूना' };
  const unsupported = await request(invoicePath, tokens[0]);
  assert.equal(unsupported.status, 422);
  assert.match(unsupported.bytes.toString(), /patient name contains characters/);
  assert.doesNotMatch(unsupported.bytes.toString(), /नमूना/);
});
