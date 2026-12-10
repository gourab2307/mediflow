const Patient = require('../models/Patient');
const PatientLifecycleEvent = require('../models/PatientLifecycleEvent');
const Appointment = require('../models/Appointment');
const { fillPeriods } = require('./dateRange');
const { safeTotal } = require('./metricMath');
const { validDate, validReference, inRange, category, sumIf, period, aggregate, count, distribution } = require('./aggregation');

const ageLabels = ['0–17', '18–30', '31–45', '46–60', '61+', 'Unknown'];
// The schema has no upper age limit. Reporting requires whole, finite safe ages.
const validAge = { $cond: [{ $isNumber: '$age' }, { $and: [
  { $gte: ['$age', 0] }, { $lte: ['$age', Number.MAX_SAFE_INTEGER] }, { $eq: ['$age', { $trunc: '$age' }] },
] }, false] };
const ageBand = { $cond: [validAge, { $switch: {
  branches: [17, 30, 45, 60].map((max, i) => ({ case: { $lte: ['$age', max] }, then: ageLabels[i] })), default: '61+',
} }, 'Unknown'] };

async function patientSnapshot(session, { compact = false } = {}) {
  const [snapshot] = await aggregate(Patient, [{ $facet: {
    lifecycle: [{ $group: { _id: { $eq: ['$isArchived', true] }, count: { $sum: 1 } } }],
    ...(compact ? {} : {
      gender: [{ $group: { _id: category('gender', ['Male', 'Female', 'Other']), count: { $sum: 1 } } }],
      age: [{ $group: { _id: ageBand, count: { $sum: 1 } } }],
    }),
    dates: [{ $group: { _id: null, invalid: sumIf({ $not: [validDate('createdAt')] }) } }],
  } }], session);
  return snapshot;
}
async function registrationActivity(range, session) {
  const registrations = await aggregate(Patient, [{ $match: inRange('createdAt', range) },
    { $group: { _id: period('createdAt', range), count: { $sum: 1 } } }], session);
  return registrations;
}

async function patientMetrics(range, session, { now = new Date() } = {}) {
  const snapshot = await patientSnapshot(session);
  const registrations = await registrationActivity(range, session);
  const events = await aggregate(PatientLifecycleEvent, [{ $match: inRange('createdAt', range) },
    { $group: { _id: { period: period('createdAt', range), action: category('action', ['Archive', 'Reactivate']) }, count: { $sum: 1 } } }], session);
  const [eventQuality] = await aggregate(PatientLifecycleEvent, [{ $group: { _id: null,
    invalid: sumIf({ $not: [validDate('createdAt')] }),
  } }], session);
  const [activity] = await aggregate(Appointment, [{ $match: inRange('appointmentDate', range) }, { $facet: {
    patients: [{ $match: { $expr: validReference } }, { $group: { _id: '$patient', completed: { $max: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } },
      { $group: { _id: null, scheduled: { $sum: 1 }, completed: { $sum: '$completed' } } }],
    missing: [{ $group: { _id: null, references: sumIf({ $not: [validReference] }),
      completedReferences: sumIf({ $and: [{ $not: [validReference] }, { $eq: ['$status', 'Completed'] }] }) } }],
  } }], session);
  // Group the selected cohort before the indexed per-patient history lookup.
  // Only one reduced history row is retained per patient, never raw histories.
  const [classification] = await aggregate(Appointment, [
    { $match: { ...inRange('appointmentDate', range), status: 'Completed', $expr: validReference } },
    { $group: { _id: '$patient' } },
    { $lookup: { from: Appointment.collection.name, localField: '_id', foreignField: 'patient',
      pipeline: [{ $match: { status: 'Completed' } }, { $group: { _id: null,
        first: { $min: { $cond: [validDate('appointmentDate'), '$appointmentDate', null] } },
        invalid: sumIf({ $not: [validDate('appointmentDate')] }),
      } }], as: 'history' } },
    { $unwind: '$history' },
    { $group: { _id: null,
      firstCompleted: sumIf({ $and: [{ $eq: ['$history.invalid', 0] }, { $gte: ['$history.first', range.start] }, { $lt: ['$history.first', range.endExclusive] }] }),
      returning: sumIf({ $and: [{ $eq: ['$history.invalid', 0] }, { $lt: ['$history.first', range.start] }] }),
      unclassified: sumIf({ $gt: ['$history.invalid', 0] }),
    } },
  ], session);
  const [appointmentQuality] = await aggregate(Appointment, [{ $group: { _id: null,
    invalid: sumIf({ $not: [validDate('appointmentDate')] }),
    invalidCompleted: sumIf({ $and: [{ $not: [validDate('appointmentDate')] }, { $eq: ['$status', 'Completed'] }] }),
  } }], session);
  const archived = count(snapshot.lifecycle.find((row) => row._id === true)?.count);
  const total = safeTotal(snapshot.lifecycle.map((row) => count(row.count)));
  const genders = distribution(snapshot.gender, ['Male', 'Female', 'Other', 'Unknown']);
  const ages = distribution(snapshot.age, ageLabels);
  const zero = { registrations: 0, archiveEvents: 0, reactivateEvents: 0, unknownLifecycleEvents: 0 };
  const rows = new Map(registrations.map((row) => [row._id, { ...zero, registrations: count(row.count) }]));
  for (const row of events) {
    const metrics = rows.get(row._id.period) ?? { ...zero };
    metrics[{ Archive: 'archiveEvents', Reactivate: 'reactivateEvents', Unknown: 'unknownLifecycleEvents' }[row._id.action]] = count(row.count);
    rows.set(row._id.period, metrics);
  }
  const trends = fillPeriods(range, [...rows].map(([period, metrics]) => ({ period, metrics })), zero);
  const sumTrend = (field) => safeTotal(trends.map((row) => row.metrics[field]));
  return {
    currentSnapshot: { scope: 'Current registered Patient profiles, including archived profiles and profiles without login accounts',
      evaluatedAt: new Date(now).toISOString(), total, active: total - archived, archived },
    periodMetrics: { registrations: sumTrend('registrations'), archiveEvents: sumTrend('archiveEvents'), reactivateEvents: sumTrend('reactivateEvents'),
      scheduled: count(activity.patients[0]?.scheduled), completed: count(activity.patients[0]?.completed),
      firstCompleted: count(classification?.firstCompleted), returning: count(classification?.returning),
      unclassifiedCompletedPatients: count(classification?.unclassified) },
    trends, breakdowns: { gender: genders, ageBands: ages, ageLabel: 'Recorded patient age', demographicScope: 'Current registered profile snapshot' },
    dataQuality: { unknownGender: genders.Unknown, unknownAge: ages.Unknown,
      invalidRegistrationDates: count(snapshot.dates[0]?.invalid), invalidLifecycleDates: count(eventQuality?.invalid),
      unknownLifecycleEvents: sumTrend('unknownLifecycleEvents'), invalidAppointmentDates: count(appointmentQuality?.invalid),
      invalidCompletedAppointmentDates: count(appointmentQuality?.invalidCompleted),
      missingPatientReferences: count(activity.missing[0]?.references), missingCompletedPatientReferences: count(activity.missing[0]?.completedReferences),
      classificationComplete: count(classification?.unclassified) === 0 && count(activity.missing[0]?.completedReferences) === 0 && count(appointmentQuality?.invalidCompleted) === 0,
      referenceSemantics: 'Distinct ObjectId references, including dangling references. Missing or malformed references are excluded and counted as appointment records.',
      historyLimitations: 'Recorded lifecycle history may be incomplete before audit events were introduced. First/returning uses current Completed records across available history; invalid completed dates make that patient unclassifiable. Outside care is unknown.',
      invalidDateScope: 'All records in each source collection; invalid dates cannot be assigned to a selected period.',
      ageLimitations: 'Editable recorded whole-number age, not chronological age or age at consultation; no schema upper age limit.' },
  };
}
module.exports = { patientMetrics, patientSnapshot, registrationActivity };
