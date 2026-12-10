const { readOptions } = require('../reporting/readBudget');
const { limits, AnalyticsError } = require('./common');
const { safeCount } = require('./metricMath');

const statuses = Object.freeze(['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected']);
const types = Object.freeze(['In-Person', 'Teleconsultation']);
const validDate = (field) => ({ $eq: [{ $type: '$' + field }, 'date'] });
const validReference = { $eq: [{ $type: '$patient' }, 'objectId'] };
// Query date bounds support indexes; the expression also rejects arrays containing dates.
const inRange = (field, range) => ({ [field]: { $gte: range.start, $lt: range.endExclusive },
  $and: [{ $expr: validDate(field) }] });
const category = (field, allowed) => ({ $cond: [{ $in: ['$' + field, allowed] }, '$' + field, 'Unknown'] });
const sumIf = (condition) => ({ $sum: { $cond: [condition, 1, 0] } });
function period(field, range) {
  return { $dateToString: { date: { $dateTrunc: { date: '$' + field,
    unit: { daily: 'day', weekly: 'week', monthly: 'month' }[range.interval],
    timezone: 'UTC', ...(range.interval === 'weekly' ? { startOfWeek: 'monday' } : {}) } },
  format: range.interval === 'monthly' ? '%Y-%m' : '%Y-%m-%d', timezone: 'UTC' } };
}
async function aggregate(Model, pipeline, session) {
  const query = Model.aggregate(pipeline).option(readOptions({ maxTimeMS: limits.aggregationMilliseconds }));
  if (session) query.session(session);
  return query;
}
function count(value = 0) {
  // BSON Long values and mocked BigInts must be range checked before conversion.
  if (typeof value === 'bigint' || value?._bsontype === 'Long') {
    const exact = BigInt(value.toString());
    if (exact < 0n || exact > BigInt(Number.MAX_SAFE_INTEGER)) throw new AnalyticsError(500, 'Analytics count exceeds the supported integer range.');
    return Number(exact);
  }
  return safeCount(value);
}
function distribution(rows, labels) {
  const map = new Map(rows.map((row) => [row._id, count(row.count)]));
  return Object.fromEntries(labels.map((label) => [label, map.get(label) ?? 0]));
}
module.exports = { statuses, types, validDate, validReference, inRange, category, sumIf, period, aggregate, count, distribution };
