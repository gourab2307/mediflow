const assert = require('node:assert/strict');
const { referenceTime } = require('./analytics-performance-fixture');
const total = (rows, read) => Number(rows.reduce((sum, row) => sum + BigInt(read(row)), 0n));
const within = (date, range) => date >= range.start && date < range.endExclusive;
const sumValues = (value) => Object.values(value).reduce((sum, count) => sum + count, 0);
function expected(data, range) {
  const scheduled = data.Appointment.filter((row) => within(row.appointmentDate, range));
  const completed = scheduled.filter((row) => row.status === 'Completed');
  const paid = new Map();
  for (const row of data.Payment) paid.set(String(row.invoice), (paid.get(String(row.invoice)) ?? 0) + row.amountPaise);
  const issued = data.Invoice.filter((row) => row.status === 'Issued');
  const billed = total(issued, (row) => row.totalAmountPaise);
  const applied = total(issued, (row) => Math.min(row.totalAmountPaise, paid.get(String(row._id)) ?? 0));
  const classified = { Paid: 0, 'Partially Paid': 0, Unpaid: 0 };
  for (const invoice of issued) classified[(paid.get(String(invoice._id)) ?? 0) >= invoice.totalAmountPaise ? 'Paid' : (paid.get(String(invoice._id)) ?? 0) > 0 ? 'Partially Paid' : 'Unpaid']++;
  const items = new Map(data.InventoryItem.map((row) => [String(row._id), row]));
  const today = new Date(referenceTime); today.setUTCHours(0, 0, 0, 0);
  const physical = total(data.InventoryBatch, (row) => row.onHandQuantity * row.unitCostPaise);
  const usable = total(data.InventoryBatch.filter((row) => row.onHandQuantity > 0 && row.isQuarantined === false &&
    items.get(String(row.item)).isArchived === false && (!row.expiresOn || row.expiresOn >= today)), (row) => row.onHandQuantity * row.unitCostPaise);
  const periodInvoices = data.Invoice.filter((row) => within(row.issuedAt, range));
  const periodPayments = data.Payment.filter((row) => within(row.paymentDate, range));
  const completedIds = new Set(completed.map((row) => String(row.patient)));
  const first = new Map();
  for (const row of data.Appointment) if (row.status === 'Completed' && (!first.has(String(row.patient)) || first.get(String(row.patient)) > row.appointmentDate)) first.set(String(row.patient), row.appointmentDate);
  return { scheduled, completed, registrations: data.Patient.filter((row) => within(row.createdAt, range)).length,
    booked: data.Appointment.filter((row) => within(row.createdAt, range)).length,
    distinct: new Set(scheduled.map((row) => String(row.patient))).size, distinctCompleted: completedIds.size,
    first: [...completedIds].filter((id) => within(first.get(id), range)).length,
    returning: [...completedIds].filter((id) => first.get(id) < range.start).length,
    billed, collected: total(data.Payment, (row) => row.amountPaise), outstanding: total(issued, (row) => Math.max(row.totalAmountPaise - (paid.get(String(row._id)) ?? 0), 0)),
    collectionRate: billed ? Number((BigInt(applied) * 10000n + BigInt(billed) / 2n) / BigInt(billed)) / 100 : 0,
    classified, periodBilled: total(periodInvoices.filter((row) => row.status === 'Issued'), (row) => row.totalAmountPaise),
    periodCollected: total(periodPayments, (row) => row.amountPaise), periodInvoices, periodPayments, physical, usable,
    movements: data.StockMovement.filter((row) => within(row.recordedAt, range)), operations: data.InventoryOperation.filter((row) => within(row.recordedAt, range)),
  };
}
function directory(actual, rows) {
  assert.equal(actual.total, rows.length);
  assert.equal(actual.active, rows.filter((row) => row.isActive === true).length);
  assert.equal(actual.inactive, rows.filter((row) => row.isActive === false).length);
  assert.equal(actual.active + actual.inactive + actual.unknownStatus, actual.total);
}
function checkFinancial(current, period, e) {
  assert.equal(current.totalBilledPaise, e.billed); assert.equal(current.totalCollectedPaise, e.collected);
  assert.equal(current.totalOutstandingPaise, e.outstanding);
  assert.deepEqual([current.paidInvoices, current.partiallyPaidInvoices, current.unpaidInvoices], [e.classified.Paid, e.classified['Partially Paid'], e.classified.Unpaid]);
  assert.equal(current.collectionRatePercent, e.collectionRate);
  assert.equal(period.billedPaise, e.periodBilled); assert.equal(period.collectedPaise, e.periodCollected);
  assert.equal(period.allInvoiceCount, e.periodInvoices.length); assert.equal(period.successfulPaymentCount, e.periodPayments.length);
}
function checkStock(current, period, e) {
  assert.equal(current.valuation.physicalCostPaise, e.physical); assert.equal(current.valuation.usableCostPaise, e.usable);
  assert.equal(current.valuation.unavailableCostPaise, e.physical - e.usable);
  assert.equal(['quarantinedCostPaise', 'expiredCostPaise', 'missingExpiryCostPaise', 'otherUnavailableCostPaise'].reduce((sum, key) => sum + current.valuation[key], 0), e.physical - e.usable);
  assert.equal(period.movementCount, e.movements.length); assert.equal(period.logicalOperationCount, e.operations.length);
}
function reconcile(domain, body, data, range, e = expected(data, range)) {
  assert.equal(body.success, true);
  const current = body.currentSnapshot, period = body.periodMetrics;
  if (domain === 'patients' || domain === 'overview') {
    const snapshot = domain === 'patients' ? current : current.patients;
    assert.equal(snapshot.total, data.Patient.length); assert.equal(snapshot.active + snapshot.archived, snapshot.total);
    assert.equal(snapshot.archived, data.Patient.filter((row) => row.isArchived === true).length);
    assert.equal(domain === 'patients' ? period.registrations : period.patients.registrations, e.registrations);
    if (domain === 'patients') {
      assert.equal(sumValues(body.breakdowns.gender), snapshot.total); assert.equal(sumValues(body.breakdowns.ageBands), snapshot.total);
      assert.equal(period.firstCompleted, e.first); assert.equal(period.returning, e.returning);
      assert.equal(period.firstCompleted + period.returning + period.unclassifiedCompletedPatients, period.completed);
      for (const [action, key] of [['Archive', 'archiveEvents'], ['Reactivate', 'reactivateEvents']]) assert.equal(period[key], data.PatientLifecycleEvent.filter((row) => row.action === action && within(row.createdAt, range)).length);
    }
  }
  if (['appointments', 'clinical-activity', 'overview'].includes(domain)) {
    const metrics = domain === 'overview' ? period.appointments : period;
    assert.equal(metrics.scheduled, e.scheduled.length); assert.equal(metrics.completed, e.completed.length);
    if (domain !== 'clinical-activity') assert.equal(metrics.booked, e.booked);
    if (domain !== 'appointments') { assert.equal(metrics.distinctPatients, e.distinct); assert.equal(metrics.distinctCompletedPatients, e.distinctCompleted); }
    assert.equal(metrics.completionRate.numerator, e.completed.length); assert.equal(metrics.completionRate.denominator, e.scheduled.length);
    if (e.scheduled.length === 0) assert.equal(metrics.completionRate.percentage, null);
    const outcomes = domain === 'overview' ? body.breakdowns.appointmentOutcomes : body.breakdowns.outcomes;
    assert.equal(sumValues(outcomes), e.scheduled.length);
    if (domain === 'appointments') assert.equal(sumValues(body.breakdowns.types), e.scheduled.length);
    if (domain === 'clinical-activity') {
      for (const [dimension, field] of [['doctors', 'doctor'], ['departments', 'department']]) {
        const groups = body.breakdowns[dimension];
        assert.equal(groups.rows.reduce((sum, row) => sum + row.scheduled, 0) + (groups.other?.scheduled ?? 0), e.scheduled.length);
        for (const group of groups.rows) {
          const cohort = e.scheduled.filter((row) => String(row[field]) === group.id);
          assert.equal(group.distinctPatients, new Set(cohort.map((row) => String(row.patient))).size);
        }
      }
    }
  }
  if (['clinical-activity', 'overview'].includes(domain)) {
    directory(current.doctors, data.Doctor); directory(current.departments, data.Department);
  }
  if (domain === 'financial' || domain === 'overview') checkFinancial(domain === 'overview' ? current.financial : current, domain === 'overview' ? period.financial : period, e);
  if (domain === 'inventory' || domain === 'overview') {
    checkStock(domain === 'overview' ? current.inventory : current, domain === 'overview' ? period.inventory : period, e);
    const types = domain === 'inventory' ? period.movementTotalsByType : period.inventory.acquisitionByType;
    for (const [type, row] of Object.entries(types)) assert.equal(row.acquisitionCostPaise, total(e.movements.filter((movement) => movement.type === type), (movement) => movement.quantity * movement.unitCostPaise));
  }
}
module.exports = { expected, reconcile };
