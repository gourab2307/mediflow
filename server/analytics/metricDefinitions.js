// A reporting catalog, with no database queries or business-state mutations.
const entries = [];
function define(id, meaning, sourceCollection, dateBasis, scope, unit, historicalLimitations, numerator = null, denominator = null) {
  entries.push([id, Object.freeze({ id, meaning, sourceCollection, dateBasis, scope, unit,
    numerator, denominator, historicalLimitations })]);
}

const current = 'Current recorded state does not establish historical state.';
const cohort = 'Current outcome of the scheduled-date cohort; updatedAt is not a completion/cancellation timestamp.';
const money = 'Reuse authoritative Billing calculations. Period invoice and payment populations differ. Historical balances require lifecycle history.';
const stock = 'Acquisition costs are not revenue or supplier payments. Never aggregate incompatible stock units. Preserve incomplete and overflow diagnostics.';

for (const [id, meaning] of [
  ['total', 'All registered Patient profiles, including archived profiles'],
  ['active', 'Patient profiles where isArchived !== true, including legacy missing flags'],
  ['archived', 'Patient profiles where isArchived === true'],
  ['gender', 'Current recorded gender distribution, with unknown values separate'],
  ['ageBands', 'Current recorded age bands, with invalid/missing ages separate'],
]) define('patients.' + id, meaning, 'Patient', null, 'current', 'profiles',
  id === 'ageBands' ? 'Editable age has no birth date or observation date; historical chronological age is unavailable.' : current);
define('patients.registrations', 'Patient profiles created in the period', 'Patient', 'createdAt', 'period', 'profiles', current);
for (const action of ['Archive', 'Reactivate']) define('patients.' + action.toLowerCase() + 'Events',
  'Recorded ' + action + ' events', 'PatientLifecycleEvent', 'createdAt', 'period', 'events', 'Legacy event history may be incomplete.');
for (const [id, meaning] of [
  ['scheduled', 'Distinct patients with appointments scheduled in the selected period'],
  ['completed', 'Distinct patients with currently Completed appointments scheduled in the period'],
  ['firstCompleted', 'Distinct patients whose first recorded Completed appointment falls in the period'],
  ['returning', 'Distinct completed patients in the period with an earlier recorded Completed appointment before the period'],
]) define('patients.' + id, meaning, 'Appointment', 'appointmentDate', 'period', 'patients',
  cohort + ' First/returning activity is limited to recorded MediFlow completed appointments, excluding undocumented outside care.');

define('appointments.booked', 'Bookings created during the period', 'Appointment', 'createdAt', 'period', 'appointments', cohort);
for (const [id, meaning] of [
  ['scheduled', 'All appointments scheduled during the period'],
  ['outcomes', 'Current outcome distribution of the scheduled cohort'],
  ['types', 'In-Person and Teleconsultation distribution of the scheduled cohort'],
  ...['Completed', 'Cancelled', 'Rejected', 'Pending', 'Confirmed'].map((status) => [status.toLowerCase(), 'Current ' + status + ' appointments in the scheduled cohort']),
]) define('appointments.' + id, meaning, 'Appointment', 'appointmentDate', 'period', 'appointments', cohort);
for (const [id, numerator, denominator] of [
  ['completionRate', 'Completed', 'All scheduled appointments'],
  ['cancellationRate', 'Cancelled', 'All scheduled appointments'],
  ['finalizedCompletionRate', 'Completed', 'Completed + Cancelled + Rejected'],
]) define('appointments.' + id, numerator + ' divided by ' + denominator, 'Appointment', 'appointmentDate', 'period', 'percent', cohort, numerator, denominator);
for (const collection of ['Doctor', 'Department']) {
  define(collection.toLowerCase() + 's.total', 'All current directory records, including missing or malformed activity flags',
    collection, null, 'current', 'records', current);
  define(collection.toLowerCase() + 's.unknownStatus', 'Current missing or nonboolean isActive flags',
    collection, null, 'current', 'records', current);
  for (const state of ['active', 'inactive']) define(collection.toLowerCase() + 's.' + state,
    'Current isActive === ' + (state === 'active' ? 'true' : 'false') + ' directory count; report missing flags separately',
    collection, null, 'current', 'records', current);
}
for (const [id, meaning, unit] of [
  ['workload', 'Scheduled appointments grouped by recorded doctor or appointment department', 'appointments'],
  ['distinctPatients', 'Distinct scheduled-patient references per doctor or recorded appointment department', 'patients'],
  ['completed', 'Currently Completed appointments grouped by recorded doctor or department', 'appointments'],
  ['distinctCompletedPatients', 'Distinct completed-patient references per doctor or recorded appointment department', 'patients'],
]) define('clinical.' + id, meaning, 'Appointment', 'appointmentDate', 'period', unit, cohort + ' Directory names are current.');

define('clinical.completionRate', 'Completed divided by all scheduled appointments within a workload population',
  'Appointment', 'appointmentDate', 'period', 'percent', cohort, 'Completed', 'All scheduled appointments');

for (const [id, meaning, source, date, scope, unit] of [
  ['issuedValue', 'Currently Issued invoice value issued in the selected period', 'Invoice', 'issuedAt', 'period', 'paise'],
  ['collected', 'Successful payments dated in the period, retaining payments on Void invoices', 'Payment', 'paymentDate', 'period', 'paise'],
  ['outstanding', 'Sum max(invoice total minus successful payments, zero) over currently Issued invoices', 'Invoice + Payment', null, 'current', 'paise'],
  ['paymentStatuses', 'Derived Paid, Partially Paid, Unpaid, and separate Void counts; zero-value invoices are Paid', 'Invoice + Payment', null, 'current', 'invoices'],
]) define('billing.' + id, meaning, source, date, scope, unit, money);
define('billing.collectionRate', 'Existing all-time Billing collection rate, with zero billed returning zero percent',
  'Invoice + Payment', null, 'current', 'percent', money,
  'Successful payments capped at each currently Issued invoice total', 'Total currently Issued invoice value');
for (const [id, meaning, source, basis, unit] of [
  ['issuedInvoices', 'Currently Issued invoices issued during the period', 'Invoice', 'issuedAt', 'invoices'],
  ['allInvoices', 'All invoices issued during the period, including currently Void invoices', 'Invoice', 'issuedAt', 'invoices'],
  ['voidInvoices', 'Currently Void invoices issued during the period', 'Invoice', 'issuedAt', 'invoices'],
  ['successfulPayments', 'Successful payments dated during the period', 'Payment', 'paymentDate', 'payments'],
  ['invoiceCohortPaymentStatuses', 'Current derived payment outcomes of the selected issued-date cohort', 'Invoice', 'issuedAt', 'invoices'],
  ['billedAttribution', 'Currently Issued value grouped by recorded invoice doctor or department reference', 'Invoice', 'issuedAt', 'paise'],
  ['collectedAttribution', 'Successful collections grouped through recorded invoice doctor or department reference', 'Payment', 'paymentDate', 'paise'],
]) define('billing.' + id, meaning, source, basis, 'period', unit, money + ' Historical snapshot names are used.');
for (const kind of ['physical', 'usable', 'unavailable']) define('inventory.' + kind + 'Value',
  'Current ' + kind + ' acquisition value', 'InventoryBatch + InventoryItem + Supplier', null, 'current', 'paise', stock);
define('inventory.alerts', 'Current stock alerts; quarantine and expiry diagnostics may overlap',
  'InventoryBatch + InventoryItem + Supplier', null, 'current', 'items and batches separately', stock);
define('inventory.categoryValue', 'Current acquisition-cost valuation by category', 'InventoryBatch + InventoryItem + Supplier', null, 'current', 'paise', stock);
for (const type of ['Receipt', 'Issue', 'Adjustment Increase', 'Adjustment Decrease', 'Disposal']) define('inventory.' + type.replaceAll(' ', '') + 'Value',
  type + ' acquisition value in the period', 'StockMovement', 'recordedAt', 'period', 'paise', stock);
define('inventory.operations', 'Logical operations recorded in the period', 'InventoryOperation', 'recordedAt', 'period', 'operations', stock);
define('inventory.movements', 'Individual batch movements recorded in the period', 'StockMovement', 'recordedAt', 'period', 'movements', stock);

const metricDefinitions = Object.freeze(Object.fromEntries(entries));
const unsupportedMetrics = Object.freeze([
  'Actual appointment completion-event trends', 'Actual cancellation-event trends', 'No-show rates',
  'Waiting times', 'Consultation duration', 'Doctor efficiency scores', 'Doctor ratings without rating data',
  'Clinical outcomes', 'Hospital occupancy', 'Capacity utilization', 'Historical outstanding balances',
  'Historical usable inventory valuation', 'Historical chronological patient age',
]);
module.exports = { metricDefinitions, unsupportedMetrics };
