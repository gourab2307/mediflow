const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const router = require('../routes/analytics');
const { appointmentMetrics } = require('../analytics/appointmentMetrics');
const { readDateRange } = require('../analytics/dateRange');
const { oid, date, mockAggregations, request, assertResources } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-03' });

test('appointments separate bookings from scheduled outcomes, retain all statuses and unknowns', async (t) => {
  const statuses = ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'invalid'];
  const data = { appointments: statuses.map((status, i) => ({ status, type: i === 5 ? 'invalid' : i % 2 ? 'Teleconsultation' : 'In-Person',
    appointmentDate: date('2026-01-02'), createdAt: date(i < 2 ? '2026-01-01' : '2025-12-31'), reason: 'PRIVATE' })) };
  data.appointments.push({ status: 'Pending', type: 'In-Person', appointmentDate: date('2026-02-01'), createdAt: date('2026-01-03T23:59:59.999Z') });
  data.appointments.push({ appointmentDate: 'bad', createdAt: 'bad' });
  const session = {};
  const calls = mockAggregations(t, data);
  const r = await appointmentMetrics(range, session);
  assert.equal(r.periodMetrics.booked, 3);
  assert.equal(r.periodMetrics.scheduled, 6);
  assert.deepEqual(r.breakdowns.outcomes, { Pending: 1, Confirmed: 1, Completed: 1, Cancelled: 1, Rejected: 1, Unknown: 1 });
  assert.deepEqual(r.breakdowns.types, { 'In-Person': 3, Teleconsultation: 2, Unknown: 1 });
  assert.deepEqual(r.periodMetrics.completionRate, { numerator: 1, denominator: 6, percentage: 16.67 });
  assert.equal(r.periodMetrics.cancellationRate.percentage, 16.67);
  assert.equal(r.periodMetrics.finalizedCompletionRate.percentage, 33.33);
  assert.equal(r.dataQuality.invalidCreatedAt, 1);
  assert.equal(r.dataQuality.invalidAppointmentDate, 1);
  assert.deepEqual(r.trends.map((row) => row.metrics.booked), [2, 0, 1]);
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));
  assertResources(calls, session);
});

test('empty and zero-percent rates are different', async (t) => {
  const data = { appointments: [] };
  mockAggregations(t, data);
  const empty = await appointmentMetrics(range);
  assert.equal(empty.periodMetrics.completionRate.percentage, null);
  data.appointments.push({ appointmentDate: date('2026-01-01'), status: 'Pending' });
  const pending = await appointmentMetrics(range);
  assert.equal(pending.periodMetrics.completionRate.percentage, 0);
  assert.equal(pending.periodMetrics.finalizedCompletionRate.percentage, null);
});

for (const interval of ['daily', 'weekly', 'monthly']) test('appointment ' + interval + ' trends zero-fill and reconcile', async (t) => {
  mockAggregations(t, { appointments: [{ appointmentDate: date('2026-01-15'), createdAt: date('2026-01-02'), status: 'Completed', type: 'In-Person' }] });
  const r = await appointmentMetrics(readDateRange({ from: '2026-01-02', to: '2026-02-03', interval }));
  assert.equal(r.trends.reduce((n, row) => n + row.metrics.Completed, 0), 1);
  assert.equal(r.trends.reduce((n, row) => n + row.metrics.booked, 0), 1);
  assert.equal(r.trends[0].effectiveStart, '2026-01-02T00:00:00.000Z');
});

test('analytics HTTP authorization, validation, metadata, snapshot and safe errors', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });
  const accounts = ['admin', 'patient', 'doctor', 'admin'].map((role, i) => ({ _id: oid(), role, isActive: i !== 3 }));
  const tokens = accounts.map((a) => jwt.sign({ sub: a._id.toString() }, process.env.JWT_SECRET));
  t.mock.method(User, 'findById', async (id) => accounts.find((a) => a._id.equals(id)));
  let transactions = 0;
  const session = {};
  t.mock.method(mongoose.connection, 'transaction', async (fn, options) => {
    transactions++;
    assert.equal(options.readConcern.level, 'snapshot');
    return fn(session);
  });
  const calls = mockAggregations(t, {});
  for (const domain of ['patients', 'appointments']) {
    assert.equal((await request(router, '/' + domain)).status, 401);
    assert.equal((await request(router, '/' + domain, 'bad')).status, 401);
    for (const token of tokens.slice(1)) assert.equal((await request(router, '/' + domain, token)).status, 403);
    for (const query of ['other=x', 'from=2026-02-30&to=2026-03-01', 'from=2026-01-01', 'interval=yearly', 'interval=daily&interval=weekly', 'from[x]=1&to=2026-01-01', 'from=2026-02-02&to=2026-01-01']) {
      assert.equal((await request(router, '/' + domain + '?' + query, tokens[0])).status, 400, query);
    }
    const response = await request(router, '/' + domain + '?from=2026-01-01&to=2026-01-03', tokens[0]);
    assert.equal(response.status, 200);
    assert.equal(response.cache, 'private, no-store');
    assert.equal(response.body.range.timezone, 'UTC');
    assert.equal(response.body.range.dateBases[domain + (domain === 'patients' ? '.registrations' : '.booked')], domain === 'patients' ? 'Patient.createdAt' : 'Appointment.createdAt');
  }
  assert.equal(transactions, 2);
  assertResources(calls, session);
  t.mock.method(Appointment, 'aggregate', () => { throw new Error('PRIVATE database failure'); });
  const failure = await request(router, '/appointments', tokens[0]);
  assert.equal(failure.status, 500);
  assert.deepEqual(failure.body, { success: false, message: 'Unable to retrieve analytics.' });
});

test('count conversion rejects overflow before exposing rounded values', async (t) => {
  const { count } = require('../analytics/aggregation');
  assert.equal(count(12n), 12);
  assert.throws(() => count(9007199254740992n), /integer range/);
  assert.throws(() => count(1.5), /safe integers/);
  mockAggregations(t, {});
  t.mock.method(Appointment, 'aggregate', (pipeline) => ({
    option() { return this; },
    then(resolve, reject) { return Promise.resolve(pipeline[0].$match?.createdAt ? [{ _id: '2026-01-01', count: 9007199254740992n }] : [{ statuses: [], types: [], trends: [] }]).then(resolve, reject); },
  }));
  await assert.rejects(appointmentMetrics(range), /integer range/);
});
