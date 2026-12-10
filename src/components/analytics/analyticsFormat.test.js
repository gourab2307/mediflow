import test from 'node:test';
import assert from 'node:assert/strict';
import { amount, count, percent, utcDate, rangeLabel, bucketLabel, outcomeRows, chartRows, populationShare } from './analyticsFormat.js';
import { intervals, isCalendarDate, presetRange, rangeError, utcWeekStart } from './analyticsDateRange.js';
test('UTC presets include today and cross year/month boundaries', () => {
  assert.deepEqual(presetRange('last7', new Date('2026-01-03T01:00:00+05:30')), { from: '2025-12-27', to: '2026-01-02' });
  assert.deepEqual(presetRange('last30', new Date('2026-01-03T12:00Z')), { from: '2025-12-05', to: '2026-01-03' });
  assert.deepEqual(presetRange('last90', new Date('2026-03-31T12:00Z')), { from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(presetRange('month', new Date('2026-01-03')), { from: '2026-01-01', to: '2026-01-03' });
  assert.deepEqual(presetRange('previousMonth', new Date('2026-01-03')), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(presetRange('previousMonth', new Date('2024-03-01')), { from: '2024-02-01', to: '2024-02-29' });
});
test('strict real dates reject rollover, local formats and incomplete ranges', () => {
  assert.equal(isCalendarDate('2024-02-29'), true);
  for (const value of ['2026-02-29', '2026-04-31', '2026-1-01', '', null, '2026-01-01T00:00Z']) assert.equal(isCalendarDate(value), false);
  assert.ok(rangeError({ from: '', to: '2026-01-01', interval: 'daily' }));
  assert.ok(rangeError({ from: '2026-02-01', to: '2026-01-01', interval: 'daily' }));
  assert.ok(rangeError({ from: '2026-01-01', to: '2026-01-01', interval: 'weekly' }));
});
test('daily 92 and monthly 24 bucket boundaries retain partial buckets', () => {
  assert.equal(rangeError({ from: '2026-01-01', to: '2026-04-02', interval: 'daily' }), '');
  assert.match(rangeError({ from: '2026-01-01', to: '2026-04-03', interval: 'daily' }), /92/);
  assert.equal(rangeError({ from: '2025-01-31', to: '2026-12-01', interval: 'monthly' }), '');
  assert.match(rangeError({ from: '2025-01-31', to: '2027-01-01', interval: 'monthly' }), /24/);
});
test('exact INR formatter retains paise at safe-integer maximum', () => {
  assert.equal(amount(0), '₹0.00'); assert.equal(amount(101), '₹1.01');
  assert.equal(amount(Number.MAX_SAFE_INTEGER), '₹9,00,71,99,25,47,409.91');
  for (const value of [null, undefined, -1, 1.1, Number.MAX_SAFE_INTEGER + 1]) assert.equal(amount(value), 'Unavailable');
});
test('counts and rates preserve genuine zero and unavailable values', () => {
  assert.equal(count(0), '0'); assert.equal(count(null), 'Unavailable');
  assert.equal(count(Number.MAX_SAFE_INTEGER), '9,00,71,99,25,47,40,991');
  assert.equal(percent(0), '0%'); assert.equal(percent(33.333333), '33.33%');
  assert.equal(percent(null), 'No appointments'); assert.equal(percent(NaN), 'No appointments');
});
test('UTC labels are stable, including monthly and partial ranges', () => {
  assert.equal(utcDate('2026-01-01T00:15:00+05:30'), '31 Dec 2025');
  assert.equal(rangeLabel({ from: '2026-01-01', to: '2026-01-31' }), '1 Jan 2026 – 31 Jan 2026');
  assert.equal(bucketLabel('2026-01'), 'Jan 2026');
});
test('outcomes include Unknown, omit zero segments and accept empty data', () => {
  assert.deepEqual(outcomeRows({}), []);
  assert.deepEqual(outcomeRows({ Completed: 0, Unknown: 2 }).map((r) => r.status), ['Unknown']);
  assert.deepEqual(chartRows(), []);
  const rows = [{ period: '2026-02' }, { period: '2026-01' }];
  assert.equal(chartRows(rows)[0].period, '2026-01'); assert.equal(rows[0].period, '2026-02');
});

test('weekly buckets start Monday at UTC midnight across a year boundary', () => {
  assert.equal(utcWeekStart('2026-01-04').toISOString(), '2025-12-29T00:00:00.000Z');
  assert.equal(utcWeekStart('2026-01-05').toISOString(), '2026-01-05T00:00:00.000Z');
  const weekly = { from: '2026-01-04', to: '2026-12-27', interval: 'weekly' };
  assert.equal(rangeError(weekly, intervals.patients), '');
  assert.match(rangeError({ ...weekly, to: '2026-12-28' }, intervals.patients), /52 Monday-based/);
  assert.equal(rangeError({ from: '2026-01-04', to: '2026-01-05', interval: 'weekly' }, intervals.patients), '');
});

test('weekly ranges require explicit interval adjustment on restricted tabs without changing dates', () => {
  const range = { from: '2025-12-31', to: '2026-04-04', interval: 'weekly' };
  assert.equal(rangeError(range, intervals.patients), '');
  for (const report of ['overview', 'financial', 'inventory']) {
    assert.match(rangeError(range, intervals[report]), /supported/);
    assert.match(rangeError({ ...range, interval: 'daily' }, intervals[report]), /92/);
    assert.equal(rangeError({ ...range, interval: 'monthly' }, intervals[report]), '');
    assert.deepEqual(range, { from: '2025-12-31', to: '2026-04-04', interval: 'weekly' });
  }
});

test('demographic percentages keep zero categories, empty populations and unavailable values distinct', () => {
  assert.equal(percent(populationShare(1, 3)), '33.33%');
  assert.equal(percent(populationShare(0, 10)), '0%');
  assert.equal(populationShare(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), 100);
  assert.equal(populationShare(0, 0), null);
  assert.equal(populationShare(null, 10), null);
  assert.equal(populationShare(11, 10), null);
  assert.equal(count(null), 'Unavailable');
});
