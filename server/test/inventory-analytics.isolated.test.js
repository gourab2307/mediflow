const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { loadApp } = require('./helpers/start-integration-app');
const { request, expect } = require('./helpers/inventory-http');
const { runAnalyticsPipeline } = require('./helpers/billing-analytics-aggregate');

const objectId = () => new mongoose.Types.ObjectId();
const day = (date) => new Date(date + 'T00:00:00Z');

test('inventory dashboard and directory with isolated snapshot fixtures', async (t) => {
  const app = loadApp();
  const { InventoryItem, InventoryBatch, Supplier, StockMovement, InventoryOperation, Department, User } = mongoose.models;
  const now = new Date('2026-12-08T23:59:59.000Z');
  t.mock.timers.enable({ apis: ['Date'], now });

  const secret = randomBytes(32).toString('hex');
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
  const accounts = [
    { role: 'admin', isActive: true }, { role: 'admin', isActive: false }, { role: 'doctor', isActive: true },
  ].map((account) => ({ ...account, _id: objectId() }));
  const token = (account) => jwt.sign({ sub: String(account._id) }, secret);
  t.mock.method(User, 'findById', async (id) => accounts.find((account) => account._id.equals(id)));
  const api = (path, options) => request(app, path, { token: token(accounts[0]), ...options });

  const clone = (value) => mongoose.mongo.BSON.deserialize(mongoose.mongo.BSON.serialize(value));
  const item = (name, sku, category, fields = {}) => ({
    _id: objectId(), name, sku, category, stockUnit: 'pack', tracksExpiry: true, reorderLevel: 4, isArchived: false,
    stockVersion: 0, ...fields,
  });
  const low = item('Dummy medicine', 'MED', 'Medicine');
  const empty = item('Dummy empty', 'EMPTY', 'Other', { reorderLevel: 3 });
  const normal = item('Dummy packs', 'PACK', 'Consumable', { tracksExpiry: false, reorderLevel: 1 });
  const archived = item('Dummy archived', 'ARCH', 'Medical Equipment', { isArchived: true, tracksExpiry: false });
  const oldSupplier = { _id: objectId(), name: 'Dummy archived source', isArchived: true, email: 'dummy@example.test' };
  const activeSupplier = { _id: objectId(), name: 'Dummy current source', isArchived: false };
  const department = { _id: objectId(), name: 'Dummy department' };
  const batch = (itemId, batchNumber, onHandQuantity, unitCostPaise, fields = {}) => ({
    _id: objectId(), item: itemId, supplier: oldSupplier._id, batchNumber, onHandQuantity, unitCostPaise,
    currency: 'INR', isQuarantined: false, receivedAt: day('2026-12-01'), ...fields,
  });
  const batches = [
    batch(low._id, 'VALID', 2, 100, { expiresOn: day('2027-01-08') }),
    batch(low._id, 'TODAY', 2, 200, { expiresOn: day('2026-12-08') }),
    batch(low._id, 'HELD', 3, 100, { expiresOn: day('2026-12-07'), isQuarantined: true }),
    batch(low._id, 'EXPIRED', 1, 100, { expiresOn: day('2026-12-07') }),
    batch(low._id, 'MISSING', 1, 500),
    batch(low._id, 'DEPLETED', 0, 500, { expiresOn: day('2026-12-07'), isQuarantined: true }),
    batch(normal._id, 'OTHER', 3, 11),
    batch(archived._id, 'ARCHIVED', 1, 1000),
  ];
  const move = (type, recordedAt, quantity, unitCostPaise, fields = {}) => ({
    _id: objectId(), type, recordedAt: new Date(recordedAt), quantity, unitCostPaise,
    item: low._id, batch: batches[0]._id, ...fields,
  });
  const operation = (type, recordedAt, totalCostPaise) => ({
    _id: objectId(), type, recordedAt: new Date(recordedAt), result: { totalCostPaise },
    operationNumber: 'OP-' + objectId(), item: low._id, requestFingerprint: 'dummy internal data',
  });

  const fixture = {
    [InventoryItem.collection.name]: [low, empty, normal, archived],
    [InventoryBatch.collection.name]: batches,
    [Supplier.collection.name]: [oldSupplier, activeSupplier],
    [Department.collection.name]: [department],
    [StockMovement.collection.name]: [
      move('Receipt', '2026-12-01T00:00:00Z', 8, 250),
      move('Issue', '2026-12-02T01:00:00Z', 2, 100, { department: department._id }),
      move('Issue', '2026-12-02T01:00:00Z', 1, 200, { department: department._id }),
      move('Disposal', '2026-12-04T06:00:00Z', 1, 100),
      move('Adjustment Increase', '2026-12-04T18:00:00Z', 1, 100),
      move('Adjustment Decrease', '2026-12-04T23:59:59Z', 1, 101),
      move('Receipt', '2026-12-05T00:00:00Z', 1, 9999),
    ],
    [InventoryOperation.collection.name]: [
      operation('Receipt', '2026-12-01T00:00:00Z', 2000),
      operation('Issue', '2026-12-02T01:00:00Z', 400),
      operation('Disposal', '2026-12-04T06:00:00Z', 100),
      operation('Adjustment', '2026-12-04T18:00:00Z', 100),
      operation('Adjustment', '2026-12-04T23:59:59Z', 101),
    ],
  };
  let data = clone(fixture);
  let duringSnapshot;
  for (const Model of [InventoryItem, InventoryBatch, Supplier, Department, StockMovement, InventoryOperation]) {
    t.mock.method(Model, 'aggregate', (pipeline) => {
      let snapshot;
      let readConcern;
      return {
        session(session) { snapshot = session.data; return this; },
        readConcern(level) { assert.equal(level, 'snapshot'); readConcern = level; return this; },
        option() { return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            assert(snapshot || readConcern, 'Dashboard data must use a snapshot.');
            const source = snapshot ?? clone(data);
            const result = runAnalyticsPipeline(source[Model.collection.name], pipeline, source);
            if (duringSnapshot) {
              const change = duringSnapshot;
              duringSnapshot = null;
              change(data);
            }
            return result;
          }).then(resolve, reject);
        },
      };
    });
  }
  t.mock.method(mongoose.connection, 'transaction', async (read, options) => {
    assert.equal(options.readConcern.level, 'snapshot');
    return read({ data: clone(data) });
  });

  await t.test('dashboard and item directory are administrator-only', async () => {
    for (const path of ['/summary', '/alerts', '/analytics', '/items', '/items/' + low._id]) {
      expect(await api(path, { token: undefined }), 401);
      expect(await api(path, { token: token(accounts[1]) }), 403);
      expect(await api(path, { token: token(accounts[2]) }), 403);
    }
  });

  await t.test('empty data returns zero totals, empty alert pages and zero-filled periods', async () => {
    data = Object.fromEntries(Object.keys(fixture).map((key) => [key, []]));
    try {
      const summary = expect(await api('/summary'), 200).data;
      assert.equal(summary.activeItemCount, 0);
      assert.equal(summary.physicalCostPaise, undefined);
      assert.equal(summary.valuation.physicalCostPaise, 0);
      assert.equal(summary.outOfStockItemCount, 0);
      assert.deepEqual(expect(await api('/alerts'), 200).pagination, { page: 1, limit: 20, total: 0, totalPages: 0 });
      const analytics = expect(await api('/analytics?from=2026-12-07&to=2026-12-08'), 200).data;
      assert.equal(analytics.trends.length, 2);
      assert(analytics.trends.every((row) => row.movementCount === 0 && row.logicalOperationCount === 0 && row.byType.Receipt.acquisitionCostPaise === 0));
    } finally {
      data = clone(fixture);
    }
  });

  await t.test('counts usable reorder stock and separates exclusive valuations from overlapping diagnostics', async () => {
    const { data: summary, asOf } = expect(await api('/summary'), 200);
    assert.equal(asOf, now.toISOString());
    for (const [key, value] of Object.entries({
      activeItemCount: 3, archivedItemCount: 1, activeSupplierCount: 1, archivedSupplierCount: 1,
      batchCount: 8, stockedBatchCount: 7, lowStockItemCount: 1, outOfStockItemCount: 1,
      expiringSoonBatchCount: 1, expiredBatchCount: 2, quarantinedBatchCount: 1, missingExpiryBatchCount: 1,
    })) assert.equal(summary[key], value, key);
    assert.deepEqual(summary.valuation, {
      currency: 'INR', physicalCostPaise: 2533, usableCostPaise: 633, unavailableCostPaise: 1900,
      quarantinedCostPaise: 300, expiredCostPaise: 100, missingExpiryCostPaise: 500, otherUnavailableCostPaise: 1000,
      incompleteFields: [], overflowingFields: [],
    });
    assert.equal(expect(await api('/summary?expiringSoonDays=31'), 200).data.expiringSoonBatchCount, 2);
  });

  await t.test('filters alerts before counts, pages across priorities, and reports UTC expiry days', async () => {
    const first = expect(await api('/alerts?limit=2'), 200);
    assert.equal(first.pagination.total, 8);
    assert.deepEqual(first.data.map(({ type }) => type), ['out-of-stock', 'low-stock']);
    assert.equal(first.data[0].shortfall, 3);
    assert.equal(first.data[1].shortfall, 0);
    assert.equal(first.data[1].physicalQuantity, 9);
    assert.equal(first.data[1].usableQuantity, 4);
    const crossing = expect(await api('/alerts?limit=3'), 200);
    assert.deepEqual(crossing.data.map(({ type }) => type), ['out-of-stock', 'low-stock', 'expired']);
    const held = expect(await api('/alerts?search=HELD&type=quarantined&category=Medicine&itemId=' + low._id), 200);
    assert.equal(held.pagination.total, 1);
    assert.equal(held.data[0].daysUntilExpiry, -1);
    assert.equal(held.data[0].remainingCostPaise, 300);
    assert.equal(held.data[0].batchId, String(batches[2]._id));
    assert.equal(expect(await api('/alerts?type=expiring-soon&expiringSoonDays=0'), 200).data[0].daysUntilExpiry, 0);
    assert.equal(expect(await api('/alerts?type=expired&search=HELD'), 200).count, 1);
    assert.equal(expect(await api('/alerts?search=' + encodeURIComponent('.*')), 200).count, 0);
  });

  await t.test('returns per-item stock and applies derived status before paginating', async () => {
    const { stock } = expect(await api('/items/' + low._id), 200).data;
    assert.equal(stock.stockStatus, 'Low Stock');
    assert.equal(stock.physicalOnHandQuantity, 9);
    assert.equal(stock.unavailableQuantity, 5);
    assert.equal(stock.batchCount, 6);
    assert.equal(stock.valuation.physicalCostPaise, 1500);
    assert.equal(stock.valuation.usableCostPaise, 600);
    const result = expect(await api('/items?status=all&stockStatus=Archived&limit=1'), 200);
    assert.equal(result.pagination.total, 1);
    assert.equal(result.data[0].stock.usableQuantity, 0);
    assert.equal(result.data[0].stock.valuation.physicalCostPaise, 1000);
    assert.equal(expect(await api('/items?stockStatus=Out+of+Stock&search=dummy'), 200).data[0]._id, String(empty._id));
    expect(await api('/items/' + objectId()), 404);
  });

  await t.test('groups historical costs by UTC period, department and supplier, and counts operations once', async () => {
    const { data: analytics } = expect(await api('/analytics?from=2026-12-01&to=2026-12-04&recentLimit=2'), 200);
    assert.deepEqual(analytics.trends.map((row) => [row.period, row.movementCount, row.logicalOperationCount]), [
      ['2026-12-01', 1, 1], ['2026-12-02', 2, 1], ['2026-12-03', 0, 0], ['2026-12-04', 3, 3],
    ]);
    const totals = analytics.movementTotalsByType;
    for (const [type, amount] of [['Receipt', 2000], ['Issue', 400], ['Adjustment Increase', 100],
      ['Adjustment Decrease', 101], ['Disposal', 100]]) assert.equal(totals[type].acquisitionCostPaise, amount);
    assert.equal(analytics.logicalOperationCountsByType.Issue, 1);
    assert.equal(analytics.issuedByDepartment[0].currentName, department.name);
    assert.equal(analytics.issuedByDepartment[0].acquisitionCostPaise, 400);
    assert.equal(analytics.receivedBySupplier[0].currentName, oldSupplier.name);
    assert.equal(analytics.receivedBySupplier[0].acquisitionCostPaise, 2000);
    assert.equal(analytics.receivedBySupplier[0].email, undefined);
    assert.equal(analytics.recentMovements.length, 2);
    assert.equal(analytics.recentOperations.length, 2);
    assert.equal(analytics.recentOperations[0].requestFingerprint, undefined);
    const medicine = analytics.currentByCategory.find(({ category }) => category === 'Medicine');
    assert.equal(medicine.activeItemCount, 1);
    assert.equal(medicine.valuation.physicalCostPaise, 1500);
    assert.equal(medicine.valuation.usableCostPaise, 600);
    const monthly = expect(await api('/analytics?interval=monthly&from=2026-10-15&to=2026-12-04'), 200).data;
    assert.deepEqual(monthly.trends.map(({ period, movementCount }) => [period, movementCount]), [
      ['2026-10', 0], ['2026-11', 0], ['2026-12', 6],
    ]);
  });

  await t.test('reports incomplete and overflowing valuation fields instead of presenting a known subtotal as complete', async () => {
    data[InventoryBatch.collection.name].push(
      batch(low._id, 'COST-ERROR', 1, 'bad'),
      batch(archived._id, 'VALUE-OVERFLOW', 2, Number.MAX_SAFE_INTEGER),
      batch(archived._id, 'QUANTITY-OVERFLOW', Number.MAX_SAFE_INTEGER, 0)
    );
    data[StockMovement.collection.name].push(
      move('Issue', '2026-12-02T07:00:00Z', 2, Number.MAX_SAFE_INTEGER, { department: department._id }),
      move('Receipt', '2026-12-02T08:00:00Z', 2, 'invalid')
    );
    try {
      const { data: summary } = expect(await api('/summary'), 200);
      assert.equal(summary.valuation.physicalCostPaise, null);
      assert.equal(summary.valuation.otherUnavailableCostPaise, null);
      assert(summary.valuation.incompleteFields.includes('physicalCostPaise'));
      assert(summary.valuation.overflowingFields.includes('physicalCostPaise'));
      assert.equal(summary.unknownValueBatchCount, 1);
      assert.equal(summary.overflowingValueBatchCount, 1);
      assert.equal(summary.valuation.usableCostPaise, 633);
      const archivedStock = expect(await api('/items/' + archived._id), 200).data.stock;
      assert.equal(archivedStock.physicalOnHandQuantity, null);
      assert(archivedStock.overflowingQuantityFields.includes('physicalQuantity'));
      const historical = expect(await api('/analytics?from=2026-12-01&to=2026-12-04'), 200).data;
      assert.equal(historical.movementTotalsByType.Receipt.acquisitionCostPaise, null);
      assert.equal(historical.movementTotalsByType.Receipt.invalidValueCount, 1);
      assert.equal(historical.movementTotalsByType.Issue.valueOverflow, true);
      assert.equal(historical.movementTotalsByType.Issue.acquisitionCostPaise, null);
    } finally {
      data = clone(fixture);
    }
  });

  await t.test('keeps a consistent snapshot when a concurrent stock mutation changes a later query', async () => {
    duringSnapshot = (live) => { live[InventoryBatch.collection.name][0].onHandQuantity = 0; };
    try {
      const during = expect(await api('/summary'), 200).data;
      assert.equal(during.valuation.usableCostPaise, 633);
      assert.equal(during.stockedBatchCount, 7);
      const after = expect(await api('/summary'), 200).data;
      assert.equal(after.valuation.usableCostPaise, 433);
      assert.equal(after.stockedBatchCount, 6);
    } finally {
      data = clone(fixture);
    }
  });

  await t.test('rejects unsupported, malformed and unbounded query parameters', async () => {
    for (const path of [
      '/summary?expiringSoonDays=366', '/summary?debug=1', '/alerts?type=bad', '/alerts?category=bad',
      '/alerts?itemId=bad', '/alerts?search=' + 'x'.repeat(101), '/alerts?limit=101', '/alerts?page=0',
      '/analytics?interval=annual', '/analytics?from=2026-12-01', '/analytics?from=2026-02-30&to=2026-12-04',
      '/analytics?from=2026-12-04&to=2026-12-01', '/analytics?from=2026-01-01&to=2026-12-04',
      '/analytics?interval=monthly&from=2024-01-01&to=2026-12-04', '/analytics?recentLimit=21',
      '/items?stockStatus=bad', '/items/' + low._id + '?unexpected=1',
    ]) expect(await api(path), 400);
  });
});
