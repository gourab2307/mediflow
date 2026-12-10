const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { inflateSync } = require('node:zlib');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function waitFor(signal, message) {
  return Promise.race([
    signal,
    delay(6000, undefined, { ref: false }).then(() => { throw new Error(message); }),
  ]);
}

async function request(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + '/api/billing' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(22000),
  });
  const contentType = response.headers.get('content-type');
  const bodyResult = contentType === 'application/pdf'
    ? Buffer.from(await response.arrayBuffer())
    : await response.json();
  return { status: response.status, headers: response.headers, body: bodyResult };
}

function expectStatus(response, status) {
  assert.equal(response.status, status, response.body.message);
  assert.equal(response.body.success, status < 400);
  return response.body;
}

function pdfText(response, filename) {
  assert.equal(response.status, 200, response.body.message);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="' + filename + '.pdf"');
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('access-control-expose-headers'), 'Content-Disposition');
  assert.equal(Number(response.headers.get('content-length')), response.body.length);

  const pdf = response.body.toString('latin1');
  assert.match(pdf, /^%PDF-1\./);
  assert.match(pdf, /%%EOF\s*$/);
  assert.match(pdf, /\/Type \/Page\b/);
  // PDFKit emits standard-font text as hex strings in compressed page streams.
  // Decode those fixture text runs without adding a PDF parser dependency.
  const lines = [...pdf.matchAll(/\/Length (\d+)\s*\/Filter \/FlateDecode\s*>>\s*stream\r?\n/g)]
    .flatMap((match) => {
      const start = match.index + match[0].length;
      const stream = inflateSync(response.body.subarray(start, start + Number(match[1]))).toString();
      return [...stream.matchAll(/\[([^\]\r\n]*)\]\s+TJ\b/g)].map(([, run]) =>
        [...run.matchAll(/<([a-f\d]+)>/gi)].map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('')
      );
    });
  assert(lines.length > 0, 'Expected text in the downloaded PDF.');
  return lines;
}

function assertPdfText(lines, values) {
  const compact = (value) => value.replace(/\s+/g, '');
  const text = compact(lines.join(''));
  for (const value of values) assert(text.includes(compact(value)), 'Missing PDF text: ' + value);
}

// Hold both real requests before their first write. Queries and writes still go to MongoDB.
async function raceBeforeWrite(left, right, installGate) {
  const ready = deferred();
  const release = deferred();
  let arrivals = 0;
  installGate(async () => {
    if (arrivals === 2) return;
    if (++arrivals === 2) ready.resolve();
    await release.promise;
  });
  const pending = [left(), right()];
  const settled = Promise.allSettled(pending);
  try {
    await waitFor(ready.promise, 'Both billing requests must reach the write gate.');
    release.resolve();
    return await Promise.all(pending);
  } finally {
    release.resolve();
    await settled;
  }
}

// Stop a dashboard request after its first query has pinned the MongoDB snapshot.
async function dashboardAcrossPayment(t, Invoice, readDashboard, isDashboardQuery, writePayment) {
  const ready = deferred();
  const release = deferred();
  const aggregate = Invoice.aggregate;
  let first = true;
  t.mock.method(Invoice, 'aggregate', function (pipeline, ...options) {
    const query = aggregate.call(this, pipeline, ...options);
    if (!first || !isDashboardQuery(pipeline)) return query;
    first = false;
    const execute = query.exec.bind(query);
    query.exec = async (...args) => {
      const rows = await execute(...args);
      assert(query.options.session?.inTransaction());
      ready.resolve();
      await release.promise;
      return rows;
    };
    return query;
  });
  const pending = readDashboard();
  const settled = Promise.allSettled([pending]);
  try {
    await waitFor(ready.promise, 'The dashboard must read invoices before recording the concurrent payment.');
    expectStatus(await writePayment(), 201);
    release.resolve();
    return expectStatus(await pending, 200).data;
  } finally {
    release.resolve();
    await settled;
  }
}

function duplicateKey(field) {
  return (error) => error.code === 11000 && Object.hasOwn(error.keyPattern ?? error.keyValue ?? {}, field);
}

test('billing APIs on the dedicated MongoDB replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' &&
    'Set MEDIFLOW_RUN_MONGO_INTEGRATION=1 after verifying the dedicated replica set.',
}, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const { Invoice, Payment, Appointment, Department, Patient, Doctor, User, ActivityLog } = models;
  const password = await bcrypt.hash(randomUUID(), 4);
  const createUser = (role, extra = {}) => User.create({
    name: 'Dummy ' + role, email: role + '-' + randomUUID() + '@example.test', password, role, ...extra,
  });
  const admin = await createUser('admin');
  const tokenFor = (user) => jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const adminToken = tokenFor(admin);
  const api = (path, options = {}) => request(baseUrl, path, { token: adminToken, ...options });
  const issue = (appointment, fields = {}) => api('/invoices', {
    method: 'POST', body: { appointmentId: appointment.id, consultationAmountPaise: 10000, ...fields },
  });
  const paymentPath = (invoice) => '/invoices/' + (invoice.id ?? invoice._id) + '/payments';
  const pay = (invoice, amountPaise, idempotencyKey, fields = {}) => api(paymentPath(invoice), {
    method: 'POST', body: { amountPaise, idempotencyKey, method: 'Cash', ...fields },
  });
  const date = (value) => new Date(value.length === 10 ? value + 'T00:00:00.000Z' : value);

  async function createParties({ historical = false, label = randomUUID() } = {}) {
    const [doctorUser, patientUser, department] = await Promise.all([
      createUser('doctor', { isActive: !historical }), createUser('patient'),
      Department.create({ name: 'Dummy ' + label, isActive: !historical }),
    ]);
    const [doctor, patient] = await Promise.all([
      Doctor.create({
        userId: doctorUser._id, department: department._id, name: 'Dummy clinician ' + label,
        specialization: 'General', qualification: 'Dummy degree', experience: 1,
        phone: '555-0100', consultationFee: 250.50, isActive: !historical,
      }),
      Patient.create({
        userId: patientUser._id, name: 'Dummy patient ' + label, age: 30,
        gender: 'Other', phone: '555-0101', isArchived: historical,
      }),
    ]);
    return { doctor, patient, department };
  }

  function appointmentFor(parties, status = 'Completed') {
    return Appointment.create({
      patient: parties.patient._id, doctor: parties.doctor._id, department: parties.department._id,
      bookedBy: admin._id, appointmentDate: date('2025-12-01'), startTime: '10:00',
      endTime: '10:30', status, reason: 'Dummy reason', consultationNotes: 'Dummy clinical details',
    });
  }

  // Direct seeding is used only for historical issue dates and Void fixtures.
  async function seedInvoice(parties, totalAmountPaise, issueDate, status = 'Issued') {
    const appointment = await appointmentFor(parties);
    return Invoice.create({
      appointment: appointment._id, invoiceNumber: 'INV-DUMMY-' + randomUUID(),
      patient: parties.patient._id, doctor: parties.doctor._id, department: parties.department._id,
      issuedBy: admin._id, issuedAt: date(issueDate), status, totalAmountPaise,
      snapshot: {
        patientName: parties.patient.name, doctorName: parties.doctor.name,
        departmentName: parties.department.name, appointmentDate: appointment.appointmentDate,
      },
      lineItems: [{ type: 'Consultation', description: 'Dummy consultation', amountPaise: totalAmountPaise }],
    });
  }

  function seedPayment(invoice, amountPaise, paymentDate, method) {
    return Payment.create({
      invoice: invoice._id, amountPaise, method, receiptNumber: 'REC-DUMMY-' + randomUUID(),
      idempotencyKey: randomUUID(), paymentDate: date(paymentDate), recordedBy: admin._id,
    });
  }

  async function readPaymentState(invoice, { version, count, paid, total = invoice.totalAmountPaise, status }) {
    const id = invoice.id ?? invoice._id;
    const [record, payments, response] = await Promise.all([
      db.collection(Invoice.collection.name).findOne({ invoiceNumber: invoice.invoiceNumber }),
      Payment.find({ invoice: id }).lean(),
      api(paymentPath(invoice)),
    ]);
    const history = expectStatus(response, 200);
    assert.equal(record.paymentVersion, version);
    assert.equal(payments.length, count);
    assert.equal(new Set(payments.map((payment) => payment.receiptNumber)).size, count);
    assert.equal(payments.reduce((sum, payment) => sum + payment.amountPaise, 0), paid);
    assert.equal(history.pagination.total, count);
    assert.equal(history.invoiceSummary.totalAmountPaise, total);
    assert.equal(history.invoiceSummary.amountPaidPaise, paid);
    assert.equal(history.invoiceSummary.outstandingBalancePaise, status === 'Void' ? 0 : total - paid);
    assert.equal(history.invoiceSummary.paymentStatus, status);
    return history;
  }

  await t.test('billing endpoints require an authenticated active administrator', async () => {
    const [inactive, patient, doctor] = await Promise.all([
      createUser('admin', { isActive: false }), createUser('patient'), createUser('doctor'),
    ]);
    const id = '507f1f77bcf86cd799439011';
    const paths = [
      ['GET', '/summary'], ['GET', '/analytics'], ['GET', '/eligible-appointments'],
      ['GET', '/invoices'], ['POST', '/invoices'], ['GET', '/invoices/' + id],
      ['GET', '/invoices/' + id + '/payments'], ['POST', '/invoices/' + id + '/payments'],
      ['GET', '/invoices/' + id + '/pdf'], ['GET', '/invoices/' + id + '/payments/' + id + '/pdf'],
    ];
    for (const [token, status] of [
      [undefined, 401], ['invalid-jwt', 401], ...[inactive, patient, doctor].map((user) => [tokenFor(user), 403]),
    ]) {
      for (const [method, path] of paths) {
        expectStatus(await api(path, { method, token, body: method === 'POST' ? {} : undefined }), status);
      }
    }
  });

  await t.test('empty replica database returns zero metrics and empty trends', async () => {
    const { data: summary } = expectStatus(await api('/summary'), 200);
    assert(Object.values(summary).every((value) => value === 0));
    const { data } = expectStatus(await api('/analytics?from=2026-01-01&to=2026-01-02'), 200);
    assert.deepEqual(data.trends, [
      { period: '2026-01-01', billedPaise: 0, collectedPaise: 0 },
      { period: '2026-01-02', billedPaise: 0, collectedPaise: 0 },
    ]);
    assert(data.invoiceStatusDistribution.every(({ count }) => count === 0));
    assert(data.paymentMethods.every(({ amountPaise, transactionCount }) => amountPaise === 0 && transactionCount === 0));
    assert.deepEqual(data.recentInvoices, []);
    assert.deepEqual(data.recentPayments, []);
  });

  await t.test('real analytics combine dated invoice and payment fixtures without double-counting', async () => {
    const [a, b] = await Promise.all([
      createParties({ historical: true, label: 'Analytics A' }), createParties({ historical: true, label: 'Analytics B' }),
    ]);
    const [paid, partial, unpaid, voided, older] = await Promise.all([
      seedInvoice(a, 10000, '2026-01-01'), seedInvoice(b, 20000, '2026-01-03'),
      seedInvoice(a, 30000, '2026-01-03'), seedInvoice(b, 40000, '2026-01-04', 'Void'),
      seedInvoice(a, 8000, '2025-12-30'),
    ]);
    await Promise.all([
      seedPayment(paid, 4000, '2026-01-02', 'Cash'),
      seedPayment(paid, 6000, '2026-01-03', 'UPI'),
      seedPayment(partial, 5000, '2026-01-04T23:59:59.999Z', 'Card'),
      seedPayment(partial, 2500, '2026-02-01T00:00:00.000Z', 'UPI'),
      seedPayment(voided, 2000, '2026-01-04', 'Bank Transfer'),
      seedPayment(older, 8000, '2026-01-02', 'Cash'),
      appointmentFor(a),
      appointmentFor(b, 'Confirmed'),
    ]);
    await Department.updateOne({ _id: a.department._id }, { $set: { name: 'Renamed analytics department' } });

    const { data: summary } = expectStatus(await api('/summary'), 200);
    assert.deepEqual(summary, {
      totalBilledPaise: 68000, totalCollectedPaise: 27500, totalOutstandingPaise: 42500,
      collectedOnIssuedInvoicesPaise: 25500, collectedOnVoidInvoicesPaise: 2000,
      appliedToIssuedInvoicesPaise: 25500, unattributedCollectedPaise: 0, successfulPaymentCount: 6,
      totalIssuedInvoices: 4, paidInvoices: 2, partiallyPaidInvoices: 1, unpaidInvoices: 1,
      voidInvoices: 1, collectionRatePercent: 37.5, eligibleCompletedAppointments: 1,
    });
    const { data: daily } = expectStatus(await api('/analytics?from=2026-01-01&to=2026-01-05&recentLimit=3'), 200);
    assert.deepEqual(daily.trends, [
      { period: '2026-01-01', billedPaise: 10000, collectedPaise: 0 },
      { period: '2026-01-02', billedPaise: 0, collectedPaise: 12000 },
      { period: '2026-01-03', billedPaise: 50000, collectedPaise: 6000 },
      { period: '2026-01-04', billedPaise: 0, collectedPaise: 7000 },
      { period: '2026-01-05', billedPaise: 0, collectedPaise: 0 },
    ]);
    assert.deepEqual(daily.invoiceStatusDistribution, [
      { status: 'Unpaid', count: 1 }, { status: 'Partially Paid', count: 1 },
      { status: 'Paid', count: 1 }, { status: 'Void', count: 1 },
    ]);
    assert.deepEqual(daily.paymentMethods, [
      { method: 'Cash', amountPaise: 12000, transactionCount: 2 },
      { method: 'UPI', amountPaise: 6000, transactionCount: 1 },
      { method: 'Card', amountPaise: 5000, transactionCount: 1 },
      { method: 'Bank Transfer', amountPaise: 2000, transactionCount: 1 },
    ]);
    for (const [breakdown, amounts] of [
      [daily.billedByDepartment, [40000, 20000]], [daily.collectedByDepartment, [18000, 7000]],
    ]) {
      assert.deepEqual(breakdown.data, [
        { departmentId: a.department.id, departmentName: 'Dummy Analytics A', amountPaise: amounts[0] },
        { departmentId: b.department.id, departmentName: 'Dummy Analytics B', amountPaise: amounts[1] },
      ]);
      assert.equal(breakdown.otherAmountPaise, 0);
    }
    assert.equal(daily.recentInvoices.length, 3);
    assert.equal(daily.recentInvoices[0].invoiceId, voided.id);
    assert.equal(daily.recentInvoices.find((row) => row.invoiceId === partial.id).outstandingBalancePaise, 12500);
    assert.equal(daily.recentInvoices.find((row) => row.invoiceId === unpaid.id).paymentStatus, 'Unpaid');
    assert.equal(daily.recentPayments[0].paymentDate, '2026-01-04T23:59:59.999Z');
    assert.equal(daily.recentPayments[1].invoiceStatus, 'Void');
    assert(!JSON.stringify(daily).includes(a.patient.name));
    const { data: lastDay } = expectStatus(await api('/analytics?from=2026-01-04&to=2026-01-04'), 200);
    assert.deepEqual(lastDay.trends, [{ period: '2026-01-04', billedPaise: 0, collectedPaise: 7000 }]);

    const { data: monthly } = expectStatus(await api('/analytics?interval=monthly&from=2025-12-30&to=2026-03-02'), 200);
    assert.deepEqual(monthly.trends, [
      { period: '2025-12', billedPaise: 8000, collectedPaise: 0 },
      { period: '2026-01', billedPaise: 60000, collectedPaise: 25000 },
      { period: '2026-02', billedPaise: 0, collectedPaise: 2500 },
      { period: '2026-03', billedPaise: 0, collectedPaise: 0 },
    ]);
  });

  const parties = await createParties({ historical: true, label: 'Invoice fixture' });
  const newInvoice = async () => expectStatus(await issue(await appointmentFor(parties)), 201).data;

  await t.test('issues completed archived-patient invoices and keeps historical details after edits', async () => {
    for (const status of ['Pending', 'Confirmed', 'Cancelled']) {
      expectStatus(await issue(await appointmentFor(parties, status)), 409);
    }
    const appointment = await appointmentFor(parties);
    const { data } = expectStatus(await issue(appointment, {
      consultationAmountPaise: 8500,
      additionalCharges: [{ description: ' Dressing ', amountPaise: 1500 }],
    }), 201);
    assert.equal(data.totalAmountPaise, 10000);
    assert.equal(data.issuedBy, admin.id);
    assert.deepEqual(data.lineItems, [
      { type: 'Consultation', description: 'Consultation', amountPaise: 8500 },
      { type: 'Additional Service', description: 'Dressing', amountPaise: 1500 },
    ]);
    assert.deepEqual(data.snapshot, {
      patientName: parties.patient.name, doctorName: parties.doctor.name,
      departmentName: parties.department.name, appointmentDate: appointment.appointmentDate.toISOString(),
    });
    await Promise.all([
      Patient.updateOne({ _id: parties.patient._id }, { $set: { name: 'Renamed patient' } }),
      Doctor.updateOne({ _id: parties.doctor._id }, { $set: { name: 'Renamed clinician' } }),
      Department.updateOne({ _id: parties.department._id }, { $set: { name: 'Renamed invoice department' } }),
    ]);
    const detail = expectStatus(await api('/invoices/' + data._id), 200).data;
    assert.deepEqual(detail.snapshot, data.snapshot);
    assert.equal(detail.outstandingBalancePaise, 10000);
    assert(!JSON.stringify(detail).includes('Dummy clinical details'));
    expectStatus(await issue(appointment), 409);
  });

  await t.test('filters and paginates invoices and reports only eligible completed appointments', async () => {
    const first = await appointmentFor(parties);
    const second = await appointmentFor(parties);
    const eligiblePath = '/eligible-appointments?search=' + first.id;
    const result = expectStatus(await api(eligiblePath), 200);
    assert.equal(result.pagination.total, 1);
    assert.equal(result.data[0]._id, first.id);
    assert.equal(result.data[0].suggestedConsultationAmountPaise, 25050);
    assert(!Object.hasOwn(result.data[0], 'consultationNotes'));

    const [one, two] = await Promise.all([issue(first), issue(second)]);
    expectStatus(one, 201);
    expectStatus(two, 201);
    assert.equal(expectStatus(await api(eligiblePath), 200).pagination.total, 0);
    const [from, to] = [one, two].map(({ body }) => body.data.issuedAt.slice(0, 10)).sort();
    const filter = '/invoices?search=Renamed%20invoice%20department&paymentStatus=Unpaid&limit=1&from=' + from + '&to=' + to;
    const firstPage = expectStatus(await api(filter), 200);
    const secondPage = expectStatus(await api(filter + '&page=2'), 200);
    assert.deepEqual(firstPage.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 });
    assert.deepEqual(new Set([firstPage.data[0]._id, secondPage.data[0]._id]),
      new Set([one.body.data._id, two.body.data._id]));
    assert.equal(expectStatus(await api(filter.replace('Unpaid', 'Paid')), 200).pagination.total, 0);
  });

  for (let run = 1; run <= 3; run++) {
    await t.test('real invoice uniqueness with simultaneous requests, run ' + run, async (subtest) => {
      const appointment = await appointmentFor(parties);
      const exists = Invoice.exists;
      const results = await raceBeforeWrite(() => issue(appointment), () => issue(appointment), (wait) => {
        subtest.mock.method(Invoice, 'exists', async function (filter, ...args) {
          const previous = await exists.call(this, filter, ...args);
          if (String(filter.appointment) === appointment.id) {
            assert.equal(previous, null);
            await wait();
          }
          return previous;
        });
      });
      assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
      const records = await Invoice.find({ appointment: appointment._id }).lean();
      assert.equal(records.length, 1);
      assert.equal(records[0].paymentVersion, 0);
      const { _id, ...fields } = records[0];
      assert(_id);
      const collection = db.collection(Invoice.collection.name);
      await assert.rejects(collection.insertOne({
        ...fields, invoiceNumber: 'INV-DUPLICATE-APPOINTMENT-' + randomUUID(),
      }), duplicateKey('appointment'));
      await assert.rejects(collection.insertOne({
        ...fields, appointment: (await appointmentFor(parties))._id,
      }), duplicateKey('invoiceNumber'));
      const indexes = await collection.indexes();
      assert(indexes.some(({ key, unique }) => key.appointment === 1 && unique));
      assert(indexes.some(({ key, unique }) => key.invoiceNumber === 1 && unique));
    });
  }

  await t.test('records partial and full payments, rejects excess amounts and retains idempotent history', async () => {
    const invoice = await newInvoice();
    const fields = { method: 'UPI', paymentDate: '2026-01-08', transactionReference: ' Dummy transfer ', remarks: ' Dummy remark ' };
    const first = expectStatus(await pay(invoice, 4000, 'part-one', fields), 201).data;
    const paymentId = new mongoose.Types.ObjectId(first.payment._id);
    assert.equal(await ActivityLog.countDocuments({ module: 'Billing', action: 'PaymentRecord', entityId: paymentId }), 1);
    assert.equal(first.payment.recordedBy._id, admin.id);
    assert.equal(first.payment.recordedBy.name, admin.name);
    assert.equal(first.payment.transactionReference, 'Dummy transfer');
    assert.equal(first.payment.remarks, 'Dummy remark');
    assert.equal(first.invoiceSummary.outstandingBalancePaise, 6000);
    await readPaymentState(invoice, { version: 1, count: 1, paid: 4000, status: 'Partially Paid' });

    expectStatus(await pay(invoice, 6001, 'overpayment'), 409);
    await readPaymentState(invoice, { version: 1, count: 1, paid: 4000, status: 'Partially Paid' });
    const second = expectStatus(await pay(invoice, 6000, 'part-two', { method: 'Card', paymentDate: '2026-01-09' }), 201).data;
    const retry = expectStatus(await pay(invoice, 4000, 'part-one', {
      ...fields, paymentDate: '2026-01-08T00:00:00Z',
    }), 200).data;
    assert.equal(retry.payment.receiptNumber, first.payment.receiptNumber);
    assert.equal(retry.replayed, true);
    assert.equal(await ActivityLog.countDocuments({ module: 'Billing', action: 'PaymentRecord', entityId: paymentId }), 1);
    assert.equal(retry.invoiceSummary.paymentStatus, 'Paid');
    expectStatus(await pay(invoice, 4001, 'part-one', fields), 409);
    expectStatus(await pay(invoice, 1, 'already-paid'), 409);

    const fullHistory = await readPaymentState(invoice, { version: 2, count: 2, paid: 10000, status: 'Paid' });
    assert.deepEqual(fullHistory.data.map(({ receiptNumber }) => receiptNumber), [second.payment.receiptNumber, first.payment.receiptNumber]);
    const page = expectStatus(await api(paymentPath(invoice) + '?page=2&limit=1'), 200);
    assert.deepEqual(page.pagination, { page: 2, limit: 1, total: 2, totalPages: 2 });
    assert.equal(page.data[0].receiptNumber, first.payment.receiptNumber);
    assert.deepEqual(Object.keys(page.data[0].recordedBy).sort(), ['_id', 'name']);
    assert.equal(expectStatus(await api('/invoices/' + invoice._id), 200).data.outstandingBalancePaise, 0);

    const collection = db.collection(Payment.collection.name);
    const { _id, ...record } = await collection.findOne({ receiptNumber: first.payment.receiptNumber });
    assert(_id);
    await assert.rejects(collection.insertOne({
      ...record, receiptNumber: 'REC-DUPLICATE-KEY-' + randomUUID(),
    }), duplicateKey('idempotencyKey'));
    await assert.rejects(collection.insertOne({
      ...record, idempotencyKey: 'different-key',
    }), duplicateKey('receiptNumber'));
    const indexes = await collection.indexes();
    assert(indexes.some(({ key, unique }) => key.receiptNumber === 1 && unique));
    assert(indexes.some(({ key, unique }) => key.invoice === 1 && key.idempotencyKey === 1 && unique));
  });

  await t.test('rejects missing and Void invoices and records payments for legacy invoices', async () => {
    const voided = await seedInvoice(parties, 10000, '2025-09-01', 'Void');
    expectStatus(await pay(voided, 100, 'void'), 409);
    await readPaymentState(voided, { version: 0, count: 0, paid: 0, status: 'Void' });
    const missing = { _id: '507f1f77bcf86cd799439011' };
    expectStatus(await pay(missing, 100, 'missing'), 404);
    expectStatus(await api(paymentPath(missing)), 404);

    const legacy = await newInvoice();
    const collection = db.collection(Invoice.collection.name);
    await collection.updateOne({ invoiceNumber: legacy.invoiceNumber }, { $unset: { paymentVersion: '' } });
    const before = await collection.findOne({ invoiceNumber: legacy.invoiceNumber });
    assert(!Object.hasOwn(before, 'paymentVersion'));
    expectStatus(await pay(legacy, 100, 'legacy'), 201);
    await readPaymentState(legacy, { version: 1, count: 1, paid: 100, status: 'Partially Paid' });
  });

  await t.test('MongoDB insertion failure rolls back the payment and invoice lock counter', async () => {
    const invoice = await newInvoice();
    expectStatus(await pay(invoice, 1000, 'pre-existing'), 201);
    const original = await Invoice.findById(invoice._id).lean();
    const collection = Payment.collection.name;
    await db.command({ collMod: collection, validator: { invoice: { $ne: original._id } } });
    try {
      expectStatus(await pay(invoice, 2000, 'retry-after-failure'), 500);
      await readPaymentState(invoice, { version: 1, count: 1, paid: 1000, status: 'Partially Paid' });
    } finally {
      await db.command({ collMod: collection, validator: {} });
    }
    expectStatus(await pay(invoice, 2000, 'retry-after-failure'), 201);
    await readPaymentState(invoice, { version: 2, count: 2, paid: 3000, status: 'Partially Paid' });
  });

  for (const race of [
    { name: 'same key', amounts: [10000, 10000], keys: ['same', 'same'], statuses: [200, 201], paid: 10000, count: 1 },
    { name: 'different keys above balance', amounts: [6000, 6000], keys: ['one', 'two'], statuses: [201, 409], paid: 6000, count: 1 },
    { name: 'different keys within balance', amounts: [4000, 6000], keys: ['one', 'two'], statuses: [201, 201], paid: 10000, count: 2 },
  ]) {
    for (let run = 1; run <= 3; run++) {
      await t.test('real payment transactions with ' + race.name + ', run ' + run, async (subtest) => {
        const invoice = await newInvoice();
        const updateOne = Invoice.updateOne;
        const results = await raceBeforeWrite(
          () => pay(invoice, race.amounts[0], race.keys[0]),
          () => pay(invoice, race.amounts[1], race.keys[1]),
          (wait) => {
            subtest.mock.method(Invoice, 'updateOne', async function (filter, update, options) {
              if (String(filter._id) === invoice._id && update.$inc?.paymentVersion === 1) {
                assert(options.session.inTransaction());
                await wait();
              }
              return updateOne.call(this, filter, update, options);
            });
          }
        );
        assert.deepEqual(results.map(({ status }) => status).sort(), race.statuses);
        if (race.keys[0] === race.keys[1]) {
          assert.equal(results[0].body.data.payment.receiptNumber, results[1].body.data.payment.receiptNumber);
          assert.equal(results.find(({ status }) => status === 200).body.data.replayed, true);
        }
        if (race.statuses.includes(409)) {
          assert.match(results.find(({ status }) => status === 409).body.message, /outstanding/i);
        }
        await readPaymentState(invoice, {
          version: race.count, count: race.count, paid: race.paid,
          status: race.paid === 10000 ? 'Paid' : 'Partially Paid',
        });
      });
    }
  }

  await t.test('summary keeps a consistent snapshot while a payment commits', async (subtest) => {
    const invoice = await seedInvoice(parties, 9000, '2025-09-11');
    const summary = () => api('/summary');
    const before = expectStatus(await summary(), 200).data;
    const during = await dashboardAcrossPayment(subtest, Invoice, summary,
      (pipeline) => Boolean(pipeline.at(-1).$group?.totalBilledPaise),
      () => pay(invoice, 9000, 'summary-snapshot', { paymentDate: '2025-09-11' }));
    assert.deepEqual(during, before);
    const after = expectStatus(await summary(), 200).data;
    assert.equal(after.totalCollectedPaise, before.totalCollectedPaise + 9000);
    assert.equal(after.totalOutstandingPaise, before.totalOutstandingPaise - 9000);
    assert.equal(after.paidInvoices, before.paidInvoices + 1);
    assert.equal(after.successfulPaymentCount, before.successfulPaymentCount + 1);
  });

  await t.test('analytics trends and invoice states share the same snapshot during a payment', async (subtest) => {
    const invoice = await seedInvoice(parties, 9000, '2025-09-12');
    const analytics = () => api('/analytics?from=2025-09-12&to=2025-09-12');
    const before = expectStatus(await analytics(), 200).data;
    const during = await dashboardAcrossPayment(subtest, Invoice, analytics,
      (pipeline) => Boolean(pipeline[0].$match?.issuedAt),
      () => pay(invoice, 9000, 'analytics-snapshot', { paymentDate: '2025-09-12' }));
    assert.deepEqual(during, before);
    assert.deepEqual(during.trends, [{ period: '2025-09-12', billedPaise: 9000, collectedPaise: 0 }]);
    const after = expectStatus(await analytics(), 200).data;
    assert.deepEqual(after.trends, [{ period: '2025-09-12', billedPaise: 9000, collectedPaise: 9000 }]);
    assert.equal(after.recentInvoices[0].paymentStatus, 'Paid');
    assert.equal(after.recentPayments.length, 1);
  });

  await t.test('real aggregates preserve the largest safe integer and reject overflow', async () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const large = await seedInvoice(parties, maximum, '2025-09-21');
    const small = await seedInvoice(parties, 1, '2025-09-22');
    await Promise.all([
      seedPayment(large, maximum, '2025-09-23', 'Cash'),
      seedPayment(small, 1, '2025-09-24', 'Cash'),
    ]);
    const { data: exact } = expectStatus(await api('/analytics?from=2025-09-21&to=2025-09-21'), 200);
    assert.equal(exact.trends[0].billedPaise, maximum);
    const { data: exactCash } = expectStatus(await api('/analytics?from=2025-09-23&to=2025-09-23'), 200);
    assert.equal(exactCash.trends[0].collectedPaise, maximum);
    for (const path of [
      '/summary', '/analytics?from=2025-09-21&to=2025-09-22', '/analytics?from=2025-09-23&to=2025-09-24',
    ]) {
      assert.match(expectStatus(await api(path), 500).message, /supported integer range/i);
    }
  });

  const invoicePdfPath = (invoice) => '/invoices/' + (invoice._id ?? invoice.id) + '/pdf';
  const receiptPdfPath = (invoice, paymentId) => paymentPath(invoice) + '/' + paymentId + '/pdf';

  await t.test('PDFs use historical names and exact amounts without modifying invoices or payments', async () => {
    const history = await createParties({ historical: true, label: 'Original PDF Parties' });
    const charges = { consultationAmountPaise: 100000, additionalCharges: [{ description: 'Dummy screening', amountPaise: 25050 }] };
    const invoices = [];
    for (let run = 0; run < 3; run++) {
      invoices.push(expectStatus(await issue(await appointmentFor(history), charges), 201).data);
    }
    const [unpaidInvoice, partialInvoice, paidInvoice] = invoices;
    const voidInvoice = await seedInvoice(history, 125050, '2025-12-05', 'Void');
    const paidPart = expectStatus(await pay(partialInvoice, 50025, 'pdf-partial', {
      method: 'Bank Transfer', paymentDate: '2025-12-09', transactionReference: 'DUMMY-PDF-REFERENCE', remarks: 'Dummy receipt remarks',
    }), 201).data.payment;
    const paidWhole = expectStatus(await pay(paidInvoice, 125050, 'pdf-full'), 201).data.payment;
    const historicalPayment = await seedPayment(voidInvoice, 12550, '2025-12-06', 'Cash');

    await Promise.all([
      Patient.updateOne({ _id: history.patient._id }, { $set: { name: 'Current Patient Name' } }),
      Doctor.updateOne({ _id: history.doctor._id }, { $set: { name: 'Current Doctor Name' } }),
      Department.updateOne({ _id: history.department._id }, { $set: { name: 'Current Department Name' } }),
    ]);

    const ids = [unpaidInvoice, partialInvoice, paidInvoice, voidInvoice].map((invoice) =>
      new Invoice.base.Types.ObjectId(invoice._id));
    const financialRecords = () => Promise.all([
      db.collection(Invoice.collection.name).find({ _id: { $in: ids } }).sort({ _id: 1 }).toArray(),
      db.collection(Payment.collection.name).find({ invoice: { $in: ids } }).sort({ _id: 1 }).toArray(),
    ]);
    const before = await financialRecords();

    for (const [invoice, status, paidAmount, outstanding, receipt] of [
      [unpaidInvoice, 'Unpaid', 'INR 0.00', 'INR 1,250.50'],
      [partialInvoice, 'Partially Paid', 'INR 500.25', 'INR 750.25', paidPart.receiptNumber],
      [paidInvoice, 'Paid', 'INR 1,250.50', 'INR 0.00', paidWhole.receiptNumber],
      [voidInvoice, 'Void', 'INR 125.50', 'INR 0.00', historicalPayment.receiptNumber],
    ]) {
      const lines = pdfText(await api(invoicePdfPath(invoice)), 'invoice-' + invoice.invoiceNumber);
      assertPdfText(lines, [invoice.invoiceNumber, history.patient.name, history.doctor.name, history.department.name, '1 Dec 2025']);
      assert(lines.includes(status), 'Expected invoice status ' + status);
      assertPdfText(lines, ['Invoice totalINR 1,250.50', 'Amount paid' + paidAmount, 'Outstanding balance' + outstanding]);
      assert.doesNotMatch(lines.join(' '), /Current (Patient|Doctor|Department) Name|Dummy clinical details|555-010[01]/);
      if (receipt) assertPdfText(lines, [receipt]);
      else assert(lines.includes('No recorded payments.'));
      if (status === 'Void') assertPdfText(lines, ['Void invoice. No amount is due.']);
      else assertPdfText(lines, ['Consultation', 'Dummy screening', 'INR 250.50']);
    }

    const receipt = pdfText(await api(receiptPdfPath(partialInvoice, paidPart._id)), 'receipt-' + paidPart.receiptNumber);
    assertPdfText(receipt, [paidPart.receiptNumber, partialInvoice.invoiceNumber, history.patient.name, history.department.name,
      admin.name, 'INR 500.25', 'Bank Transfer', 'Successful', '9 Dec 2025', 'DUMMY-PDF-REFERENCE', 'Dummy receipt remarks']);
    assert.doesNotMatch(receipt.join(' '), /Current Patient Name|pdf-partial|@example\.test|Dummy clinical details/);

    const missing = new Invoice.base.Types.ObjectId().toString();
    for (const [path, expected] of [
      ['/invoices/invalid/pdf', 400],
      ['/invoices/invalid/payments/' + paidPart._id + '/pdf', 400],
      [receiptPdfPath(partialInvoice, 'invalid'), 400],
      [invoicePdfPath({ _id: missing }), 404],
      [receiptPdfPath({ _id: missing }, paidPart._id), 404],
      [receiptPdfPath(unpaidInvoice, paidPart._id), 404],
      [receiptPdfPath(partialInvoice, missing), 404],
    ]) expectStatus(await api(path), expected);

    assert.deepEqual(await financialRecords(), before);
    const details = expectStatus(await api('/invoices/' + partialInvoice._id), 200).data;
    assert.equal(details.paymentStatus, 'Partially Paid');
    assert.equal(details.outstandingBalancePaise, 75025);
    const payments = expectStatus(await api(paymentPath(partialInvoice)), 200);
    assert.equal(payments.data[0].receiptNumber, paidPart.receiptNumber);
  });

  await t.test('one PDF snapshot remains consistent while a second payment commits', async (subtest) => {
    const invoice = expectStatus(await issue(await appointmentFor(parties)), 201).data;
    const first = expectStatus(await pay(invoice, 3000, 'pdf-race-first'), 201).data.payment;
    const ready = deferred();
    const release = deferred();
    const aggregate = Invoice.aggregate;
    let gate = true;
    subtest.mock.method(Invoice, 'aggregate', function (pipeline, ...options) {
      const query = aggregate.call(this, pipeline, ...options);
      if (!gate || pipeline.at(-1).$lookup?.as !== 'history') return query;
      gate = false;
      const execute = query.exec.bind(query);
      query.exec = async (...args) => {
        const rows = await execute(...args);
        assert.equal(query.options.readConcern?.level, 'snapshot');
        ready.resolve();
        await release.promise;
        return rows;
      };
      return query;
    });

    const pending = api(invoicePdfPath(invoice));
    const settled = Promise.allSettled([pending]);
    try {
      await waitFor(ready.promise, 'The real PDF snapshot query must finish before the second payment.');
      const second = expectStatus(await pay(invoice, 7000, 'pdf-race-second'), 201).data.payment;
      release.resolve();
      const original = pdfText(await pending, 'invoice-' + invoice.invoiceNumber);
      assert(original.includes('Partially Paid'));
      assertPdfText(original, ['Invoice totalINR 100.00', 'Amount paidINR 30.00', 'Outstanding balanceINR 70.00', first.receiptNumber]);
      assert(!original.join('').includes(second.receiptNumber));

      const current = pdfText(await api(invoicePdfPath(invoice)), 'invoice-' + invoice.invoiceNumber);
      assert(current.includes('Paid'));
      assertPdfText(current, ['Invoice totalINR 100.00', 'Amount paidINR 100.00', 'Outstanding balanceINR 0.00', first.receiptNumber, second.receiptNumber]);
      await readPaymentState(invoice, { version: 2, count: 2, paid: 10000, status: 'Paid' });
    } finally {
      release.resolve();
      await settled;
    }
  });
});
