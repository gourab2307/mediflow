const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { loadApp } = require('./helpers/start-integration-app');
const { request, expect } = require('./helpers/inventory-http');
const { runAnalyticsPipeline } = require('./helpers/billing-analytics-aggregate');

const objectId = () => new mongoose.Types.ObjectId();
const utc = (day, month = '12') => new Date('2026-' + month + '-' + day + 'T00:00:00Z');

function fakeDatabase(t, models) {
  const { InventoryItem, Supplier, InventoryBatch, InventoryOperation, StockMovement, Department, User } = models;
  let data = {};
  let revision = 0;
  let beforeCommit;
  let rejectCommit = false;
  let failInsert;
  const events = [];
  const bson = mongoose.mongo.BSON;
  const copy = (value) => bson.deserialize(bson.serialize(value));
  const same = (left, right) => left?._bsontype === 'ObjectId' ? left.equals(right) : left === right;
  const matches = (row, filter) => Object.entries(filter).every(([key, value]) => same(row[key], value));

  for (const Model of [InventoryItem, Supplier, InventoryBatch, InventoryOperation, StockMovement, Department, User]) {
    const collection = Model.collection.name;
    data[collection] = [];
    function query(read) {
      let session;
      return {
        session(value) { session = value; return this; },
        select() { return this; },
        option() { return this; },
        readConcern() { return this; },
        maxTimeMS() { return this; },
        async lean() { return read((session?.data ?? data)[collection], session); },
        then(resolve, reject) { return Promise.resolve().then(() => this.lean()).then(resolve, reject); },
      };
    }
    t.mock.method(Model, 'findById', (key) => query((rows) => rows.find((row) => same(row._id, key))));
    t.mock.method(Model, 'findOne', (filter) => query((rows) => rows.find((row) => matches(row, filter))));
    t.mock.method(Model, 'aggregate', (pipeline) => query((rows, session) => {
      if (Model === InventoryBatch) {
        assert(session);
        events.push('allocate');
      }
      return runAnalyticsPipeline(rows, pipeline, session?.data ?? data);
    }));
    t.mock.method(Model, 'createIndexes', async () => {});
    t.mock.method(Model, 'listIndexes', async () => Model.schema.indexes().map(([key, options]) => ({ key, ...options })));
    t.mock.method(Model, 'updateOne', async (filter, update, { session }) => {
      assert(session);
      const row = session.data[collection].find((record) => matches(record, filter));
      if (!row) return { matchedCount: 0 };
      Object.assign(row, update.$set);
      for (const [key, change] of Object.entries(update.$inc ?? {})) row[key] = (row[key] ?? 0) + change;
      if (Model === InventoryItem) events.push('item-lock');
      if (Model === Supplier) events.push('supplier-lock');
      return { matchedCount: 1 };
    });
    t.mock.method(Model, 'create', async (values, { session }) => {
      assert(session);
      if (failInsert?.Model === Model) {
        const failure = failInsert.error;
        failInsert = null;
        throw failure;
      }
      const rows = session.data[collection];
      const docs = [];
      for (const fields of values) {
        const doc = new Model(fields);
        await doc.validate();
        const plain = doc.toObject();
        for (const [index, options] of Model.schema.indexes()) {
          if (options.unique && rows.some((existing) => matches(existing,
            Object.fromEntries(Object.keys(index).map((key) => [key, plain[key]]))))) {
            throw Object.assign(new Error('Simulated duplicate key'), { code: 11000, keyPattern: index });
          }
        }
        rows.push(plain);
        docs.push(doc);
      }
      return docs;
    });
  }

  t.mock.method(mongoose.connection, 'transaction', async (run, options) => {
    assert.equal(options.readConcern.level, 'snapshot');
    assert.equal(options.writeConcern.w, 'majority');
    for (let attempt = 0; attempt < 8; attempt++) {
      const start = revision;
      const session = { data: copy(data) };
      const result = await run(session);
      if (beforeCommit) {
        const compete = beforeCommit;
        beforeCommit = null;
        await compete();
        revision++;
      }
      if (revision !== start) continue;
      data = session.data;
      revision++;
      if (rejectCommit) {
        rejectCommit = false;
        const error = new Error('Simulated commit result loss');
        error.hasErrorLabel = (label) => label === 'UnknownTransactionCommitResult';
        throw error;
      }
      return result;
    }
    throw new Error('Test transaction retry limit exceeded');
  });

  return {
    events,
    rows: (Model) => data[Model.collection.name],
    insert(Model, ...rows) { data[Model.collection.name].push(...rows); },
    compete(callback) { beforeCommit = callback; },
    rejectNextCommit() { rejectCommit = true; },
    failNextInsert(Model, error) { failInsert = { Model, error }; },
  };
}

test('inventory stock API and simulated transactions', async (t) => {
  const app = loadApp();
  const models = mongoose.models;
  const { InventoryItem, Supplier, InventoryBatch, InventoryOperation, StockMovement, Department, User } = models;
  const db = fakeDatabase(t, models);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T12:00:00Z') });
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const [admin, other, inactive, doctor] = [
    { role: 'admin', isActive: true }, { role: 'admin', isActive: true },
    { role: 'admin', isActive: false }, { role: 'doctor', isActive: true },
  ].map((account) => ({ ...account, _id: objectId(), name: 'Dummy account', password: 'dummy fixture only' }));
  db.insert(User, admin, other, inactive, doctor);
  const token = (actor) => jwt.sign({ sub: String(actor._id) }, secret);
  const api = (path, options) => request(app, path, { token: token(admin), ...options });
  const post = (path, body, options) => api('/stock/' + path, { method: 'POST', body, ...options });

  const item = (sku, fields) => {
    const record = { _id: objectId(), name: 'Dummy ' + sku, sku, isArchived: false, tracksExpiry: true, stockVersion: 0, ...fields };
    db.insert(InventoryItem, record);
    return record._id;
  };
  const supplier = (isArchived = false) => {
    const record = { _id: objectId(), name: 'Dummy supplier', isArchived, lifecycleVersion: 0 };
    db.insert(Supplier, record);
    return record._id;
  };
  const batch = (itemId, source, label, fields = {}) => {
    const record = {
      _id: objectId(), item: itemId, supplier: source, batchNumber: label, expiresOn: utc('20'), receivedAt: utc('01'),
      receivedQuantity: 5, onHandQuantity: 5, unitCostPaise: 1001, currency: 'INR', isQuarantined: false, ...fields,
    };
    db.insert(InventoryBatch, record);
    return record._id;
  };
  const find = (Model, id) => db.rows(Model).find((record) => record._id.equals(id));
  const receive = (itemId, supplierId, idempotencyKey, fields = {}) => ({
    itemId, supplierId, idempotencyKey, quantity: 3, unitCostPaise: 1001,
    reason: 'Dummy supply receipt', expiresOn: '2026-12-08', ...fields,
  });
  const issue = (itemId, idempotencyKey, quantity, fields = {}) => ({
    itemId, idempotencyKey, quantity, reason: 'Dummy supplies issue', ...fields,
  });
  const physical = (batchId, idempotencyKey, quantity, fields = {}) => ({
    batchId, idempotencyKey, quantity, reason: 'Dummy inventory reconciliation', ...fields,
  });

  await t.test('authorizes every write and history route', async () => {
    for (const [bearer, code] of [[undefined, 401], [token(inactive), 403], [token(doctor), 403]]) {
      for (const path of ['receive', 'issue', 'adjust', 'dispose']) expect(await post(path, {}, { token: bearer }), code);
      for (const path of ['/movements', '/movements/' + objectId(), '/operations/' + objectId()]) {
        expect(await api(path, { token: bearer }), code);
      }
    }
  });

  await t.test('validates receipts, dates, raw integers and archived parties', async () => {
    const stock = item('RECEIPT');
    const source = supplier();
    const values = receive(stock, source, 'validation');
    for (const fields of [{ expiresOn: null }, { expiresOn: '2026-12-07' }, { expiresOn: '2026-02-30' },
      { manufacturedOn: '2026-12-09' }, { manufacturedOn: '2026-12-08', expiresOn: '2026-12-07' },
      { quantity: '3' }, { quantity: 1.2 }, { quantity: Number.MAX_SAFE_INTEGER + 1 },
      { unitCostPaise: -1 }, { unitCostPaise: '55' }, { supplierId: 'bad' }, { receivedAt: 'client timestamp' },
      { reason: ' ' }, { idempotencyKey: '' }]) expect(await post('receive', { ...values, ...fields }), 400);
    expect(await post('receive', { ...values, quantity: 2, unitCostPaise: Number.MAX_SAFE_INTEGER }), 409);
    expect(await post('receive', { ...values, itemId: item('OLD', { isArchived: true }) }), 409);
    expect(await post('receive', { ...values, supplierId: supplier(true) }), 409);
    assert.equal(find(InventoryItem, stock).stockVersion, 0);
    assert.equal(find(Supplier, source).lifecycleVersion, 0);
  });

  await t.test('creates one atomic receipt and replays normalized input before checking archived state', async () => {
    const stock = item('LOT');
    const source = supplier();
    const values = receive(stock, source, 'receive-1', { manufacturerLotNumber: '  Lot A   ', manufacturedOn: '2026-12-01' });
    db.events.length = 0;
    const first = expect(await post('receive', values), 201);
    assert.deepEqual(db.events, ['item-lock', 'supplier-lock']);
    assert.equal(first.data.result.totalCostPaise, 3003);
    const allocation = first.data.result.allocations[0];
    assert.equal(find(InventoryBatch, allocation.batch).receivedQuantity, 3);
    assert.equal(find(InventoryBatch, allocation.batch).onHandQuantity, 3);
    assert.equal(find(StockMovement, allocation.movement).quantityBefore, 0);
    assert.equal(find(StockMovement, allocation.movement).type, 'Receipt');
    assert.equal(first.data.requestFingerprint, undefined);
    assert.equal(first.data.idempotencyKey, undefined);
    const shared = expect(await post('receive', { ...values, idempotencyKey: 'another-lot', unitCostPaise: 2002 }), 201);
    assert.notEqual(shared.data.result.allocations[0].batch, allocation.batch);
    const differentAdmin = expect(await post('receive', values, { token: token(other) }), 201);
    assert.notEqual(differentAdmin.data._id, first.data._id);

    find(InventoryItem, stock).isArchived = true;
    find(Supplier, source).isArchived = true;
    const again = expect(await post('receive', { ...values, itemId: String(stock).toUpperCase(),
      manufacturerLotNumber: 'Lot A', referenceNumber: '  ' }), 200);
    assert.deepEqual(again.data, first.data);
    assert.equal(again.replayed, true);
    assert.equal(expect(await post('receive', { ...values, quantity: 4 }), 409).message.includes('idempotency'), true);
    expect(await post('issue', issue(stock, values.idempotencyKey, 3)), 409);
  });

  let historyOperation;
  await t.test('uses FEFO across batches, excluding held, expired, missing-expiry and depleted stock', async () => {
    const stock = item('FEFO');
    const source = supplier(true);
    const dept = { _id: objectId(), name: 'Dummy department', isActive: true };
    db.insert(Department, dept);
    const last = batch(stock, source, 'LAST', { expiresOn: utc('24'), onHandQuantity: 2, unitCostPaise: 203 });
    const first = batch(stock, source, 'FIRST', { expiresOn: utc('09'), receivedAt: utc('05'), onHandQuantity: 2, unitCostPaise: 101 });
    batch(stock, source, 'EXPIRED', { expiresOn: utc('07') });
    batch(stock, source, 'HOLD', { expiresOn: utc('08'), isQuarantined: true });
    batch(stock, source, 'EMPTY', { expiresOn: utc('08'), onHandQuantity: 0 });
    batch(stock, source, 'MISSING', { expiresOn: null });
    const values = issue(stock, 'issue-fefo', 3, { departmentId: dept._id, referenceNumber: 'REF-TRACK' });
    db.events.length = 0;
    historyOperation = expect(await post('issue', values), 201).data;
    assert.deepEqual(db.events, ['item-lock', 'allocate']);
    assert.deepEqual(historyOperation.result.allocations.map(({ batch, quantity }) => [batch, quantity]), [[String(first), 2], [String(last), 1]]);
    assert.equal(historyOperation.result.allocatedQuantity, 3);
    assert.equal(historyOperation.result.totalCostPaise, 405);
    assert.deepEqual(expect(await post('issue', values), 200).data, historyOperation);
    assert.equal(find(InventoryBatch, first).onHandQuantity, 0);
    const insufficient = expect(await post('issue', { ...values, idempotencyKey: 'too-many', quantity: 2 }), 409);
    assert.equal(insufficient.availableQuantity, 1);
    assert.equal(find(InventoryBatch, last).onHandQuantity, 1);
    expect(await post('issue', { ...values, idempotencyKey: 'missing-dept', departmentId: objectId() }), 404);
    find(Department, dept._id).isActive = false;
    expect(await post('issue', { ...values, idempotencyKey: 'inactive-dept' }), 409);
  });

  await t.test('uses FIFO for untracked stock and rejects an operation that exceeds the batch cap', async () => {
    const stock = item('FIFO', { tracksExpiry: false });
    const source = supplier();
    const older = batch(stock, source, 'OLDER', { expiresOn: null, receivedAt: utc('01'), onHandQuantity: 1 });
    const newer = batch(stock, source, 'NEWER', { expiresOn: utc('09'), receivedAt: utc('02'), onHandQuantity: 1 });
    assert.equal(expect(await post('issue', issue(stock, 'fifo', 1)), 201).data.result.allocations[0].batch, String(older));
    assert.equal(find(InventoryBatch, newer).onHandQuantity, 1);
    expect(await post('receive', receive(stock, source, 'no-expiry-required', { expiresOn: null })), 201);

    const split = item('LIMIT');
    for (let index = 0; index < InventoryOperation.MAX_ALLOCATIONS + 1; index++) {
      batch(split, source, 'SPLIT-' + index, { onHandQuantity: 1 });
    }
    const failure = expect(await post('issue', issue(split, 'too-many-batches', InventoryOperation.MAX_ALLOCATIONS + 1)), 409);
    assert.equal(failure.maxBatches, InventoryOperation.MAX_ALLOCATIONS);
    assert.equal(failure.availableWithinLimit, InventoryOperation.MAX_ALLOCATIONS);
    assert.equal(find(InventoryItem, split).stockVersion, 0);
  });

  await t.test('reconciles and disposes of physical stock without changing quarantine, expiry or original receipt', async () => {
    const stock = item('MANAGE');
    const source = supplier();
    const held = batch(stock, source, 'HELD-EXPIRED', { expiresOn: utc('07'), isQuarantined: true, onHandQuantity: 0 });
    const increased = expect(await post('adjust', physical(held, 'increase', 5, { direction: 'Increase' })), 201).data;
    assert.equal(increased.result.allocations[0].quantityBefore, 0);
    assert.equal(increased.result.allocations[0].quantityAfter, 5);
    expect(await post('adjust', physical(held, 'decrease', 2, { direction: 'Decrease' })), 201);
    expect(await post('issue', issue(stock, 'still-unusable', 1)), 409);
    expect(await post('adjust', physical(held, 'negative', 4, { direction: 'Decrease' })), 409);
    expect(await post('adjust', physical(held, 'forbidden-edit', 1, { direction: 'Increase', unitCostPaise: 5 })), 400);
    const removal = physical(held, 'dispose', 3);
    const disposal = expect(await post('dispose', removal), 201).data;
    assert.deepEqual(expect(await post('dispose', removal), 200).data, disposal);
    const record = find(InventoryBatch, held);
    assert.equal(record.onHandQuantity, 0);
    assert.equal(record.isQuarantined, true);
    assert.equal(record.unitCostPaise, 1001);
    assert.equal(record.receivedQuantity, 5);
    assert.equal(record.expiresOn.toISOString(), utc('07').toISOString());
    assert.equal(find(StockMovement, disposal.result.allocations[0].movement).type, 'Disposal');
    expect(await post('dispose', physical(held, 'negative-disposal', 1)), 409);
    const archivedItem = item('OLD-DISPOSE', { isArchived: true });
    const historical = batch(archivedItem, source, 'OLD-STOCK');
    expect(await post('adjust', physical(historical, 'old-adjust', 1, { direction: 'Increase' })), 409);
    expect(await post('dispose', physical(historical, 'old-dispose', 1)), 201);
  });

  await t.test('protects quantity and combined acquisition value, and rolls back late failures', async () => {
    const stock = item('OVERFLOW');
    const source = supplier();
    const full = batch(stock, source, 'FULL', { onHandQuantity: Number.MAX_SAFE_INTEGER, unitCostPaise: 0 });
    expect(await post('adjust', physical(full, 'increment-overflow', 1, { direction: 'Increase' })), 409);
    const expensive = item('EXPENSIVE');
    const first = batch(expensive, source, 'COST-A', { onHandQuantity: 1, unitCostPaise: Number.MAX_SAFE_INTEGER });
    batch(expensive, source, 'COST-B', { onHandQuantity: 1, unitCostPaise: 1 });
    expect(await post('issue', issue(expensive, 'combined-overflow', 2)), 409);
    assert.equal(find(InventoryBatch, first).onHandQuantity, 1);
    assert.equal(find(InventoryItem, expensive).stockVersion, 0);

    const before = [db.rows(InventoryBatch).length, db.rows(StockMovement).length, db.rows(InventoryOperation).length];
    for (const Model of [StockMovement, InventoryOperation]) {
      db.failNextInsert(Model, new Error('Simulated late failure'));
      expect(await post('receive', receive(stock, source, 'fail-late')), 500);
      assert.deepEqual([db.rows(InventoryBatch).length, db.rows(StockMovement).length, db.rows(InventoryOperation).length], before);
      assert.equal(find(InventoryItem, stock).stockVersion, 0);
    }
  });

  await t.test('retries duplicate operation numbers and resolves uncertain commit using the original result', async () => {
    const stock = item('UNCERTAIN');
    const source = supplier();
    const values = receive(stock, source, 'uncertain-commit');
    db.failNextInsert(InventoryOperation, Object.assign(new Error('Simulated identifier collision'), {
      code: 11000, keyPattern: { operationNumber: 1 },
    }));
    db.rejectNextCommit();
    const confirmation = expect(await post('receive', values), 200);
    assert.equal(confirmation.replayed, true);
    assert.deepEqual(expect(await post('receive', values), 200).data, confirmation.data);
    assert.equal(find(InventoryItem, stock).stockVersion, 1);
    assert.equal(db.rows(StockMovement).filter((row) => row.item.equals(stock)).length, 1);
  });

  await t.test('simulates concurrent issues and rechecks lifecycle or quarantine changes after a conflict', async () => {
    const stock = item('RACE');
    const source = supplier();
    const inventory = batch(stock, source, 'RACE-BATCH');
    const attempts = await Promise.all([
      post('issue', issue(stock, 'first-issue', 4)), post('issue', issue(stock, 'second-issue', 4)),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(find(InventoryBatch, inventory).onHandQuantity, 1);

    for (const [Model, key, counter] of [[InventoryItem, item('ITEM-RACE'), 'stockVersion'], [Supplier, supplier(), 'lifecycleVersion']]) {
      const targetItem = Model === InventoryItem ? key : item('SUPPLIER-RACE');
      const targetSupplier = Model === Supplier ? key : supplier();
      db.compete(() => {
        const winner = find(Model, key);
        winner.isArchived = true;
        winner[counter]++;
      });
      expect(await post('receive', receive(targetItem, targetSupplier, 'archive-race-' + Model.modelName)), 409);
      assert.equal(db.rows(InventoryBatch).filter((row) => row.item.equals(targetItem)).length, 0);
    }

    const quarantineItem = item('QUARANTINE-RACE');
    const pending = batch(quarantineItem, source, 'QUARANTINE-RACE');
    db.compete(() => {
      find(InventoryItem, quarantineItem).stockVersion++;
      find(InventoryBatch, pending).isQuarantined = true;
    });
    expect(await post('issue', issue(quarantineItem, 'held-on-retry', 1)), 409);
    assert.equal(find(InventoryBatch, pending).onHandQuantity, 5);
  });

  await t.test('lists filtered movement history and retrieves operations without exposing idempotency data', async () => {
    const { data, pagination } = expect(await api('/movements?operationId=' + historyOperation.operationNumber +
      '&type=Issue&from=2026-12-08&to=2026-12-08&search=REF-TRACK&limit=1&page=2'), 200);
    assert.deepEqual(pagination, { page: 2, limit: 1, total: 2, totalPages: 2 });
    assert.equal(data[0].currentItem.sku, 'FEFO');
    assert.equal(data[0].currentDepartment.name, 'Dummy department');
    assert.equal(data[0].currentAdministrator.password, undefined);
    const details = expect(await api('/movements/' + data[0]._id), 200).data;
    assert.equal(details.batchId, data[0].batchId);
    assert.deepEqual(expect(await api('/operations/' + historyOperation.operationNumber), 200).data, historyOperation);
    assert.deepEqual(expect(await api('/operations/' + historyOperation._id), 200).data, historyOperation);
    expect(await api('/movements?from=2026-02-30'), 400);
    expect(await api('/movements?from=2026-12-08&to=2026-12-07'), 400);
    expect(await api('/movements?operationId=invalid'), 400);
    expect(await api('/movements/' + objectId()), 404);
    expect(await api('/operations/' + objectId()), 404);
  });
});
