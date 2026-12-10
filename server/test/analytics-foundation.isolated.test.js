const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readDateRange, dateBuckets, fillPeriods } = require('../analytics/dateRange');
const { rate, safeTotal, monetaryResult } = require('../analytics/metricMath');
const { responseEnvelope } = require('../analytics/common');
const { metricDefinitions, unsupportedMetrics } = require('../analytics/metricDefinitions');
const range = (from, to, interval = 'daily') => readDateRange({ from, to, interval });

test('default thirty-day UTC range uses an injectable reference', () => {
  const r = readDateRange({}, { now: new Date('2026-01-01T23:59:59-05:00') });
  assert.equal(r.from, '2025-12-04');
  assert.equal(r.to, '2026-01-02');
  assert.equal(r.bucketCount, 30);
  assert.equal(r.defaulted, true);
  assert.equal(r.endExclusive.toISOString(), '2026-01-03T00:00:00.000Z');
});

test('invalid queries reject incomplete, repeated, typed and unsupported values', () => {
  for (const query of [{ from: '2026-01-01' }, { to: '2026-01-01' }, { from: ['2026-01-01'] },
    { interval: ['daily'] }, { interval: null }, { interval: 1 }, { interval: 'yearly' }, { unknown: '' },
    { from: '2026-02-01', to: '2026-01-01' }, { from: '2026-02-29', to: '2026-03-01' },
    { from: '2024-02-30', to: '2024-03-01' }, { from: '2026-1-01', to: '2026-01-02' },
    { from: { $gte: '2026-01-01' }, to: '2026-01-02' }]) assert.throws(() => readDateRange(query), { status: 400 });
});

test('leap day and inclusive end use exact half-open timestamps', () => {
  const r = range('2024-02-28', '2024-03-01');
  assert.equal(r.bucketCount, 3);
  assert.equal(r.endExclusive.toISOString(), '2024-03-02T00:00:00.000Z');
  assert.deepEqual(dateBuckets(r).map((b) => b.period), ['2024-02-28', '2024-02-29', '2024-03-01']);
});

test('daily and weekly limits are checked before generating large ranges', () => {
  assert.equal(range('2026-01-01', '2026-04-02').bucketCount, 92);
  assert.throws(() => range('2026-01-01', '2026-04-03'), { status: 400 });
  assert.equal(range('2026-01-05', '2026-12-28', 'weekly').bucketCount, 52);
  assert.throws(() => range('2026-01-05', '2027-01-04', 'weekly'), { status: 400 });
  assert.throws(() => range('0001-01-01', '9999-12-31'), { status: 400 });
});

test('Monday weeks and partial boundaries cross years correctly', () => {
  const buckets = dateBuckets(range('2025-12-31', '2026-01-06', 'weekly'));
  assert.deepEqual(buckets.map((b) => b.period), ['2025-12-29', '2026-01-05']);
  assert.equal(buckets[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  assert.equal(buckets[1].effectiveEndExclusive, '2026-01-07T00:00:00.000Z');
  assert.equal(buckets[0].endExclusive, '2026-01-05T00:00:00.000Z');
});

test('monthly partial periods and limits cross month and year boundaries', () => {
  const buckets = dateBuckets(range('2025-12-31', '2026-02-02', 'monthly'));
  assert.deepEqual(buckets.map((b) => b.period), ['2025-12', '2026-01', '2026-02']);
  assert.equal(buckets[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  assert.equal(buckets[2].effectiveEndExclusive, '2026-02-03T00:00:00.000Z');
  assert.equal(range('2025-01-01', '2026-12-31', 'monthly').bucketCount, 24);
  assert.throws(() => range('2025-01-01', '2027-01-01', 'monthly'), { status: 400 });
});

test('domain interval restrictions and extra query allowlists are explicit', () => {
  assert.throws(() => readDateRange({ interval: 'weekly' }, { intervals: ['daily', 'monthly'] }), { status: 400 });
  assert.equal(readDateRange({ departmentId: 'dummy' }, { allowedFields: ['departmentId'] }).interval, 'daily');
});

test('zero-fill preserves unavailable observations and rejects stray or duplicate periods', () => {
  const r = range('2026-01-01', '2026-01-03');
  const rows = fillPeriods(r, [{ period: '2026-01-02', metrics: { count: null, incomplete: true } }], { count: 0 });
  assert.deepEqual(rows.map((b) => b.metrics), [{ count: 0 }, { count: null, incomplete: true }, { count: 0 }]);
  assert.throws(() => fillPeriods(r, [{ period: '2025-01-01', metrics: {} }], {}));
  assert.throws(() => fillPeriods(r, [{ period: '2026-01-01' }, { period: '2026-01-01' }], {}));
});

test('rate values preserve genuine zero, unavailable percentages and half-up rounding', () => {
  assert.deepEqual(rate(1, 6), { numerator: 1, denominator: 6, percentage: 16.67 });
  assert.deepEqual(rate(0, 5), { numerator: 0, denominator: 5, percentage: 0 });
  assert.deepEqual(rate(0, 0), { numerator: 0, denominator: 0, percentage: null });
  assert.equal(rate(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER).percentage, 100);
  for (const args of [[2, 1], [1, 0], [-1, 5], [1.5, 5], ['1', 5], [NaN, 1], [1, Infinity]]) assert.throws(() => rate(...args));
});

test('safe totals and exact paise distinguish unknown, genuine zero and overflow', () => {
  assert.equal(safeTotal([1, 2]), 3);
  assert.throws(() => safeTotal([Number.MAX_SAFE_INTEGER, 1]));
  assert.throws(() => safeTotal([null]));
  assert.deepEqual(monetaryResult(null), { amountPaise: null, incomplete: true, overflow: false });
  assert.equal(monetaryResult(0).amountPaise, 0);
  assert.equal(monetaryResult(12n, { incomplete: true }).amountPaise, null);
  assert.equal(monetaryResult(9007199254740992n).overflow, true);
  assert.equal(monetaryResult(9007199254740991n).amountPaise, Number.MAX_SAFE_INTEGER);
  assert.throws(() => monetaryResult(Number.MAX_SAFE_INTEGER + 1));
  for (const value of [-1, 0.5, NaN, Infinity]) assert.throws(() => monetaryResult(value));
});

test('response metadata and definitions distinguish date bases and current state', () => {
  const data = responseEnvelope({ range: range('2026-01-01', '2026-01-02'), generatedAt: '2026-01-03T12:00:00Z',
    dateBases: { 'appointments.booked': 'createdAt', 'appointments.scheduled': 'appointmentDate' }, currentSnapshot: { patients: 2 } });
  assert.equal(data.range.timezone, 'UTC');
  assert.equal(data.range.defaulted, false);
  assert.equal(data.generatedAt, '2026-01-03T12:00:00.000Z');
  assert.equal(data.currentSnapshot.patients, 2);
  assert.equal(data.range.dateBases['appointments.scheduled'], 'appointmentDate');
  assert.throws(() => responseEnvelope({ range: range('2026-01-01', '2026-01-02') }));
  assert.equal(metricDefinitions['patients.active'].sourceCollection, 'Patient');
  assert.equal(metricDefinitions['appointments.completionRate'].denominator, 'All scheduled appointments');
  assert.equal(unsupportedMetrics.length, 13);
});
