const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const unique = (prefix) => prefix + '-' + randomUUID();
const DAY_MS = 86_400_000;

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function waitForGate(gate, message) {
  return Promise.race([gate, delay(6000, undefined, { ref: false }).then(() => { throw new Error(message); })]);
}

async function request(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + '/api/inventory' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(22000),
  });
  return { status: response.status, body: await response.json() };
}

function expectStatus(response, status) {
  assert.equal(response.status, status, response.body.message);
  assert.equal(response.body.success, status < 400);
  return response.body;
}

function duplicateKey(field) {
  return (error) => error.code === 11000 && Object.hasOwn(error.keyPattern ?? error.keyValue ?? {}, field);
}

// Pause the first HTTP request immediately before a real write. The competing
// request uses the same production models and is released only after it commits.
async function orderedWrite(t, Model, method, matches, paused, winner) {
  const entered = deferred();
  const release = deferred();
  const original = Model[method];
  let armed = true;
  t.mock.method(Model, method, async function (...args) {
    if (armed && matches(...args)) {
      armed = false;
      const options = method === 'create' ? args[1] : args[2];
      assert(options.session.inTransaction());
      entered.resolve();
      await release.promise;
    }
    return original.apply(this, args);
  });
  const pending = paused();
  const settled = Promise.allSettled([pending]);
  try {
    await waitForGate(entered.promise, 'The first transaction did not reach its write gate.');
    const first = await winner();
    release.resolve();
    return [first, await pending];
  } finally {
    release.resolve();
    await settled;
  }
}

async function acrossSnapshot(t, Model, matches, read, commit) {
  const pinned = deferred();
  const release = deferred();
  const original = Model.aggregate;
  let armed = true;
  t.mock.method(Model, 'aggregate', function (pipeline, ...args) {
    const query = original.call(this, pipeline, ...args);
    if (!armed || !matches(pipeline)) return query;
    armed = false;
    const execute = query.exec.bind(query);
    query.exec = async (...options) => {
      const rows = await execute(...options);
      assert(query.options.session.inTransaction());
      pinned.resolve();
      await release.promise;
      return rows;
    };
    return query;
  });
  const pending = read();
  const settled = Promise.allSettled([pending]);
  try {
    await waitForGate(pinned.promise, 'The dashboard did not pin a MongoDB read snapshot.');
    expectStatus(await commit(), 201);
    release.resolve();
    return expectStatus(await pending, 200).data;
  } finally {
    release.resolve();
    await settled;
  }
}

function verifyBatchLedger(batch, movements, itemId) {
  const receipts = movements.filter(({ type }) => type === 'Receipt');
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].quantityBefore, 0);
  assert.equal(receipts[0].quantityAfter, batch.receivedQuantity);
  const following = movements.filter(({ type }) => type !== 'Receipt');
  const edges = new Map();
  let balance = BigInt(batch.receivedQuantity);
  for (const movement of movements) {
    assert(movement.item.equals(itemId));
    assert.equal(movement.unitCostPaise, batch.unitCostPaise);
    for (const number of [movement.quantityBefore, movement.quantityAfter, movement.quantity]) {
      assert(Number.isSafeInteger(number) && number >= 0);
    }
    assert(movement.quantity > 0);
    const increasing = ['Receipt', 'Adjustment Increase'].includes(movement.type);
    const change = BigInt(movement.quantity) * (increasing ? 1n : -1n);
    assert.equal(BigInt(movement.quantityAfter) - BigInt(movement.quantityBefore), change);
    if (movement.type === 'Receipt') continue;
    balance += change;
    const successors = edges.get(movement.quantityBefore) ?? [];
    successors.push(movement.quantityAfter);
    edges.set(movement.quantityBefore, successors);
  }
  assert(Number.isSafeInteger(batch.onHandQuantity) && batch.onHandQuantity >= 0);
  assert.equal(balance, BigInt(batch.onHandQuantity));

  // Several movements can share timestamps. Check that every stored transition
  // can form one continuous trail from the receipt to the observed balance.
  const stack = [batch.receivedQuantity];
  const trail = [];
  while (stack.length) {
    const successors = edges.get(stack.at(-1));
    if (successors?.length) stack.push(successors.pop());
    else trail.push(stack.pop());
  }
  assert.equal(trail.length, following.length + 1);
  assert.equal(trail[0], batch.onHandQuantity);
  const remaining = following.slice();
  while (trail.length > 1) {
    const before = trail.pop();
    const index = remaining.findIndex((movement) => movement.quantityBefore === before && movement.quantityAfter === trail.at(-1));
    assert(index >= 0, 'Every adjacent balance transition must match a ledger row.');
    remaining.splice(index, 1);
  }
  assert.equal(remaining.length, 0);
}

test('inventory APIs on the dedicated MongoDB replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' &&
    'Set MEDIFLOW_RUN_MONGO_INTEGRATION=1 after verifying the dedicated replica set.',
}, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const { User, Department, InventoryItem, Supplier, InventoryBatch, StockMovement,
    InventoryOperation, InventoryBatchLifecycleEvent, ActivityLog } = models;
  const today = new Date();
  today.setUTCHours(12, 0, 0, 0);
  // The API and fixtures use the same UTC calendar day throughout the suite.
  t.mock.timers.enable({ apis: ['Date'], now: today });
  const utcDate = (offset) => new Date(today.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
  const midnight = (offset) => new Date(utcDate(offset) + 'T00:00:00Z');
  const oid = (value) => new mongoose.Types.ObjectId(value);
  const user = (role, isActive = true) => User.create({
    name: 'Dummy inventory ' + role, email: unique(role) + '@example.test', password: randomUUID(), role, isActive,
  });
  const admin = await user('admin');
  const tokenFor = (account) => jwt.sign({ sub: account.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const token = tokenFor(admin);
  const api = (path, options) => request(baseUrl, path, { token, ...options });
  const post = (path, body) => api(path, { method: 'POST', body });
  const put = (path, body) => api(path, { method: 'PUT', body });
  const archive = (path) => api(path, { method: 'DELETE' });
  const reactivate = (path) => api(path + '/reactivate', { method: 'PATCH', body: {} });
  const quarantine = (batch, action = 'quarantine') => api('/batches/' + batch + '/' + action, {
    method: 'PATCH', body: { reason: 'Dummy stock inspection' },
  });
  const newItem = async (fields = {}) => expectStatus(await post('/items', {
    name: 'Dummy inventory item', sku: unique('sku'), category: 'Consumable', stockUnit: 'box', tracksExpiry: true, ...fields,
  }), 201).data;
  const newSupplier = async (fields = {}) => expectStatus(await post('/suppliers', {
    name: 'Dummy inventory source', code: unique('source'), ...fields,
  }), 201).data;
  const receipt = (item, supplier, fields = {}) => ({
    itemId: item._id, supplierId: supplier._id, quantity: 10, unitCostPaise: 101,
    expiresOn: utcDate(10), reason: 'Dummy stock receipt', idempotencyKey: unique('receive'), ...fields,
  });
  const issue = (item, quantity, fields = {}) => ({
    itemId: item._id, quantity, reason: 'Dummy stock issue', idempotencyKey: unique('issue'), ...fields,
  });
  const physical = (batch, quantity, fields = {}) => ({
    batchId: batch, quantity, reason: 'Dummy physical change', idempotencyKey: unique('physical'), ...fields,
  });
  const stock = (action, body) => post('/stock/' + action, body);
  const batchFor = (operation) => operation.result.allocations[0].batch;
  const receive = async (item, supplier, fields = {}) => expectStatus(await stock('receive', receipt(item, supplier, fields)), 201).data;
  const detail = async (item) => expectStatus(await api('/items/' + item._id), 200).data;
  const lifecycleVersion = async (supplier) => (await Supplier.findById(supplier._id).lean()).lifecycleVersion;
  const rawBatch = db.collection(InventoryBatch.collection.name);

  async function inventoryLedger(item, { version, operations, movements, physical: expectedPhysical, usable }) {
    const [itemRecord, batches, allMoves, allOperations, current] = await Promise.all([
      InventoryItem.findById(item._id).lean(),
      InventoryBatch.find({ item: item._id }).lean(),
      StockMovement.find({ item: item._id }).lean(),
      InventoryOperation.find({ item: item._id }).lean(),
      detail(item),
    ]);
    assert.equal(itemRecord.stockVersion, version);
    assert.equal(allOperations.length, operations);
    assert.equal(allMoves.length, movements);
    assert.equal(new Set(batches.map((entry) => entry.batchNumber)).size, batches.length);
    assert.equal(new Set(allMoves.map((entry) => entry.movementNumber)).size, allMoves.length);
    assert.equal(current.stock.physicalOnHandQuantity, expectedPhysical);
    assert.equal(current.stock.usableQuantity, usable);
    assert.equal(current.stock.unavailableQuantity, expectedPhysical - usable);
    assert.equal(current.stock.batchCount, batches.length);
    assert.equal(batches.reduce((sum, batch) => sum + BigInt(batch.onHandQuantity), 0n), BigInt(expectedPhysical));
    const movesById = new Map(allMoves.map((movement) => [String(movement._id), movement]));
    for (const operation of allOperations) {
      let count = 0;
      let value = 0n;
      const seen = new Set();
      for (const allocation of operation.result.allocations) {
        const key = String(allocation.movement);
        const movement = movesById.get(key);
        assert(movement, 'Each allocation must match exactly one stored movement.');
        movesById.delete(key);
        assert.equal(movement.operationId, operation.operationNumber);
        assert.equal(allocation.movementNumber, movement.movementNumber);
        assert(movement.batch.equals(allocation.batch));
        assert(!seen.has(String(movement.batch)));
        seen.add(String(movement.batch));
        for (const field of ['quantity', 'quantityBefore', 'quantityAfter', 'unitCostPaise']) {
          assert.equal(movement[field], allocation[field]);
        }
        assert.equal(BigInt(allocation.valuePaise), BigInt(movement.quantity) * BigInt(movement.unitCostPaise));
        value += BigInt(allocation.valuePaise);
        count += allocation.quantity;
      }
      assert.equal(count, operation.requestedQuantity);
      assert.equal(count, operation.result.allocatedQuantity);
      assert.equal(value, BigInt(operation.result.totalCostPaise));
    }
    assert.equal(movesById.size, 0);
    for (const batch of batches) verifyBatchLedger(batch, allMoves.filter((movement) => movement.batch.equals(batch._id)), itemRecord._id);
    return { itemRecord, batches, allMoves, allOperations };
  }

  const atItem = (item) => (filter, update) =>
    String(filter._id) === item._id && update.$inc?.stockVersion === 1;
  const raceAtItem = (subtest, item, paused, winner) =>
    orderedWrite(subtest, InventoryItem, 'updateOne', atItem(item), paused, winner);

  await t.test('administrator-only endpoints reject unauthenticated and unauthorized accounts', async () => {
    const [inactive, doctor, patient] = await Promise.all([user('admin', false), user('doctor'), user('patient')]);
    const id = oid();
    const paths = ['/items', '/suppliers', '/summary', '/analytics', '/alerts', '/batches', '/batches/' + id,
      '/items/' + id + '/batches', '/movements', '/movements/' + id, '/operations/' + id];
    for (const [bearer, status] of [[undefined, 401], ['invalid-jwt', 401],
      ...[inactive, doctor, patient].map((account) => [tokenFor(account), 403])]) {
      for (const path of paths) expectStatus(await api(path, { token: bearer }), status);
      for (const path of ['/items', '/suppliers', '/stock/receive', '/stock/issue', '/stock/adjust', '/stock/dispose']) {
        expectStatus(await api(path, { token: bearer, method: 'POST', body: {} }), status);
      }
      for (const method of ['PUT', 'DELETE', 'PATCH']) {
        for (const path of ['/items/', '/suppliers/']) {
          expectStatus(await api(path + id + (method === 'PATCH' ? '/reactivate' : ''), { token: bearer, method }), status);
        }
      }
      for (const action of ['quarantine', 'release']) {
        expectStatus(await api('/batches/' + id + '/' + action, { token: bearer, method: 'PATCH' }), status);
      }
    }
  });

  await t.test('empty database returns zero stock statistics and zero-filled history', async () => {
    const { data } = expectStatus(await api('/summary'), 200);
    assert.equal(data.activeItemCount, 0);
    assert.equal(data.activeSupplierCount, 0);
    assert.equal(data.outOfStockItemCount, 0);
    assert.equal(data.valuation.physicalCostPaise, 0);
    assert.equal(data.valuation.usableCostPaise, 0);
    assert.equal(expectStatus(await api('/alerts'), 200).pagination.total, 0);
    const history = expectStatus(await api('/analytics?from=2025-12-01&to=2025-12-03'), 200).data;
    assert.equal(history.trends.length, 3);
    assert(history.trends.every((row) => row.movementCount === 0 && row.logicalOperationCount === 0));
  });

  await t.test('dashboard calculations, alert pages and snapshots match independent fixtures', async (st) => {
    const item = await newItem({ name: 'Dummy dashboard medicine', category: 'Medicine', reorderLevel: 4 });
    const zero = await newItem({ name: 'Dummy dashboard empty', category: 'Other', reorderLevel: 3 });
    const consumable = await newItem({ tracksExpiry: false, stockUnit: 'piece' });
    const archived = await newItem({ category: 'Medical Equipment', tracksExpiry: false, stockUnit: 'piece' });
    const supplier = await newSupplier();
    const department = await Department.create({ name: 'Dummy dashboard department' });
    const anotherSupplier = await newSupplier();

    const near = await receive(item, supplier, { quantity: 6, unitCostPaise: 200, expiresOn: utcDate(0) });
    const valid = await receive(item, supplier, { quantity: 4, unitCostPaise: 100, expiresOn: utcDate(31) });
    const held = batchFor(await receive(item, supplier, { quantity: 3, unitCostPaise: 100 }));
    const expired = batchFor(await receive(item, supplier, { quantity: 1, unitCostPaise: 100 }));
    const missing = batchFor(await receive(item, supplier, { quantity: 1, unitCostPaise: 500 }));
    const depleted = batchFor(await receive(item, supplier, { quantity: 1, unitCostPaise: 900 }));
    await rawBatch.updateMany({ _id: { $in: [held, expired, depleted].map(oid) } }, { $set: { expiresOn: midnight(-1) } });
    await rawBatch.updateOne({ _id: oid(missing) }, { $unset: { expiresOn: 1 } });
    expectStatus(await quarantine(held), 200);
    expectStatus(await quarantine(depleted), 200);
    const disposed = expectStatus(await stock('dispose', physical(depleted, 1)), 201).data;
    const issued = expectStatus(await stock('issue', issue(item, 8, { departmentId: department.id })), 201).data;
    assert.equal(issued.result.totalCostPaise, 1400);
    const replaced = await receive(item, supplier, { quantity: 2, unitCostPaise: 200, expiresOn: utcDate(0) });
    const counted = batchFor(await receive(consumable, anotherSupplier, { quantity: 3, unitCostPaise: 11, expiresOn: undefined }));
    const increased = expectStatus(await stock('adjust', physical(counted, 1, { direction: 'Increase' })), 201).data;
    const decreased = expectStatus(await stock('adjust', physical(counted, 1, { direction: 'Decrease' })), 201).data;
    await receive(archived, supplier, { quantity: 1, unitCostPaise: 1000, expiresOn: undefined });
    // Legacy stock on an archived item is intentionally seeded without using the archive API.
    await db.collection(InventoryItem.collection.name).updateOne({ _id: oid(archived._id) }, { $set: { isArchived: true } });
    expectStatus(await archive('/suppliers/' + supplier._id), 200);

    async function dateOperation(operation, timestamp) {
      const recordedAt = new Date(timestamp);
      await db.collection(InventoryOperation.collection.name).updateOne({ _id: oid(operation._id) }, { $set: { recordedAt } });
      await db.collection(StockMovement.collection.name).updateMany({ operationId: operation.operationNumber }, { $set: { recordedAt } });
    }
    await dateOperation(near, '2025-12-01T00:00:00.000Z');
    await dateOperation(issued, '2025-12-02T14:00:00.000Z');
    await dateOperation(disposed, '2025-12-04T10:00:00.000Z');
    await dateOperation(increased, '2025-12-04T11:00:00.000Z');
    await dateOperation(decreased, '2025-12-04T23:59:59.999Z');
    await dateOperation(valid, '2025-12-05T00:00:00.000Z');

    const baseline = expectStatus(await api('/summary'), 200).data;
    for (const [key, count] of Object.entries({
      activeItemCount: 3, archivedItemCount: 1, activeSupplierCount: 1, archivedSupplierCount: 1,
      lowStockItemCount: 1, outOfStockItemCount: 1, inStockItemCount: 1, batchCount: 9, stockedBatchCount: 7,
      expiringSoonBatchCount: 1, expiredBatchCount: 2, quarantinedBatchCount: 1,
      missingExpiryBatchCount: 1, otherUnavailableBatchCount: 1,
    })) assert.equal(baseline[key], count, key);
    assert.deepEqual(baseline.valuation, {
      currency: 'INR', physicalCostPaise: 2533, usableCostPaise: 633, unavailableCostPaise: 1900,
      quarantinedCostPaise: 300, expiredCostPaise: 100, missingExpiryCostPaise: 500,
      otherUnavailableCostPaise: 1000, incompleteFields: [], overflowingFields: [],
    });
    assert.equal(expectStatus(await api('/summary?expiringSoonDays=31'), 200).data.expiringSoonBatchCount, 2);
    const alerts = expectStatus(await api('/alerts?limit=100'), 200);
    assert.equal(alerts.pagination.total, 8);
    assert.deepEqual(alerts.data.map((entry) => entry.type), [
      'out-of-stock', 'low-stock', 'expired', 'expired', 'quarantined', 'missing-expiry', 'unavailable', 'expiring-soon',
    ]);
    assert.equal(alerts.data[0].itemId, zero._id);
    assert.equal(alerts.data[1].itemId, item._id);
    assert.equal(alerts.data[1].shortfall, 0);
    assert(!alerts.data.some((entry) => entry.batchId === depleted));
    assert.deepEqual(alerts.data.filter((entry) => entry.batchId === held).map((entry) => entry.type), ['expired', 'quarantined']);
    assert.deepEqual(expectStatus(await api('/alerts?page=2&limit=3'), 200).data, alerts.data.slice(3, 6));
    assert.deepEqual(expectStatus(await api('/alerts?category=Medicine&type=expiring-soon&itemId=' + item._id), 200)
      .data.map((entry) => [entry.batchId, entry.daysUntilExpiry]), [[batchFor(replaced), 0]]);

    for (const [status, expected] of [['Low Stock', item], ['Out of Stock', zero], ['In Stock', consumable], ['Archived', archived]]) {
      const list = expectStatus(await api('/items?status=all&stockStatus=' + encodeURIComponent(status)), 200);
      assert.deepEqual(list.data.map((entry) => entry._id), [expected._id]);
    }
    const range = 'from=2025-12-01&to=2025-12-04';
    const analytics = expectStatus(await api('/analytics?' + range), 200).data;
    assert.deepEqual(analytics.range, { from: '2025-12-01', to: '2025-12-04', interval: 'daily', timezone: 'UTC' });
    assert.deepEqual(analytics.trends.map(({ period, movementCount, logicalOperationCount }) =>
      [period, movementCount, logicalOperationCount]), [
      ['2025-12-01', 1, 1], ['2025-12-02', 2, 1], ['2025-12-03', 0, 0], ['2025-12-04', 3, 3],
    ]);
    assert.deepEqual(Object.fromEntries(Object.entries(analytics.movementTotalsByType)
      .map(([type, row]) => [type, row.acquisitionCostPaise])), {
      Receipt: 1200, Issue: 1400, 'Adjustment Increase': 11, 'Adjustment Decrease': 11, Disposal: 900, Other: 0,
    });
    assert.deepEqual(analytics.issuedByDepartment.map((row) => [row.departmentId, row.count, row.acquisitionCostPaise]), [[department.id, 2, 1400]]);
    assert.deepEqual(analytics.receivedBySupplier.map((row) => [row.supplierId, row.currentName, row.acquisitionCostPaise]), [[supplier._id, supplier.name, 1200]]);
    assert.equal(analytics.recentOperations[0].operationNumber, decreased.operationNumber);
    assert.equal(analytics.recentMovements[0].acquisitionCostPaise, 11);
    for (const [category, amount, active, inactive] of [['Medicine', 1500, 1, 0], ['Consumable', 33, 1, 0], ['Medical Equipment', 1000, 0, 1]]) {
      const row = analytics.currentByCategory.find((entry) => entry.category === category);
      assert.deepEqual([row.valuation.physicalCostPaise, row.activeItemCount, row.archivedItemCount], [amount, active, inactive]);
    }
    const monthly = expectStatus(await api('/analytics?from=2025-11-01&to=2025-12-04&interval=monthly'), 200).data;
    assert.deepEqual(monthly.trends.map((row) => [row.period, row.movementCount]), [['2025-11', 0], ['2025-12', 6]]);
    for (const path of ['/summary?unknown=1', '/alerts?limit=101', '/alerts?type=unknown', '/alerts?expiringSoonDays=-1',
      '/analytics?from=2025-12-01', '/analytics?from=2025-12-04&to=2025-12-01', '/analytics?interval=weekly',
      '/analytics?from=2025-02-29&to=2025-03-01', '/analytics?from=2024-01-01&to=2025-12-01']) {
      expectStatus(await api(path), 400);
    }

    const earlier = await acrossSnapshot(st, InventoryItem, (pipeline) => pipeline.some((stage) => stage.$group),
      () => api('/summary'), () => stock('issue', issue(item, 1)));
    assert.deepEqual(earlier, baseline);
    assert.equal(expectStatus(await api('/summary'), 200).data.valuation.usableCostPaise, 433);
    await inventoryLedger(item, { version: 12, operations: 10, movements: 11, physical: 8, usable: 3 });

    await st.test('movement analytics and current valuation share a read snapshot', async (snapshotTest) => {
      const path = '/analytics?from=' + utcDate(0) + '&to=' + utcDate(0);
      const before = expectStatus(await api(path), 200).data;
      const snapshot = await acrossSnapshot(snapshotTest, StockMovement,
        (pipeline) => pipeline.some((stage) => stage.$facet?.departments),
        () => api(path), () => stock('issue', issue(item, 1)));
      assert.deepEqual(snapshot, before);
      const after = expectStatus(await api(path), 200).data;
      assert.equal(after.trends[0].movementCount, before.trends[0].movementCount + 1);
      assert.equal(after.trends[0].logicalOperationCount, before.trends[0].logicalOperationCount + 1);
      assert.equal(after.movementTotalsByType.Issue.acquisitionCostPaise, before.movementTotalsByType.Issue.acquisitionCostPaise + 200);
      assert.equal(after.currentByCategory.find((row) => row.category === 'Medicine').valuation.usableCostPaise, 200);
      await inventoryLedger(item, { version: 13, operations: 11, movements: 12, physical: 7, usable: 2 });
    });
  });

  await t.test('directory edits and real unique identifier indexes', async () => {
    for (const { path, field, Model, base, changes, filter } of [
      { path: '/items', field: 'sku', Model: InventoryItem, base: { category: 'Other', stockUnit: 'each' },
        changes: { name: 'Dummy directory [edit] item', reorderLevel: 7 }, filter: '&category=Other' },
      { path: '/suppliers', field: 'code', Model: Supplier, base: {},
        changes: { name: 'Dummy directory [edit] source', email: ' DUMMY@EXAMPLE.TEST ' }, filter: '' },
    ]) {
      const id = unique('directory');
      const body = { ...base, name: 'Dummy directory original', [field]: ' ' + id + ' ' };
      const replies = await Promise.all([post(path, body), post(path, { ...body, [field]: id.toUpperCase() })]);
      assert.deepEqual(replies.map((row) => row.status).sort(), [201, 409]);
      const created = expectStatus(replies.find((row) => row.status === 201), 201).data;
      assert.equal(created[field], id.toUpperCase());
      const record = await db.collection(Model.collection.name).findOne({ _id: oid(created._id) });
      const { _id, ...clone } = record;
      await assert.rejects(db.collection(Model.collection.name).insertOne(clone), duplicateKey(field));
      const updated = expectStatus(await put(path + '/' + created._id, changes), 200).data;
      assert.equal(updated.name, changes.name);
      if (field === 'sku') assert.equal(updated.reorderLevel, 7);
      else assert.equal(updated.email, 'dummy@example.test');
      expectStatus(await put(path + '/' + created._id, { [field]: 'NEW' }), 400);
      expectStatus(await put(path + '/' + created._id, { isArchived: true }), 400);
      const query = '?search=%5Bedit%5D&limit=1' + filter;
      assert.equal(expectStatus(await api(path + query), 200).data[0]._id, created._id);
      assert.equal(expectStatus(await api(path + query + '&page=2'), 200).data.length, 0);
      expectStatus(await api(path + '?limit=101'), 400);
      expectStatus(await archive(path + '/' + created._id), 200);
      assert.equal(expectStatus(await api(path + query), 200).pagination.total, 0);
      assert.equal(expectStatus(await api(path + query + '&status=archived'), 200).pagination.total, 1);
      assert.equal(expectStatus(await api(path + query + '&status=all'), 200).pagination.total, 1);
    }
  });

  await t.test('receipt validation, exact costs, replay and actual stock indexes', async () => {
    const item = await newItem();
    const supplier = await newSupplier();
    for (const invalid of [{ expiresOn: undefined }, { expiresOn: utcDate(-1) }, { manufacturedOn: utcDate(1) },
      { expiresOn: '2025-02-29' }, { quantity: 0 }, { quantity: '2' }, { quantity: 1.5 },
      { unitCostPaise: -1 }, { unitCostPaise: Number.MAX_SAFE_INTEGER + 1 }]) {
      expectStatus(await stock('receive', receipt(item, supplier, invalid)), 400);
    }
    expectStatus(await stock('receive', receipt(item, supplier, { quantity: 2, unitCostPaise: Number.MAX_SAFE_INTEGER })), 409);
    await inventoryLedger(item, { version: 0, operations: 0, movements: 0, physical: 0, usable: 0 });
    assert.equal(await lifecycleVersion(supplier), 0);
    const body = receipt(item, supplier, { manufacturedOn: utcDate(0), expiresOn: utcDate(0), quantity: 2,
      unitCostPaise: 125, manufacturerLotNumber: '  DUMMY SHARED LOT  ' });
    const first = expectStatus(await stock('receive', body), 201);
    assert.equal(first.replayed, false);
    assert.equal(await ActivityLog.countDocuments({ module: 'Inventory', action: 'Receipt' }), 0);
    const second = await receive(item, supplier, { manufacturerLotNumber: 'DUMMY SHARED LOT', quantity: 3, unitCostPaise: 200 });
    assert.notEqual(batchFor(first.data), batchFor(second));
    const path = '/suppliers/' + supplier._id;
    expectStatus(await archive(path), 200);
    const replay = expectStatus(await stock('receive', { ...body, manufacturerLotNumber: 'DUMMY SHARED LOT' }), 200);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.data, first.data);
    assert.equal(await ActivityLog.countDocuments({ module: 'Inventory', action: 'Receipt' }), 0);
    assert.equal(await InventoryOperation.countDocuments({ _id: first.data._id }), 1);
    assert.equal(await StockMovement.countDocuments({ operationId: first.data.operationNumber }), 1);
    expectStatus(await stock('receive', { ...body, quantity: 1 }), 409);
    expectStatus(await stock('receive', receipt(item, supplier)), 409);
    assert.equal(await lifecycleVersion(supplier), 3);
    const ledger = await inventoryLedger(item, { version: 2, operations: 2, movements: 2, physical: 5, usable: 5 });
    assert.deepEqual(ledger.batches.map((batch) => batch.manufacturerLotNumber), ['DUMMY SHARED LOT', 'DUMMY SHARED LOT']);
    assert.equal((await detail(item)).stock.valuation.physicalCostPaise, 850);
    assert.deepEqual(ledger.batches.map((batch) => batch.unitCostPaise).sort(), [125, 200]);
    for (const [Model, id, field, override] of [
      [InventoryBatch, batchFor(first.data), 'batchNumber', {}],
      [StockMovement, first.data.result.allocations[0].movement, 'movementNumber', { operationId: unique('op') }],
      [StockMovement, first.data.result.allocations[0].movement, 'operationId', { movementNumber: unique('movement') }],
      [InventoryOperation, first.data._id, 'operationNumber', { idempotencyKey: unique('key') }],
      [InventoryOperation, first.data._id, 'idempotencyKey', { operationNumber: unique('op') }],
    ]) {
      const collection = db.collection(Model.collection.name);
      const { _id, ...clone } = await collection.findOne({ _id: oid(id) });
      await assert.rejects(collection.insertOne({ ...clone, ...override }), duplicateKey(field));
    }
    const nontracked = await newItem({ tracksExpiry: false });
    expectStatus(await reactivate(path), 200);
    const withoutExpiry = batchFor(await receive(nontracked, supplier, { expiresOn: undefined }));
    const stored = await InventoryBatch.findById(withoutExpiry).lean();
    assert(stored.expiresOn == null);
    await inventoryLedger(nontracked, { version: 1, operations: 1, movements: 1, physical: 10, usable: 10 });
  });

  await t.test('FEFO, FIFO, expiry boundaries and deterministic allocation ties', async () => {
    const item = await newItem();
    const supplier = await newSupplier();
    const [department, inactive] = await Promise.all([
      Department.create({ name: 'Dummy issuing department' }),
      Department.create({ name: 'Dummy closed department', isActive: false }),
    ]);
    const later = batchFor(await receive(item, supplier, { quantity: 4, unitCostPaise: 250, expiresOn: utcDate(3) }));
    const tied = [];
    for (const cost of [100, 150]) tied.push(batchFor(await receive(item, supplier, { quantity: 2, unitCostPaise: cost, expiresOn: utcDate(0) })));
    for (const kind of ['expired', 'quarantined', 'missing', 'depleted', 'unavailable']) {
      const batch = batchFor(await receive(item, supplier, { quantity: 1, expiresOn: utcDate(0) }));
      if (kind === 'expired') await rawBatch.updateOne({ _id: oid(batch) }, { $set: { expiresOn: midnight(-1) } });
      if (kind === 'quarantined') expectStatus(await quarantine(batch), 200);
      if (kind === 'missing') await rawBatch.updateOne({ _id: oid(batch) }, { $unset: { expiresOn: 1 } });
      if (kind === 'unavailable') await rawBatch.updateOne({ _id: oid(batch) }, { $unset: { isQuarantined: 1 } });
      if (kind === 'depleted') expectStatus(await stock('dispose', physical(batch, 1)), 201);
    }
    expectStatus(await archive('/suppliers/' + supplier._id), 200);
    expectStatus(await stock('issue', issue(item, 1, { departmentId: oid().toString() })), 404);
    expectStatus(await stock('issue', issue(item, 1, { departmentId: inactive.id })), 409);
    assert.equal(expectStatus(await stock('issue', issue(item, 9)), 409).availableQuantity, 8);
    const body = issue(item, 5, { departmentId: department.id });
    const first = expectStatus(await stock('issue', body), 201).data;
    assert.deepEqual(first.result.allocations.map((allocation) => allocation.batch), [...tied.sort(), later]);
    assert.deepEqual(first.result.allocations.map((allocation) => allocation.quantity), [2, 2, 1]);
    assert.equal(first.result.totalCostPaise, 750);
    assert.deepEqual(expectStatus(await stock('issue', body), 200).data, first);
    expectStatus(await stock('issue', { ...body, departmentId: undefined }), 409);
    const ledger = await inventoryLedger(item, { version: 11, operations: 10, movements: 12, physical: 7, usable: 3 });
    assert(ledger.allMoves.filter((row) => row.type === 'Issue').every((row) => row.department.equals(department._id)));

    const fifo = await newItem({ tracksExpiry: false });
    const activeSupplier = await newSupplier();
    const newest = batchFor(await receive(fifo, activeSupplier, { quantity: 3, expiresOn: undefined, unitCostPaise: 50 }));
    const oldest = batchFor(await receive(fifo, activeSupplier, { quantity: 2, expiresOn: undefined, unitCostPaise: 70 }));
    await rawBatch.updateOne({ _id: oid(oldest) }, { $set: { receivedAt: midnight(-1) } });
    const allocated = expectStatus(await stock('issue', issue(fifo, 3)), 201).data.result;
    assert.deepEqual(allocated.allocations.map((row) => row.batch), [oldest, newest]);
    assert.equal(allocated.totalCostPaise, 190);
    await inventoryLedger(fifo, { version: 3, operations: 3, movements: 4, physical: 2, usable: 2 });
  });

  await t.test('allocation limits and safe-integer arithmetic leave no partial writes', async () => {
    const supplier = await newSupplier();
    const limited = await newItem();
    for (let index = 0; index < 26; index++) await receive(limited, supplier, { quantity: 1, unitCostPaise: 1 });
    const error = expectStatus(await stock('issue', issue(limited, 26)), 409);
    assert.equal(error.maxBatches, 25);
    assert.equal(error.availableWithinLimit, 25);
    await inventoryLedger(limited, { version: 26, operations: 26, movements: 26, physical: 26, usable: 26 });
    assert.equal(expectStatus(await stock('issue', issue(limited, 25)), 201).data.result.allocations.length, 25);
    await inventoryLedger(limited, { version: 27, operations: 27, movements: 51, physical: 1, usable: 1 });
    const money = await newItem();
    await receive(money, supplier, { quantity: 1, unitCostPaise: Number.MAX_SAFE_INTEGER });
    await receive(money, supplier, { quantity: 1, unitCostPaise: 1 });
    assert.match(expectStatus(await stock('issue', issue(money, 2)), 409).message, /safe integer/);
    await inventoryLedger(money, { version: 2, operations: 2, movements: 2, physical: 2, usable: 2 });
    const quantity = await newItem();
    const batch = batchFor(await receive(quantity, supplier, { quantity: Number.MAX_SAFE_INTEGER, unitCostPaise: 0 }));
    assert.match(expectStatus(await stock('adjust', physical(batch, 1, { direction: 'Increase' })), 409).message, /safe integer/);
    await inventoryLedger(quantity, { version: 1, operations: 1, movements: 1, physical: Number.MAX_SAFE_INTEGER, usable: Number.MAX_SAFE_INTEGER });
  });

  await t.test('physical corrections, quarantine audit, archival and read-only history', async () => {
    const item = await newItem({ name: 'Dummy history [archive]' });
    const supplier = await newSupplier();
    const department = await Department.create({ name: 'Dummy history department' });
    const itemPath = '/items/' + item._id;
    const supplierPath = '/suppliers/' + supplier._id;
    const initial = await receive(item, supplier, { quantity: 5, unitCostPaise: 80 });
    const batch = batchFor(initial);
    const second = batchFor(await receive(item, supplier, { quantity: 2, unitCostPaise: 50, expiresOn: utcDate(30) }));
    const issued = expectStatus(await stock('issue', issue(item, 1, { departmentId: department.id, referenceNumber: 'Dummy [tracking]' })), 201).data;
    expectStatus(await stock('adjust', physical(batch, 4, { direction: 'Decrease' })), 201);
    expectStatus(await stock('adjust', physical(batch, 3, { direction: 'Increase' })), 201);
    await rawBatch.updateMany({ _id: { $in: [oid(batch), oid(second)] } }, { $set: { expiresOn: midnight(-1) } });
    expectStatus(await quarantine(batch), 200);
    expectStatus(await quarantine(batch), 200);
    assert.equal((await detail(item)).stock.usableQuantity, 0);
    assert.equal(expectStatus(await archive(itemPath), 409).blockerCount, 2);
    expectStatus(await stock('adjust', physical(batch, 1, { direction: 'Increase' })), 201);
    expectStatus(await stock('adjust', physical(batch, 5, { direction: 'Decrease' })), 409);
    expectStatus(await stock('adjust', physical(second, 1, { direction: 'Decrease' })), 201);
    expectStatus(await archive(supplierPath), 200);
    expectStatus(await archive(supplierPath), 200);
    assert.equal(await lifecycleVersion(supplier), 3);
    expectStatus(await stock('receive', receipt(item, supplier)), 409);
    const disposal = physical(batch, 1);
    const disposed = expectStatus(await stock('dispose', disposal), 201).data;
    assert.deepEqual(expectStatus(await stock('dispose', disposal), 200).data, disposed);
    expectStatus(await quarantine(batch, 'release'), 200);
    expectStatus(await quarantine(batch, 'release'), 200);
    assert.equal((await detail(item)).stock.usableQuantity, 0);
    expectStatus(await stock('dispose', physical(batch, 3)), 201);
    expectStatus(await stock('dispose', physical(second, 1)), 201);
    const lifecycle = await InventoryBatchLifecycleEvent.find({ batch }).sort({ _id: 1 }).lean();
    assert.deepEqual(lifecycle.map((row) => row.action), ['Quarantine', 'Release']);
    assert(lifecycle.every((row) => row.actedBy.equals(admin._id) && row.reason === 'Dummy stock inspection'));
    expectStatus(await archive(itemPath), 200);
    expectStatus(await archive(itemPath), 200);
    const snapshot = async () => Promise.all([InventoryItem, Supplier, InventoryBatch, StockMovement,
      InventoryOperation, InventoryBatchLifecycleEvent].map((Model) => db.collection(Model.collection.name).find().sort({ _id: 1 }).toArray()));
    const before = await snapshot();
    const history = await inventoryLedger(item, { version: 13, operations: 10, movements: 10, physical: 0, usable: 0 });
    assert.equal(history.itemRecord.isArchived, true);
    assert.deepEqual(history.batches.map((row) => [row.receivedQuantity, row.unitCostPaise]), [[5, 80], [2, 50]]);
    const all = expectStatus(await api('/movements?itemId=' + item._id + '&limit=100'), 200).data;
    assert.equal(all.length, 10);
    assert.deepEqual(all.map((row) => row._id), all.map((row) => row._id).sort().reverse());
    for (const page of [1, 2, 3, 4]) {
      const reply = expectStatus(await api('/movements?itemId=' + item._id + '&limit=3&page=' + page), 200);
      assert.deepEqual(reply.data, all.slice((page - 1) * 3, page * 3));
    }
    const filtered = expectStatus(await api('/movements?type=Issue&search=%5Btracking%5D&departmentId=' + department.id +
      '&batchId=' + batch + '&operationId=' + issued.operationNumber + '&from=' + utcDate(0) + '&to=' + utcDate(0)), 200).data;
    assert.equal(filtered.length, 1);
    assert.deepEqual(expectStatus(await api('/movements/' + filtered[0]._id), 200).data, filtered[0]);
    assert.deepEqual(Object.keys(filtered[0].currentAdministrator).sort(), ['_id', 'name']);
    for (const id of [initial._id, initial.operationNumber.toLowerCase()]) {
      assert.deepEqual(expectStatus(await api('/operations/' + id), 200).data, initial);
    }
    assert.equal(expectStatus(await api('/items/' + item._id + '/batches'), 200).pagination.total, 2);
    const batchDetail = expectStatus(await api('/batches/' + batch), 200).data;
    assert.equal(batchDetail.onHandQuantity, 0);
    assert.equal(batchDetail.supplier.name, supplier.name);
    assert.deepEqual(await snapshot(), before);

    expectStatus(await reactivate(itemPath), 200);
    expectStatus(await reactivate(itemPath), 200);
    expectStatus(await reactivate(supplierPath), 200);
    expectStatus(await reactivate(supplierPath), 200);
    assert.equal(await lifecycleVersion(supplier), 4);
    assert.equal((await detail(item)).archivedAt, undefined);
    for (const values of [{ stockUnit: 'piece' }, { tracksExpiry: false }]) expectStatus(await put(itemPath, values), 409);
    await inventoryLedger(item, { version: 14, operations: 10, movements: 10, physical: 0, usable: 0 });
  });

  async function rejectWrites(Model, filter, action) {
    await db.command({ collMod: Model.collection.name, validator: { $nor: [filter] } });
    try {
      expectStatus(await action(), 500);
    } finally {
      await db.command({ collMod: Model.collection.name, validator: {} });
    }
  }

  await t.test('real MongoDB insert errors roll back stock writes and audit status', async () => {
    for (const Model of [InventoryBatch, StockMovement, InventoryOperation]) {
      const item = await newItem();
      const supplier = await newSupplier();
      const body = receipt(item, supplier);
      await rejectWrites(Model, { item: oid(item._id) }, () => stock('receive', body));
      assert.equal(await lifecycleVersion(supplier), 0);
      await inventoryLedger(item, { version: 0, operations: 0, movements: 0, physical: 0, usable: 0 });
      expectStatus(await stock('receive', body), 201);
      await inventoryLedger(item, { version: 1, operations: 1, movements: 1, physical: 10, usable: 10 });
    }
    const item = await newItem();
    const supplier = await newSupplier();
    const batch = batchFor(await receive(item, supplier));
    for (const [type, body] of [['issue', issue(item, 5)], ['dispose', physical(batch, 5)],
      ['adjust', physical(batch, 5, { direction: 'Increase' })]]) {
      for (const Model of [StockMovement, InventoryOperation]) {
        await rejectWrites(Model, { item: oid(item._id) }, () => stock(type, body));
        await inventoryLedger(item, { version: 1, operations: 1, movements: 1, physical: 10, usable: 10 });
      }
    }
    await rejectWrites(InventoryBatchLifecycleEvent, { item: oid(item._id) }, () => quarantine(batch));
    assert.equal((await InventoryBatch.findById(batch).lean()).isQuarantined, false);
    assert.equal(await InventoryBatchLifecycleEvent.countDocuments({ batch }), 0);
    await inventoryLedger(item, { version: 1, operations: 1, movements: 1, physical: 10, usable: 10 });
    expectStatus(await quarantine(batch), 200);
    const before = await InventoryBatch.findById(batch).lean();
    await rejectWrites(InventoryBatchLifecycleEvent, { item: oid(item._id) }, () => quarantine(batch, 'release'));
    assert.deepEqual(await InventoryBatch.findById(batch).lean(), before);
    assert.equal(await InventoryBatchLifecycleEvent.countDocuments({ batch }), 1);
    await inventoryLedger(item, { version: 2, operations: 1, movements: 1, physical: 10, usable: 0 });
  });

  const raceScenarios = [
    ...[true, false].map((limited) => ({
      name: limited ? 'issues over available stock' : 'issues within available stock',
      async execute(st, winner) {
        const item = await newItem();
        const supplier = await newSupplier();
        await receive(item, supplier);
        const quantities = limited ? [6, 7] : [3, 4];
        const actions = quantities.map((amount) => {
          const body = issue(item, amount);
          return () => stock('issue', body);
        });
        const responses = await raceAtItem(st, item, actions[1 - winner], actions[winner]);
        expectStatus(responses[0], 201);
        expectStatus(responses[1], limited ? 409 : 201);
        const remaining = 10 - (limited ? quantities[winner] : 7);
        const writes = limited ? 2 : 3;
        await inventoryLedger(item, { version: writes, operations: writes, movements: writes, physical: remaining, usable: remaining });
        assert.equal(await lifecycleVersion(supplier), 1);
      },
    })),
    ...['receive', 'issue'].map((type) => ({
      name: 'matching concurrent ' + type + ' retries',
      async execute(st) {
        const item = await newItem();
        const supplier = await newSupplier();
        if (type === 'issue') await receive(item, supplier);
        const body = type === 'receive' ? receipt(item, supplier) : issue(item, 6);
        const action = () => stock(type, body);
        const [first, second] = await raceAtItem(st, item, action, action);
        assert.deepEqual(expectStatus(second, 200).data, expectStatus(first, 201).data);
        assert.equal(second.body.replayed, true);
        const writes = type === 'issue' ? 2 : 1;
        const remaining = type === 'issue' ? 4 : 10;
        await inventoryLedger(item, { version: writes, operations: writes, movements: writes, physical: remaining, usable: remaining });
        assert.equal(await lifecycleVersion(supplier), 1);
      },
    })),
    ...[false, true].map((crossEndpoint) => ({
      name: crossEndpoint ? 'key conflict across stock endpoints' : 'key conflict across items',
      async execute(st, winner) {
        const items = await Promise.all([newItem(), newItem()]);
        const suppliers = await Promise.all([newSupplier(), newSupplier()]);
        if (crossEndpoint) await receive(items[1], suppliers[1]);
        const idempotencyKey = unique('shared');
        const actions = [
          () => stock('receive', receipt(items[0], suppliers[0], { idempotencyKey })),
          () => crossEndpoint ? stock('issue', issue(items[1], 7, { idempotencyKey }))
            : stock('receive', receipt(items[1], suppliers[1], { idempotencyKey })),
        ];
        const [first, second] = await orderedWrite(st, InventoryOperation, 'create',
          ([row]) => row.idempotencyKey === idempotencyKey, actions[1 - winner], actions[winner]);
        expectStatus(first, 201);
        assert.match(expectStatus(second, 409).message, /idempotency key/);
        assert.equal(await InventoryOperation.countDocuments({ recordedBy: admin._id, idempotencyKey }), 1);
        for (const index of [0, 1]) {
          const seeded = Number(crossEndpoint && index === 1);
          const won = Number(index === winner);
          const remaining = seeded ? 10 - won * 7 : won * 10;
          await inventoryLedger(items[index], { version: seeded + won, operations: seeded + won, movements: seeded + won,
            physical: remaining, usable: remaining });
          assert.equal(await lifecycleVersion(suppliers[index]), seeded || won);
        }
      },
    })),
    ...['item archival', 'supplier archival', 'configuration'].map((change) => ({
      name: 'receipt versus ' + change,
      async execute(st, winner) {
        const item = await newItem();
        const supplier = await newSupplier();
        const body = receipt(item, supplier);
        const itemPath = '/items/' + item._id;
        const supplierPath = '/suppliers/' + supplier._id;
        const actions = [() => stock('receive', body), () => change === 'item archival' ? archive(itemPath)
          : change === 'supplier archival' ? archive(supplierPath) : put(itemPath, { stockUnit: 'piece', tracksExpiry: false })];
        const [first, second] = change === 'supplier archival'
          ? await orderedWrite(st, Supplier, 'updateOne', (filter, update) =>
            String(filter._id) === supplier._id && update.$inc?.lifecycleVersion === 1, actions[1 - winner], actions[winner])
          : await raceAtItem(st, item, actions[1 - winner], actions[winner]);
        expectStatus(first, winner === 0 ? 201 : 200);
        const otherStatus = change === 'supplier archival' && winner === 0 ? 200
          : change === 'configuration' && winner === 1 ? 201 : 409;
        expectStatus(second, otherStatus);
        const receipts = Number(winner === 0 || otherStatus === 201);
        const itemChanges = Number(change !== 'supplier archival' && winner === 1);
        assert.equal(await lifecycleVersion(supplier), receipts + Number(change === 'supplier archival'));
        const ledger = await inventoryLedger(item, {
          version: receipts + itemChanges, operations: receipts, movements: receipts, physical: receipts * 10, usable: receipts * 10,
        });
        assert.equal(ledger.itemRecord.isArchived, change === 'item archival' && winner === 1);
        assert.equal(ledger.itemRecord.stockUnit, change === 'configuration' && winner === 1 ? 'piece' : 'box');
        assert.equal(ledger.itemRecord.tracksExpiry, !(change === 'configuration' && winner === 1));
        assert.equal((await Supplier.findById(supplier._id).lean()).isArchived, change === 'supplier archival');
      },
    })),
    ...['quarantine', 'disposal', 'adjustment decrease'].map((change) => ({
      name: 'issue versus ' + change,
      async execute(st, winner) {
        const item = await newItem();
        const supplier = await newSupplier();
        const batch = batchFor(await receive(item, supplier));
        const held = change === 'quarantine';
        const body = issue(item, held ? 10 : 6);
        const correction = physical(batch, 6, change === 'adjustment decrease' ? { direction: 'Decrease' } : {});
        const actions = [() => stock('issue', body), () => held ? quarantine(batch)
          : stock(change === 'disposal' ? 'dispose' : 'adjust', correction)];
        const [first, second] = await raceAtItem(st, item, actions[1 - winner], actions[winner]);
        expectStatus(first, held && winner === 1 ? 200 : 201);
        expectStatus(second, 409);
        const quarantined = held && winner === 1;
        const operations = quarantined ? 1 : 2;
        const remaining = held ? Number(quarantined) * 10 : 4;
        const ledger = await inventoryLedger(item, {
          version: 2, operations, movements: operations, physical: remaining, usable: held ? 0 : remaining,
        });
        assert.equal(ledger.batches[0].isQuarantined, quarantined);
        assert.equal(await lifecycleVersion(supplier), 1);
        assert.equal(await InventoryBatchLifecycleEvent.countDocuments({ batch }), Number(quarantined));
      },
    })),
  ];

  for (const scenario of raceScenarios) {
    for (const winner of scenario.name.startsWith('matching') ? [0] : [0, 1]) {
      await t.test(scenario.name + (scenario.name.startsWith('matching') ? '' : ' with request ' + (winner + 1) + ' winning'), async (race) => {
        for (let repeat = 0; repeat < 3; repeat++) {
          await race.test('independent fixture ' + (repeat + 1), (st) => scenario.execute(st, winner));
        }
      });
    }
  }

  await t.test('legacy invalid data and valuation overflow are explicitly flagged', async () => {
    const supplier = await newSupplier();
    const item = await newItem();
    const date = utcDate(0);
    const max = Number.MAX_SAFE_INTEGER;
    await receive(item, supplier, { quantity: max, unitCostPaise: 1 });
    await receive(item, supplier, { quantity: 1, unitCostPaise: 1 });
    const overflow = (await detail(item)).stock;
    assert.equal(overflow.physicalOnHandQuantity, null);
    assert.equal(overflow.usableQuantity, null);
    assert.deepEqual(overflow.overflowingQuantityFields, ['physicalQuantity', 'usableQuantity']);
    assert.equal(overflow.valuation.usableCostPaise, null);
    assert.deepEqual(overflow.valuation.overflowingFields, ['physicalCostPaise', 'usableCostPaise']);
    const history = expectStatus(await api('/analytics?from=' + date + '&to=' + date), 200).data;
    assert.equal(history.trends[0].byType.Receipt.acquisitionCostPaise, null);
    assert.equal(history.trends[0].byType.Receipt.valueOverflow, true);

    const legacy = await newItem();
    const legacyBatches = [];
    for (let index = 0; index < 3; index++) {
      legacyBatches.push(batchFor(await receive(legacy, supplier, { quantity: 2, unitCostPaise: 1 })));
    }
    const [badQuantity, badCost, oversized] = legacyBatches;
    await rawBatch.updateOne({ _id: oid(badQuantity) }, { $set: { onHandQuantity: -1 } });
    await rawBatch.updateOne({ _id: oid(badCost) }, { $unset: { unitCostPaise: 1 } });
    await rawBatch.updateOne({ _id: oid(oversized) }, { $set: { unitCostPaise: max } });
    const invalid = (await detail(legacy)).stock;
    assert.equal(invalid.physicalOnHandQuantity, null);
    assert.equal(invalid.invalidQuantityBatchCount, 1);
    assert.equal(invalid.unknownValueBatchCount, 2);
    assert.equal(invalid.overflowingValueBatchCount, 1);
    assert.equal(invalid.valuation.physicalCostPaise, null);
    assert(invalid.valuation.incompleteFields.includes('physicalCostPaise'));
    assert(invalid.valuation.overflowingFields.includes('physicalCostPaise'));
    const alerts = expectStatus(await api('/alerts?itemId=' + legacy._id + '&type=unavailable'), 200).data;
    assert(alerts.some((entry) => entry.batchId === badQuantity && entry.physicalQuantity === null));
  });
});
