const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const { AnalyticsError, limits } = require('./common');
const { rate, safeTotal } = require('./metricMath');
const { fillPeriods } = require('./dateRange');
const { aggregate, count, statuses, category, inRange, period, sumIf, validDate, validReference, distribution } = require('./aggregation');

const isObjectId = (field) => ({ $eq: [{ $type: '$' + field }, 'objectId'] });
const activeState = (field) => ({ $switch: { branches: [
  { case: { $eq: ['$' + field, true] }, then: 'active' },
  { case: { $eq: ['$' + field, false] }, then: 'inactive' },
], default: 'unknownStatus' } });
const not = (condition) => ({ $not: [condition] });
const statusFields = [...statuses, 'Unknown'];
const additiveFields = ['scheduled', ...statusFields];
const sumFields = (fields) => Object.fromEntries(fields.map((key) => [key, { $sum: '$' + key }]));
const outcomeCounts = () => Object.fromEntries(statusFields.map((status) => [status,
  sumIf({ $eq: [category('status', statuses), status] })]));

async function directorySnapshot(session) {
  const [doctors] = await aggregate(Doctor, [
    { $project: { isActive: 1, userId: { $cond: [isObjectId('userId'), '$userId', null] } } },
    { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id',
      pipeline: [{ $project: { _id: 1, role: 1, isActive: 1 } }], as: 'account' } },
    { $set: { account: { $arrayElemAt: ['$account', 0] } } },
    { $set: { profileState: activeState('isActive'), accountState: { $switch: { branches: [
      { case: not(isObjectId('userId')), then: 'missingReference' },
      { case: not(isObjectId('account._id')), then: 'missingAccount' },
      { case: { $ne: ['$account.role', 'doctor'] }, then: 'roleMismatch' },
    ], default: activeState('account.isActive') } } } },
    { $group: { _id: null, total: { $sum: 1 },
      ...Object.fromEntries(['active', 'inactive', 'unknownStatus'].map((key) => [key, sumIf({ $eq: ['$profileState', key] })])),
      ...Object.fromEntries(['active', 'inactive', 'unknownStatus', 'missingReference', 'missingAccount', 'roleMismatch']
        .map((key) => ['account_' + key, sumIf({ $eq: ['$accountState', key] })])),
      activityMismatch: sumIf({ $and: [
        { $in: ['$profileState', ['active', 'inactive']] }, { $in: ['$accountState', ['active', 'inactive']] },
        { $ne: ['$profileState', '$accountState'] },
      ] }),
    } },
  ], session);
  const [departments] = await aggregate(Department, [
    { $group: { _id: null, total: { $sum: 1 },
      ...Object.fromEntries(['active', 'inactive', 'unknownStatus'].map((key) => [key, sumIf({ $eq: [activeState('isActive'), key] })])),
    } },
  ], session);
  const counts = (row) => Object.fromEntries(['total', 'active', 'inactive', 'unknownStatus'].map((key) => [key, count(row?.[key])]));
  return { doctors: { ...counts(doctors), linkedAccounts: {
    ...Object.fromEntries(['active', 'inactive', 'unknownStatus', 'missingReference', 'missingAccount', 'roleMismatch']
      .map((key) => [key, count(doctors?.['account_' + key])])),
    activityMismatch: count(doctors?.activityMismatch),
  } }, departments: counts(departments) };
}

// Count one valid patient reference per dimension without retaining unbounded sets.
// Invalid dimension references share a null group; dangling ObjectIds stay distinct.
function workloadPipeline(range, field, Model, { limit = limits.breakdownRows, includePatients = true, separateUnattributed = false } = {}) {
  const summarize = { _id: null, groups: { $sum: 1 }, ...sumFields(additiveFields),
    missingReferenceAppointments: { $sum: { $cond: [not(isObjectId('_id')), '$scheduled', 0] } },
    danglingReferenceAppointments: { $sum: { $cond: [{ $and: [isObjectId('_id'), not(isObjectId('directory._id'))] }, '$scheduled', 0] } },
  };
  return [
    { $match: inRange('appointmentDate', range) },
    { $group: { _id: includePatients ? {
      dimension: { $cond: [isObjectId(field), '$' + field, null] },
      patient: { $cond: [validReference, '$patient', null] },
    } : { $cond: [isObjectId(field), '$' + field, null] }, scheduled: { $sum: 1 }, ...outcomeCounts() } },
    ...(includePatients ? [{ $group: { _id: '$_id.dimension', ...sumFields(additiveFields),
      distinctPatients: sumIf(isObjectId('_id.patient')),
      distinctCompletedPatients: sumIf({ $and: [isObjectId('_id.patient'), { $gt: ['$Completed', 0] }] }),
    } }] : []),
    { $lookup: { from: Model.collection.name, localField: '_id', foreignField: '_id',
      pipeline: [{ $project: { _id: 1, isActive: 1,
        name: { $cond: [{ $eq: [{ $type: '$name' }, 'string'] }, { $substrCP: ['$name', 0, 160] }, null] },
      } }], as: 'directory' } },
    { $set: { directory: { $arrayElemAt: ['$directory', 0] } } },
    { $facet: {
      rows: [...(separateUnattributed ? [{ $match: { _id: { $ne: null } } }] : []), { $sort: { scheduled: -1, _id: 1 } }, { $limit: limit }],
      ...(separateUnattributed ? { unattributed: [{ $match: { _id: null } }] } : {}),
      summary: [{ $group: summarize }],
      omitted: [...(separateUnattributed ? [{ $match: { _id: { $ne: null } } }] : []), { $sort: { scheduled: -1, _id: 1 } }, { $skip: limit }, { $group: summarize }],
    } },
  ];
}
function additiveMetrics(row) {
  const scheduled = count(row?.scheduled);
  const outcomes = Object.fromEntries(statusFields.map((key) => [key, count(row?.[key])]));
  if (safeTotal(Object.values(outcomes)) !== scheduled) throw new AnalyticsError(500, 'Clinical outcome counts do not reconcile.');
  return { scheduled, outcomes, completionRate: rate(outcomes.Completed, scheduled) };
}
function rankedWorkload(result, label, total, { limit = limits.breakdownRows, includePatients = true, separateUnattributed = false } = {}) {
  const summary = result.summary[0];
  if (count(summary?.scheduled) !== total) throw new AnalyticsError(500, 'Clinical workload counts do not reconcile.');
  const omitted = result.omitted[0];
  const mapRow = (row) => {
    const exists = Boolean(row.directory?._id);
    const id = row._id?.toString() ?? null;
    return { id, name: exists && typeof row.directory.name === 'string' && row.directory.name.trim()
      ? row.directory.name : id ? 'Unknown ' + label : 'Unattributed ' + label,
    attribution: exists ? 'directory' : id ? 'danglingReference' : 'missingOrInvalidReference',
    directoryStatus: exists ? row.directory.isActive === true ? 'active' : row.directory.isActive === false ? 'inactive' : 'unknownStatus' : null,
    ...additiveMetrics(row), ...(includePatients ? { distinctPatients: count(row.distinctPatients), distinctCompletedPatients: count(row.distinctCompletedPatients) } : {}) };
  };
  const rows = result.rows.map(mapRow);
  const unattributed = result.unattributed?.[0] ? mapRow(result.unattributed[0]) : null;
  const other = omitted ? { name: 'Other', ...additiveMetrics(omitted), ...(includePatients ? { distinctPatients: null, distinctCompletedPatients: null,
    distinctPatientLimitation: 'Distinct patients across omitted groups are unavailable; group-level distinct counts cannot be added.' } : {}) } : null;
  if (safeTotal([...rows.map((row) => row.scheduled), other?.scheduled ?? 0, unattributed?.scheduled ?? 0]) !== total) throw new AnalyticsError(500, 'Clinical ranking counts do not reconcile.');
  return { rows, other, ...(separateUnattributed ? { unattributed } : {}), ranking: { limit, order: 'scheduled descending, reference ascending',
    totalGroups: count(summary?.groups), returnedGroups: rows.length, ...(separateUnattributed ? { unattributedGroups: unattributed ? 1 : 0 } : {}), omittedGroups: count(omitted?.groups),
    population: 'Groups with selected-period activity, including missing/invalid and dangling references',
    displayNames: 'Current directory names, limited to 160 Unicode characters', distinctCountsAdditive: false },
  diagnostics: { missingOrInvalidReferenceAppointments: count(summary?.missingReferenceAppointments),
    danglingReferenceAppointments: count(summary?.danglingReferenceAppointments) } };
}

async function scheduledActivity(range, session) {
  const [cohort] = await aggregate(Appointment, [
    { $match: inRange('appointmentDate', range) }, { $facet: {
      outcomes: [{ $group: { _id: category('status', statuses), count: { $sum: 1 } } }],
      patients: [{ $match: { $expr: validReference } }, { $group: { _id: '$patient',
        completed: { $max: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } },
      { $group: { _id: null, scheduled: { $sum: 1 }, completed: { $sum: '$completed' } } }],
      trends: [{ $group: { _id: period('appointmentDate', range), scheduled: { $sum: 1 }, completed: sumIf({ $eq: ['$status', 'Completed'] }) } }],
      quality: [{ $group: { _id: null, missingPatientReferences: sumIf(not(validReference)),
        missingCompletedPatientReferences: sumIf({ $and: [not(validReference), { $eq: ['$status', 'Completed'] }] }),
      } }],
    } },
  ], session);
  return cohort;
}

async function clinicalMetrics(range, session, { now = new Date() } = {}) {
  const directory = await directorySnapshot(session);
  const cohort = await scheduledActivity(range, session);
  const outcomes = distribution(cohort.outcomes, statusFields);
  const scheduled = safeTotal(Object.values(outcomes));
  const [doctorGroups] = await aggregate(Appointment, workloadPipeline(range, 'doctor', Doctor), session);
  const [departmentGroups] = await aggregate(Appointment, workloadPipeline(range, 'department', Department), session);
  const doctors = rankedWorkload(doctorGroups, 'doctor', scheduled);
  const departments = rankedWorkload(departmentGroups, 'department', scheduled);
  const [dateQuality] = await aggregate(Appointment, [{ $group: { _id: null, invalid: sumIf(not(validDate('appointmentDate'))) } }], session);
  return {
    currentSnapshot: { scope: 'Current Doctor profiles and Department records; independent of selected dates', evaluatedAt: new Date(now).toISOString(), ...directory },
    periodMetrics: { scheduled, completed: outcomes.Completed, distinctPatients: count(cohort.patients[0]?.scheduled),
      distinctCompletedPatients: count(cohort.patients[0]?.completed), completionRate: rate(outcomes.Completed, scheduled) },
    trends: fillPeriods(range, cohort.trends.map((row) => ({ period: row._id,
      metrics: { scheduled: count(row.scheduled), completed: count(row.completed) } })), { scheduled: 0, completed: 0 }),
    breakdowns: { outcomes, doctors, departments },
    dataQuality: { unknownStatus: outcomes.Unknown, missingPatientReferences: count(cohort.quality[0]?.missingPatientReferences),
      missingCompletedPatientReferences: count(cohort.quality[0]?.missingCompletedPatientReferences),
      invalidAppointmentDates: count(dateQuality?.invalid), invalidDateScope: 'All recorded appointments; invalid dates are excluded from scheduled-date metrics.',
      referenceSemantics: 'Distinct ObjectId patient references include dangling references and archived profiles. Missing/invalid references are excluded from distinct counts and diagnosed as appointment-record counts.',
      directorySemantics: 'Explicit boolean flags only; missing/malformed flags are unknownStatus. Profile status and linked account status are separate and do not establish historical activity or authentication eligibility.',
      outcomeSemantics: 'Current scheduled-cohort outcomes, not completion events, clinical quality or doctor efficiency.',
    },
  };
}
module.exports = { clinicalMetrics, directorySnapshot, scheduledActivity, workloadPipeline, rankedWorkload };
