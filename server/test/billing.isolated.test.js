const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const { test } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const billing = require('../routes/billing');
const Appointment = require('../models/Appointment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const User = require('../models/User');
const HospitalSettings = require('../models/HospitalSettings');
const ActivityLog = require('../models/ActivityLog');

const objectId = () => new mongoose.Types.ObjectId();
const app = express();
app.use('/api/billing', billing);

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function mockHospitalIssuer(t) {
  const issuer = { name: 'Synthetic MediFlow Hospital', address: 'Test Road',
    phone: '9876543210', email: 'billing@example.test' };
  t.mock.method(HospitalSettings, 'findById', (id) => {
    assert.equal(String(id), String(HospitalSettings.singletonId));
    return { lean() { return this; }, session(session) { assert(session); return Promise.resolve(issuer); } };
  });
}

function mockActivitySave(t) {
  t.mock.method(ActivityLog.prototype, 'save', async function (options) {
    assert(options?.session);
    return this;
  });
}

// Drive the real Express router and JSON parser through in-memory streams.
function request(path, { method = 'GET', token, body, contentType = 'application/json' } = {}) {
  const chunks = [];
  const socket = new Duplex({
    read() {},
    write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); },
  });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = '/api/billing' + path;
  if (token) req.headers.authorization = 'Bearer ' + token;
  if (body !== undefined) {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    req.headers['content-type'] = contentType;
    req.headers['content-length'] = String(Buffer.byteLength(data));
    req.push(data);
  }
  req.push(null);
  req.complete = true;

  const res = new ServerResponse(req);
  res.assignSocket(socket);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(method + ' ' + path + ' timed out.')), 3000);
    res.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    res.on('finish', () => {
      clearTimeout(timeout);
      try {
        const raw = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode, body: JSON.parse(raw.split('\r\n\r\n')[1]) });
      } catch (error) {
        reject(error);
      }
    });
    app(req, res);
  });
}

test('isolated billing API checks', async (t) => {
  mockHospitalIssuer(t);
  mockActivitySave(t);
  t.mock.method(mongoose.connection, 'transaction', async (run, options) => {
    assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return run({});
  });
  const secret = randomBytes(32);
  process.env.JWT_SECRET = secret.toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });

  const accounts = [
    { _id: objectId(), role: 'admin', isActive: true },
    { _id: objectId(), role: 'admin', isActive: false },
    { _id: objectId(), role: 'patient' },
    { _id: objectId(), role: 'doctor' },
  ];
  const tokens = accounts.map((account) => jwt.sign(
    { sub: account._id.toString(), role: account.role }, secret.toString('hex'), { expiresIn: '1h' }
  ));
  const [adminToken, inactiveToken, patientToken, doctorToken] = tokens;
  t.mock.method(User, 'findById', async (id) =>
    accounts.find((account) => account._id.equals(id))
  );

  const patient = { _id: objectId(), name: 'Dummy patient', isArchived: true, phone: '555-0100' };
  const doctor = { _id: objectId(), name: 'Dummy doctor', isActive: false, consultationFee: 250 };
  const department = { _id: objectId(), name: 'Dummy department', isActive: false };
  const appointment = {
    _id: objectId(), appointmentDate: new Date('2026-01-12T00:00:00Z'),
    status: 'Completed', patient, doctor, department, consultationNotes: 'Dummy notes should never be returned.',
  };
  const body = {
    appointmentId: appointment._id.toString(),
    consultationAmountPaise: 17500,
    additionalCharges: [{ description: '  Dummy service  ', amountPaise: 1250 }],
  };
  let appointmentResult = appointment;
  let existingInvoice = false;
  let failIndex = true;
  let indexAttempts = 0;
  let createCalls = 0;
  let simulateNumberCollision = true;
  let storedInvoice;
  let lastFields;
  let firstInvoiceNumber;

  t.mock.method(Appointment, 'findById', () => ({
    select(projection) {
      assert.equal(projection, 'patient doctor department appointmentDate status');
      return this;
    },
    populate(fields) {
      assert.deepEqual(fields.map(({ path, select }) => [path, select]), [
        ['patient', 'name'], ['doctor', 'name'], ['department', 'name'],
      ]);
      return this;
    },
    async lean() { return appointmentResult; },
  }));
  t.mock.method(Invoice, 'exists', async () => existingInvoice);
  t.mock.method(Invoice, 'createIndexes', async () => {
    indexAttempts++;
    if (failIndex) throw new Error('Dummy index failure');
  });
  t.mock.method(Invoice, 'create', async ([fields], { session }) => {
    assert(session);
    createCalls++;
    if (simulateNumberCollision) {
      simulateNumberCollision = false;
      firstInvoiceNumber = fields.invoiceNumber;
      throw Object.assign(new Error('Dummy invoice number collision'), {
        code: 11000, keyPattern: { invoiceNumber: 1 },
      });
    }
    if (storedInvoice) {
      throw Object.assign(new Error('Dummy appointment uniqueness conflict'), {
        code: 11000, keyPattern: { appointment: 1 },
      });
    }
    // Reserve the record synchronously to emulate a unique index with concurrent writes.
    storedInvoice = new Invoice(fields);
    lastFields = fields;
    await storedInvoice.validate();
    return [storedInvoice];
  });
  const create = (value = body, options = {}) =>
    request('/invoices', { method: 'POST', token: adminToken, body: value, ...options });

  await t.test('requires an active administrator for every billing endpoint', async () => {
    for (const [token, expected] of [
      [undefined, 401], ['invalid-jwt', 401], [inactiveToken, 403], [patientToken, 403], [doctorToken, 403],
    ]) {
      for (const [method, path] of [
        ['POST', '/invoices'], ['GET', '/invoices'],
        ['GET', '/invoices/' + objectId()], ['GET', '/eligible-appointments'],
      ]) {
        assert.equal((await request(path, { method, token, body: method === 'POST' ? body : undefined })).status, expected);
      }
    }
    assert.equal(createCalls, 0);
  });

  await t.test('validates amounts, field names, IDs and the local JSON limit', async () => {
    const malformed = [
      { ...body, patient: patient._id }, { ...body, totalAmountPaise: 100 },
      { ...body, appointmentId: 'not-an-id' }, { ...body, consultationAmountPaise: undefined },
      { ...body, consultationAmountPaise: '100' }, { ...body, consultationAmountPaise: -1 },
      { ...body, consultationAmountPaise: 0.5 }, { ...body, consultationAmountPaise: Number.MAX_SAFE_INTEGER + 1 },
      { ...body, consultationAmountPaise: Number.MAX_SAFE_INTEGER },
      { ...body, additionalCharges: null }, { ...body, additionalCharges: Array(21).fill(body.additionalCharges[0]) },
      { ...body, additionalCharges: [{ description: ' ', amountPaise: 20 }] },
      { ...body, additionalCharges: [{ description: 'x'.repeat(201), amountPaise: 20 }] },
      { ...body, additionalCharges: [{ description: 'Dummy', amountPaise: false }] },
      { ...body, additionalCharges: [{ description: 'Dummy', amountPaise: 20, type: 'Consultation' }] },
    ];
    for (const input of malformed) assert.equal((await create(input)).status, 400);
    assert.equal((await create('{broken')).status, 400);
    assert.equal((await request('/invoices', { method: 'POST', token: adminToken })).status, 400);
    assert.equal((await create(body, { contentType: 'text/plain' })).status, 415);
    assert.equal((await create({ ...body, padding: 'x'.repeat(17 * 1024) })).status, 413);
    assert.equal(createCalls, 0);
  });

  await t.test('handles missing and unfinished appointments and protects against duplicate invoices', async () => {
    appointmentResult = null;
    assert.equal((await create()).status, 404);
    appointmentResult = { ...appointment, status: 'Confirmed' };
    assert.equal((await create()).status, 409);
    appointmentResult = { ...appointment, patient: null };
    assert.equal((await create()).status, 409);
    appointmentResult = appointment;
    existingInvoice = true;
    assert.equal((await create()).status, 409);
    existingInvoice = false;
    assert.equal((await create()).status, 503);
    assert.equal(createCalls, 0);
    failIndex = false;

    const responses = await Promise.all([create(), create()]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal(indexAttempts, 2, 'concurrent requests share the successful index preparation');
    assert.notEqual(lastFields.invoiceNumber, firstInvoiceNumber);
    assert.equal(storedInvoice.paymentVersion, 0);
    await assert.rejects(new Invoice({ ...lastFields, paymentVersion: '1' }).validate(),
      (error) => Boolean(error.errors.paymentVersion));
    const { data } = responses.find(({ status }) => status === 201).body;
    assert(!Object.hasOwn(data, 'paymentVersion'));
    assert.equal(data.issuedBy, accounts[0]._id.toString());
    assert.equal(data.patient, patient._id.toString());
    assert.equal(data.doctor, doctor._id.toString());
    assert.equal(data.department, department._id.toString());
    assert.deepEqual(data.snapshot, {
      patientName: patient.name, doctorName: doctor.name, departmentName: department.name,
      appointmentDate: appointment.appointmentDate.toISOString(),
    });
    assert.equal(data.lineItems[1].description, 'Dummy service');
    assert.equal(data.totalAmountPaise, 18750);
    assert.equal(data.amountPaidPaise, 0);
    assert.equal(data.outstandingBalancePaise, 18750);
    assert.equal(data.paymentStatus, 'Unpaid');
    assert(!Object.hasOwn(data, 'consultationNotes'));
    assert(!Object.hasOwn(data.snapshot, 'phone'));
  });

  await t.test('returns historical details, derives payment states and bounds list queries', async () => {
    const row = storedInvoice.toObject();
    let aggregateResult;
    let pipeline;
    let databaseError;
    t.mock.method(Invoice, 'aggregate', async (stages) => {
      if (databaseError) throw databaseError;
      pipeline = stages;
      return aggregateResult;
    });
    const detail = () => request('/invoices/' + row._id, { token: adminToken });
    for (const [status, total, paid, paymentStatus, balance] of [
      ['Issued', 25000, 0, 'Unpaid', 25000],
      ['Issued', 25000, 5000, 'Partially Paid', 20000],
      ['Issued', 25000, 25000, 'Paid', 0],
      ['Issued', 0, 0, 'Paid', 0],
      ['Void', 25000, 5000, 'Void', 0],
      ['Issued', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 'Partially Paid', 1],
    ]) {
      aggregateResult = [{
        ...row, status, totalAmountPaise: total, amountPaidPaise: mongoose.Types.Decimal128.fromString(String(paid)),
        snapshot: { ...row.snapshot, phone: '555-0100' },
        lineItems: row.lineItems.map((item) => ({ ...item, consultationNotes: 'Dummy notes' })),
      }];
      const result = await detail();
      assert.equal(result.status, 200);
      assert.equal(result.body.data.snapshot.patientName, 'Dummy patient');
      assert(!Object.hasOwn(result.body.data.snapshot, 'phone'));
      assert(!Object.hasOwn(result.body.data.lineItems[0], 'consultationNotes'));
      assert.equal(result.body.data.paymentStatus, paymentStatus);
      assert.equal(result.body.data.amountPaidPaise, paid);
      assert.equal(result.body.data.outstandingBalancePaise, balance);
      assert.equal(pipeline[1].$lookup.from, Payment.collection.name);
      assert.equal(pipeline[1].$lookup.foreignField, 'invoice');
      assert.deepEqual(pipeline[1].$lookup.pipeline[0], { $match: { status: 'Successful' } });
    }
    aggregateResult = [{ ...row, amountPaidPaise: mongoose.Types.Decimal128.fromString('9007199254740992') }];
    assert.equal((await detail()).status, 500);
    aggregateResult = [];
    assert.equal((await detail()).status, 404);
    assert.equal((await request('/invoices/bad', { token: adminToken })).status, 400);

    for (const query of [
      'page=0', 'limit=101', 'search=x&search=y', 'paymentStatus=Pending',
      'from=2026-02-30', 'from=2026-02-10&to=2026-02-01', 'extra=1',
    ]) assert.equal((await request('/invoices?' + query, { token: adminToken })).status, 400);

    aggregateResult = [{ data: [{ ...row, amountPaidPaise: 10 }], count: [{ total: 11 }] }];
    const list = await request('/invoices?page=2&limit=5&search=dummy.*&paymentStatus=Partially%20Paid&from=2026-01-01&to=2026-01-31', { token: adminToken });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.pagination, { page: 2, limit: 5, total: 11, totalPages: 3 });
    assert.equal(list.body.data[0].paymentStatus, 'Partially Paid');
    assert.equal(pipeline[0].$match.issuedAt.$lt.toISOString(), '2026-02-01T00:00:00.000Z');
    const search = pipeline[0].$match.$or[0].invoiceNumber;
    assert(search.test('Dummy.*'));
    assert(!search.test('Dummy notes'));
    assert.equal(pipeline[3].$match.$expr.$eq[1], 'Partially Paid');
    assert.deepEqual(pipeline.at(-1).$facet.data.slice(1, 3), [{ $skip: 5 }, { $limit: 5 }]);

    await request('/invoices', { token: adminToken });
    assert.equal(pipeline[1].$facet.data[3].$lookup.from, Payment.collection.name);
    databaseError = Object.assign(new Error('Dummy database failure'), { name: 'MongoNetworkError' });
    assert.equal((await detail()).status, 503);
  });

  await t.test('eligible appointments expose only billing data and a safe suggested fee', async () => {
    let pipeline;
    const eligible = {
      _id: appointment._id, patient: { _id: patient._id, name: patient.name },
      doctor: { _id: doctor._id, name: doctor.name, consultationFee: 125.125 },
      department: { _id: department._id, name: department.name },
      appointmentDate: appointment.appointmentDate, startTime: '09:00', endTime: '09:30', type: 'In-Person',
    };
    t.mock.method(Appointment, 'aggregate', async (stages) => {
      pipeline = stages;
      return [{ data: [eligible], count: [{ total: 1 }] }];
    });

    const result = await request('/eligible-appointments?search=' + appointment._id + '&limit=10', { token: adminToken });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.pagination, { page: 1, limit: 10, total: 1, totalPages: 1 });
    const [data] = result.body.data;
    assert.equal(data.suggestedConsultationAmountPaise, 12513);
    assert.deepEqual(Object.keys(data.doctor), ['_id', 'name']);
    assert.deepEqual(pipeline[0], { $match: { status: 'Completed' } });
    assert(!Object.hasOwn(pipeline[1].$project, 'consultationNotes'));
    assert.equal(pipeline[2].$lookup.from, Invoice.collection.name);
    assert.deepEqual(pipeline[3], { $match: { 'existingInvoice.0': { $exists: false } } });
    assert.equal(pipeline.at(-2).$match.$or.at(-1)._id.toString(), appointment._id.toString());
    for (const stage of pipeline.filter((entry) => entry.$lookup)) {
      const projection = stage.$lookup.pipeline[0].$project;
      assert(!Object.hasOwn(projection, 'phone'));
      assert(!Object.hasOwn(projection, 'email'));
    }
    assert.equal((await request('/eligible-appointments?limit=101', { token: adminToken })).status, 400);
  });
});

test('isolated payment recording and history', async (t) => {
  mockHospitalIssuer(t);
  mockActivitySave(t);
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { delete process.env.JWT_SECRET; });

  const admin = { _id: objectId(), role: 'admin', name: 'Dummy Recorder', isActive: true };
  const otherAdmin = { _id: objectId(), role: 'admin', name: 'Other Dummy Recorder', isActive: true };
  const users = [
    admin, otherAdmin,
    { _id: objectId(), role: 'admin', isActive: false },
    { _id: objectId(), role: 'patient' },
    { _id: objectId(), role: 'doctor' },
  ];
  const tokenFor = (user) => jwt.sign({ sub: user._id.toString(), role: user.role }, secret, { expiresIn: '1h' });
  const token = tokenFor(admin);
  const invoiceId = objectId();
  const path = '/invoices/' + invoiceId + '/payments';
  const initialInvoice = { _id: invoiceId, invoiceNumber: 'INV-DUMMY', currency: 'INR', totalAmountPaise: 10000, status: 'Issued' };

  let invoice, payments, revision, heldLock, barrier, failure, attempts, retries, lockWrites;
  let failIndex = true;
  let indexCalls = 0;
  let historyPipeline;

  function reset(invoiceOverrides = {}) {
    invoice = { ...initialInvoice, ...invoiceOverrides };
    payments = [];
    revision = 0;
    heldLock = undefined;
    barrier = undefined;
    failure = undefined;
    attempts = 0;
    retries = 0;
    lockWrites = 0;
  }

  function raceNextTwoPayments() {
    barrier = { waiting: 0, ...deferred() };
  }

  function leanQuery(read) {
    return {
      select() { return this; },
      session(session) { return { lean: () => read(session) }; },
    };
  }

  function sumPaid(records) {
    return records.filter(({ status }) => status === 'Successful')
      .reduce((sum, payment) => sum + BigInt(payment.amountPaise), 0n);
  }

  function mockWriteConflict(waitFor) {
    return Object.assign(new Error('Simulated MongoDB write conflict'), { transient: true, waitFor });
  }

  reset();

  t.mock.method(User, 'findById', (id) => {
    const user = users.find(({ _id }) => _id.equals(id));
    return {
      then(resolve, reject) { return Promise.resolve(user).then(resolve, reject); },
      select(fields) { assert.equal(fields, 'name'); return this; },
      session(session) {
        assert(session);
        return { lean: async () => user ? { _id: user._id, name: user.name } : null };
      },
    };
  });
  t.mock.method(Payment, 'createIndexes', async () => {
    indexCalls++;
    if (failIndex) throw new Error('Simulated index creation failure');
  });
  t.mock.method(mongoose.connection, 'transaction', async (run, options) => {
    assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    for (let iteration = 0; iteration < 3; iteration++) {
      attempts++;
      const session = {
        invoice: invoice && { ...invoice }, payments: payments.slice(), revision, locked: false, replay: false,
      };
      try {
        const result = await run(session);
        if (failure === 'commit') throw new Error('Simulated commit failure');
        if (session.locked) {
          invoice = session.invoice;
          payments = session.payments;
          revision++;
        }
        if (failure === 'unknown-commit') {
          failure = undefined;
          throw Object.assign(new Error('Simulated unknown commit outcome'), {
            name: 'MongoNetworkError',
            hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult',
          });
        }
        return result;
      } catch (error) {
        if (!error.transient) throw error;
        retries++;
        await error.waitFor;
      } finally {
        if (heldLock?.owner === session) {
          heldLock.resolve();
          heldLock = undefined;
        }
      }
    }
    throw new Error('Simulated retry limit exceeded');
  });
  t.mock.method(Invoice, 'findById', (id) => leanQuery((session) =>
    session.invoice?._id.equals(id) ? session.invoice : null
  ));
  t.mock.method(Payment, 'findOne', (filter) => leanQuery((session) => {
    const existing = session.payments.find((payment) =>
      payment.invoice.equals(filter.invoice) && payment.idempotencyKey === filter.idempotencyKey
    );
    session.replay = Boolean(existing);
    return existing;
  }));
  t.mock.method(Invoice, 'updateOne', async (filter, update, { session }) => {
    assert(invoiceId.equals(filter._id));
    assert.equal(filter.status, 'Issued');
    assert.deepEqual(update, { $inc: { paymentVersion: 1 } });
    if (barrier && barrier.waiting < 2) {
      if (++barrier.waiting === 2) barrier.resolve();
      await barrier.promise;
    }
    if (heldLock && heldLock.owner !== session) throw mockWriteConflict(heldLock.promise);
    if (session.revision !== revision) throw mockWriteConflict();

    heldLock = { owner: session, ...deferred() };
    session.locked = true;
    session.invoice.paymentVersion = (session.invoice.paymentVersion ?? 0) + 1;
    lockWrites++;
    return { matchedCount: 1 };
  });
  t.mock.method(Payment, 'aggregate', (stages) => ({
    async session(session) {
      assert(session.locked || session.replay, 'Balance reads must follow the lock or a verified replay');
      assert(invoiceId.equals(stages[0].$match.invoice));
      assert.deepEqual(stages[1], { $match: { status: 'Successful' } });
      assert.deepEqual(stages[2].$group.paid, { $sum: { $toDecimal: { $toLong: '$amountPaise' } } });
      return [{ paid: mongoose.Types.Decimal128.fromString(String(sumPaid(session.payments))) }];
    },
  }));
  t.mock.method(Payment, 'create', async ([fields], { session }) => {
    assert(session.locked);
    if (failure === 'receipt') {
      failure = undefined;
      throw Object.assign(new Error('Simulated receipt collision'), { code: 11000, keyPattern: { receiptNumber: 1 } });
    }
    const doc = new Payment(fields);
    await doc.validate();
    session.payments.push(doc.toObject());
    if (failure === 'insert') throw new Error('Simulated insert failure');
    return [doc];
  });
  t.mock.method(Invoice, 'aggregate', (pipeline) => {
    historyPipeline = pipeline;
    return {
      async readConcern(level) {
        assert.equal(level, 'snapshot');
        if (!invoice?._id.equals(pipeline[0].$match._id)) return [];
        const stages = pipeline[2].$lookup.pipeline[0].$facet;
        const rows = [...payments]
          .sort((a, b) => b.paymentDate - a.paymentDate || b._id.toString().localeCompare(a._id.toString()))
          .slice(stages.data[1].$skip, stages.data[1].$skip + stages.data[2].$limit)
          .map((row) => ({
            ...row,
            recorder: users.filter(({ _id }) => _id.equals(row.recordedBy)).map(({ name }) => ({ name })),
          }));
        return [{
          ...invoice,
          history: [{ data: rows, count: [{ total: payments.length }], balance: [{ paid: sumPaid(payments) }] }],
        }];
      },
    };
  });

  const first = { amountPaise: 3500, method: 'UPI', idempotencyKey: 'payment-1' };
  const post = (body = first, options = {}) => request(path, { method: 'POST', token, body, ...options });
  const history = (query = '') => request(path + query, { token });

  await t.test('requires an active administrator and validates payment inputs and invoice IDs', async () => {
    for (const [credential, status] of [
      [undefined, 401], ['invalid-token', 401], ...users.slice(2).map((user) => [tokenFor(user), 403]),
    ]) {
      assert.equal((await post(first, { token: credential })).status, status);
      assert.equal((await request(path, { token: credential })).status, status);
    }
    for (const amountPaise of [0, -1, 0.1, '1', null, true, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal((await post({ ...first, amountPaise })).status, 400);
    }
    for (const input of [
      { method: 'Cheque' }, { idempotencyKey: ' ' }, { idempotencyKey: 'x'.repeat(129) },
      { transactionReference: 'x'.repeat(121) }, { remarks: { text: 'dummy' } }, { remarks: 'x'.repeat(501) },
      { paymentDate: '2025-02-30' }, { paymentDate: '2025-01-01T09:00:00+05:30' },
      { paymentDate: '2999-01-01' }, { status: 'Successful' }, { recordedBy: admin._id },
      { totalAmountPaise: 1 }, { outstandingBalancePaise: 0 },
    ]) {
      assert.equal((await post({ ...first, ...input })).status, 400);
    }
    assert.equal((await request('/invoices/bad/payments', { method: 'POST', token, body: first })).status, 400);
    assert.equal((await request('/invoices/bad/payments', { token })).status, 400);
    assert.equal((await post('{')).status, 400);
    assert.equal((await post({ ...first, extra: 'x'.repeat(17 * 1024) })).status, 413);
    assert.equal(indexCalls, 0);
    assert.equal(attempts, 0);
  });

  await t.test('requires unique indexes, supports partial and full payments and reads legacy counters as zero', async () => {
    reset();
    assert.equal((await post()).status, 503);
    assert.equal(attempts, 0);
    failIndex = false;

    const result = await post({ ...first, transactionReference: '  DEMO-001 ', remarks: ' Dummy note ', paymentDate: '2025-12-04' });
    assert.equal(result.status, 201);
    assert.equal(indexCalls, 2);
    assert.equal(invoice.paymentVersion, 1);
    assert.match(result.body.data.payment.receiptNumber, /^REC-\d{8}-[A-F0-9]{32}$/);
    assert.equal(result.body.data.payment.status, 'Successful');
    assert.equal(result.body.data.payment.currency, 'INR');
    assert.equal(result.body.data.payment.transactionReference, 'DEMO-001');
    assert.equal(result.body.data.payment.remarks, 'Dummy note');
    assert.deepEqual(result.body.data.payment.recordedBy, { _id: admin._id.toString(), name: admin.name });
    assert.equal(result.body.data.invoiceSummary.outstandingBalancePaise, 6500);
    assert.equal(result.body.data.invoiceSummary.paymentStatus, 'Partially Paid');

    const replay = await post({
      ...first, idempotencyKey: ' payment-1 ', transactionReference: 'DEMO-001',
      remarks: 'Dummy note', paymentDate: '2025-12-04T00:00:00Z',
    }, { token: tokenFor(otherAdmin) });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.replayed, true);
    assert.deepEqual(replay.body.data.payment, result.body.data.payment);
    assert.equal(lockWrites, 1);
    for (const change of [
      { amountPaise: 1 }, { method: 'Cash' }, { transactionReference: 'different' },
      { remarks: 'different' }, { paymentDate: '2025-12-05' },
    ]) {
      assert.equal((await post({
        ...first, transactionReference: 'DEMO-001', remarks: 'Dummy note', ...change,
      })).status, 409);
    }
    assert.equal(lockWrites, 1);

    const overpayment = await post({ amountPaise: 6501, method: 'Cash', idempotencyKey: 'too-much' });
    assert.equal(overpayment.status, 409);
    assert.match(overpayment.body.message, /outstanding/i);
    assert.equal(invoice.paymentVersion, 1);
    assert.equal(payments.length, 1);

    const full = { amountPaise: 6500, method: 'Bank Transfer', idempotencyKey: 'payment-2' };
    const paid = await post(full);
    assert.equal(paid.status, 201);
    assert.equal(paid.body.data.invoiceSummary.outstandingBalancePaise, 0);
    assert.equal(paid.body.data.invoiceSummary.paymentStatus, 'Paid');
    assert.equal(paid.body.data.payment.transactionReference, null);
    assert(!Number.isNaN(Date.parse(paid.body.data.payment.paymentDate)));
    const fullReplay = await post({ ...full, transactionReference: ' ', remarks: '' });
    assert.equal(fullReplay.status, 200);
    assert.deepEqual(fullReplay.body.data.payment, paid.body.data.payment);
    assert.equal(invoice.paymentVersion, 2);
    assert.equal(payments.length, 2);

    const rejected = await post({ ...full, idempotencyKey: 'payment-3' });
    assert.equal(rejected.status, 409);
    assert.match(rejected.body.message, /fully paid/i);
    assert.equal(invoice.paymentVersion, 2);
    assert.equal((await post({ ...full, method: 'Card' })).status, 409);
    assert.equal((await post(full)).status, 200);
  });

  await t.test('rejects Void invoices, missing invoices, malformed versions and zero outstanding balances', async () => {
    reset({ status: 'Void' });
    assert.equal((await post()).status, 409);
    assert.equal((await history()).body.invoiceSummary.paymentStatus, 'Void');
    assert.equal(lockWrites, 0);
    reset({ totalAmountPaise: 0 });
    assert.equal((await post()).status, 409);
    assert.equal(payments.length, 0);
    for (const paymentVersion of [-1, null, '0', 0.5, Number.MAX_SAFE_INTEGER]) {
      reset({ paymentVersion });
      assert.equal((await post()).status, 409);
      assert.equal(lockWrites, 0);
    }
    reset({ totalAmountPaise: Number.MAX_SAFE_INTEGER });
    const max = await post({ ...first, amountPaise: Number.MAX_SAFE_INTEGER });
    assert.equal(max.status, 201);
    assert.equal(max.body.data.invoiceSummary.outstandingBalancePaise, 0);
    assert.equal(max.body.data.invoiceSummary.amountPaidPaise, Number.MAX_SAFE_INTEGER);
    reset();
    invoice = null;
    assert.equal((await post()).status, 404);
    assert.equal((await history()).status, 404);
  });

  await t.test('rolls back failures after a write and retries receipt collisions', async () => {
    for (const phase of ['insert', 'commit']) {
      reset();
      failure = phase;
      assert.equal((await post()).status, 500);
      assert.equal(invoice.paymentVersion, undefined);
      assert.equal(payments.length, 0);
    }
    reset();
    failure = 'receipt';
    assert.equal((await post()).status, 201);
    assert.equal(attempts, 2);
    assert.equal(invoice.paymentVersion, 1);
    assert.equal(payments.length, 1);
  });

  await t.test('can recover the original receipt after an uncertain commit', async () => {
    reset();
    failure = 'unknown-commit';
    const uncertain = await post();
    assert.equal(uncertain.status, 503);
    assert.match(uncertain.body.message, /same idempotency key/i);
    assert.equal(payments.length, 1);
    const retry = await post();
    assert.equal(retry.status, 200);
    assert.equal(retry.body.data.payment.receiptNumber, payments[0].receiptNumber);
    assert.equal(invoice.paymentVersion, 1);
    assert.equal(payments.length, 1);
  });

  await t.test('simulated concurrent write conflicts cannot overpay or record duplicates', async () => {
    reset();
    raceNextTwoPayments();
    const results = await Promise.all([
      post({ ...first, amountPaise: 6000 }),
      post({ ...first, idempotencyKey: 'payment-2', amountPaise: 6000 }),
    ]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(retries, 1);
    assert.equal(invoice.paymentVersion, 1);
    assert.equal(payments.length, 1);
    assert.equal((await history()).body.invoiceSummary.outstandingBalancePaise, 4000);

    reset();
    raceNextTwoPayments();
    const matching = await Promise.all([post(first), post(first)]);
    assert.deepEqual(matching.map(({ status }) => status).sort(), [200, 201]);
    assert.equal(matching[0].body.data.payment._id, matching[1].body.data.payment._id);
    assert.equal(retries, 1);
    assert.equal(invoice.paymentVersion, 1);
    assert.equal(payments.length, 1);
  });

  await t.test('paginates all history newest first and sums only successful payments', async () => {
    reset();
    const old = await post({ ...first, method: 'Card', paymentDate: '2025-01-02' });
    const recent = await post({ ...first, idempotencyKey: 'payment-2', amountPaise: 2500, paymentDate: '2025-01-03' });
    assert.equal(old.status, 201);
    assert.equal(recent.status, 201);
    payments.push({
      ...payments[0], _id: objectId(), receiptNumber: 'REC-DUMMY-LEGACY', status: 'Pending',
      paymentDate: new Date('2025-01-04T00:00:00Z'),
    });

    const result = await history('?page=2&limit=1');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.pagination, { page: 2, limit: 1, total: 3, totalPages: 3 });
    assert.deepEqual(result.body.data, [recent.body.data.payment]);
    assert.equal(result.body.invoiceSummary.amountPaidPaise, 6000);
    assert.equal(result.body.invoiceSummary.outstandingBalancePaise, 4000);
    assert.equal(result.body.invoiceSummary.paymentStatus, 'Partially Paid');
    assert.deepEqual((await history()).body.data.map(({ status }) => status), ['Pending', 'Successful', 'Successful']);
    const lookup = historyPipeline[2].$lookup;
    assert.equal(lookup.from, Payment.collection.name);
    assert.equal(lookup.foreignField, 'invoice');
    assert.deepEqual(lookup.pipeline[0].$facet.data[0].$sort, { paymentDate: -1, _id: -1 });
    assert.deepEqual(lookup.pipeline[0].$facet.balance[0].$match, { status: 'Successful' });
    const recorder = lookup.pipeline[0].$facet.data[4].$lookup;
    assert.deepEqual(recorder.pipeline[0].$project, { name: 1 });
    assert.equal((await history('?limit=101')).status, 400);
    assert.equal((await history('?extra=1')).status, 400);

    // The receipt still identifies its recorder if the user no longer exists.
    users.splice(users.findIndex((user) => user._id.equals(admin._id)), 1);
    const missingRecorder = await request(path, { token: tokenFor(otherAdmin) });
    assert.deepEqual(missingRecorder.body.data[0].recordedBy, { _id: admin._id.toString(), name: null });
  });
});

test('isolated billing dashboard', async (t) => {
  const { runAnalyticsPipeline } = require('./helpers/billing-analytics-aggregate');
  const Patient = require('../models/Patient');
  const Doctor = require('../models/Doctor');
  const Department = require('../models/Department');
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { delete process.env.JWT_SECRET; });

  const admin = { _id: objectId(), role: 'admin', isActive: true };
  const users = [
    admin, { _id: objectId(), role: 'admin', isActive: false },
    { _id: objectId(), role: 'patient' }, { _id: objectId(), role: 'doctor' },
  ];
  const token = jwt.sign({ sub: admin._id.toString() }, secret);
  t.mock.method(User, 'findById', async (id) => users.find((user) => user._id.equals(id)));

  const collections = {};
  const models = [Invoice, Payment, Appointment];
  let currentSession;
  let queries = [];
  const setRows = (Model, rows) => { collections[Model.collection.name] = rows; };
  function clear() {
    for (const Model of [...models, Patient, Doctor, Department]) setRows(Model, []);
  }
  clear();

  t.mock.method(mongoose.connection, 'transaction', async (run, options) => {
    assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    currentSession = {};
    try {
      return await run(currentSession);
    } finally {
      currentSession = undefined;
    }
  });
  for (const Model of models) {
    t.mock.method(Model, 'aggregate', (pipeline) => ({
      async session(session) {
        assert.equal(session, currentSession);
        assert(session);
        queries.push(Model.modelName);
        return runAnalyticsPipeline(collections[Model.collection.name], pipeline, collections);
      },
    }));
  }

  const departmentA = { _id: objectId(), name: 'Dummy A' };
  const departmentB = { _id: objectId(), name: 'Dummy B', isActive: false };
  const patient = { _id: objectId(), name: 'Private test fixture', isArchived: true, phone: '555-0100' };
  const doctor = { _id: objectId(), name: 'Private clinician fixture', isActive: false };
  const when = (date) => new Date(date.length === 10 ? date + 'T00:00:00Z' : date);
  const makeInvoice = (number, amount, date, department = departmentA, status = 'Issued') => ({
    _id: objectId(), appointment: objectId(), patient: patient._id, doctor: doctor._id,
    invoiceNumber: 'INV-DUMMY-' + number, status, totalAmountPaise: amount,
    issuedAt: when(date), department: department._id,
    snapshot: { departmentName: department.name, patientName: patient.name, doctorName: doctor.name },
    consultationNotes: 'Dummy clinical note',
  });
  const makePayment = (number, invoice, amount, date, method = 'Cash', status = 'Successful') => ({
    _id: objectId(), invoice: invoice?._id ?? objectId(), receiptNumber: 'REC-DUMMY-' + number,
    status, amountPaise: amount, paymentDate: when(date), method,
    remarks: 'Dummy private payment note', transactionReference: 'Dummy private reference',
  });
  const summary = (query = '') => request('/summary' + query, { token });
  const analytics = (query = '?from=2026-01-01&to=2026-01-05') => request('/analytics' + query, { token });

  function seed() {
    const paid = makeInvoice(1, 10000, '2026-01-01');
    const partial = makeInvoice(2, 20000, '2026-01-03', departmentB);
    const unpaid = makeInvoice(3, 30000, '2026-01-03');
    const voided = makeInvoice(4, 40000, '2026-01-04', departmentB, 'Void');
    const older = makeInvoice(5, 8000, '2025-12-30');
    const invoices = [paid, partial, unpaid, voided, older];
    setRows(Invoice, invoices);
    setRows(Payment, [
      makePayment(1, paid, 4000, '2026-01-02'),
      makePayment(2, paid, 6000, '2026-01-03', 'UPI'),
      makePayment(3, partial, 5000, '2026-01-04T23:59:59.999Z', 'Card'),
      makePayment(4, partial, 2500, '2026-02-01', 'UPI'),
      makePayment(5, voided, 2000, '2026-01-04', 'Bank Transfer'),
      makePayment(6, older, 10000, '2026-01-02'),
      makePayment(7, null, 1000, '2026-01-03', 'UPI'),
      makePayment(8, unpaid, 1000, '2026-01-05', 'Card', 'Pending'),
    ]);
    const eligible = { _id: objectId(), status: 'Completed', patient: patient._id, doctor: doctor._id, department: departmentB._id };
    setRows(Appointment, [
      ...invoices.map((invoice) => ({ ...eligible, _id: invoice.appointment })),
      eligible,
      { ...eligible, _id: objectId(), status: 'Confirmed' },
      { ...eligible, _id: objectId(), patient: objectId() },
    ]);
    setRows(Patient, [patient]);
    setRows(Doctor, [doctor]);
    setRows(Department, [departmentA, departmentB]);
  }

  await t.test('rejects unauthorized access and invalid query options before reaching the database', async () => {
    queries = [];
    for (const [credential, status] of [
      [undefined, 401], ['invalid-token', 401],
      ...users.slice(1).map((user) => [jwt.sign({ sub: user._id.toString() }, secret), 403]),
    ]) {
      for (const path of ['/summary', '/analytics']) {
        assert.equal((await request(path, { token: credential })).status, status);
      }
    }
    assert.equal((await summary('?from=2026-01-01')).status, 400);
    for (const query of [
      '?interval=weekly', '?interval=monthly&interval=daily', '?from=2026-02-30', '?from=2026-02-01&to=2026-01-01',
      '?from=2026-01-01&to=2026-04-03', '?interval=monthly&from=2024-12-31&to=2026-12-01',
      '?recentLimit=21', '?recentLimit=0', '?unknown=1',
    ]) assert.equal((await analytics(query)).status, 400);
    assert.deepEqual(queries, []);
  });

  await t.test('returns zeros with no financial records', async () => {
    clear();
    const empty = await summary();
    assert.equal(empty.status, 200);
    assert.equal(empty.body.data.collectionRatePercent, 0);
    assert.equal(empty.body.data.eligibleCompletedAppointments, 0);
    assert(Object.values(empty.body.data).every((value) => value === 0));

    const activity = await analytics('?from=2026-01-01&to=2026-01-03');
    assert.equal(activity.status, 200);
    assert.deepEqual(activity.body.data.trends, [
      { period: '2026-01-01', billedPaise: 0, collectedPaise: 0 },
      { period: '2026-01-02', billedPaise: 0, collectedPaise: 0 },
      { period: '2026-01-03', billedPaise: 0, collectedPaise: 0 },
    ]);
    assert(activity.body.data.invoiceStatusDistribution.every(({ count }) => count === 0));
    assert(activity.body.data.paymentMethods.every(({ amountPaise, transactionCount }) => amountPaise === 0 && transactionCount === 0));
    assert.deepEqual(activity.body.data.recentPayments, []);
    assert.deepEqual(activity.body.data.recentInvoices, []);
  });

  await t.test('counts invoices once, preserves Void receipts and computes net outstanding and collection rate', async () => {
    seed();
    queries = [];
    const result = await summary();
    assert.equal(result.status, 200);
    assert.deepEqual(queries, ['Invoice', 'Payment', 'Appointment']);
    assert.deepEqual(result.body.data, {
      totalBilledPaise: 68000,
      collectedOnIssuedInvoicesPaise: 27500,
      collectedOnVoidInvoicesPaise: 2000,
      appliedToIssuedInvoicesPaise: 25500,
      totalOutstandingPaise: 42500,
      totalIssuedInvoices: 4,
      paidInvoices: 2,
      partiallyPaidInvoices: 1,
      unpaidInvoices: 1,
      voidInvoices: 1,
      totalCollectedPaise: 30500,
      unattributedCollectedPaise: 1000,
      successfulPaymentCount: 7,
      collectionRatePercent: 37.5,
      eligibleCompletedAppointments: 1,
    });
  });

  await t.test('groups issue dates, payment dates, current status, methods and historical departments separately', async () => {
    seed();
    queries = [];
    const result = await analytics('?from=2026-01-01&to=2026-01-05&recentLimit=2');
    assert.equal(result.status, 200);
    assert.deepEqual(queries, ['Invoice', 'Payment']);
    const { data } = result.body;
    assert.deepEqual(data.range, { from: '2026-01-01', to: '2026-01-05', interval: 'daily', timezone: 'UTC' });
    assert.deepEqual(data.trends, [
      { period: '2026-01-01', billedPaise: 10000, collectedPaise: 0 },
      { period: '2026-01-02', billedPaise: 0, collectedPaise: 14000 },
      { period: '2026-01-03', billedPaise: 50000, collectedPaise: 7000 },
      { period: '2026-01-04', billedPaise: 0, collectedPaise: 7000 },
      { period: '2026-01-05', billedPaise: 0, collectedPaise: 0 },
    ]);
    assert.deepEqual(data.invoiceStatusDistribution.map(({ count }) => count), [1, 1, 1, 1]);
    assert.deepEqual(data.paymentMethods, [
      { method: 'Cash', amountPaise: 14000, transactionCount: 2 },
      { method: 'UPI', amountPaise: 7000, transactionCount: 2 },
      { method: 'Card', amountPaise: 5000, transactionCount: 1 },
      { method: 'Bank Transfer', amountPaise: 2000, transactionCount: 1 },
    ]);
    assert.deepEqual(data.billedByDepartment.data.map(({ departmentName, amountPaise }) => [departmentName, amountPaise]), [
      ['Dummy A', 40000], ['Dummy B', 20000],
    ]);
    assert.deepEqual(data.collectedByDepartment.data.map(({ departmentName, amountPaise }) => [departmentName, amountPaise]), [
      ['Dummy A', 20000], ['Dummy B', 7000], ['Unattributed', 1000],
    ]);
    assert.equal(data.recentInvoices.length, 2);
    assert.equal(data.recentInvoices[0].status, 'Void');
    assert.equal(data.recentPayments.length, 2);
    assert.equal(data.recentPayments[0].receiptNumber, 'REC-DUMMY-3');
    assert.equal(data.recentPayments[1].invoiceStatus, 'Void');
    assert(!JSON.stringify(data).includes('Private'));
    assert(!JSON.stringify(data).includes('private'));
    assert(!JSON.stringify(data).includes('clinical note'));

    const issueDayOnly = await analytics('?from=2026-01-03&to=2026-01-03&recentLimit=2');
    const partial = issueDayOnly.body.data.recentInvoices.find(({ invoiceNumber }) => invoiceNumber === 'INV-DUMMY-2');
    assert.equal(partial.amountPaidPaise, 7500, 'Invoice state includes successful payments beyond the requested dates');
  });

  await t.test('fills calendar months, including partial endpoint months and months without activity', async () => {
    seed();
    const result = await analytics('?interval=monthly&from=2025-12-30&to=2026-03-02');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data.trends, [
      { period: '2025-12', billedPaise: 8000, collectedPaise: 0 },
      { period: '2026-01', billedPaise: 60000, collectedPaise: 28000 },
      { period: '2026-02', billedPaise: 0, collectedPaise: 2500 },
      { period: '2026-03', billedPaise: 0, collectedPaise: 0 },
    ]);
  });

  await t.test('bounds department results while retaining the remainder', async () => {
    clear();
    setRows(Invoice, Array.from({ length: 21 }, (_, index) => makeInvoice(index, index + 1, '2026-01-01', {
      _id: objectId(), name: 'Dummy Department ' + index,
    })));
    const result = await analytics();
    assert.equal(result.status, 200);
    assert.equal(result.body.data.billedByDepartment.limit, 20);
    assert.equal(result.body.data.billedByDepartment.data.length, 20);
    assert.equal(result.body.data.billedByDepartment.data[0].amountPaise, 21);
    assert.equal(result.body.data.billedByDepartment.otherAmountPaise, 1);
  });

  await t.test('rejects money totals outside the JSON safe integer range even across separate buckets', async () => {
    clear();
    const large = makeInvoice(0, Number.MAX_SAFE_INTEGER, '2026-01-01');
    setRows(Invoice, [large, makeInvoice(1, 1, '2026-01-02')]);
    assert.equal((await summary()).status, 500);
    assert.equal((await analytics()).status, 500);

    setRows(Invoice, [large]);
    setRows(Payment, [makePayment(1, large, Number.MAX_SAFE_INTEGER, '2026-01-02')]);
    const exact = await summary();
    assert.equal(exact.status, 200);
    assert.equal(exact.body.data.totalCollectedPaise, Number.MAX_SAFE_INTEGER);
    assert.equal(exact.body.data.collectionRatePercent, 100);

    setRows(Payment, [
      makePayment(1, large, Number.MAX_SAFE_INTEGER, '2026-01-04'),
      makePayment(2, large, 1, '2026-01-05'),
    ]);
    const overflow = await analytics();
    assert.equal(overflow.status, 500);
    assert.match(overflow.body.message, /supported integer range/i);
  });
});
