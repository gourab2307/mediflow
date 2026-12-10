const assert = require('node:assert/strict');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const enabled = process.env.MEDIFLOW_RUN_MONGO_INTEGRATION === '1';
test('real MongoDB Analytics across Patient, Appointment, Clinical, Financial and Inventory domains', { skip: !enabled }, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const { Patient, Appointment, PatientLifecycleEvent, User, Doctor, Department } = models;
  const admin = await User.create({ name: 'Synthetic administrator', email: 'analytics@example.invalid', password: 'synthetic-unused-hash', role: 'admin' });
  const token = jwt.sign({ sub: admin.id }, process.env.JWT_SECRET);
  const day = (text) => new Date(text.length === 10 ? text + 'T00:00:00Z' : text);
  async function get(domain, query = 'from=2026-01-01&to=2026-01-03') {
    const response = await fetch(baseUrl + '/api/analytics/' + domain + '?' + query, { headers: { Authorization: 'Bearer ' + token } });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return body;
  }
  const reset = async () => {
    await Patient.collection.deleteMany({});
    await Appointment.collection.deleteMany({});
    await PatientLifecycleEvent.collection.deleteMany({});
  };
  await t.test('empty real pipelines produce zero populations and null rates', async () => {
    const p = await get('patients');
    const a = await get('appointments');
    const clinical = await get('clinical-activity');
    assert.equal(clinical.periodMetrics.scheduled, 0);
    assert.equal(clinical.currentSnapshot.doctors.total, 0);
    assert.equal(clinical.periodMetrics.completionRate.percentage, null);
    assert.equal(p.currentSnapshot.total, 0);
    assert.equal(p.periodMetrics.firstCompleted, 0);
    assert.equal(a.periodMetrics.scheduled, 0);
    assert.equal(a.periodMetrics.completionRate.percentage, null);
  });
  await t.test('real distinct/history pipelines, archived legacy profiles and UTC boundary dates', async () => {
    const inserted = await Patient.collection.insertMany([
      { gender: 'Male', age: 17, createdAt: day('2025-12-01'), name: 'PRIVATE' },
      { isArchived: true, gender: 'Female', age: 18, createdAt: day('2026-01-01') },
      { isArchived: false, gender: 'Other', age: 61, createdAt: day('2026-01-03T23:59:59.999Z') },
      { age: '20', gender: 'invalid', createdAt: day('2026-01-04') },
    ]);
    const ids = Object.values(inserted.insertedIds);
    const a = (patient, date, status = 'Completed') => ({ patient, status, appointmentDate: day(date), createdAt: day('2025-12-20'), type: 'In-Person', reason: 'PRIVATE' });
    await Appointment.collection.insertMany([
      a(ids[0], '2025-12-31'), a(ids[0], '2026-01-01'), a(ids[0], '2026-01-02'),
      a(ids[1], '2026-01-02'), a(ids[1], '2026-01-03'), a(ids[2], '2026-01-03', 'Pending'),
      a(ids[3], '2026-01-02'), { patient: ids[3], status: 'Completed', appointmentDate: 'invalid' },
      a(null, '2026-01-01'), a(ids[2], '2026-01-04'),
    ]);
    await PatientLifecycleEvent.collection.insertMany([
      { action: 'Archive', createdAt: day('2026-01-01') }, { action: 'Reactivate', createdAt: day('2026-01-03') },
    ]);
    const p = await get('patients');
    assert.deepEqual([p.currentSnapshot.total, p.currentSnapshot.active, p.currentSnapshot.archived], [4, 3, 1]);
    assert.deepEqual([p.periodMetrics.registrations, p.periodMetrics.archiveEvents, p.periodMetrics.reactivateEvents], [2, 1, 1]);
    assert.deepEqual([p.periodMetrics.scheduled, p.periodMetrics.completed, p.periodMetrics.firstCompleted, p.periodMetrics.returning, p.periodMetrics.unclassifiedCompletedPatients], [4, 3, 1, 1, 1]);
    assert.equal(p.dataQuality.missingCompletedPatientReferences, 1);
    assert.equal(p.breakdowns.ageBands.Unknown, 1);
    assert.ok(!JSON.stringify(p).includes('PRIVATE'));
    for (const interval of ['weekly', 'monthly']) {
      const grouped = await get('patients', 'from=2026-01-02&to=2026-02-03&interval=' + interval);
      assert.equal(grouped.periodMetrics.registrations, 2);
      assert.equal(grouped.trends[0].metrics.registrations, 2);
      assert.equal(grouped.trends.at(-1).metrics.registrations, 0);
    }
  });
  await t.test('current status/type reconciliation, bookings versus schedule and Monday/month grouping', async () => {
    await reset();
    const statuses = ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'invalid'];
    await Appointment.collection.insertMany(statuses.map((status, i) => ({ status, type: i === 5 ? 'invalid' : 'In-Person',
      appointmentDate: day('2026-01-03'), createdAt: day(i < 2 ? '2026-01-01' : '2025-12-31') })));
    const a = await get('appointments');
    assert.equal(a.periodMetrics.booked, 2);
    assert.equal(a.periodMetrics.scheduled, 6);
    assert.deepEqual(Object.values(a.breakdowns.outcomes), [1, 1, 1, 1, 1, 1]);
    assert.deepEqual(a.breakdowns.types, { 'In-Person': 5, Teleconsultation: 0, Unknown: 1 });
    assert.equal(a.periodMetrics.completionRate.percentage, 16.67);
    assert.equal(a.periodMetrics.finalizedCompletionRate.percentage, 33.33);
    for (const interval of ['weekly', 'monthly']) {
      const result = await get('appointments', 'from=2026-01-02&to=2026-02-03&interval=' + interval);
      assert.equal(result.trends[0].period, interval === 'weekly' ? '2025-12-29' : '2026-01');
      assert.equal(result.trends.reduce((n, r) => n + r.metrics.scheduled, 0), 6);
      assert.equal(result.trends.at(-1).metrics.scheduled, 0);
    }
  });
  await t.test('patient demographics and registration remain in one snapshot during a concurrent insert', async () => {
    await reset();
    await Patient.collection.insertOne({ gender: 'Male', age: 20, createdAt: day('2026-01-01') });
    const original = Patient.aggregate;
    let inserted = false;
    Patient.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!inserted && pipeline[0].$match?.createdAt) {
          inserted = true;
          await Patient.collection.insertOne({ gender: 'Female', age: 30, createdAt: day('2026-01-02') });
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('patients'); } finally { Patient.aggregate = original; }
    assert.equal(inserted, true);
    assert.equal(result.currentSnapshot.total, 1);
    assert.equal(result.periodMetrics.registrations, 1);
    const fresh = await get('patients');
    assert.equal(fresh.currentSnapshot.total, 2);
    assert.equal(fresh.periodMetrics.registrations, 2);
  });
  await t.test('booking and scheduled populations remain in one snapshot during a concurrent insert', async () => {
    await reset();
    const fixture = { createdAt: day('2026-01-01'), appointmentDate: day('2026-01-02'), status: 'Completed', type: 'In-Person' };
    await Appointment.collection.insertOne(fixture);
    const original = Appointment.aggregate;
    let inserted = false;
    Appointment.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!inserted && pipeline[0].$match?.appointmentDate) {
          inserted = true;
          const { _id, ...copy } = fixture;
          await Appointment.collection.insertOne(copy);
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('appointments'); } finally { Appointment.aggregate = original; }
    assert.equal(inserted, true);
    assert.equal(result.periodMetrics.booked, 1);
    assert.equal(result.periodMetrics.scheduled, 1);
    const fresh = await get('appointments');
    assert.equal(fresh.periodMetrics.scheduled, 2);
    assert.equal(fresh.periodMetrics.booked, 2);
    assert.ok(db.databaseName.startsWith('mediflow_integration_'));
  });
  await t.test('real clinical directories, historical attribution, distinct references and status reconciliation', async () => {
    await reset();
    const mongoose = require('mongoose');
    const oid = () => new mongoose.Types.ObjectId();
    const [d1, d2, d3, d4, d5, a, b, c, p1, p2, u1, u2, missingDoctor, missingDepartment] = Array.from({ length: 14 }, oid);
    await User.collection.insertMany([
      { _id: u1, role: 'doctor', isActive: false, email: 'clinical-inactive@example.invalid' },
      { _id: u2, role: 'doctor', isActive: true, email: 'clinical-active@example.invalid' },
    ]);
    await Doctor.collection.insertMany([
      { _id: d1, name: 'Same professional name', userId: u1, isActive: false, department: b, phone: 'PRIVATE' },
      { _id: d2, name: 'Same professional name', userId: u2, isActive: true, department: b },
      { _id: d3, name: 'Legacy profile', userId: oid() },
      { _id: d4, name: 'Inconsistent account', userId: admin._id, isActive: true },
      { _id: d5, name: 'Missing account reference' },
    ]);
    await Department.collection.insertMany([
      { _id: a, name: 'Historical department', isActive: false },
      { _id: b, name: 'Current department', isActive: true }, { _id: c, name: 'Legacy department' },
    ]);
    await Patient.collection.insertOne({ _id: p1, isArchived: true, name: 'PRIVATE' });
    const app = (doctor, department, patient, status = 'Completed', when = '2026-01-02') =>
      ({ doctor, department, patient, status, appointmentDate: day(when), reason: 'PRIVATE' });
    await Appointment.collection.insertMany([
      app(d1, a, p1), app(d1, a, p1), app(d2, b, p1, 'Pending'),
      app(d2, b, p2, 'Confirmed', '2026-01-03T23:59:59.999Z'), app(d2, b, p2, 'Cancelled'), app(d2, b, p2, 'Rejected'),
      app(missingDoctor, missingDepartment, p1, 'invalid'), app(null, null, null), app('bad', 'bad', 'bad', 'Pending'),
      app(d1, a, p1, 'Pending', '2025-12-31T23:59:59.999Z'), app(d1, a, p1, 'Pending', '2026-01-04'),
    ]);
    const result = await get('clinical-activity');
    const snapshot = result.currentSnapshot;
    assert.deepEqual([snapshot.doctors.total, snapshot.doctors.active, snapshot.doctors.inactive, snapshot.doctors.unknownStatus], [5, 2, 1, 2]);
    assert.deepEqual(snapshot.doctors.linkedAccounts, { active: 1, inactive: 1, unknownStatus: 0, missingReference: 1, missingAccount: 1, roleMismatch: 1, activityMismatch: 0 });
    assert.deepEqual(snapshot.departments, { total: 3, active: 1, inactive: 1, unknownStatus: 1 });
    assert.equal(result.periodMetrics.scheduled, 9);
    assert.equal(result.periodMetrics.distinctPatients, 2);
    assert.equal(result.periodMetrics.distinctCompletedPatients, 1);
    assert.deepEqual(result.breakdowns.outcomes, { Pending: 2, Confirmed: 1, Completed: 3, Cancelled: 1, Rejected: 1, Unknown: 1 });
    const first = result.breakdowns.doctors.rows.find((r) => r.id === d1.toString());
    const second = result.breakdowns.doctors.rows.find((r) => r.id === d2.toString());
    assert.equal(first.name, second.name);
    assert.notEqual(first.id, second.id);
    assert.equal(first.directoryStatus, 'inactive');
    assert.equal(first.scheduled, 2);
    assert.equal(first.distinctPatients, 1);
    assert.equal(first.distinctCompletedPatients, 1);
    assert.equal(first.completionRate.percentage, 100);
    assert.equal(second.completionRate.percentage, 0);
    assert.equal(second.distinctPatients, 2);
    assert.equal(result.breakdowns.departments.rows.find((r) => r.id === a.toString()).scheduled, 2);
    for (const dimension of ['doctors', 'departments']) {
      assert.equal(result.breakdowns[dimension].diagnostics.missingOrInvalidReferenceAppointments, 2);
      assert.equal(result.breakdowns[dimension].diagnostics.danglingReferenceAppointments, 1);
      assert.equal(result.breakdowns[dimension].rows.reduce((sum, r) => sum + r.scheduled, 0), 9);
    }
    const historical = await get('clinical-activity', 'from=2020-01-01&to=2020-01-03');
    assert.deepEqual(historical.currentSnapshot.doctors, snapshot.doctors);
    assert.deepEqual(historical.currentSnapshot.departments, snapshot.departments);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    assert.ok(!JSON.stringify(result).includes(p1.toString()));
    assert.ok(!JSON.stringify(result).includes(u1.toString()));
    for (const interval of ['weekly', 'monthly']) {
      const grouped = await get('clinical-activity', 'from=2026-01-01&to=2026-02-03&interval=' + interval);
      assert.equal(grouped.trends[0].period, interval === 'weekly' ? '2025-12-29' : '2026-01');
      assert.equal(grouped.trends.reduce((n, r) => n + r.metrics.scheduled, 0), 10);
      assert.equal(grouped.trends.at(-1).metrics.scheduled, 0);
    }
    assert.equal((await fetch(baseUrl + '/api/analytics/clinical-activity')).status, 401);
  });
  await t.test('real clinical ranking bounds reconcile Other without adding distinct patient counts', async () => {
    await reset();
    const mongoose = require('mongoose');
    const patient = new mongoose.Types.ObjectId();
    await Appointment.collection.insertMany(Array.from({ length: 25 }, () => ({
      doctor: new mongoose.Types.ObjectId(), department: new mongoose.Types.ObjectId(), patient,
      status: 'Completed', appointmentDate: day('2026-01-01'),
    })));
    const result = await get('clinical-activity');
    for (const key of ['doctors', 'departments']) {
      const dimension = result.breakdowns[key];
      assert.equal(dimension.rows.length, 20);
      assert.equal(dimension.ranking.totalGroups, 25);
      assert.equal(dimension.ranking.omittedGroups, 5);
      assert.equal(dimension.other.scheduled, 5);
      assert.equal(dimension.other.outcomes.Completed, 5);
      assert.equal(dimension.other.distinctPatients, null);
      assert.equal(dimension.other.distinctCompletedPatients, null);
      assert.equal(dimension.rows.reduce((sum, r) => sum + r.scheduled, 0) + dimension.other.scheduled, 25);
      assert.deepEqual(dimension.rows.map((r) => r.id), [...dimension.rows.map((r) => r.id)].sort());
      assert.equal(dimension.diagnostics.danglingReferenceAppointments, 25);
    }
    assert.equal(result.periodMetrics.distinctPatients, 1);
    assert.equal(result.periodMetrics.distinctCompletedPatients, 1);
  });
  await t.test('clinical directories, joined names and workloads share one snapshot during concurrent commits', async () => {
    await reset();
    await Doctor.collection.deleteMany({});
    await Department.collection.deleteMany({});
    const mongoose = require('mongoose');
    const [d1, d2, dep1, dep2, user1, user2, patient] = Array.from({ length: 7 }, () => new mongoose.Types.ObjectId());
    await Doctor.collection.insertOne({ _id: d1, name: 'Original professional name', userId: user1, isActive: true });
    await Department.collection.insertOne({ _id: dep1, name: 'Original department', isActive: true });
    await Appointment.collection.insertOne({ doctor: d1, department: dep1, patient, status: 'Completed', appointmentDate: day('2026-01-01') });
    const original = Department.aggregate;
    let committed = false;
    Department.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          await Doctor.db.transaction(async (session) => {
            await Doctor.collection.updateOne({ _id: d1 }, { $set: { name: 'Updated professional name', isActive: false } }, { session });
            await Department.collection.updateOne({ _id: dep1 }, { $set: { name: 'Updated department', isActive: false } }, { session });
            await Doctor.collection.insertOne({ _id: d2, userId: user2, name: 'Second professional name', isActive: true }, { session });
            await Department.collection.insertOne({ _id: dep2, name: 'Second department', isActive: true }, { session });
            await Appointment.collection.insertOne({ doctor: d2, department: dep2, patient, status: 'Pending', appointmentDate: day('2026-01-02') }, { session });
          });
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('clinical-activity'); } finally { Department.aggregate = original; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.doctors.total, 1);
    assert.equal(result.currentSnapshot.departments.total, 1);
    assert.equal(result.periodMetrics.scheduled, 1);
    assert.equal(result.breakdowns.doctors.rows[0].name, 'Original professional name');
    assert.equal(result.breakdowns.departments.rows[0].name, 'Original department');
    const fresh = await get('clinical-activity');
    assert.equal(fresh.currentSnapshot.doctors.total, 2);
    assert.equal(fresh.currentSnapshot.departments.total, 2);
    assert.equal(fresh.currentSnapshot.doctors.inactive, 1);
    assert.equal(fresh.currentSnapshot.departments.inactive, 1);
    assert.equal(fresh.periodMetrics.scheduled, 2);
    assert.equal(fresh.breakdowns.doctors.rows.find((r) => r.id === d1.toString()).name, 'Updated professional name');
    assert.equal(fresh.breakdowns.departments.rows.find((r) => r.id === dep1.toString()).name, 'Updated department');
  });

  // Every write below is restricted to the harness-owned random database.
  const reportingMap = { invoices: 'Invoice', payments: 'Payment', doctors: 'Doctor', departments: 'Department',
    items: 'InventoryItem', batches: 'InventoryBatch', suppliers: 'Supplier', movements: 'StockMovement', operations: 'InventoryOperation' };
  async function loadReportingFixture(data) {
    for (const name of Object.values(reportingMap)) await models[name].collection.deleteMany({});
    const { id } = require('./helpers/reporting-fixtures');
    for (const [key, name] of Object.entries(reportingMap)) {
      const rows = (data[key] ?? []).map((row, n) => ({ ...row,
        ...(key === 'invoices' ? { appointment: id(50000 + n), paymentVersion: 0 } : {}),
        ...(key === 'payments' ? { recordedBy: admin._id, idempotencyKey: 'dummy-seeded-' + n } : {}),
        ...(key === 'doctors' ? { userId: id(60000 + n) } : {}),
        ...(key === 'items' ? { stockVersion: 0 } : {}),
        ...(key === 'batches' ? { batchNumber: row.batchNumber ?? 'DUMMY-BATCH-' + n } : {}),
        ...(key === 'suppliers' ? { code: 'DUMMY-SUPPLIER-' + n, lifecycleVersion: 0 } : {}),
        ...(key === 'movements' ? { movementNumber: 'DUMMY-MOVEMENT-' + n, operationId: row.operationId ?? 'DUMMY-OP-' + n, recordedBy: admin._id } : {}),
        ...(key === 'operations' ? { operationNumber: 'OP-' + n.toString(16).padStart(32, '0').toUpperCase(), idempotencyKey: 'dummy-operation-' + n, recordedBy: admin._id } : {}),
      }));
      if (rows.length) await models[name].collection.insertMany(rows);
    }
  }
  async function post(path, body) {
    const response = await fetch(baseUrl + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    return result;
  }
  await t.test('real financial aggregation reconciles date cohorts, partial/zero/Void invoices and historical attribution', async () => {
    const { financialFixture } = require('./helpers/reporting-fixtures');
    await loadReportingFixture(financialFixture());
    const result = await get('financial', 'from=2026-01-01&to=2026-01-02');
    assert.equal(result.periodMetrics.billedPaise, 1100);
    assert.equal(result.periodMetrics.collectedPaise, 1200);
    assert.equal(result.periodMetrics.successfulPaymentCount, 4);
    assert.equal(result.periodMetrics.allInvoiceCount, 4);
    assert.equal(result.currentSnapshot.totalBilledPaise, 2200);
    assert.equal(result.currentSnapshot.totalOutstandingPaise, 1000);
    assert.equal(result.currentSnapshot.totalCollectedPaise, 1300);
    assert.equal(result.currentSnapshot.collectedOnVoidInvoicesPaise, 100);
    assert.equal(result.currentSnapshot.collectionRatePercent, 54.55);
    assert.deepEqual([result.currentSnapshot.paidInvoices, result.currentSnapshot.partiallyPaidInvoices, result.currentSnapshot.unpaidInvoices, result.currentSnapshot.voidInvoices], [2, 1, 2, 1]);
    assert.equal(result.breakdowns.billedByDoctor.rows.length, 2);
    assert.equal(result.breakdowns.billedByDoctor.rows[0].name, 'Historical professional');
    assert.equal(result.breakdowns.billedByDepartment.dataQuality.danglingReferenceCount, 1);
    assert.equal(result.breakdowns.collectedByDepartment.totalAmountPaise, 1200);
    assert.deepEqual(result.breakdowns.paymentMethods.map((row) => row.amountPaise), [200, 300, 600, 100]);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    const oldSummary = await fetch(baseUrl + '/api/billing/summary', { headers: { Authorization: 'Bearer ' + token } }).then((r) => r.json());
    const { evaluatedAt, scope, currency, ...summary } = result.currentSnapshot;
    assert.deepEqual(summary, oldSummary.data);
    const monthly = await get('financial', 'from=2025-12-31&to=2026-02-02&interval=monthly');
    assert.equal(monthly.trends.at(-1).metrics.collectedPaise, 0);
    assert.equal(monthly.trends[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  });
  await t.test('real Inventory acquisition valuations, overlapping alerts and movement/operation counts reconcile', async (subtest) => {
    const { inventoryFixture, referenceTime } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadReportingFixture(inventoryFixture());
    const result = await get('inventory', 'from=2026-01-01&to=2026-01-02');
    assert.deepEqual([result.currentSnapshot.valuation.physicalCostPaise, result.currentSnapshot.valuation.usableCostPaise, result.currentSnapshot.valuation.unavailableCostPaise], [2333, 433, 1900]);
    assert.deepEqual([result.currentSnapshot.valuation.quarantinedCostPaise, result.currentSnapshot.valuation.expiredCostPaise, result.currentSnapshot.valuation.missingExpiryCostPaise, result.currentSnapshot.valuation.otherUnavailableCostPaise], [300, 100, 500, 1000]);
    assert.equal(result.currentSnapshot.expiredBatchCount, 2);
    assert.equal(result.currentSnapshot.quarantinedBatchCount, 1);
    assert.equal(result.currentSnapshot.activeItemCount, 3);
    assert.equal(result.periodMetrics.movementCount, 6);
    assert.equal(result.periodMetrics.logicalOperationCount, 5);
    assert.equal(result.periodMetrics.movementTotalsByType.Issue.acquisitionCostPaise, 400);
    assert.equal(result.periodMetrics.movementTotalsByType.Receipt.acquisitionCostPaise, 2000);
    assert.equal(result.breakdowns.issuedByDepartment.rows[0].acquisitionCostPaise, 400);
    assert.equal(result.breakdowns.receivedBySupplier.rows[0].acquisitionCostPaise, 2000);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    const existing = await fetch(baseUrl + '/api/inventory/summary', { headers: { Authorization: 'Bearer ' + token } }).then((r) => r.json());
    const { evaluatedAt, scope, expiringSoonDays, ...snapshot } = result.currentSnapshot;
    assert.deepEqual(snapshot, existing.data);
    const monthly = await get('inventory', 'from=2025-12-31&to=2026-02-02&interval=monthly');
    assert.equal(monthly.trends.at(-1).metrics.movementCount, 0);
  });
  await t.test('financial response retains one snapshot while a real payment API request commits', async () => {
    const { financialFixture, id } = require('./helpers/reporting-fixtures');
    await loadReportingFixture(financialFixture());
    const { Payment } = models;
    const original = Payment.aggregate;
    let committed = false;
    Payment.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          await post('/api/billing/invoices/' + id(1) + '/payments', { amountPaise: 50, method: 'Cash', paymentDate: '2026-01-02', idempotencyKey: 'analytics-payment-snapshot' });
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('financial', 'from=2026-01-01&to=2026-01-02'); } finally { Payment.aggregate = original; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.totalCollectedPaise, 1300);
    assert.equal(result.currentSnapshot.totalOutstandingPaise, 1000);
    assert.equal(result.periodMetrics.collectedPaise, 1200);
    const fresh = await get('financial', 'from=2026-01-01&to=2026-01-02');
    assert.equal(fresh.currentSnapshot.totalCollectedPaise, 1350);
    assert.equal(fresh.currentSnapshot.totalOutstandingPaise, 950);
    assert.equal(fresh.periodMetrics.collectedPaise, 1250);
    assert.equal((await models.Invoice.collection.findOne({ _id: id(1) })).paymentVersion, 1);
  });
  await t.test('inventory response retains one snapshot while a real stock issue commits', async (subtest) => {
    const { inventoryFixture, referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadReportingFixture(inventoryFixture());
    const { InventoryBatch } = models;
    const original = InventoryBatch.aggregate;
    let committed = false;
    let writeFailure;
    InventoryBatch.aggregate = function (pipeline, ...args) {
      const query = original.call(this, pipeline, ...args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          try { await post('/api/inventory/stock/issue', { itemId: id(1).toString(), departmentId: id(90).toString(), quantity: 1, reason: 'Synthetic snapshot verification', idempotencyKey: 'analytics-stock-snapshot' }); } catch (error) { writeFailure = error; throw error; }
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('inventory'); } finally { InventoryBatch.aggregate = original; if (writeFailure) throw writeFailure; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.valuation.physicalCostPaise, 2333);
    assert.equal(result.currentSnapshot.valuation.usableCostPaise, 433);
    assert.equal(result.periodMetrics.movementCount, 6);
    assert.equal(result.periodMetrics.logicalOperationCount, 5);
    const fresh = await get('inventory');
    assert.equal(fresh.currentSnapshot.valuation.physicalCostPaise, 2133);
    assert.equal(fresh.currentSnapshot.valuation.usableCostPaise, 233);
    assert.equal(fresh.periodMetrics.movementCount, 7);
    assert.equal(fresh.periodMetrics.logicalOperationCount, 6);
  });
  await t.test('real financial reporting preserves exact paise and safely rejects overflow/incomplete amounts', async () => {
    const { financialFixture, id } = require('./helpers/reporting-fixtures');
    const data = financialFixture(); data.invoices = [data.invoices[0]]; data.payments = [];
    data.invoices[0].totalAmountPaise = Number.MAX_SAFE_INTEGER;
    await loadReportingFixture(data);
    assert.equal((await get('financial')).currentSnapshot.totalBilledPaise, Number.MAX_SAFE_INTEGER);
    await models.Invoice.collection.insertOne({ ...data.invoices[0], _id: id(777), invoiceNumber: 'DUMMY-OVERFLOW', appointment: id(778), totalAmountPaise: 1 });
    const response = await fetch(baseUrl + '/api/analytics/financial', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(response.status, 500);
    await models.Invoice.collection.deleteOne({ _id: id(777) });
    await models.Invoice.collection.updateOne({ _id: id(1) }, { $set: { totalAmountPaise: null } });
    assert.equal((await fetch(baseUrl + '/api/analytics/financial', { headers: { Authorization: 'Bearer ' + token } })).status, 500);
  });

  await t.test('real Financial and Inventory rankings preserve omitted amounts beyond twenty groups', async (subtest) => {
    const { financialFixture, inventoryFixture, referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    const finance = financialFixture(); finance.payments = [];
    finance.invoices = Array.from({ length: 25 }, (_, n) => ({ ...finance.invoices[1], _id: id(100 + n), invoiceNumber: 'DUMMY-RANK-' + n,
      doctor: id(200 + n), department: id(300 + n), totalAmountPaise: 1 }));
    await loadReportingFixture(finance);
    const financial = await get('financial');
    for (const key of ['billedByDoctor', 'billedByDepartment']) {
      assert.equal(financial.breakdowns[key].rows.length, 20);
      assert.equal(financial.breakdowns[key].ranking.omittedGroups, 5);
      assert.equal(financial.breakdowns[key].other.amountPaise, 5);
      assert.equal(financial.breakdowns[key].totalAmountPaise, 25);
    }
    const inventory = inventoryFixture(); inventory.movements = []; inventory.batches = [];
    for (let n = 0; n < 25; n++) {
      inventory.batches.push({ _id: id(1000 + n), item: id(1), supplier: id(2000 + n), onHandQuantity: 0, unitCostPaise: 100, currency: 'INR', isQuarantined: false });
      for (const type of ['Receipt', 'Issue']) inventory.movements.push({ _id: id(3000 + n * 2 + (type === 'Receipt' ? 1 : 0)), type,
        item: id(1), batch: id(1000 + n), department: id(4000 + n), recordedAt: day('2026-01-01'), quantity: 1, unitCostPaise: 100 });
    }
    await loadReportingFixture(inventory);
    const stock = await get('inventory');
    for (const key of ['issuedByDepartment', 'receivedBySupplier']) {
      assert.equal(stock.breakdowns[key].rows.length, 20);
      assert.equal(stock.breakdowns[key].omittedGroups, 5);
      assert.equal(stock.breakdowns[key].other.acquisitionCostPaise, 500);
      assert.equal(stock.breakdowns[key].other.count, 5);
    }
  });

  async function loadOverviewFixture() {
    const { overviewFixture } = require('./helpers/overview-fixture');
    const fixture = overviewFixture();
    await reset();
    await loadReportingFixture(fixture);
    await Patient.collection.insertMany(fixture.patients);
    await Appointment.collection.insertMany(fixture.appointments);
    return fixture;
  }
  await t.test('Overview matches five domain endpoints with 19 sequential shared-session aggregations', async (subtest) => {
    const { referenceTime } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    const sessions = new Set(), signals = new Set();
    let queries = 0, active = 0;
    const originals = [];
    for (const Model of Object.values(models)) {
      const original = Model.aggregate;
      originals.push([Model, original]);
      Model.aggregate = function (...args) {
        const query = original.apply(this, args), exec = query.exec;
        query.exec = async function (...execArgs) {
          const tracked = Boolean(this.options.signal);
          if (tracked) {
            queries++; sessions.add(this.options.session); signals.add(this.options.signal);
            assert.equal(active++, 0, 'Snapshot queries must execute sequentially');
            assert.ok(this.options.maxTimeMS <= 5000);
          }
          try { return await exec.apply(this, execArgs); }
          finally { if (tracked) active--; }
        };
        return query;
      };
    }
    let result;
    try { result = await get('overview', 'from=2026-01-01&to=2026-01-02'); }
    finally { for (const [Model, original] of originals) Model.aggregate = original; }
    assert.equal(queries, 19); assert.equal(sessions.size, 1); assert.equal(signals.size, 1); assert.equal(active, 0);
    assert.equal(result.dataQuality.resources.aggregationCount, 19);
    const patient = await get('patients', 'from=2026-01-01&to=2026-01-02');
    const appointments = await get('appointments', 'from=2026-01-01&to=2026-01-02');
    const clinical = await get('clinical-activity', 'from=2026-01-01&to=2026-01-02');
    const finance = await get('financial', 'from=2026-01-01&to=2026-01-02');
    const stock = await get('inventory', 'from=2026-01-01&to=2026-01-02');
    assert.equal(result.currentSnapshot.patients.total, patient.currentSnapshot.total);
    assert.equal(result.periodMetrics.patients.registrations, patient.periodMetrics.registrations);
    for (const key of ['booked', 'scheduled', 'completed', 'cancelled', 'completionRate', 'cancellationRate']) assert.deepEqual(result.periodMetrics.appointments[key], appointments.periodMetrics[key]);
    assert.equal(result.periodMetrics.appointments.distinctPatients, clinical.periodMetrics.distinctPatients);
    assert.equal(result.periodMetrics.appointments.distinctCompletedPatients, clinical.periodMetrics.distinctCompletedPatients);
    assert.deepEqual(result.currentSnapshot.doctors, Object.fromEntries(['total', 'active', 'inactive', 'unknownStatus'].map((key) => [key, clinical.currentSnapshot.doctors[key]])));
    assert.deepEqual(result.currentSnapshot.departments, clinical.currentSnapshot.departments);
    assert.deepEqual(result.periodMetrics.financial, finance.periodMetrics);
    assert.equal(result.currentSnapshot.financial.totalOutstandingPaise, finance.currentSnapshot.totalOutstandingPaise);
    assert.deepEqual(result.currentSnapshot.inventory.valuation, stock.currentSnapshot.valuation);
    assert.equal(result.periodMetrics.inventory.movementCount, stock.periodMetrics.movementCount);
    assert.equal(result.periodMetrics.inventory.logicalOperationCount, stock.periodMetrics.logicalOperationCount);
    const older = await get('overview', 'from=2020-01-01&to=2020-01-02');
    assert.deepEqual(older.currentSnapshot, result.currentSnapshot);
    for (const [domain, key] of [['patients', 'registrations'], ['appointments', 'booked'], ['appointments', 'scheduled'], ['appointments', 'completed'], ['financial', 'billedPaise'], ['financial', 'collectedPaise']]) {
      assert.equal(result.trends.reduce((sum, row) => sum + row.metrics[domain][key], 0), result.periodMetrics[domain][key]);
    }
    const departments = result.breakdowns.departments;
    assert.equal(departments.rows.reduce((sum, row) => sum + row.scheduled, 0) + (departments.other?.scheduled ?? 0) + (departments.unattributed?.scheduled ?? 0), result.periodMetrics.appointments.scheduled);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    const monthly = await get('overview', 'from=2025-12-31&to=2026-02-02&interval=monthly');
    assert.equal(monthly.trends.at(-1).metrics.financial.collectedPaise, 0);
  });
  await t.test('Overview stays consistent while a real payment commits across financial summary and trends', async (subtest) => {
    const { referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    const { Payment } = models;
    const original = Payment.aggregate;
    let committed = false, writeFailure;
    Payment.aggregate = function (...args) {
      const query = original.apply(this, args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          try { await post('/api/billing/invoices/' + id(1) + '/payments', { amountPaise: 50, method: 'Cash', paymentDate: '2026-01-02', idempotencyKey: 'overview-payment' }); }
          catch (error) { writeFailure = error; throw error; }
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('overview', 'from=2026-01-01&to=2026-01-02'); }
    finally { Payment.aggregate = original; if (writeFailure) throw writeFailure; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.financial.totalCollectedPaise, 1300);
    assert.equal(result.currentSnapshot.financial.totalOutstandingPaise, 1000);
    assert.equal(result.periodMetrics.financial.collectedPaise, 1200);
    const fresh = await get('overview', 'from=2026-01-01&to=2026-01-02');
    assert.equal(fresh.currentSnapshot.financial.totalCollectedPaise, 1350);
    assert.equal(fresh.currentSnapshot.financial.totalOutstandingPaise, 950);
    assert.equal(fresh.periodMetrics.financial.collectedPaise, 1250);
  });
  await t.test('Overview keeps stock snapshot, categories and movements consistent during a real stock issue', async (subtest) => {
    const { referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    const { InventoryBatch } = models;
    const original = InventoryBatch.aggregate;
    let committed = false, writeFailure;
    InventoryBatch.aggregate = function (...args) {
      const query = original.apply(this, args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          try { await post('/api/inventory/stock/issue', { itemId: id(1).toString(), departmentId: id(90).toString(), quantity: 1, reason: 'Synthetic Overview snapshot check', idempotencyKey: 'overview-stock' }); }
          catch (error) { writeFailure = error; throw error; }
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('overview'); }
    finally { InventoryBatch.aggregate = original; if (writeFailure) throw writeFailure; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.inventory.valuation.physicalCostPaise, 2333);
    assert.equal(result.currentSnapshot.inventory.valuation.usableCostPaise, 433);
    assert.equal(result.periodMetrics.inventory.movementCount, 6);
    assert.equal(result.periodMetrics.inventory.logicalOperationCount, 5);
    const fresh = await get('overview');
    assert.equal(fresh.currentSnapshot.inventory.valuation.physicalCostPaise, 2133);
    assert.equal(fresh.currentSnapshot.inventory.valuation.usableCostPaise, 233);
    assert.equal(fresh.periodMetrics.inventory.movementCount, 7);
    assert.equal(fresh.periodMetrics.inventory.logicalOperationCount, 6);
  });
  await t.test('Overview keeps appointments, patient counts and directory labels consistent during concurrent changes', async (subtest) => {
    const { referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    const original = Doctor.aggregate;
    let committed = false;
    Doctor.aggregate = function (...args) {
      const query = original.apply(this, args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          await Doctor.db.transaction(async (session) => {
            await Doctor.collection.updateOne({ _id: id(51) }, { $set: { isActive: false } }, { session });
            await Department.collection.updateOne({ _id: id(90) }, { $set: { name: 'Overview renamed department', isActive: false } }, { session });
            await Patient.collection.insertOne({ _id: id(99999), name: 'PRIVATE', createdAt: day('2026-01-01') }, { session });
            await Appointment.collection.insertOne({ _id: id(99998), patient: id(99999), doctor: id(51), department: id(90), status: 'Pending', createdAt: day('2026-01-01'), appointmentDate: day('2026-01-02') }, { session });
          });
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let result;
    try { result = await get('overview', 'from=2026-01-01&to=2026-01-02'); } finally { Doctor.aggregate = original; }
    assert.equal(committed, true);
    assert.equal(result.currentSnapshot.patients.total, 4);
    assert.equal(result.currentSnapshot.doctors.active, 1);
    assert.equal(result.periodMetrics.appointments.scheduled, 7);
    assert.equal(result.breakdowns.departments.rows.find((row) => row.id === id(90).toString()).name, 'Dummy department');
    const fresh = await get('overview', 'from=2026-01-01&to=2026-01-02');
    assert.equal(fresh.currentSnapshot.patients.total, 5);
    assert.equal(fresh.currentSnapshot.doctors.active, 0);
    assert.equal(fresh.periodMetrics.appointments.scheduled, 8);
    assert.equal(fresh.breakdowns.departments.rows.find((row) => row.id === id(90).toString()).name, 'Overview renamed department');
  });
  await t.test('Overview bounded department rankings, exact paise and read-only behavior hold on MongoDB', async (subtest) => {
    const { referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    await Appointment.collection.deleteMany({});
    await Appointment.collection.insertMany([...Array.from({ length: 8 }, (_, n) => ({ _id: id(1000 + n), department: id(2000 + n), patient: id(800), status: 'Pending', appointmentDate: day('2026-01-01') })),
      { department: null, status: 'Completed', appointmentDate: day('2026-01-01') }]);
    const before = {};
    for (const name of ['Invoice', 'Payment', 'InventoryBatch', 'InventoryOperation', 'StockMovement']) before[name] = await models[name].collection.find({}).sort({ _id: 1 }).toArray();
    const result = await get('overview');
    const ranking = result.breakdowns.departments;
    assert.equal(ranking.rows.length, 5);
    assert.equal(ranking.other.scheduled, 3);
    assert.equal(ranking.unattributed.scheduled, 1);
    assert.equal(ranking.ranking.omittedGroups, 3);
    assert.equal(result.periodMetrics.appointments.distinctPatients, 1);
    for (const name of Object.keys(before)) assert.deepEqual(await models[name].collection.find({}).sort({ _id: 1 }).toArray(), before[name]);
    await models.Invoice.collection.deleteMany({ _id: { $ne: id(1) } });
    await models.Payment.collection.deleteMany({});
    await models.Invoice.collection.updateOne({ _id: id(1) }, { $set: { totalAmountPaise: Number.MAX_SAFE_INTEGER } });
    assert.equal((await get('overview')).currentSnapshot.financial.totalBilledPaise, Number.MAX_SAFE_INTEGER);
  });

  await t.test('Overview preserves patient lifecycle counts and booking population during concurrent archive/reactivate writes', async (subtest) => {
    const { referenceTime, id } = require('./helpers/reporting-fixtures');
    subtest.mock.timers.enable({ apis: ['Date'], now: referenceTime });
    await loadOverviewFixture();
    const original = Doctor.aggregate;
    let committed = false;
    Doctor.aggregate = function (...args) {
      const query = original.apply(this, args), exec = query.exec;
      query.exec = async function (...execArgs) {
        if (!committed) {
          committed = true;
          // An archived historical profile is reactivated in one real API transaction.
          const response = await fetch(baseUrl + '/api/patients/' + id(801) + '/reactivate', { method: 'PATCH',
            headers: { Authorization: 'Bearer ' + token } });
          assert.equal(response.status, 200, JSON.stringify(await response.json()));
        }
        return exec.apply(this, execArgs);
      };
      return query;
    };
    let before;
    try { before = await get('overview', 'from=2026-01-01&to=2026-01-02'); } finally { Doctor.aggregate = original; }
    assert.equal(committed, true);
    assert.equal(before.currentSnapshot.patients.archived, 1);
    const after = await get('overview', 'from=2026-01-01&to=2026-01-02');
    assert.equal(after.currentSnapshot.patients.archived, 0);
    assert.equal(after.currentSnapshot.patients.active, before.currentSnapshot.patients.active + 1);
    assert.equal(after.periodMetrics.appointments.scheduled, before.periodMetrics.appointments.scheduled);
    assert.equal(await PatientLifecycleEvent.countDocuments({ patient: id(801), action: 'Reactivate' }), 1);
  });
  await t.test('real aggregate maxTimeMS failures return safe 503 and clean the snapshot session without writes', async () => {
    await loadOverviewFixture();
    const original = Patient.aggregate;
    let code, session;
    Patient.aggregate = function (pipeline, ...args) {
      const query = original.call(this, [{ $set: { __stress: { $range: [0, 1000000] } } }, { $unwind: '$__stress' }, ...pipeline], ...args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        session = this.options.session;
        this.option({ maxTimeMS: 1 });
        try { return await exec.apply(this, execArgs); } catch (error) { code = error.code; throw error; }
      };
      return query;
    };
    const count = await models.Payment.countDocuments();
    let response;
    try { response = await fetch(baseUrl + '/api/analytics/overview', { headers: { Authorization: 'Bearer ' + token } }); }
    finally { Patient.aggregate = original; }
    assert.equal(code, 50);
    assert.equal(response.status, 503);
    const error = await response.json();
    assert.match(error.message, /execution limit/);
    assert.equal(error.stack, undefined);
    assert.equal(session.hasEnded, true);
    assert.equal(await models.Payment.countDocuments(), count);
  });
  await t.test('client disconnect cancels Overview reads, ends its session and leaves records unchanged', async () => {
    await loadOverviewFixture();
    const { setTimeout: delay } = require('node:timers/promises');
    const original = Patient.aggregate;
    const client = new AbortController();
    let ready;
    const started = new Promise((resolve) => { ready = resolve; });
    let session, signal;
    Patient.aggregate = function (...args) {
      const query = original.apply(this, args);
      query.exec = async function () {
        session = this.options.session; signal = this.options.signal; ready();
        await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      };
      return query;
    };
    const before = await models.Invoice.countDocuments();
    const pending = fetch(baseUrl + '/api/analytics/overview', { signal: client.signal, headers: { Authorization: 'Bearer ' + token } });
    pending.catch(() => {});
    try {
      await Promise.race([started, delay(2000).then(() => { throw new Error('The Overview read did not start'); })]);
      client.abort();
      await assert.rejects(pending);
      for (let attempt = 0; attempt < 200 && !session.hasEnded; attempt++) await delay(5);
      assert.equal(signal.aborted, true);
      assert.equal(session.hasEnded, true);
      assert.equal(await models.Invoice.countDocuments(), before);
    } finally { Patient.aggregate = original; }
  });

});
