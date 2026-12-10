const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { overviewFixture } = require('./helpers/overview-fixture');
const { id, day } = require('./helpers/reporting-fixtures');
const { parseCsv, pdfPages } = require('./helpers/report-export-fixtures');

const enabled = process.env.MEDIFLOW_RUN_MONGO_INTEGRATION === '1';

test('report exports on a disposable MongoDB replica set', { skip: !enabled }, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const users = await models.User.create(['admin', 'doctor', 'patient', 'admin'].map((role, i) => ({
    role, name: 'Synthetic ' + role, email: `export-${i}@example.invalid`, password: 'synthetic-unused-hash', isActive: i !== 3,
  })));
  const token = (user, options) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET, options);
  const admin = token(users[0]);
  const range = 'from=2026-01-01&to=2026-01-03';
  const path = (type, query = 'format=csv&' + range) => '/reports/' + type + '/export?' + query;
  const pdfPath = (type) => path(type, 'format=pdf&' + range);
  const fetchReport = (route, bearer = admin, signal) => fetch(baseUrl + '/api/analytics' + route, {
    headers: bearer ? { Authorization: 'Bearer ' + bearer } : {}, signal,
  });
  const fixture = overviewFixture();
  const mapping = { patients: 'Patient', appointments: 'Appointment', invoices: 'Invoice', payments: 'Payment', doctors: 'Doctor',
    departments: 'Department', items: 'InventoryItem', suppliers: 'Supplier', batches: 'InventoryBatch',
    movements: 'StockMovement', operations: 'InventoryOperation' };
  for (const [key, model] of Object.entries(mapping)) {
    const rows = (fixture[key] ?? []).map((record, i) => ({
      ...record,
      ...(key === 'invoices' ? { appointment: id(50000 + i), paymentVersion: 0 } : {}),
      ...(key === 'payments' ? { recordedBy: users[0]._id, idempotencyKey: 'export-payment-' + i } : {}),
      ...(key === 'doctors' ? { userId: id(60000 + i) } : {}),
      ...(key === 'suppliers' ? { code: 'EXPORT-SUPPLIER-' + i } : {}),
      ...(key === 'movements' ? { movementNumber: 'EXPORT-MOVEMENT-' + i, operationId: 'EXPORT-OP-' + i } : {}),
      ...(key === 'operations' ? { operationNumber: 'EXPORT-OP-' + i, idempotencyKey: 'export-operation-' + i } : {}),
    }));
    if (key === 'invoices') for (const row of rows) row.snapshot.doctorName = ' \t=Anaïs,"quoted"\r\nHistorical';
    if (rows.length) await models[model].collection.insertMany(rows);
  }

  const rowFor = (rows, section, metric) => {
    const row = rows.find((entry) => entry.section === section && entry.metric === metric);
    assert.ok(row, section + ': ' + metric);
    return row;
  };
  const asPaise = (value) => BigInt(value.replace('.', ''));

  await t.test('all six downloads reconcile with stable Analytics reads without reporting writes or private fields', async () => {
    async function snapshot() {
      return Object.fromEntries(await Promise.all(Object.values(mapping).map(async (model) =>
        [model, await models[model].collection.find({}).sort({ _id: 1 }).toArray()])));
    }
    const before = await snapshot();
    const checks = {
      overview: (a, rows) => assert.equal(asPaise(rowFor(rows, 'Current financial snapshot', 'Total Outstanding').value), BigInt(a.currentSnapshot.financial.totalOutstandingPaise)),
      patients: (a, rows) => assert.equal(Number(rowFor(rows, 'Patient directory', 'Total').value), a.currentSnapshot.total),
      appointments: (a, rows) => assert.equal(Number(rowFor(rows, 'Scheduled outcomes', 'Completed').value), a.periodMetrics.completed),
      'clinical-activity': (a, rows) => assert.equal(Number(rowFor(rows, 'Clinical workload', 'Distinct Patients').value), a.periodMetrics.distinctPatients),
      financial: (a, rows) => {
        assert.equal(asPaise(rowFor(rows, 'Selected financial activity', 'Successful payments dated in the period, retaining payments on Void invoices').value), BigInt(a.periodMetrics.collectedPaise));
        assert.equal(asPaise(rowFor(rows, 'Current financial snapshot', 'Collected On Void Invoices').value), BigInt(a.currentSnapshot.collectedOnVoidInvoicesPaise));
        assert.ok(rows.some((row) => row.group === "'=Anaïs,\"quoted\"\r\nHistorical"));
      },
      inventory: (a, rows) => {
        assert.equal(asPaise(rowFor(rows, 'Current inventory snapshot', 'Valuation / physical Cost').value), BigInt(a.currentSnapshot.valuation.physicalCostPaise));
        assert.equal(asPaise(rowFor(rows, 'Current inventory snapshot', 'Valuation / usable Cost').value), BigInt(a.currentSnapshot.valuation.usableCostPaise));
      },
    };
    for (const [type, verify] of Object.entries(checks)) {
      const dashboard = await fetchReport('/' + type + '?' + range);
      assert.equal(dashboard.status, 200);
      const report = await fetchReport(path(type));
      const bytes = Buffer.from(await report.arrayBuffer());
      assert.equal(report.status, 200, bytes.toString());
      assert.equal(report.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.equal(report.headers.get('content-length'), String(bytes.length));
      assert.equal(report.headers.get('cache-control'), 'private, no-store');
      assert.equal(report.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(report.headers.get('content-disposition'), `attachment; filename="mediflow-${type}-2026-01-01-to-2026-01-03.csv"`);
      assert.deepEqual([...bytes.subarray(0, 3)], [239, 187, 191]);
      const body = bytes.toString('utf8');
      assert.doesNotMatch(body, /PRIVATE|DUMMY-INV|DUMMY-RECEIPT|EXPORT-MOVEMENT|\b[0-9a-f]{24}\b/);
      const data = await dashboard.json();
      verify(data, parseCsv(body));
      const pdf = await fetchReport(pdfPath(type));
      const pdfBytes = Buffer.from(await pdf.arrayBuffer());
      assert.equal(pdf.status, 200);
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.equal(pdf.headers.get('content-length'), String(pdfBytes.length));
      assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
      assert.equal(pdf.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(pdf.headers.get('content-disposition'), `attachment; filename="mediflow-${type}-2026-01-01-to-2026-01-03.pdf"`);
      const pages = pdfPages(pdfBytes);
      const content = pages.join('\n');
      assert.match(content, /Report limitations/);
      assert.doesNotMatch(content, /PRIVATE|DUMMY-INV|DUMMY-RECEIPT|EXPORT-MOVEMENT|\b[0-9a-f]{24}\b/);
      const inr = (amount) => {
        const paise = BigInt(amount);
        return 'INR ' + (paise / 100n).toLocaleString('en-IN') + '.' + String(paise % 100n).padStart(2, '0');
      };
      if (type === 'financial') assert.ok(content.includes(inr(data.periodMetrics.collectedPaise)));
      if (type === 'inventory') assert.ok(content.includes(inr(data.currentSnapshot.valuation.physicalCostPaise)));
    }
    assert.deepEqual(await snapshot(), before);
  });

  await t.test('real auth, date and interval failures use JSON without attachment headers', async () => {
    const expired = token(users[0], { expiresIn: -60 });
    const cases = [
      [path('overview'), null, 401], [path('overview'), 'bad', 401], [path('overview'), expired, 401],
      ...users.slice(1).flatMap((user) => [[path('overview'), token(user), 403], [pdfPath('overview'), token(user), 403]]),
      [pdfPath('overview'), null, 401], [pdfPath('overview'), 'bad', 401], [pdfPath('overview'), expired, 401],
      [path('financial', 'format=pdf&interval=weekly'), admin, 400],
      [path('unknown'), admin, 404], [path('financial', 'format=csv&interval=weekly'), admin, 400],
      [path('inventory', 'format=xlsx'), admin, 400], [path('overview', 'format=csv&format=csv'), admin, 400],
      [path('patients', 'format=csv&from=2026-02-30&to=2026-03-01'), admin, 400],
      [path('patients', 'format=csv&from=2026-01-01'), admin, 400],
      [path('patients', 'format=csv&from[bad]=true'), admin, 400],
    ];
    for (const [route, bearer, status] of cases) {
      const response = await fetchReport(route, bearer);
      assert.equal(response.status, status);
      assert.equal(response.headers.get('content-disposition'), null);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal((await response.json()).success, false);
    }
    const weekly = await fetchReport(path('patients', 'format=csv&interval=weekly&' + range));
    assert.equal(weekly.status, 200);
    const rows = parseCsv(await weekly.text());
    assert.equal(rows.find((row) => row.section === 'Trends').bucket, '2025-12-29');
  });

  await t.test('concurrent insert leaves exported directory and selected activity in one snapshot', async () => {
    const Model = models.Patient;
    const original = Model.aggregate;
    const prior = await Model.countDocuments();
    let inserted = false;
    let session;
    Model.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        session = this.options.session;
        if (!inserted && pipeline[0].$match?.createdAt) {
          inserted = true;
          await Model.collection.insertOne({ name: 'PRIVATE', createdAt: day('2026-01-02') });
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    try {
      const response = await fetchReport(pdfPath('patients'));
      assert.equal(response.status, 200);
      const content = pdfPages(Buffer.from(await response.arrayBuffer())).join('\n');
      assert.match(content, new RegExp('Registered profiles\\n' + prior + '\\n'));
      assert.match(content, /Registrations\n3\n/);
      assert.equal(await Model.countDocuments(), prior + 1);
      assert.ok(inserted);
      assert.equal(session.hasEnded, true);
    } finally { Model.aggregate = original; }
  });

  await t.test('real execution limit and disconnect cancel aggregate reads and end sessions', async () => {
    const Model = models.Patient;
    const original = Model.aggregate;
    let session, signal, errorCode, started;
    let stressLimit = true;
    Model.aggregate = function (pipeline, ...args) {
      const query = original.call(this, [{ $set: { stress: { $range: [0, 1000000] } } }, { $unwind: '$stress' }, ...pipeline], ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        session = this.options.session;
        signal = this.options.signal;
        if (stressLimit) this.option({ maxTimeMS: 1 });
        started?.();
        try { return await exec.apply(this, execArgs); }
        catch (error) { errorCode = error.code; throw error; }
      };
      return query;
    };
    const before = await Model.countDocuments();
    try {
      const timeout = await fetchReport(pdfPath('patients'));
      assert.equal(errorCode, 50);
      assert.equal(timeout.status, 503);
      assert.equal(timeout.headers.get('content-disposition'), null);
      assert.doesNotMatch(await timeout.text(), /Mongo|stack/);
      assert.equal(session.hasEnded, true);

      stressLimit = false;
      const controller = new AbortController();
      const invoked = new Promise((resolve) => { started = resolve; });
      const response = fetchReport(pdfPath('patients'), admin, controller.signal);
      response.catch(() => {});
      await Promise.race([invoked, delay(2000).then(() => { throw new Error('Export aggregate did not start'); })]);
      controller.abort();
      await assert.rejects(response, { name: 'AbortError' });
      for (let i = 0; i < 300 && !session.hasEnded; i++) await delay(10);
      assert.equal(signal.aborted, true);
      assert.equal(session.hasEnded, true);
      assert.equal(await Model.countDocuments(), before);
    } finally { Model.aggregate = original; }
  });

  await t.test('unsupported PDF text fails explicitly while CSV preserves Unicode', async () => {
    await models.Invoice.collection.updateMany({}, { $set: { 'snapshot.doctorName': 'नाम' } });
    const pdf = await fetchReport(pdfPath('financial'));
    assert.equal(pdf.status, 422);
    assert.equal(pdf.headers.get('content-disposition'), null);
    const failure = await pdf.json();
    assert.match(failure.message, /PDF font/);
    assert.doesNotMatch(failure.message, /नाम/);
    const csv = await fetchReport(path('financial'));
    assert.equal(csv.status, 200);
    assert.ok(parseCsv(await csv.text()).some((row) => row.group === 'नाम'));
  });

  await t.test('invalid financial amounts fail without a successful download', async () => {
    await models.Invoice.collection.updateOne({ _id: fixture.invoices[0]._id }, { $set: { totalAmountPaise: -1 } });
    const response = await fetchReport(path('financial'));
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.deepEqual(await response.json(), { success: false, message: 'Unable to generate this report. The source data may be incomplete or outside supported limits.' });
  });
});
