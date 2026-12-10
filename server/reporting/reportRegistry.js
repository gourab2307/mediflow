const { overview, overviewMetricIds } = require('../analytics/overview');
const { patientMetrics } = require('../analytics/patientMetrics');
const { appointmentMetrics } = require('../analytics/appointmentMetrics');
const { clinicalMetrics } = require('../analytics/clinicalMetrics');
const { financialMetrics } = require('../analytics/financialMetrics');
const { inventoryMetrics } = require('../analytics/inventoryMetrics');
const { metricDefinitions } = require('../analytics/metricDefinitions');

// Every descriptor names a field or a fixed category. No source object is flattened.
const column = (path, unit, dateBasis = '', label = '') => ({ path, unit, dateBasis, label });
const fields = (unit, paths, basis) => paths.map((path) => column(path, unit, basis));
const metric = (path, id) => {
  const definition = metricDefinitions[id];
  return column(path, definition.unit === 'paise' ? 'INR' : definition.unit,
    definition.dateBasis ? definition.sourceCollection + '.' + definition.dateBasis : '', definition.meaning);
};
const section = (title, path, columns, options = {}) => ({ title, path, columns, ...options });
const groups = (title, path, columns, groupPath, limit, options = {}) =>
  section(title, path, columns, { groupPath, limit, ...options });
const selected = (title, columns) => section(title, 'periodMetrics', columns);
const current = (title, path, columns) => section(title, 'currentSnapshot' + path, columns);
const quality = (columns, path = '') => section('Data quality', 'dataQuality' + path, columns);
const trend = (columns) => section('Trends', 'trends', columns.map((field) => ({ ...field, path: 'metrics.' + field.path })), { trend: true, limit: 92 });
const rate = (key, basis, unit = 'appointments') => [
  ...fields(unit, [key + '.numerator', key + '.denominator'], basis), column(key + '.percentage', 'percent', basis),
];
const status = ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown'];
const outcomes = (prefix = '', basis = 'Appointment.appointmentDate') => fields('appointments', status.map((key) => prefix + key), basis);
const directory = fields('records', ['total', 'active', 'inactive', 'unknownStatus']);
const links = fields('profiles', ['active', 'inactive', 'unknownStatus', 'missingReference', 'missingAccount', 'roleMismatch', 'activityMismatch']);
const patientDirectory = fields('profiles', ['total', 'active', 'archived']);
const appointmentBasis = 'Appointment.appointmentDate';
const bookingBasis = 'Appointment.createdAt';
const movementBasis = 'StockMovement.recordedAt';
const inventoryTypes = ['Receipt', 'Issue', 'Adjustment Increase', 'Adjustment Decrease', 'Disposal', 'Other'];
const acquisition = fields('INR', ['physicalCostPaise', 'usableCostPaise', 'unavailableCostPaise', 'quarantinedCostPaise', 'expiredCostPaise', 'missingExpiryCostPaise', 'otherUnavailableCostPaise']);
const valuationFlags = [column('incompleteFields', 'diagnostic', '', 'Incomplete valuation fields'), column('overflowingFields', 'diagnostic', '', 'Overflowing valuation fields')];
const valuation = [...acquisition, ...valuationFlags];
const prefixed = (columns, prefix) => columns.map((field) => ({ ...field, path: prefix + field.path }));
const stockDiagnostics = fields('batches', ['invalidQuantityBatchCount', 'unknownValueBatchCount', 'overflowingValueBatchCount']);
const itemHealth = fields('items', ['activeItemCount', 'lowStockItemCount', 'outOfStockItemCount']);
const alerts = [...fields('batches', ['expiringSoonBatchCount', 'expiredBatchCount', 'quarantinedBatchCount']), column('expiringSoonDays', 'days')];
const stockActivity = [metric('movementCount', 'inventory.movements'), metric('logicalOperationCount', 'inventory.operations')];
const movement = [column('count', 'movements', movementBasis), column('acquisitionCostPaise', 'INR', movementBasis),
  column('invalidValueCount', 'movements', movementBasis), column('valueOverflow', 'boolean', movementBasis)];
const movementColumns = (path) => inventoryTypes.flatMap((type) => prefixed(movement, path + type + '.'));
const moneyActivity = [
  metric('billedPaise', 'billing.issuedValue'), metric('collectedPaise', 'billing.collected'),
  metric('issuedInvoiceCount', 'billing.issuedInvoices'), metric('allInvoiceCount', 'billing.allInvoices'),
  metric('voidInvoiceCount', 'billing.voidInvoices'), metric('successfulPaymentCount', 'billing.successfulPayments'),
];
const financialSnapshot = [
  ...fields('INR', ['totalBilledPaise', 'totalCollectedPaise', 'totalOutstandingPaise']),
  ...fields('invoices', ['paidInvoices', 'partiallyPaidInvoices', 'unpaidInvoices', 'voidInvoices']),
  column('collectionRatePercent', 'percent'),
];
const rankMeta = fields('groups', ['limit', 'totalGroups', 'returnedGroups', 'omittedGroups']);
const clinicalColumns = [column('attribution', 'code'), column('directoryStatus', 'code'),
  ...fields('appointments', ['scheduled'], appointmentBasis), ...outcomes('outcomes.'),
  ...fields('patient references', ['distinctPatients', 'distinctCompletedPatients'], appointmentBasis), ...rate('completionRate', appointmentBasis)];
function ranking(title, path, columns, { limit = 20, fallback = '', flat = false, includeUnattributed = false } = {}) {
  return [
    groups(title, path + '.rows', columns, 'name', limit, { fallback }),
    section(title, path + '.other', columns.filter((field) => !['attribution', 'directoryStatus'].includes(field.path)), { group: 'Other', optional: true }),
    ...(includeUnattributed ? [section(title, path + '.unattributed', columns, { group: 'Unattributed', optional: true })] : []),
    section(title + ' ranking', flat ? path : path + '.ranking', rankMeta),
  ];
}
function inventoryRanking(title, path, reference) {
  return ranking(title, path, movement, { flat: true, fallback: reference });
}
const dailyMonthly = Object.freeze(['daily', 'monthly']);
const allIntervals = Object.freeze(['daily', 'weekly', 'monthly']);
function report(id, title, intervals, service, catalog, sections, limitations) {
  const definitions = Object.values(metricDefinitions).filter(({ id }) =>
    Array.isArray(catalog) ? catalog.includes(id) : catalog.somePrefix.some((prefix) => id.startsWith(prefix + '.')));
  return Object.freeze({ id, title, intervals, service, sections: Object.freeze(sections), definitions: Object.freeze(definitions), limitations: Object.freeze(limitations) });
}

const overviewAppointments = [...fields('appointments', ['booked'], bookingBasis), ...fields('appointments', ['scheduled', 'completed'], appointmentBasis)];
const reportRegistry = Object.freeze({
  overview: report('overview', 'Hospital Overview', dailyMonthly, overview, overviewMetricIds, [
    current('Patient directory', '.patients', patientDirectory), current('Doctor directory', '.doctors', directory),
    current('Department directory', '.departments', directory), current('Current financial snapshot', '.financial', financialSnapshot),
    current('Current stock and alerts', '.inventory', [...itemHealth, ...alerts, ...prefixed(valuation, 'valuation.')]),
    section('Selected patient activity', 'periodMetrics.patients', [metric('registrations', 'patients.registrations')]),
    section('Selected appointment activity', 'periodMetrics.appointments', [...overviewAppointments, column('cancelled', 'appointments', appointmentBasis),
      ...fields('patient references', ['distinctPatients', 'distinctCompletedPatients'], appointmentBasis), ...rate('completionRate', appointmentBasis), ...rate('cancellationRate', appointmentBasis)]),
    section('Selected financial activity', 'periodMetrics.financial', moneyActivity),
    section('Selected stock activity', 'periodMetrics.inventory', [...stockActivity, ...inventoryTypes.flatMap((type) => prefixed(movement.slice(1), 'acquisitionByType.' + type + '.'))]),
    trend([...prefixed([metric('registrations', 'patients.registrations')], 'patients.'), ...prefixed(overviewAppointments, 'appointments.'),
      ...prefixed(moneyActivity, 'financial.'), ...prefixed([...stockActivity, ...fields('INR', inventoryTypes.map((type) => 'acquisitionByType.' + type), movementBasis)], 'inventory.')]),
    section('Scheduled outcomes', 'breakdowns.appointmentOutcomes', outcomes()),
    ...ranking('Department activity', 'breakdowns.departments', [column('attribution', 'code'), column('directoryStatus', 'code'), column('scheduled', 'appointments', appointmentBasis)], { limit: 5, includeUnattributed: true }),
    section('Department activity ranking', 'breakdowns.departments.ranking', fields('groups', ['unattributedGroups'])),
    groups('Inventory categories', 'breakdowns.inventoryCategories', prefixed(valuation, 'valuation.'), 'category', 8),
    quality(fields('profiles', ['invalidRegistrationDates']), '.patients'),
    quality(fields('records', ['doctorUnknownFlags', 'departmentUnknownFlags']), '.directories'),
    quality(links, '.directories.doctorLinkedAccounts'),
    quality(fields('appointments', ['unknownStatus', 'invalidBookingDates', 'invalidScheduledDates', 'missingPatientReferences',
      'missingCompletedPatientReferences', 'missingOrInvalidReferenceAppointments', 'danglingReferenceAppointments']), '.appointments'),
    quality([...stockDiagnostics, ...valuationFlags], '.inventory'),
  ], ['Current financial balances and stock valuations are independent of reporting dates. Invalid financial records can make this report unavailable.']),
  patients: report('patients', 'Patient Analytics', allIntervals, patientMetrics, { somePrefix: ['patients'] }, [
    current('Patient directory', '', patientDirectory),
    section('Recorded gender', 'breakdowns.gender', fields('profiles', ['Male', 'Female', 'Other', 'Unknown'])),
    section('Recorded age', 'breakdowns.ageBands', fields('profiles', ['0–17', '18–30', '31–45', '46–60', '61+', 'Unknown'])),
    selected('Patient activity', ['registrations', 'archiveEvents', 'reactivateEvents', 'scheduled', 'completed', 'firstCompleted', 'returning']
      .map((key) => metric(key, 'patients.' + key)).concat(column('unclassifiedCompletedPatients', 'patient references', appointmentBasis))),
    trend(['registrations', 'archiveEvents', 'reactivateEvents'].map((key) => metric(key, 'patients.' + key))
      .concat(column('unknownLifecycleEvents', 'events', 'PatientLifecycleEvent.createdAt'))),
    quality([...fields('profiles', ['unknownGender', 'unknownAge', 'invalidRegistrationDates']),
      ...fields('events', ['invalidLifecycleDates', 'unknownLifecycleEvents']),
      ...fields('appointments', ['invalidAppointmentDates', 'invalidCompletedAppointmentDates', 'missingPatientReferences', 'missingCompletedPatientReferences']),
      column('classificationComplete', 'boolean')]),
  ], ['Profile counts include archived profiles and profiles without login accounts. Demographics use current recorded values.',
    'Distinct valid ObjectId references include dangling references. Invalid historical Completed dates can prevent classification. Invalid dates cannot be assigned to reporting buckets.']),
  appointments: report('appointments', 'Appointment Analytics', allIntervals, appointmentMetrics, { somePrefix: ['appointments'] }, [
    selected('Appointment activity', [...overviewAppointments, ...fields('appointments', ['pending', 'confirmed', 'cancelled', 'rejected'], appointmentBasis),
      ...rate('completionRate', appointmentBasis), ...rate('cancellationRate', appointmentBasis), ...rate('finalizedCompletionRate', appointmentBasis)]),
    trend([...overviewAppointments.slice(0, 2), ...outcomes()]),
    section('Scheduled outcomes', 'breakdowns.outcomes', outcomes()),
    section('Scheduled appointment types', 'breakdowns.types', fields('appointments', ['In-Person', 'Teleconsultation', 'Unknown'], appointmentBasis)),
    quality(fields('appointments', ['unknownStatus', 'unknownType', 'invalidCreatedAt', 'invalidAppointmentDate'])),
  ], ['Booking and scheduled populations can differ. Status and type describe the scheduled cohort. Invalid-date counts cover all records.']),
  'clinical-activity': report('clinical-activity', 'Clinical Activity', allIntervals, clinicalMetrics, { somePrefix: ['clinical', 'doctors', 'departments'] }, [
    current('Doctor directory', '.doctors', directory), current('Department directory', '.departments', directory),
    current('Linked doctor accounts', '.doctors.linkedAccounts', links),
    selected('Clinical workload', [...fields('appointments', ['scheduled', 'completed'], appointmentBasis),
      ...fields('patient references', ['distinctPatients', 'distinctCompletedPatients'], appointmentBasis), ...rate('completionRate', appointmentBasis)]),
    trend(fields('appointments', ['scheduled', 'completed'], appointmentBasis)),
    section('Scheduled outcomes', 'breakdowns.outcomes', outcomes()),
    ...['doctors', 'departments'].flatMap((kind) => [
      ...ranking(kind === 'doctors' ? 'Doctor workload' : 'Department workload', 'breakdowns.' + kind, clinicalColumns),
      section('Attribution diagnostics', 'breakdowns.' + kind + '.diagnostics',
        fields('appointments', ['missingOrInvalidReferenceAppointments', 'danglingReferenceAppointments']), { group: kind }),
    ]),
    quality(fields('appointments', ['unknownStatus', 'missingPatientReferences', 'missingCompletedPatientReferences', 'invalidAppointmentDates'])),
  ], ['Rankings use appointment references and current directory names. Distinct references can occur in multiple groups. Global distinct counts come from a separate aggregate. Other distinct counts are unavailable.',
    'Profile status and linked account status describe different populations. Account activity mismatch can overlap other link categories. Workload does not measure capacity or clinical quality.']),
  financial: report('financial', 'Financial Analytics', dailyMonthly, financialMetrics, { somePrefix: ['billing'] }, [
    current('Current financial snapshot', '', [...financialSnapshot,
      ...fields('INR', ['collectedOnIssuedInvoicesPaise', 'collectedOnVoidInvoicesPaise', 'unattributedCollectedPaise', 'appliedToIssuedInvoicesPaise']),
      column('totalIssuedInvoices', 'invoices'), column('successfulPaymentCount', 'payments'), column('eligibleCompletedAppointments', 'appointments')]),
    selected('Selected financial activity', moneyActivity), trend(moneyActivity),
    groups('Issued-date invoice statuses', 'breakdowns.invoiceStatusDistribution', fields('invoices', ['count'], 'Invoice.issuedAt'), 'status', 4),
    groups('Payment methods', 'breakdowns.paymentMethods', [column('amountPaise', 'INR', 'Payment.paymentDate'), column('transactionCount', 'payments', 'Payment.paymentDate')], 'method', 5),
    ...['billed', 'collected'].flatMap((kind) => ['Doctor', 'Department'].flatMap((dimension) => {
      const title = dimension + (kind === 'billed' ? ' issuance' : ' collections');
      const path = 'breakdowns.' + kind + 'By' + dimension;
      const basis = kind === 'billed' ? 'Invoice.issuedAt' : 'Payment.paymentDate';
      const unit = kind === 'billed' ? 'invoices' : 'payments';
      return [
        ...ranking(title, path, [column('amountPaise', 'INR', basis), column('count', unit, basis), column('attribution', 'code')]),
        section(title + ' total', path, [column('totalAmountPaise', 'INR', basis)]),
        section('Attribution diagnostics', path + '.dataQuality', fields(unit, ['missingReferenceCount', 'danglingReferenceCount'], basis), { group: title }),
      ];
    })),
  ], ['Currently Issued value excludes Void invoices. Successful collections include payments on older, Void and missing invoices. Zero-value Issued invoices are Paid.',
    'Collectible outstanding uses currently Issued invoices. The all-time collection rate caps applied payments per Issued invoice and returns 0% for zero billed value. Historical names come from invoice snapshots.',
    'Invalid, incomplete or overflowing financial source amounts make the report unavailable.']),
  inventory: report('inventory', 'Inventory Analytics', dailyMonthly, inventoryMetrics, { somePrefix: ['inventory'] }, [
    current('Current inventory snapshot', '', [...itemHealth, ...alerts, ...fields('items', ['archivedItemCount', 'inStockItemCount', 'unknownStockItemCount']),
      ...fields('suppliers', ['activeSupplierCount', 'archivedSupplierCount']),
      ...fields('batches', ['batchCount', 'stockedBatchCount', 'missingExpiryBatchCount', 'otherUnavailableBatchCount']), ...prefixed(valuation, 'valuation.')]),
    selected('Selected stock activity', [...stockActivity, ...movementColumns('movementTotalsByType.'),
      ...fields('operations', ['Receipt', 'Issue', 'Adjustment', 'Disposal', 'Other'].map((key) => 'logicalOperationCountsByType.' + key), 'InventoryOperation.recordedAt')]),
    trend([...stockActivity, ...movementColumns('byType.')]),
    groups('Inventory categories', 'breakdowns.currentByCategory', [...fields('items', ['activeItemCount', 'archivedItemCount']), ...prefixed(valuation, 'valuation.')], 'category', 8),
    ...inventoryRanking('Department issues', 'breakdowns.issuedByDepartment', 'departmentId'),
    ...inventoryRanking('Supplier receipts', 'breakdowns.receivedBySupplier', 'supplierId'),
    quality([...stockDiagnostics, ...valuationFlags]),
  ], ['Physical stock includes archived and legacy stock. Usable stock follows current availability rules. UTC expiry remains valid through the date.',
    'Alerts can overlap. Unavailable valuation classes are exclusive. Department comes from the movement and supplier from the recorded batch. Names are current directory names.']),
});

module.exports = { reportRegistry };
