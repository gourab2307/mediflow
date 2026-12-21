import { API_BASE_URL } from '../../api/config.js';
import { useEffect, useState } from 'react';
import { bucketLimits, intervals, isCalendarDate, rangeError, rangeKey, utcWeekStart } from './analyticsDateRange.js';
import { outcomeStyles } from './analyticsFormat.js';
const safe = (value) => Number.isSafeInteger(value) && value >= 0;
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const read = (value, path) => path.split('.').reduce((row, key) => row?.[key], value);
// Fail closed on malformed reports rather than rendering missing metrics as genuine zeroes.
export function validOverview(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || !Number.isFinite(Date.parse(value.generatedAt)) || !Array.isArray(value.trends)) return false;
  const objects = ['currentSnapshot.patients', 'currentSnapshot.doctors', 'currentSnapshot.departments',
    'currentSnapshot.financial', 'currentSnapshot.inventory.valuation', 'periodMetrics.patients',
    'periodMetrics.appointments.completionRate', 'periodMetrics.financial', 'breakdowns.appointmentOutcomes',
    'breakdowns.departments', 'dataQuality.directories.doctorLinkedAccounts', 'dataQuality.patients',
    'dataQuality.appointments', 'dataQuality.inventory'];
  if (objects.some((path) => !object(read(value, path)))) return false;
  const countPaths = ['currentSnapshot.patients.total', 'currentSnapshot.patients.active', 'currentSnapshot.patients.archived',
    ...['doctors', 'departments'].flatMap((type) => ['active', 'inactive', 'unknownStatus'].map((key) => `currentSnapshot.${type}.${key}`)),
    ...['activeItemCount', 'lowStockItemCount', 'outOfStockItemCount', 'expiredBatchCount', 'expiringSoonBatchCount', 'quarantinedBatchCount', 'expiringSoonDays'].map((key) => `currentSnapshot.inventory.${key}`),
    'periodMetrics.patients.registrations', ...['booked', 'scheduled', 'completionRate.numerator', 'completionRate.denominator'].map((key) => `periodMetrics.appointments.${key}`),
    ...['issuedInvoiceCount', 'voidInvoiceCount', 'successfulPaymentCount'].map((key) => `periodMetrics.financial.${key}`),
    ...['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown'].map((key) => `breakdowns.appointmentOutcomes.${key}`)];
  if (countPaths.some((path) => !safe(read(value, path)))) return false;
  const nullableMoney = ['currentSnapshot.financial.totalOutstandingPaise', 'periodMetrics.financial.billedPaise', 'periodMetrics.financial.collectedPaise',
    ...['physicalCostPaise', 'usableCostPaise', 'unavailableCostPaise'].map((key) => `currentSnapshot.inventory.valuation.${key}`)];
  if (nullableMoney.some((path) => read(value, path) !== null && !safe(read(value, path)))) return false;
  const rate = value.periodMetrics.appointments.completionRate.percentage;
  if (rate !== null && (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100)) return false;
  const departments = value.breakdowns.departments;
  if (!Array.isArray(departments.rows) || departments.rows.length > 5) return false;
  if ([...departments.rows, departments.other, departments.unattributed].filter(Boolean)
    .some((row) => typeof row.name !== 'string' || !safe(row.scheduled) || (row.id != null && typeof row.id !== 'string'))) return false;
  if (['currentSnapshot.inventory.valuation', 'dataQuality.inventory'].some((path) =>
    !Array.isArray(read(value, path + '.incompleteFields')) || !Array.isArray(read(value, path + '.overflowingFields')))) return false;
  return value.trends.length <= (range.interval === 'daily' ? 92 : 24) && value.trends.every((row) =>
    typeof row.period === 'string' && Number.isFinite(Date.parse(row.effectiveStart)) && Number.isFinite(Date.parse(row.effectiveEndExclusive))
    && ['patients.registrations', 'appointments.booked', 'appointments.scheduled'].every((path) => safe(read(row.metrics, path)))
    && ['financial.billedPaise', 'financial.collectedPaise'].every((path) => read(row.metrics, path) === null || safe(read(row.metrics, path))));
}
export const patientGenderCategories = ['Male', 'Female', 'Other', 'Unknown'];
export const patientAgeBands = ['0–17', '18–30', '31–45', '46–60', '61+', 'Unknown'];
export const patientDiagnostics = {
  unknownGender: 'Profiles with unknown recorded gender',
  unknownAge: 'Profiles with missing or invalid recorded age',
  invalidRegistrationDates: 'Profiles with missing or invalid registration dates',
  invalidLifecycleDates: 'Lifecycle events with missing or invalid dates',
  unknownLifecycleEvents: 'Lifecycle events with unknown action in this period',
  invalidAppointmentDates: 'Appointments with missing or invalid scheduled dates',
  invalidCompletedAppointmentDates: 'Completed appointments with missing or invalid scheduled dates',
  missingPatientReferences: 'Appointments in this period with missing or malformed patient references',
  missingCompletedPatientReferences: 'Completed appointments in this period with missing or malformed patient references',
};
const patientPeriodFields = ['registrations', 'archiveEvents', 'reactivateEvents', 'scheduled', 'completed',
  'firstCompleted', 'returning', 'unclassifiedCompletedPatients'];
const patientTrendFields = ['registrations', 'archiveEvents', 'reactivateEvents', 'unknownLifecycleEvents'];
const validCounts = (value, keys) => object(value) && keys.every((key) => safe(value[key]));

export function validPatients(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || value.range.timezone !== 'UTC' || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const { currentSnapshot, periodMetrics, breakdowns, dataQuality, trends } = value;
  if (!validCounts(currentSnapshot, ['total', 'active', 'archived'])
    || !validCounts(periodMetrics, patientPeriodFields)
    || !validCounts(breakdowns?.gender, patientGenderCategories) || !validCounts(breakdowns?.ageBands, patientAgeBands)
    || !validCounts(dataQuality, Object.keys(patientDiagnostics)) || typeof dataQuality.classificationComplete !== 'boolean'
    || !['referenceSemantics', 'historyLimitations', 'invalidDateScope', 'ageLimitations'].every((key) => typeof dataQuality[key] === 'string')) return false;
  const { firstCompleted, returning, unclassifiedCompletedPatients, completed } = periodMetrics;
  if (BigInt(firstCompleted) + BigInt(returning) + BigInt(unclassifiedCompletedPatients) !== BigInt(completed)) return false;
  return validTrends(trends, range, (metrics) => validCounts(metrics, patientTrendFields));
}

function validTrends(trends, range, validateMetrics) {
  if (!Array.isArray(trends) || trends.length > bucketLimits[range.interval]) return false;
  const startOfRange = Date.parse(range.from);
  const endOfRange = Date.parse(range.to) + 86400000;
  const seen = new Set();
  return trends.every((row) => {
    if (!object(row) || typeof row.period !== 'string' || seen.has(row.period)) return false;
    seen.add(row.period);
    const monthly = range.interval === 'monthly';
    const weekly = range.interval === 'weekly';
    const periodDate = monthly ? row.period + '-01' : row.period;
    if (!isCalendarDate(periodDate)) return false;
    const start = Date.parse(periodDate);
    if (weekly && utcWeekStart(periodDate).getTime() !== start) return false;
    const end = new Date(start);
    if (monthly) end.setUTCMonth(end.getUTCMonth() + 1);
    else end.setUTCDate(end.getUTCDate() + (weekly ? 7 : 1));
    const effectiveStart = Math.max(start, startOfRange);
    const effectiveEnd = Math.min(end.getTime(), endOfRange);
    return effectiveStart < effectiveEnd && Date.parse(row.start) === start && Date.parse(row.endExclusive) === end.getTime()
      && Date.parse(row.effectiveStart) === effectiveStart && Date.parse(row.effectiveEndExclusive) === effectiveEnd
      && validateMetrics(row.metrics);
  });
}

const appointmentStatuses = Object.keys(outcomeStyles);
export const appointmentTypes = ['In-Person', 'Teleconsultation', 'Unknown'];
export const appointmentDiagnostics = {
  unknownStatus: 'Scheduled appointments with unknown status',
  unknownType: 'Scheduled appointments with unknown type',
  invalidCreatedAt: 'Appointments with missing or invalid booking dates',
  invalidAppointmentDate: 'Appointments with missing or invalid scheduled dates',
};
const appointmentPeriodCounts = ['booked', 'scheduled', ...appointmentStatuses.filter((status) => status !== 'Unknown').map((status) => status.toLowerCase())];
const appointmentTrendCounts = ['booked', 'scheduled', ...appointmentStatuses];
const totalCounts = (row, keys) => keys.reduce((sum, key) => sum + BigInt(row[key]), 0n);

function validRate(rate, numerator, denominator) {
  if (!validCounts(rate, ['numerator', 'denominator']) || rate.numerator !== numerator || BigInt(rate.denominator) !== denominator) return false;
  const { percentage } = rate;
  return rate.denominator === 0 ? percentage === null
    : Number.isFinite(percentage) && percentage >= 0 && percentage <= 100;
}

export function validAppointments(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || value.range.timezone !== 'UTC' || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const { periodMetrics, breakdowns, dataQuality, trends } = value;
  if (!validCounts(periodMetrics, appointmentPeriodCounts)
    || !validCounts(breakdowns?.outcomes, appointmentStatuses) || !validCounts(breakdowns?.types, appointmentTypes)
    || !validCounts(dataQuality, Object.keys(appointmentDiagnostics))
    || typeof dataQuality.invalidDateScope !== 'string' || typeof dataQuality.outcomeSemantics !== 'string') return false;

  const { outcomes, types } = breakdowns;
  const { scheduled, completed, cancelled, completionRate, cancellationRate, finalizedCompletionRate } = periodMetrics;
  const scheduledTotal = BigInt(scheduled);
  if (totalCounts(outcomes, appointmentStatuses) !== scheduledTotal || totalCounts(types, appointmentTypes) !== scheduledTotal
    || appointmentStatuses.some((status) => status !== 'Unknown' && outcomes[status] !== periodMetrics[status.toLowerCase()])
    || outcomes.Unknown !== dataQuality.unknownStatus || types.Unknown !== dataQuality.unknownType) return false;

  return validRate(completionRate, completed, scheduledTotal) && validRate(cancellationRate, cancelled, scheduledTotal)
    && validRate(finalizedCompletionRate, completed, totalCounts(outcomes, ['Completed', 'Cancelled', 'Rejected']))
    && validTrends(trends, range, (metrics) => validCounts(metrics, appointmentTrendCounts)
      && totalCounts(metrics, appointmentStatuses) === BigInt(metrics.scheduled));
}

export const clinicalDirectoryCounts = ['total', 'active', 'inactive', 'unknownStatus'];
export const clinicalAccountLabels = {
  active: 'Active linked accounts', inactive: 'Inactive linked accounts', unknownStatus: 'Unknown linked account state',
  missingReference: 'Missing or invalid account link', missingAccount: 'Linked account unavailable',
  roleMismatch: 'Linked account role mismatch', activityMismatch: 'Profile and account activity mismatch',
};
export const clinicalQualityLabels = {
  unknownStatus: 'Appointments with unknown status', missingPatientReferences: 'Appointments with missing or invalid patient references',
  missingCompletedPatientReferences: 'Completed appointments with missing or invalid patient references',
  invalidAppointmentDates: 'Appointments with invalid or missing scheduled dates (all dates)',
};
const workloadCounts = ['scheduled', 'completed', 'distinctPatients', 'distinctCompletedPatients'];
const referenceDiagnostics = ['missingOrInvalidReferenceAppointments', 'danglingReferenceAppointments'];

function validWorkload(row, other = false) {
  return typeof row?.name === 'string' && safe(row.scheduled)
    && validCounts(row.outcomes, appointmentStatuses) && totalCounts(row.outcomes, appointmentStatuses) === BigInt(row.scheduled)
    && validRate(row.completionRate, row.outcomes.Completed, BigInt(row.scheduled))
    && (other ? row.distinctPatients === null && row.distinctCompletedPatients === null
      : validCounts(row, ['distinctPatients', 'distinctCompletedPatients'])
        && ['directory', 'danglingReference', 'missingOrInvalidReference'].includes(row.attribution)
        && (row.attribution === 'directory' ? clinicalDirectoryCounts.slice(1).includes(row.directoryStatus) : row.directoryStatus === null));
}

function validRanking(group, outcomes) {
  if (!Array.isArray(group?.rows) || !validCounts(group.ranking, ['limit', 'totalGroups', 'returnedGroups', 'omittedGroups'])
    || !validCounts(group.diagnostics, referenceDiagnostics)) return false;
  const { rows, other, ranking } = group;
  if (ranking.limit !== 20 || rows.length > ranking.limit || ranking.returnedGroups !== rows.length
    || ranking.totalGroups - ranking.returnedGroups !== ranking.omittedGroups
    || !rows.every((row) => validWorkload(row))
    || (ranking.omittedGroups > 0 ? !validWorkload(other, true) : other !== null)) return false;
  const groups = other ? [...rows, other] : rows;
  return appointmentStatuses.every((status) => groups.reduce((sum, row) => sum + BigInt(row.outcomes[status]), 0n) === BigInt(outcomes[status]));
}

export function validClinical(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || value.range.timezone !== 'UTC' || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const { currentSnapshot, periodMetrics, breakdowns, dataQuality, trends } = value;
  if (!validCounts(currentSnapshot?.doctors, clinicalDirectoryCounts)
    || !validCounts(currentSnapshot?.departments, clinicalDirectoryCounts)
    || !validCounts(currentSnapshot.doctors.linkedAccounts, Object.keys(clinicalAccountLabels))
    || !validCounts(periodMetrics, workloadCounts) || !validCounts(dataQuality, Object.keys(clinicalQualityLabels))
    || !['invalidDateScope', 'referenceSemantics', 'directorySemantics', 'outcomeSemantics'].every((key) => typeof dataQuality[key] === 'string')
    || !validCounts(breakdowns?.outcomes, appointmentStatuses)) return false;
  const { outcomes, doctors, departments } = breakdowns;
  const scheduled = BigInt(periodMetrics.scheduled);
  return totalCounts(outcomes, appointmentStatuses) === scheduled && outcomes.Completed === periodMetrics.completed
    && outcomes.Unknown === dataQuality.unknownStatus && validRate(periodMetrics.completionRate, periodMetrics.completed, scheduled)
    && validRanking(doctors, outcomes) && validRanking(departments, outcomes)
    && validTrends(trends, range, (metrics) => validCounts(metrics, ['scheduled', 'completed']) && metrics.completed <= metrics.scheduled);
}

export const financialRankings = ['billedByDoctor', 'collectedByDoctor', 'billedByDepartment', 'collectedByDepartment'];
const financialPeriodFields = ['billedPaise', 'collectedPaise', 'issuedInvoiceCount', 'allInvoiceCount', 'voidInvoiceCount', 'successfulPaymentCount'];
const financialSnapshotFields = ['totalBilledPaise', 'totalCollectedPaise', 'totalOutstandingPaise', 'collectedOnIssuedInvoicesPaise',
  'collectedOnVoidInvoicesPaise', 'unattributedCollectedPaise', 'appliedToIssuedInvoicesPaise', 'totalIssuedInvoices',
  'paidInvoices', 'partiallyPaidInvoices', 'unpaidInvoices', 'voidInvoices', 'successfulPaymentCount'];
const sumField = (rows, key) => rows.reduce((sum, row) => sum + BigInt(row[key]), 0n);
const invoiceStatuses = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const paymentMethods = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'];

function validFinancialRanking(group, amount, count) {
  const { rows, other, ranking, totalAmountPaise, dataQuality } = group ?? {};
  if (!Array.isArray(rows) || !validCounts(ranking, ['limit', 'totalGroups', 'returnedGroups', 'omittedGroups'])
    || ranking.limit !== 20 || rows.length > 20 || ranking.returnedGroups !== rows.length
    || ranking.totalGroups - rows.length !== ranking.omittedGroups
    || !validCounts(dataQuality, ['missingReferenceCount', 'danglingReferenceCount'])
    || totalAmountPaise !== amount || (ranking.omittedGroups > 0 ? !other : other !== null)) return false;
  if (rows.some((row) => !['historicalReference', 'danglingReference', 'missingOrInvalidReference'].includes(row?.attribution))) return false;
  const groups = other ? [...rows, other] : rows;
  return groups.every((row) => typeof row?.name === 'string' && validCounts(row, ['amountPaise', 'count']))
    && sumField(groups, 'amountPaise') === BigInt(amount) && sumField(groups, 'count') === BigInt(count);
}

export function validFinancial(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || value.range.timezone !== 'UTC' || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const { currentSnapshot, periodMetrics, breakdowns, trends, dataQuality } = value;
  if (!validCounts(currentSnapshot, financialSnapshotFields) || !validCounts(periodMetrics, financialPeriodFields)
    || currentSnapshot.currency !== 'INR' || periodMetrics.currency !== 'INR'
    || !Number.isFinite(currentSnapshot.collectionRatePercent) || currentSnapshot.collectionRatePercent < 0 || currentSnapshot.collectionRatePercent > 100
    || dataQuality?.amountUnit !== 'integer paise') return false;
  const { invoiceStatusDistribution: statuses, paymentMethods: methods } = breakdowns ?? {};
  if (!Array.isArray(statuses) || statuses.length !== invoiceStatuses.length || !invoiceStatuses.every((key) => statuses.some((row) => row?.status === key && safe(row.count)))
    || !Array.isArray(methods) || methods.length < 4 || methods.length > 5
    || !paymentMethods.slice(0, 4).every((key) => methods.some((row) => row?.method === key))
    || new Set(methods.map((row) => row?.method)).size !== methods.length
    || !methods.every((row) => paymentMethods.includes(row?.method) && validCounts(row, ['amountPaise', 'transactionCount']))) return false;
  return sumField(statuses, 'count') === BigInt(periodMetrics.allInvoiceCount)
    && sumField(methods, 'amountPaise') === BigInt(periodMetrics.collectedPaise)
    && sumField(methods, 'transactionCount') === BigInt(periodMetrics.successfulPaymentCount)
    && financialRankings.every((key) => key.startsWith('billed')
      ? validFinancialRanking(breakdowns[key], periodMetrics.billedPaise, periodMetrics.issuedInvoiceCount)
      : validFinancialRanking(breakdowns[key], periodMetrics.collectedPaise, periodMetrics.successfulPaymentCount))
    && validTrends(trends, range, (metrics) => validCounts(metrics, financialPeriodFields));
}

export const inventoryMovementTypes = ['Receipt', 'Issue', 'Adjustment Increase', 'Adjustment Decrease', 'Disposal', 'Other'];
const inventoryOperationTypes = ['Receipt', 'Issue', 'Adjustment', 'Disposal', 'Other'];
export const inventoryValuationLabels = {
  physicalCostPaise: 'Physical stock', usableCostPaise: 'Usable stock', unavailableCostPaise: 'Unavailable stock',
  quarantinedCostPaise: 'Quarantine', expiredCostPaise: 'Expired', missingExpiryCostPaise: 'Missing required expiry',
  otherUnavailableCostPaise: 'Other unavailable stock',
};
export const inventoryBatchAlerts = {
  expiringSoonBatchCount: 'Expiring soon', expiredBatchCount: 'Expired', quarantinedBatchCount: 'Quarantined',
  missingExpiryBatchCount: 'Missing required expiry', otherUnavailableBatchCount: 'Other unavailable',
};
export const inventoryQualityCounts = {
  invalidQuantityBatchCount: 'Batches with invalid quantity', unknownValueBatchCount: 'Batches with unknown acquisition value',
  overflowingValueBatchCount: 'Batches exceeding the supported acquisition value',
};
const inventorySnapshotFields = [
  'activeItemCount', 'archivedItemCount', 'activeSupplierCount', 'archivedSupplierCount',
  'inStockItemCount', 'lowStockItemCount', 'outOfStockItemCount', 'unknownStockItemCount',
  'batchCount', 'stockedBatchCount', 'expiringSoonDays', ...Object.keys(inventoryBatchAlerts), ...Object.keys(inventoryQualityCounts),
];
const nullableCount = (value) => value === null || safe(value);
const hasValuationFlags = (value) => ['incompleteFields', 'overflowingFields'].every((key) =>
  Array.isArray(value?.[key]) && value[key].every((field) => typeof field === 'string'));
const validValuation = (value) => value?.currency === 'INR' && hasValuationFlags(value)
  && Object.keys(inventoryValuationLabels).every((key) => nullableCount(value[key]));
const validMovement = (row) => validCounts(row, ['count', 'invalidValueCount'])
  && typeof row.valueOverflow === 'boolean' && nullableCount(row.acquisitionCostPaise)
  && (!(row.invalidValueCount || row.valueOverflow) || row.acquisitionCostPaise === null);

function validMovementTypes(types, total) {
  return inventoryMovementTypes.every((type) => validMovement(types?.[type]))
    && inventoryMovementTypes.reduce((sum, type) => sum + BigInt(types[type].count), 0n) === BigInt(total);
}

function validInventoryRanking(group, idField, activity) {
  if (!validCounts(group, ['limit', 'returnedGroups', 'totalGroups', 'omittedGroups'])
    || !Array.isArray(group.rows) || group.limit !== 20 || group.rows.length > group.limit
    || group.returnedGroups !== group.rows.length || group.totalGroups - group.returnedGroups !== group.omittedGroups
    || (group.omittedGroups ? !validMovement(group.other) : group.other !== null)
    || !group.rows.every((row) => validMovement(row) && (row.currentName === null || typeof row.currentName === 'string')
      && (row[idField] === null || typeof row[idField] === 'string'))) return false;
  const rows = group.other ? [...group.rows, group.other] : group.rows;
  return sumField(rows, 'count') === BigInt(activity.count)
    && (activity.acquisitionCostPaise === null || rows.every((row) => row.acquisitionCostPaise !== null)
      && sumField(rows, 'acquisitionCostPaise') === BigInt(activity.acquisitionCostPaise));
}

export function validInventory(value, range) {
  if (value?.success !== true || rangeKey(value.range ?? {}) !== rangeKey(range)
    || value.range.timezone !== 'UTC' || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const { currentSnapshot, periodMetrics, trends, breakdowns, dataQuality } = value;
  if (!validCounts(currentSnapshot, inventorySnapshotFields) || !validValuation(currentSnapshot.valuation)
    || !validCounts(periodMetrics, ['movementCount', 'logicalOperationCount']) || periodMetrics.currency !== 'INR'
    || !validMovementTypes(periodMetrics.movementTotalsByType, periodMetrics.movementCount)
    || !validCounts(periodMetrics.logicalOperationCountsByType, inventoryOperationTypes)
    || totalCounts(periodMetrics.logicalOperationCountsByType, inventoryOperationTypes) !== BigInt(periodMetrics.logicalOperationCount)
    || !validCounts(dataQuality, Object.keys(inventoryQualityCounts)) || !hasValuationFlags(dataQuality)
    || !Array.isArray(breakdowns?.currentByCategory) || !breakdowns.currentByCategory.every((row) =>
      validCounts(row, ['activeItemCount', 'archivedItemCount']) && typeof row.category === 'string' && validValuation(row.valuation))) return false;
  return validInventoryRanking(breakdowns.issuedByDepartment, 'departmentId', periodMetrics.movementTotalsByType.Issue)
    && validInventoryRanking(breakdowns.receivedBySupplier, 'supplierId', periodMetrics.movementTotalsByType.Receipt)
    && validTrends(trends, range, (metrics) => validCounts(metrics, ['movementCount', 'logicalOperationCount'])
      && validMovementTypes(metrics.byType, metrics.movementCount));
}

const reports = { overview: validOverview, patients: validPatients, appointments: validAppointments, clinical: validClinical, financial: validFinancial, inventory: validInventory };

export class AnalyticsRequestError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'AnalyticsRequestError'; this.status = status; }
}
const messages = {
  400: 'This reporting range is invalid. Review your dates and interval.',
  401: 'Your session has expired. Please sign in again.',
  403: 'Analytics is available only to authorized administrators.',
  503: 'This report reached its resource limit. Try a shorter date range or retry shortly.',
};
const financialIntegrityErrors = new Set([
  'Financial analytics is unavailable because recorded monetary values are incomplete or invalid.',
  'Financial attribution does not reconcile.',
  'An invoice balance is outside the supported range.',
  'A billing dashboard metric exceeds the supported integer range.',
]);
// No browser cache or persistent financial data. The server performs a snapshot read.
export async function analyticsRequest(range, token, signal, report = 'overview') {
  if (!Object.hasOwn(reports, report) || rangeError(range, intervals[report])) {
    throw new AnalyticsRequestError(messages[400], 400);
  }
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(25000);
  let response;
  try {
    const endpoint = report === 'clinical' ? 'clinical-activity' : report;
    response = await fetch(`${API_BASE_URL}/api/analytics/${endpoint}?` + new URLSearchParams(range), {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AnalyticsRequestError(timeout.aborted ? 'The report timed out. Try a shorter range or retry.' : 'Unable to reach Analytics. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    let message = messages[response.status] ?? 'Unable to retrieve Analytics. Please retry.';
    if (report === 'financial' && response.status === 500) {
      const error = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (financialIntegrityErrors.has(error?.message)) {
        message = 'Financial Analytics is unavailable because recorded amounts could not be validated or reconciled. Please retry.';
      }
    }
    throw new AnalyticsRequestError(message, response.status);
  }
  let value;
  try { value = await response.json(); } catch {
    signal.throwIfAborted();
    throw new AnalyticsRequestError('Analytics returned an unreadable response. Please retry.');
  }
  signal.throwIfAborted();
  if (!reports[report](value, range)) {
    throw new AnalyticsRequestError('Analytics returned an incomplete report. Please retry.');
  }
  return value;
}
export function useAnalyticsRead(load, range, revision) {
  const key = rangeKey(range);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    load(controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ key, revision, load, value, error: null });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult((previous) => ({ key, revision, load, error,
        value: error.status !== 403 && error.status !== 401 && previous?.key === key ? previous.value : null }));
    });
    return () => controller.abort();
  }, [load, key, revision]);
  const sameRange = Boolean(load) && result?.key === key;
  const settled = sameRange && result.revision === revision && result.load === load;
  return { value: sameRange ? result.value : null, error: settled ? result.error : null,
    loading: Boolean(load) && !settled, stale: sameRange && Boolean(result.value) && (!settled || Boolean(result.error)) };
}
