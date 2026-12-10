const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { overview } = require('../analytics/overview');
const { patientMetrics } = require('../analytics/patientMetrics');
const { appointmentMetrics } = require('../analytics/appointmentMetrics');
const { clinicalMetrics } = require('../analytics/clinicalMetrics');
const { financialMetrics } = require('../analytics/financialMetrics');
const { inventoryMetrics } = require('../analytics/inventoryMetrics');
const { withReadBudget, readOptions, ReadBudgetError } = require('../reporting/readBudget');
const { readDateRange } = require('../analytics/dateRange');
const User = require('../models/User');
const Patient = require('../models/Patient');
const router = require('../routes/analytics');
const { id, day, referenceTime } = require('./helpers/reporting-fixtures');
const { overviewFixture } = require('./helpers/overview-fixture');
const { mockAggregations, request } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-02' });
const options = { now: referenceTime };

test('Overview empty populations, unavailable rates and compact zero-filled series', async (t) => {
  mockAggregations(t, {});
  const result = await overview(range, undefined, options);
  assert.deepEqual(result.currentSnapshot.patients, { total: 0, active: 0, archived: 0 });
  assert.equal(result.currentSnapshot.doctors.total, 0);
  assert.equal(result.currentSnapshot.financial.totalOutstandingPaise, 0);
  assert.equal(result.currentSnapshot.inventory.valuation.physicalCostPaise, 0);
  assert.equal(result.periodMetrics.appointments.completionRate.percentage, null);
  assert.equal(result.periodMetrics.appointments.cancellationRate.percentage, null);
  assert.equal(result.trends.length, 2);
  assert.ok(result.trends.every((row) => row.metrics.financial.collectedPaise === 0));
  assert.equal(result.breakdowns.departments.other, null);
});

test('Overview metrics reconcile with all five authoritative domain services and preserve semantics', async (t) => {
  const calls = mockAggregations(t, overviewFixture()); const session = {};
  const result = await overview(range, session, options);
  assert.equal(calls.length, 19);
  assert.equal(calls.filter((call) => call.key === 'events').length, 0);
  assert.equal(calls.filter((call) => call.pipeline.some((stage) => stage.$lookup?.as === 'history')).length, 0);
  const patient = await patientMetrics(range, session, options);
  const appointment = await appointmentMetrics(range, session);
  const clinical = await clinicalMetrics(range, session, options);
  const financial = await financialMetrics(range, session, options);
  const inventory = await inventoryMetrics(range, session, options);
  for (const key of ['total', 'active', 'archived']) assert.equal(result.currentSnapshot.patients[key], patient.currentSnapshot[key]);
  assert.equal(result.periodMetrics.patients.registrations, patient.periodMetrics.registrations);
  assert.equal(result.periodMetrics.appointments.distinctPatients, clinical.periodMetrics.distinctPatients);
  assert.equal(result.periodMetrics.appointments.distinctCompletedPatients, patient.periodMetrics.completed);
  for (const key of ['booked', 'scheduled', 'completed', 'cancelled', 'completionRate', 'cancellationRate']) assert.deepEqual(result.periodMetrics.appointments[key], appointment.periodMetrics[key]);
  assert.equal(result.periodMetrics.appointments.booked, 3);
  assert.equal(result.periodMetrics.appointments.scheduled, 7);
  assert.equal(result.periodMetrics.appointments.completed, 2);
  assert.equal(result.periodMetrics.appointments.distinctPatients, 3);
  assert.equal(result.periodMetrics.appointments.distinctCompletedPatients, 1);
  assert.deepEqual(result.periodMetrics.appointments.completionRate, { numerator: 2, denominator: 7, percentage: 28.57 });
  assert.deepEqual(result.breakdowns.appointmentOutcomes, appointment.breakdowns.outcomes);
  assert.deepEqual(result.periodMetrics.financial, financial.periodMetrics);
  assert.equal(result.currentSnapshot.financial.totalOutstandingPaise, 1000);
  assert.equal(result.periodMetrics.financial.collectedPaise, 1200);
  assert.equal(result.currentSnapshot.inventory.valuation.physicalCostPaise, 2333);
  assert.equal(result.currentSnapshot.inventory.valuation.usableCostPaise, 433);
  assert.deepEqual(result.currentSnapshot.inventory.valuation, inventory.currentSnapshot.valuation);
  assert.equal(result.periodMetrics.inventory.movementCount, 6);
  assert.equal(result.periodMetrics.inventory.logicalOperationCount, 5);
  assert.equal(result.periodMetrics.inventory.acquisitionByType.Issue.acquisitionCostPaise, 400);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.ok(!JSON.stringify(result).includes(id(800).toString()));
});

test('Overview current snapshots stay independent of selected dates and trend totals reconcile', async (t) => {
  mockAggregations(t, overviewFixture());
  const result = await overview(range, {}, options);
  const older = await overview(readDateRange({ from: '2020-01-01', to: '2020-01-02' }), {}, options);
  assert.deepEqual(older.currentSnapshot, result.currentSnapshot);
  for (const [domain, metric] of [['patients', 'registrations'], ['appointments', 'booked'], ['appointments', 'scheduled'], ['appointments', 'completed'], ['financial', 'billedPaise'], ['financial', 'collectedPaise'], ['inventory', 'movementCount'], ['inventory', 'logicalOperationCount']]) {
    assert.equal(result.trends.reduce((sum, row) => sum + row.metrics[domain][metric], 0), result.periodMetrics[domain][metric]);
  }
  for (const [type, value] of Object.entries(result.periodMetrics.inventory.acquisitionByType)) {
    assert.equal(result.trends.reduce((sum, row) => sum + row.metrics.inventory.acquisitionByType[type], 0), value.acquisitionCostPaise);
  }
});

test('Overview top-five departments preserve separate unattributed and exact Other counts', async (t) => {
  const data = overviewFixture();
  data.appointments = Array.from({ length: 8 }, (_, n) => ({ _id: id(1000 + n), department: id(2000 + n), patient: id(800), status: 'Pending', appointmentDate: day('2026-01-01') }));
  data.appointments.push({ department: null, patient: null, status: 'Completed', appointmentDate: day('2026-01-01') });
  mockAggregations(t, data);
  const result = await overview(range, {}, options);
  const ranking = result.breakdowns.departments;
  assert.equal(ranking.rows.length, 5);
  assert.equal(ranking.ranking.totalGroups, 9);
  assert.equal(ranking.ranking.omittedGroups, 3);
  assert.equal(ranking.ranking.unattributedGroups, 1);
  assert.equal(ranking.other.scheduled, 3);
  assert.equal(ranking.unattributed.scheduled, 1);
  assert.equal(ranking.rows.reduce((sum, row) => sum + row.scheduled, 0) + ranking.other.scheduled + ranking.unattributed.scheduled, 9);
  assert.equal(result.periodMetrics.appointments.distinctPatients, 1);
  assert.equal(result.dataQuality.appointments.danglingReferenceAppointments, 8);
  assert.deepEqual(ranking.rows.map((row) => row.id), [...ranking.rows.map((row) => row.id)].sort());
  assert.equal(ranking.rows[0].distinctPatients, undefined);
});

for (const interval of ['daily', 'monthly']) test('Overview ' + interval + ' trends preserve clipped periods and genuine zero activity', async (t) => {
  mockAggregations(t, overviewFixture());
  const result = await overview(readDateRange({ from: '2025-12-31', to: '2026-02-02', interval }), {}, options);
  assert.equal(result.trends[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  assert.equal(result.trends.at(-1).effectiveEndExclusive, '2026-02-03T00:00:00.000Z');
  assert.equal(result.trends.at(-1).metrics.appointments.scheduled, 0);
  assert.equal(result.trends.at(-1).metrics.financial.collectedPaise, 0);
});

test('Overview incomplete inventory and monetary overflow preserve unavailable results or safe failure', async (t) => {
  const data = overviewFixture(); mockAggregations(t, data);
  data.batches[0].unitCostPaise = null;
  let result = await overview(range, {}, options);
  assert.equal(result.currentSnapshot.inventory.valuation.physicalCostPaise, null);
  assert.ok(result.dataQuality.inventory.incompleteFields.includes('physicalCostPaise'));
  data.movements[0].quantity = 0.5;
  result = await overview(range, {}, options);
  assert.equal(result.periodMetrics.inventory.acquisitionByType.Receipt.acquisitionCostPaise, null);
  assert.equal(result.trends[0].metrics.inventory.acquisitionByType.Receipt, null);
  data.invoices[0].totalAmountPaise = Number.MAX_SAFE_INTEGER;
  await assert.rejects(overview(range, {}, options), /integer range/);
  data.invoices[0].totalAmountPaise = null;
  await assert.rejects(overview(range, {}, options), /incomplete or invalid/);
});

test('Overview genuine zero-percent outcomes and directory legacy diagnostics remain explicit', async (t) => {
  const data = overviewFixture(); data.appointments = [data.appointments[3]];
  mockAggregations(t, data);
  const result = await overview(range, {}, options);
  assert.equal(result.periodMetrics.appointments.completionRate.percentage, 0);
  assert.equal(result.periodMetrics.appointments.cancellationRate.percentage, 0);
  assert.equal(result.dataQuality.directories.doctorLinkedAccounts.missingReference, 2);
});

test('Overview HTTP authorization, strict validation, 19 sequential session reads and safe errors', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); t.after(() => { delete process.env.JWT_SECRET; });
  const accounts = ['admin', 'doctor', 'patient', 'admin'].map((role, n) => ({ _id: id(10000 + n), role, isActive: n !== 3 }));
  const tokens = accounts.map((a) => jwt.sign({ sub: a._id.toString() }, process.env.JWT_SECRET));
  t.mock.method(User, 'findById', async (key) => accounts.find((a) => a._id.equals(key)));
  const calls = mockAggregations(t, overviewFixture()); const session = {};
  let active = 0, transactions = 0;
  t.mock.method(mongoose.connection, 'transaction', async (fn, opts) => { transactions++; assert.equal(opts.readConcern.level, 'snapshot'); return fn(session); });
  // Existing evaluator remains authoritative; wrap its execution to detect overlaps.
  for (const Model of Object.values(mongoose.models)) {
    const original = Model.aggregate;
    t.mock.method(Model, 'aggregate', function (...args) {
      const query = original.apply(this, args), then = query.then;
      query.then = function (resolve, reject) {
        assert.equal(active++, 0, 'No parallel aggregation operations are allowed');
        return then.call(this, (value) => { active--; return resolve(value); }, (error) => { active--; return reject(error); });
      };
      return query;
    });
  }
  assert.equal((await request(router, '/overview')).status, 401);
  assert.equal((await request(router, '/overview', 'bad')).status, 401);
  for (const token of tokens.slice(1)) assert.equal((await request(router, '/overview', token)).status, 403);
  for (const query of ['interval=weekly', 'interval=daily&interval=monthly', 'extra=1', 'from=2026-01-01', 'from=2026-02-30&to=2026-03-01', 'from=2026-03-01&to=2026-01-01']) {
    assert.equal((await request(router, '/overview?' + query, tokens[0])).status, 400);
  }
  const response = await request(router, '/overview?from=2026-01-01&to=2026-01-02', tokens[0]);
  assert.equal(response.status, 200); assert.equal(response.cache, 'private, no-store');
  assert.equal(transactions, 1); assert.equal(calls.length, 19); assert.equal(active, 0);
  assert.equal(response.body.dataQuality.resources.aggregationCount, 19);
  assert.equal(response.body.generatedAt, response.body.currentSnapshot.evaluatedAt);
  assert.equal(response.body.range.dateBases['appointments.booked'], 'Appointment.createdAt');
  assert.equal(response.body.range.dateBases['patients.firstCompleted'], undefined);
  for (const call of calls) { assert.equal(call.session, session); assert.ok(call.options.maxTimeMS <= 5000); assert.ok(call.options.signal instanceof AbortSignal); }
  assert.equal(new Set(calls.map((call) => call.options.signal)).size, 1);
  t.mock.method(Patient, 'aggregate', () => { throw new Error('PRIVATE query failure'); });
  const failure = await request(router, '/overview', tokens[0]);
  assert.equal(failure.status, 500); assert.deepEqual(failure.body, { success: false, message: 'Unable to retrieve analytics.' });
  t.mock.method(Patient, 'aggregate', () => { throw new ReadBudgetError(); });
  assert.equal((await request(router, '/overview', tokens[0])).status, 503);
});

test('reporting budget enforces elapsed time, cancels reads, caps query attempts and stays request-local', async () => {
  const unchanged = { maxTimeMS: 5000 };
  assert.equal(readOptions(unchanged), unchanged);
  let clock = 0;
  await assert.rejects(withReadBudget(async () => { clock = 100; readOptions({ maxTimeMS: 5000 }); }, { milliseconds: 50, clock: () => clock }), { status: 503 });
  await assert.rejects(withReadBudget(async () => { for (let n = 0; n < 43; n++) readOptions({ maxTimeMS: 5000 }); }), { status: 503 });
  let signal;
  // A referenced timer keeps this isolated test alive while the unref'ed request deadline fires.
  const keepAlive = setTimeout(() => {}, 100);
  try {
    await assert.rejects(withReadBudget(async () => {
      signal = readOptions({ maxTimeMS: 5000 }).signal;
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }, { milliseconds: 10 }), { status: 503 });
  } finally { clearTimeout(keepAlive); }
  assert.equal(signal.aborted, true);
  assert.equal(readOptions(unchanged), unchanged);
  await withReadBudget(async (scope) => { await delay(1); assert.equal(scope.aggregations, 0); });
});

test('Overview callback retries share one budget and never return partial success after its query cap', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); t.after(() => { delete process.env.JWT_SECRET; });
  const account = { _id: id(33333), role: 'admin', isActive: true };
  t.mock.method(User, 'findById', async () => account);
  const token = jwt.sign({ sub: account._id.toString() }, process.env.JWT_SECRET);
  mockAggregations(t, overviewFixture());
  const session = {};
  t.mock.method(mongoose.connection, 'transaction', async (fn) => { await fn(session); return fn(session); });
  const response = await request(router, '/overview?from=2026-01-01&to=2026-01-02', token);
  assert.equal(response.status, 200);
  assert.equal(response.body.dataQuality.resources.aggregationCount, 38);
  t.mock.method(mongoose.connection, 'transaction', async (fn) => { await fn(session); await fn(session); return fn(session); });
  const rejected = await request(router, '/overview?from=2026-01-01&to=2026-01-02', token);
  assert.equal(rejected.status, 503);
  assert.equal(rejected.body.success, false);
  assert.equal(rejected.body.currentSnapshot, undefined);
});
