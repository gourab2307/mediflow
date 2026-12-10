const Appointment = require('../models/Appointment');
const { fillPeriods } = require('./dateRange');
const { rate, safeTotal } = require('./metricMath');
const { statuses, types, validDate, inRange, category, sumIf, period, aggregate, count, distribution } = require('./aggregation');

async function bookingActivity(range, session) {
  const booking = await aggregate(Appointment, [
    { $match: inRange('createdAt', range) },
    { $group: { _id: period('createdAt', range), count: { $sum: 1 } } },
  ], session);
  return booking;
}
async function appointmentDateQuality(session) {
  const [quality] = await aggregate(Appointment, [{ $group: { _id: null,
    invalidCreatedAt: sumIf({ $not: [validDate('createdAt')] }),
    invalidAppointmentDate: sumIf({ $not: [validDate('appointmentDate')] }),
  } }], session);
  return quality;
}

async function appointmentMetrics(range, session) {
  const booking = await bookingActivity(range, session);
  const [scheduled] = await aggregate(Appointment, [
    { $match: inRange('appointmentDate', range) },
    { $facet: {
      statuses: [{ $group: { _id: category('status', statuses), count: { $sum: 1 } } }],
      types: [{ $group: { _id: category('type', types), count: { $sum: 1 } } }],
      trends: [{ $group: { _id: { period: period('appointmentDate', range), status: category('status', statuses) }, count: { $sum: 1 } } }],
    } },
  ], session);
  const quality = await appointmentDateQuality(session);
  const outcomes = distribution(scheduled.statuses, [...statuses, 'Unknown']);
  const total = safeTotal(Object.values(outcomes));
  const booked = safeTotal(booking.map((row) => count(row.count)));
  const rows = new Map();
  const zero = { booked: 0, scheduled: 0, ...Object.fromEntries([...statuses, 'Unknown'].map((s) => [s, 0])) };
  for (const row of booking) rows.set(row._id, { ...zero, booked: count(row.count) });
  for (const row of scheduled.trends) {
    const metrics = rows.get(row._id.period) ?? { ...zero };
    metrics[row._id.status] = count(row.count);
    metrics.scheduled = safeTotal([metrics.scheduled, count(row.count)]);
    rows.set(row._id.period, metrics);
  }
  return {
    periodMetrics: { booked, scheduled: total, ...Object.fromEntries(statuses.map((s) => [s.toLowerCase(), outcomes[s]])),
      completionRate: rate(outcomes.Completed, total), cancellationRate: rate(outcomes.Cancelled, total),
      finalizedCompletionRate: rate(outcomes.Completed, safeTotal([outcomes.Completed, outcomes.Cancelled, outcomes.Rejected])) },
    trends: fillPeriods(range, [...rows].map(([period, metrics]) => ({ period, metrics })), zero),
    breakdowns: { outcomes, types: distribution(scheduled.types, [...types, 'Unknown']) },
    dataQuality: { unknownStatus: outcomes.Unknown, unknownType: distribution(scheduled.types, ['Unknown']).Unknown,
      invalidCreatedAt: count(quality?.invalidCreatedAt), invalidAppointmentDate: count(quality?.invalidAppointmentDate),
      invalidDateScope: 'All recorded appointments; invalid dates are excluded only from their date-dependent metrics.',
      outcomeSemantics: 'Current recorded outcomes grouped by scheduled date, not status-change events or historical status snapshots.' },
  };
}
module.exports = { appointmentMetrics, bookingActivity, appointmentDateQuality };
