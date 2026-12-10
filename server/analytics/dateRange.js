const { AnalyticsError, validateQuery } = require('./common');

const DAY_MS = 86400000;
const bucketLimits = Object.freeze({ daily: 92, weekly: 52, monthly: 24 });

function utcDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AnalyticsError(400, label + ' must be a UTC date in YYYY-MM-DD format.');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AnalyticsError(400, label + ' must be a real calendar date.');
  }
  return date;
}

function periodStart(date, interval) {
  const result = new Date(date);
  if (interval === 'weekly') result.setUTCDate(result.getUTCDate() - (result.getUTCDay() + 6) % 7);
  if (interval === 'monthly') result.setUTCDate(1);
  return result;
}

function nextPeriod(date, interval) {
  const result = new Date(date);
  if (interval === 'monthly') result.setUTCMonth(result.getUTCMonth() + 1);
  else result.setUTCDate(result.getUTCDate() + (interval === 'weekly' ? 7 : 1));
  return result;
}

function readDateRange(query, { now = new Date(), allowedFields = [], intervals = Object.keys(bucketLimits) } = {}) {
  validateQuery(query, ['from', 'to', 'interval', ...allowedFields]);
  const interval = query.interval ?? 'daily';
  if (!Object.hasOwn(bucketLimits, interval)) {
    throw new AnalyticsError(400, 'Use an interval supported by this analytics endpoint.');
  }
  if (!intervals.includes(interval)) throw new AnalyticsError(400, 'Use ' + intervals.map((value) => 'interval=' + value).join(' or ') + '.');
  if ((query.from === undefined) !== (query.to === undefined)) {
    throw new AnalyticsError(400, 'Provide both from and to dates.');
  }
  const reference = new Date(now);
  if (!Number.isFinite(reference.getTime())) throw new AnalyticsError(500, 'Invalid analytics reference time.');
  reference.setUTCHours(0, 0, 0, 0);
  const defaulted = query.from === undefined;
  const start = defaulted ? new Date(reference.getTime() - 29 * DAY_MS) : utcDate(query.from, 'from');
  const end = defaulted ? reference : utcDate(query.to, 'to');
  if (start > end) throw new AnalyticsError(400, 'from must be on or before to.');
  const first = periodStart(start, interval);
  const last = periodStart(end, interval);
  const count = interval === 'monthly'
    ? (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() + 1
    : (last - first) / (DAY_MS * (interval === 'weekly' ? 7 : 1)) + 1;
  if (count > bucketLimits[interval]) throw new AnalyticsError(400, 'Reporting range exceeds ' + bucketLimits[interval] + ' ' + interval + ' buckets.');
  const endExclusive = new Date(end.getTime() + DAY_MS);
  return {
    from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10),
    start, endExclusive, interval, bucketCount: count, defaulted,
  };
}

function dateBuckets(range) {
  if (!Object.hasOwn(bucketLimits, range.interval) || !Number.isSafeInteger(range.bucketCount) || range.bucketCount < 1 ||
      range.bucketCount > bucketLimits[range.interval]) throw new AnalyticsError(500, 'Invalid validated reporting range.');
  let date = periodStart(range.start, range.interval);
  return Array.from({ length: range.bucketCount }, () => {
    const next = nextPeriod(date, range.interval);
    const bucket = {
      period: date.toISOString().slice(0, range.interval === 'monthly' ? 7 : 10),
      start: date.toISOString(), endExclusive: next.toISOString(),
      effectiveStart: new Date(Math.max(date, range.start)).toISOString(),
      effectiveEndExclusive: new Date(Math.min(next, range.endExclusive)).toISOString(),
    };
    date = next;
    return bucket;
  });
}

function fillPeriods(range, rows, zeroMetrics) {
  const buckets = dateBuckets(range);
  const expected = new Set(buckets.map((bucket) => bucket.period));
  const values = new Map();
  for (const row of rows) {
    if (!expected.has(row.period) || values.has(row.period) || !Object.hasOwn(row, 'metrics')) {
      throw new AnalyticsError(500, 'Invalid analytics period result.');
    }
    values.set(row.period, row.metrics);
  }
  return buckets.map((bucket) => ({ ...bucket, metrics: values.has(bucket.period) ? values.get(bucket.period) : { ...zeroMetrics } }));
}

module.exports = { readDateRange, dateBuckets, fillPeriods, utcDate, bucketLimits };
