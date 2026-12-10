const assert = require('node:assert/strict');
const { test } = require('node:test');
const { patientMetrics } = require('../analytics/patientMetrics');
const { readDateRange } = require('../analytics/dateRange');
const { oid, date, mockAggregations, assertResources } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-03' });

test('patient analytics empty population and optional session', async (t) => {
  const calls = mockAggregations(t, {});
  const result = await patientMetrics(range);
  assert.equal(result.currentSnapshot.total, 0);
  assert.equal(result.periodMetrics.completed, 0);
  assert.equal(result.periodMetrics.firstCompleted, 0);
  assert.equal(result.trends.length, 3);
  assert.deepEqual(result.breakdowns.gender, { Male: 0, Female: 0, Other: 0, Unknown: 0 });
  assertResources(calls, undefined);
});

test('current profiles include legacy, archived and no-login profiles; registration uses exact boundaries', async (t) => {
  const data = { patients: [
    { name: 'PRIVATE', phone: 'PRIVATE', gender: 'Male', age: 17, createdAt: date('2025-12-31') },
    { isArchived: true, gender: 'Female', age: 18, createdAt: date('2026-01-01') },
    { isArchived: false, gender: 'Other', age: 30, createdAt: date('2026-01-03T23:59:59.999Z') },
    { gender: 'unsupported', age: '31', createdAt: date('2026-01-04') },
    { gender: null, age: -1 },
  ] };
  const session = {};
  const calls = mockAggregations(t, data);
  const result = await patientMetrics(range, session, { now: date('2026-02-01') });
  assert.equal(result.currentSnapshot.total, 5);
  assert.equal(result.currentSnapshot.active, 4);
  assert.equal(result.currentSnapshot.archived, 1);
  assert.equal(result.currentSnapshot.evaluatedAt, '2026-02-01T00:00:00.000Z');
  assert.equal(result.periodMetrics.registrations, 2);
  assert.deepEqual(result.trends.map((r) => r.metrics.registrations), [1, 0, 1]);
  assert.equal(result.dataQuality.unknownGender, 2);
  assert.equal(result.dataQuality.unknownAge, 2);
  assert.equal(result.dataQuality.invalidRegistrationDates, 1);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assertResources(calls, session);
});

test('recorded age boundaries and malformed values remain explicit', async (t) => {
  mockAggregations(t, { patients: [0, 17, 18, 30, 31, 45, 46, 60, 61, 130, -1, 1.5, '20', null, undefined, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map((age) => ({ age })) });
  const result = await patientMetrics(range);
  assert.deepEqual(result.breakdowns.ageBands, { '0–17': 2, '18–30': 2, '31–45': 2, '46–60': 2, '61+': 2, Unknown: 8 });
});

test('recorded lifecycle actions and unknown events use event dates', async (t) => {
  mockAggregations(t, { events: [
    { action: 'Archive', createdAt: date('2026-01-01') }, { action: 'Archive', createdAt: date('2026-01-02') },
    { action: 'Reactivate', createdAt: date('2026-01-02') }, { action: 'Other', createdAt: date('2026-01-03') },
    { action: 'Archive', createdAt: 'bad' }, { action: 'Archive', createdAt: date('2025-12-31') },
  ] });
  const result = await patientMetrics(range);
  assert.equal(result.periodMetrics.archiveEvents, 2);
  assert.equal(result.periodMetrics.reactivateEvents, 1);
  assert.equal(result.dataQuality.unknownLifecycleEvents, 1);
  assert.equal(result.dataQuality.invalidLifecycleDates, 1);
});

test('distinct completed cohort uses all history and counts each patient once', async (t) => {
  const [returning, first, pending, uncertain] = [oid(), oid(), oid(), oid()];
  const a = (patient, day, status = 'Completed') => ({ patient, appointmentDate: date(day), status });
  mockAggregations(t, { appointments: [a(returning, '2025-12-01'), a(returning, '2026-01-01'), a(returning, '2026-01-02'),
    a(first, '2026-01-02'), a(first, '2026-01-03'), a(pending, '2026-01-01', 'Pending'),
    a(uncertain, '2026-01-03'), { patient: uncertain, status: 'Completed', appointmentDate: 'bad' },
    a(null, '2026-01-01'), a('invalid', '2026-01-02'), a(oid(), '2026-01-04') ] });
  const result = await patientMetrics(range);
  assert.equal(result.periodMetrics.scheduled, 4);
  assert.equal(result.periodMetrics.completed, 3);
  assert.equal(result.periodMetrics.returning, 1);
  assert.equal(result.periodMetrics.firstCompleted, 1);
  assert.equal(result.periodMetrics.unclassifiedCompletedPatients, 1);
  assert.equal(result.dataQuality.missingPatientReferences, 2);
  assert.equal(result.dataQuality.missingCompletedPatientReferences, 2);
  assert.equal(result.dataQuality.classificationComplete, false);
});

for (const interval of ['weekly', 'monthly']) test('patient ' + interval + ' zero-fill and clipped buckets', async (t) => {
  mockAggregations(t, { patients: [{ createdAt: date('2026-01-15') }] });
  const result = await patientMetrics(readDateRange({ from: '2026-01-02', to: '2026-02-03', interval }));
  assert.equal(result.trends[0].effectiveStart, '2026-01-02T00:00:00.000Z');
  assert.equal(result.trends.at(-1).effectiveEndExclusive, '2026-02-04T00:00:00.000Z');
  assert.equal(result.trends.reduce((n, r) => n + r.metrics.registrations, 0), 1);
  assert.ok(result.trends.some((r) => r.metrics.registrations === 0));
});

test('patient aggregation failures propagate without a fabricated zero result', async (t) => {
  const Patient = require('../models/Patient');
  t.mock.method(Patient, 'aggregate', () => { throw new Error('synthetic aggregate failure'); });
  await assert.rejects(patientMetrics(range), /synthetic aggregate failure/);
});
