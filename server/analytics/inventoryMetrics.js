const { currentInventorySnapshot, readExpiryThreshold, exactCount } = require('../inventory/stockSnapshot');
const { movementAnalytics } = require('../inventory/movementAnalytics');
const { fillPeriods } = require('./dateRange');

async function inventoryMetrics(range, session, { now = new Date(), compact = false } = {}) {
  const days = readExpiryThreshold(undefined);
  const { snapshot, categories } = await currentInventorySnapshot(now, days, session);
  const history = await movementAnalytics({ from: range.start, to: new Date(range.endExclusive.getTime() - 86400000),
    interval: range.interval, unit: range.interval === 'daily' ? 'day' : 'month', periodCount: range.bucketCount, recentLimit: 1 },
  session, { aggregateOnly: true, reconcileBreakdowns: !compact, compact });
  const sumCounts = (rows) => exactCount(rows.reduce((sum, count) => sum + BigInt(count), 0n));
  return {
    currentSnapshot: { evaluatedAt: new Date(now).toISOString(), scope: 'Current physical and usable acquisition-cost stock, independent of reporting dates',
      expiringSoonDays: days, ...snapshot },
    periodMetrics: { currency: 'INR', movementCount: sumCounts(Object.values(history.movementTotalsByType).map((row) => row.count)),
      logicalOperationCount: sumCounts(Object.values(history.logicalOperationCountsByType)),
      movementTotalsByType: history.movementTotalsByType, logicalOperationCountsByType: history.logicalOperationCountsByType },
    trends: fillPeriods(range, history.trends.map(({ period, ...metrics }) => ({ period, metrics })), {}),
    breakdowns: { currentByCategory: categories, ...(compact ? {} : { issuedByDepartment: { rows: history.issuedByDepartment, ...history.departmentRanking },
      receivedBySupplier: { rows: history.receivedBySupplier, ...history.supplierRanking } }) },
    dataQuality: { supportedIntervals: ['daily', 'monthly'], amountUnit: 'integer paise of acquisition cost',
      incompleteFields: snapshot.valuation.incompleteFields, overflowingFields: snapshot.valuation.overflowingFields,
      invalidQuantityBatchCount: snapshot.invalidQuantityBatchCount, unknownValueBatchCount: snapshot.unknownValueBatchCount,
      overflowingValueBatchCount: snapshot.overflowingValueBatchCount,
      availabilitySemantics: 'Authoritative Inventory classification at evaluatedAt. Physical stock includes archived-item stock. UTC expiry is valid through its calendar day.',
      alertSemantics: 'Batch diagnostics may overlap; unavailable valuation categories are exclusive and must not be added to overlapping alert counts.',
      movementSemantics: 'Acquisition values by recordedAt; logical operations and batch movements are different counts. Quantities across incompatible units are never summed.',
      attributionSemantics: 'Department comes from movement; supplier comes through recorded batch. Current bounded directory names; missing/dangling references retain groups and null names. No supplier contact information is returned.' },
  };
}
module.exports = { inventoryMetrics };
