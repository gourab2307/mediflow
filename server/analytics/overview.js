const Department = require('../models/Department');
const Appointment = require('../models/Appointment');
const { patientSnapshot, registrationActivity } = require('./patientMetrics');
const { bookingActivity, appointmentDateQuality } = require('./appointmentMetrics');
const { directorySnapshot, scheduledActivity, workloadPipeline, rankedWorkload } = require('./clinicalMetrics');
const { financialMetrics } = require('./financialMetrics');
const { inventoryMetrics } = require('./inventoryMetrics');
const { aggregate, count, statuses, distribution } = require('./aggregation');
const { safeTotal, rate } = require('./metricMath');
const { fillPeriods } = require('./dateRange');
const overviewMetricIds = Object.freeze([
  'patients.registrations', 'appointments.booked', 'appointments.scheduled', 'appointments.completed', 'appointments.cancelled',
  'appointments.outcomes', 'appointments.completionRate', 'appointments.cancellationRate', 'patients.scheduled',
  'patients.completed', 'clinical.workload', 'billing.issuedValue', 'billing.collected', 'billing.issuedInvoices',
  'billing.allInvoices', 'billing.voidInvoices', 'billing.successfulPayments', 'inventory.ReceiptValue', 'inventory.IssueValue',
  'inventory.AdjustmentIncreaseValue', 'inventory.AdjustmentDecreaseValue', 'inventory.DisposalValue', 'inventory.operations', 'inventory.movements',
]);
const { OVERVIEW_BUDGET_MS, MAX_AGGREGATIONS } = require('../reporting/readBudget');

const departmentOptions = { limit: 5, includePatients: false, separateUnattributed: true };
const movementTypes = ['Receipt', 'Issue', 'Adjustment Increase', 'Adjustment Decrease', 'Disposal', 'Other'];
const select = (object, fields) => Object.fromEntries(fields.map((key) => [key, object[key]]));

async function overview(range, session, { now = new Date(), budget } = {}) {
  const check = () => budget?.check();
  check();
  const patient = await patientSnapshot(session, { compact: true });
  const registrations = await registrationActivity(range, session);
  const directory = await directorySnapshot(session);
  const bookings = await bookingActivity(range, session);
  const cohort = await scheduledActivity(range, session);
  const dates = await appointmentDateQuality(session);
  const [departments] = await aggregate(Appointment, workloadPipeline(range, 'department', Department, departmentOptions), session);
  const outcomes = distribution(cohort.outcomes, [...statuses, 'Unknown']);
  const scheduled = safeTotal(Object.values(outcomes));
  const departmentRanking = rankedWorkload(departments, 'department', scheduled, departmentOptions);
  check();
  const financial = await financialMetrics(range, session, { now, compact: true });
  check();
  const inventory = await inventoryMetrics(range, session, { now, compact: true });
  check();
  const patientTotal = safeTotal(patient.lifecycle.map((row) => count(row.count)));
  const archived = count(patient.lifecycle.find((row) => row._id === true)?.count);
  const registrationMap = new Map(registrations.map((row) => [row._id, count(row.count)]));
  const bookingMap = new Map(bookings.map((row) => [row._id, count(row.count)]));
  const cohortMap = new Map(cohort.trends.map((row) => [row._id, { scheduled: count(row.scheduled), completed: count(row.completed) }]));
  const financialMap = new Map(financial.trends.map((row) => [row.period, row.metrics]));
  const inventoryMap = new Map(inventory.trends.map((row) => [row.period, row.metrics]));
  const trends = fillPeriods(range, [], {}).map((bucket) => {
    const stock = inventoryMap.get(bucket.period);
    return { ...bucket, metrics: {
      patients: { registrations: registrationMap.get(bucket.period) ?? 0 },
      appointments: { booked: bookingMap.get(bucket.period) ?? 0, scheduled: cohortMap.get(bucket.period)?.scheduled ?? 0, completed: cohortMap.get(bucket.period)?.completed ?? 0 },
      financial: select(financialMap.get(bucket.period), ['billedPaise', 'collectedPaise', 'issuedInvoiceCount', 'allInvoiceCount', 'voidInvoiceCount', 'successfulPaymentCount']),
      inventory: { movementCount: stock.movementCount, logicalOperationCount: stock.logicalOperationCount,
        acquisitionByType: Object.fromEntries(movementTypes.map((type) => [type, stock.byType[type].acquisitionCostPaise])) },
    } };
  });
  const compactDepartment = (row) => row ? select(row, ['id', 'name', 'attribution', 'directoryStatus', 'scheduled']) : null;
  return {
    currentSnapshot: {
      evaluatedAt: new Date(now).toISOString(), scope: 'Current hospital state, independent of selected reporting dates',
      patients: { total: patientTotal, active: patientTotal - archived, archived },
      doctors: select(directory.doctors, ['total', 'active', 'inactive', 'unknownStatus']), departments: directory.departments,
      financial: select(financial.currentSnapshot, ['currency', 'totalBilledPaise', 'totalCollectedPaise', 'totalOutstandingPaise', 'paidInvoices', 'partiallyPaidInvoices', 'unpaidInvoices', 'voidInvoices', 'collectionRatePercent']),
      inventory: select(inventory.currentSnapshot, ['valuation', 'activeItemCount', 'lowStockItemCount', 'outOfStockItemCount', 'expiredBatchCount', 'expiringSoonBatchCount', 'quarantinedBatchCount', 'expiringSoonDays']),
    },
    periodMetrics: {
      patients: { registrations: safeTotal([...registrationMap.values()]) },
      appointments: { booked: safeTotal([...bookingMap.values()]), scheduled, completed: outcomes.Completed, cancelled: outcomes.Cancelled,
        distinctPatients: count(cohort.patients[0]?.scheduled), distinctCompletedPatients: count(cohort.patients[0]?.completed),
        completionRate: rate(outcomes.Completed, scheduled), cancellationRate: rate(outcomes.Cancelled, scheduled) },
      financial: financial.periodMetrics,
      inventory: { currency: 'INR', movementCount: inventory.periodMetrics.movementCount, logicalOperationCount: inventory.periodMetrics.logicalOperationCount,
        acquisitionByType: Object.fromEntries(movementTypes.map((type) => [type, select(inventory.periodMetrics.movementTotalsByType[type], ['acquisitionCostPaise', 'invalidValueCount', 'valueOverflow'])])) },
    },
    trends,
    breakdowns: { appointmentOutcomes: outcomes, departments: {
      rows: departmentRanking.rows.map(compactDepartment), other: departmentRanking.other ? { name: 'Other', scheduled: departmentRanking.other.scheduled } : null,
      unattributed: compactDepartment(departmentRanking.unattributed), ranking: select(departmentRanking.ranking, ['limit', 'order', 'totalGroups', 'returnedGroups', 'omittedGroups', 'unattributedGroups']),
    }, inventoryCategories: inventory.breakdowns.currentByCategory.map((row) => select(row, ['category', 'valuation'])) },
    dataQuality: {
      supportedIntervals: ['daily', 'monthly'],
      patients: { invalidRegistrationDates: count(patient.dates[0]?.invalid) },
      directories: { doctorLinkedAccounts: directory.doctors.linkedAccounts, doctorUnknownFlags: directory.doctors.unknownStatus, departmentUnknownFlags: directory.departments.unknownStatus },
      appointments: { unknownStatus: outcomes.Unknown, invalidBookingDates: count(dates?.invalidCreatedAt), invalidScheduledDates: count(dates?.invalidAppointmentDate),
        missingPatientReferences: count(cohort.quality[0]?.missingPatientReferences), missingCompletedPatientReferences: count(cohort.quality[0]?.missingCompletedPatientReferences),
        ...departmentRanking.diagnostics },
      financial: select(financial.dataQuality, ['amountUnit', 'monetaryDataPolicy']),
      inventory: select(inventory.dataQuality, ['incompleteFields', 'overflowingFields', 'invalidQuantityBatchCount', 'unknownValueBatchCount', 'overflowingValueBatchCount']),
      semantics: 'Current outcomes grouped by scheduled dates. Distinct ObjectId patient references include archived/dangling references; missing/invalid references are diagnosed as appointment counts. Current financial balances and acquisition-cost stock valuations are not historical period-end values.',
      resources: { aggregationCount: budget?.aggregations ?? null, expectedAggregationsPerAttempt: 19, aggregationLimitMs: 5000, requestBudgetMs: OVERVIEW_BUDGET_MS, maxAggregationsIncludingRetries: MAX_AGGREGATIONS },
    },
  };
}
module.exports = { overview, overviewMetricIds };
