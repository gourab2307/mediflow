const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const InventoryBatch = require('../models/InventoryBatch');
const { inventoryMetrics } = require('../analytics/inventoryMetrics');
const { currentInventory } = require('../inventory/stockSnapshot');
const { movementAnalytics, readMovementRange } = require('../inventory/movementAnalytics');
const { readDateRange } = require('../analytics/dateRange');
const router = require('../routes/analytics');
const { inventoryFixture, referenceTime, id, day } = require('./helpers/reporting-fixtures');
const { mockAggregations, request, assertResources } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-02' });

test('central inventory empty populations retain true zeros and no recent record data', async (t) => {
  mockAggregations(t, {});
  const result = await inventoryMetrics(range, undefined, { now: referenceTime });
  assert.equal(result.currentSnapshot.valuation.physicalCostPaise, 0);
  assert.equal(result.currentSnapshot.activeItemCount, 0);
  assert.equal(result.periodMetrics.movementCount, 0);
  assert.equal(result.periodMetrics.logicalOperationCount, 0);
  assert.ok(!JSON.stringify(result).includes('recentOperations'));
});

test('central inventory reuses expiry, quarantine, archived stock and exclusive valuation rules', async (t) => {
  const calls = mockAggregations(t, inventoryFixture()); const session = {};
  const result = await inventoryMetrics(range, session, { now: referenceTime });
  const current = result.currentSnapshot;
  assert.deepEqual([current.valuation.physicalCostPaise, current.valuation.usableCostPaise, current.valuation.unavailableCostPaise], [2333, 433, 1900]);
  assert.deepEqual([current.valuation.quarantinedCostPaise, current.valuation.expiredCostPaise, current.valuation.missingExpiryCostPaise, current.valuation.otherUnavailableCostPaise], [300, 100, 500, 1000]);
  assert.deepEqual([current.activeItemCount, current.archivedItemCount, current.activeSupplierCount], [3, 1, 1]);
  assert.deepEqual([current.lowStockItemCount, current.outOfStockItemCount, current.inStockItemCount], [2, 1, 0]);
  assert.deepEqual([current.expiredBatchCount, current.quarantinedBatchCount, current.expiringSoonBatchCount, current.stockedBatchCount], [2, 1, 2, 7]);
  assert.equal(current.valuation.physicalCostPaise, current.valuation.usableCostPaise + current.valuation.unavailableCostPaise);
  assertResources(calls, session);
  const other = await inventoryMetrics(readDateRange({ from: '2020-01-01', to: '2020-01-02' }), session, { now: referenceTime });
  assert.deepEqual(other.currentSnapshot, current);
});

test('central inventory keeps acquisition values, movement counts, logical operations and units distinct', async (t) => {
  mockAggregations(t, inventoryFixture());
  const result = await inventoryMetrics(range, {}, { now: referenceTime });
  assert.equal(result.periodMetrics.movementCount, 6);
  assert.equal(result.periodMetrics.logicalOperationCount, 5);
  assert.deepEqual(Object.fromEntries(Object.entries(result.periodMetrics.movementTotalsByType).map(([type, row]) => [type, row.acquisitionCostPaise])),
    { Receipt: 2000, Issue: 400, 'Adjustment Increase': 100, 'Adjustment Decrease': 101, Disposal: 100, Other: 0 });
  assert.equal(result.breakdowns.issuedByDepartment.rows[0].acquisitionCostPaise, 400);
  assert.equal(result.breakdowns.receivedBySupplier.rows[0].acquisitionCostPaise, 2000);
  assert.equal(result.breakdowns.receivedBySupplier.rows[0].currentName, 'Dummy supplier organization');
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.equal(result.periodMetrics.totalQuantity, undefined);
});

for (const interval of ['daily', 'monthly']) test('central inventory ' + interval + ' boundaries and missing periods', async (t) => {
  mockAggregations(t, inventoryFixture());
  const result = await inventoryMetrics(readDateRange({ from: '2025-12-31', to: '2026-02-02', interval }), {}, { now: referenceTime });
  assert.equal(result.trends[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  assert.equal(result.trends.at(-1).effectiveEndExclusive, '2026-02-03T00:00:00.000Z');
  assert.equal(result.trends.at(-1).metrics.movementCount, 0);
});

test('central inventory preserves incomplete and overflowing values instead of zero', async (t) => {
  const data = inventoryFixture(); mockAggregations(t, data);
  data.batches[0].unitCostPaise = null;
  let result = await inventoryMetrics(range, {}, { now: referenceTime });
  assert.equal(result.currentSnapshot.valuation.physicalCostPaise, null);
  assert.ok(result.currentSnapshot.valuation.incompleteFields.includes('physicalCostPaise'));
  data.batches[0].unitCostPaise = Number.MAX_SAFE_INTEGER;
  result = await inventoryMetrics(range, {}, { now: referenceTime });
  assert.equal(result.currentSnapshot.valuation.physicalCostPaise, null);
  assert.ok(result.currentSnapshot.valuation.overflowingFields.includes('physicalCostPaise'));
  data.movements[0].quantity = 0.5;
  result = await inventoryMetrics(range, {}, { now: referenceTime });
  assert.equal(result.periodMetrics.movementTotalsByType.Receipt.acquisitionCostPaise, null);
  assert.equal(result.periodMetrics.movementTotalsByType.Receipt.invalidValueCount, 1);
});

test('central inventory bounded attribution includes exact omitted values and counts', async (t) => {
  const data = inventoryFixture();
  data.movements = []; data.batches = []; data.suppliers = []; data.departments = [];
  for (let n = 0; n < 25; n++) {
    data.batches.push({ _id: id(1000 + n), item: id(1), supplier: id(2000 + n), onHandQuantity: 0, unitCostPaise: 100, isQuarantined: false, currency: 'INR' });
    for (const type of ['Receipt', 'Issue']) data.movements.push({ _id: id(3000 + n * 2 + (type === 'Receipt' ? 1 : 0)), type, item: id(1),
      batch: id(1000 + n), department: id(4000 + n), recordedAt: day('2026-01-01'), quantity: 1, unitCostPaise: 100 });
  }
  mockAggregations(t, data);
  const result = await inventoryMetrics(range, {}, { now: referenceTime });
  for (const key of ['issuedByDepartment', 'receivedBySupplier']) {
    const ranking = result.breakdowns[key];
    assert.equal(ranking.rows.length, 20); assert.equal(ranking.totalGroups, 25); assert.equal(ranking.omittedGroups, 5);
    assert.equal(ranking.other.count, 5); assert.equal(ranking.other.acquisitionCostPaise, 500);
    assert.equal(ranking.rows.reduce((total, row) => total + row.acquisitionCostPaise, 0) + ranking.other.acquisitionCostPaise, 2500);
  }
});

test('Inventory default responses match pre-extension complete golden contracts', async (t) => {
  mockAggregations(t, inventoryFixture());
  const golden = require('./fixtures/inventory-reporting-contract.json');
  assert.deepEqual(await currentInventory(referenceTime, 30, {}), golden.snapshot);
  assert.deepEqual(await currentInventory(referenceTime, 30, {}, true), golden.categories);
  for (const interval of ['daily', 'monthly']) {
    const result = await movementAnalytics(readMovementRange({ from: '2026-01-01', to: '2026-01-02', interval, recentLimit: '2' }, referenceTime), {});
    assert.deepEqual(JSON.parse(JSON.stringify(result)), golden[interval]);
  }
});

test('central inventory rejects unauthorized/invalid requests, preserves snapshots and sanitizes failures', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); t.after(() => { delete process.env.JWT_SECRET; });
  const accounts = ['admin', 'doctor', 'patient', 'admin'].map((role, n) => ({ _id: id(8000 + n), role, isActive: n !== 3 }));
  t.mock.method(User, 'findById', async (key) => accounts.find((a) => a._id.equals(key)));
  const tokens = accounts.map((a) => jwt.sign({ sub: a._id.toString() }, process.env.JWT_SECRET));
  const calls = mockAggregations(t, {}); const session = {};
  t.mock.method(mongoose.connection, 'transaction', async (fn, options) => { assert.equal(options.readConcern.level, 'snapshot'); return fn(session); });
  assert.equal((await request(router, '/inventory')).status, 401);
  assert.equal((await request(router, '/inventory', 'bad')).status, 401);
  for (const token of tokens.slice(1)) assert.equal((await request(router, '/inventory', token)).status, 403);
  for (const query of ['interval=weekly', 'expiringSoonDays=30', 'interval=daily&interval=monthly', 'from=2026-01-01', 'from=2026-02-30&to=2026-03-01']) {
    assert.equal((await request(router, '/inventory?' + query, tokens[0])).status, 400);
  }
  const response = await request(router, '/inventory?from=2026-01-01&to=2026-01-02', tokens[0]);
  assert.equal(response.status, 200); assert.equal(response.cache, 'private, no-store');
  assert.equal(response.body.range.dateBases['inventory.movements'], 'StockMovement.recordedAt'); assertResources(calls, session);
  t.mock.method(InventoryBatch, 'aggregate', () => { throw new Error('PRIVATE failure'); });
  const failure = await request(router, '/inventory', tokens[0]);
  assert.equal(failure.status, 500); assert.deepEqual(failure.body, { success: false, message: 'Unable to retrieve analytics.' });
});

test('central inventory expiry remains valid through the final UTC instant of its calendar date', async (t) => {
  mockAggregations(t, inventoryFixture());
  const before = await inventoryMetrics(range, {}, { now: new Date('2026-01-03T23:59:59.999Z') });
  const after = await inventoryMetrics(range, {}, { now: day('2026-01-04') });
  assert.equal(before.currentSnapshot.valuation.usableCostPaise, 433);
  assert.equal(after.currentSnapshot.valuation.usableCostPaise, 233);
});

test('legacy item flags preserve authoritative physical stock and availability semantics', async (t) => {
  const data = inventoryFixture();
  delete data.items[3].isArchived;
  mockAggregations(t, data);
  const result = await inventoryMetrics(range, {}, { now: referenceTime });
  assert.equal(result.currentSnapshot.activeItemCount, 4);
  assert.equal(result.currentSnapshot.valuation.physicalCostPaise, 2333);
  assert.equal(result.currentSnapshot.valuation.usableCostPaise, 433);
});
