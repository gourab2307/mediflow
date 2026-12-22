const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { loadApp } = require('./helpers/start-integration-app');
const { request, expect } = require('./helpers/inventory-http');
const { runAnalyticsPipeline } = require('./helpers/billing-analytics-aggregate');
const ActivityLog = require('../models/ActivityLog');

const id = () => new mongoose.Types.ObjectId().toString();

function testDatabase(t, { InventoryItem, Supplier, InventoryBatch }) {
  let committed = { items: [], suppliers: [], batches: [] };
  let retry;
  let failWrite = false;
  const events = [];
  const missingIndexes = new Set();

  function asLeanDocument(record) {
    if (!record) return record;
    const document = JSON.parse(JSON.stringify(record));
    for (const key of ['_id', 'createdBy', 'archivedBy']) {
      if (document[key]) document[key] = new mongoose.Types.ObjectId(document[key]);
    }
    for (const key of ['createdAt', 'updatedAt', 'archivedAt']) {
      if (document[key]) document[key] = new Date(document[key]);
    }
    return document;
  }

  function matches(record, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === '$or') return value.some((clause) => matches(record, clause));
      if (value instanceof RegExp) return value.test(record[key] ?? '');
      if (value && typeof value === 'object') {
        if (Object.hasOwn(value, '$ne')) return record[key] !== value.$ne;
        if (Object.hasOwn(value, '$gt')) return record[key] > value.$gt;
        if (Object.hasOwn(value, '$exists')) return Object.hasOwn(record, key) === value.$exists;
      }
      return String(record[key]) === String(value);
    });
  }

  function query(read) {
    let session;
    return {
      session(value) { session = value; return this; },
      async lean() { return read(session?.data ?? committed, session); },
    };
  }

  function apply(record, update) {
    if (update.$set) Object.assign(record, JSON.parse(JSON.stringify(update.$set)));
    for (const key of Object.keys(update.$unset ?? {})) delete record[key];
    return record;
  }

  for (const [Model, collection, identifier, counter] of [
    [InventoryItem, 'items', 'sku', 'stockVersion'], [Supplier, 'suppliers', 'code', 'lifecycleVersion'],
  ]) {
    t.mock.method(Model, 'createIndexes', async () => { events.push('indexes:' + collection); });
    t.mock.method(Model, 'listIndexes', async () => missingIndexes.has(collection) ? [] : [{ key: { [identifier]: 1 }, unique: true }]);
    t.mock.method(Model, 'create', async ([values], { session }) => {
      assert(session);
      const doc = new Model(values);
      await doc.validate();
      const record = JSON.parse(JSON.stringify(doc));
      const records = session.data[collection];
      if (records.some((current) => current[identifier] === record[identifier])) {
        throw Object.assign(new Error('Unique identifier conflict'), { code: 11000 });
      }
      records.push(record);
      return [doc];
    });
    t.mock.method(Model, 'aggregate', (pipeline) => ({
      readConcern(level) { assert.equal(level, 'snapshot'); return this; },
      option() { return this; },
      then(resolve, reject) {
        return Promise.resolve().then(() => runAnalyticsPipeline(committed[collection], pipeline, {
          [InventoryItem.collection.name]: committed.items,
          [Supplier.collection.name]: committed.suppliers,
          [InventoryBatch.collection.name]: committed.batches,
        })).then(resolve, reject);
      },
    }));
    t.mock.method(Model, 'findById', (key) =>
      query((database) => asLeanDocument(database[collection].find((record) => record._id === String(key)))));
    t.mock.method(Model, 'updateOne', async (filter, update, { session }) => {
      assert(session);
      events.push('lock:' + collection);
      assert.deepEqual(update.$inc, { [counter]: 1 });
      const record = session.data[collection].find((item) => matches(item, filter));
      if (!record) return { matchedCount: 0 };
      record[counter] = (record[counter] ?? 0) + 1;
      return { matchedCount: 1 };
    });
    t.mock.method(Model, 'findOneAndUpdate', (filter, changes, options) => ({
      async lean() {
        assert.equal(options.runValidators, true);
        assert.equal(options.returnDocument, 'after');
        if (failWrite) throw new Error('Simulated write failure');
        const records = (options.session?.data ?? committed)[collection];
        const record = records.find((candidate) => matches(candidate, filter));
        if (!record) return null;
        const updated = apply(record, changes);
        // Check the real model's document validators over the assembled record.
        await new Model(asLeanDocument(updated)).validate();
        events.push('write:' + collection);
        return asLeanDocument(updated);
      },
    }));
  }

  t.mock.method(InventoryBatch, 'exists', (filter) => ({
    async session(session) {
      assert(session);
      events.push('batch-history');
      return session.data.batches.some((batch) => matches(batch, filter));
    },
  }));
  t.mock.method(InventoryBatch, 'countDocuments', (filter) => ({
    async session(session) {
      assert(session);
      events.push('physical-stock');
      return session.data.batches.filter((batch) => matches(batch, filter)).length;
    },
  }));
  t.mock.method(mongoose.connection, 'transaction', async (run, options) => {
    assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    let session = { data: structuredClone(committed) };
    const result = await run(session);
    if (retry) {
      const competingWrite = retry;
      retry = null;
      competingWrite(committed);
      events.push('retry');
      session = { data: structuredClone(committed) };
      const retried = await run(session);
      committed = session.data;
      return retried;
    }
    committed = session.data;
    return result;
  });

  return {
    events,
    missingIndexes,
    read: () => committed,
    failWrite(value) { failWrite = value; },
    retryWith(competingWrite) { retry = competingWrite; },
  };
}

test('inventory APIs with isolated models and simulated transactions', async (t) => {
  t.mock.method(ActivityLog.prototype, 'save', async function (options) {
    assert(options?.session);
    return this;
  });
  const app = loadApp();
  const { User, InventoryItem, Supplier, InventoryBatch } = mongoose.models;
  const db = testDatabase(t, { InventoryItem, Supplier, InventoryBatch });
  const secret = randomBytes(32).toString('hex');
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
  const [admin, inactive, doctor] = [
    { role: 'admin', isActive: true }, { role: 'admin', isActive: false }, { role: 'doctor', isActive: true },
  ].map((user) => ({ ...user, _id: id() }));
  t.mock.method(User, 'findById', async (key) => {
    const user = [admin, inactive, doctor].find((candidate) => candidate._id === key);
    return user ? { ...user, _id: new mongoose.Types.ObjectId(user._id) } : null;
  });
  const token = (user) => jwt.sign({ sub: user._id }, secret);
  const api = (path, options) => request(app, path, { token: token(admin), ...options });
  const basicItem = { name: 'Dummy gloves', sku: ' glove-01 ', category: 'Consumable', stockUnit: 'box' };
  const basicSupplier = { name: 'Dummy supplies', code: ' src-01 ', email: ' CONTACT@example.test ' };
  const post = (path, body) => api(path, { method: 'POST', body });
  const put = (path, body) => api(path, { method: 'PUT', body });
  const archive = (path) => api(path, { method: 'DELETE' });
  const reactivate = (path) => api(path + '/reactivate', { method: 'PATCH' });
  let item;
  let supplier;

  await t.test('all inventory routes require an authenticated active administrator', async () => {
    for (const path of ['/items', '/suppliers']) {
      for (const [jwtValue, status] of [[undefined, 401], [token(inactive), 403], [token(doctor), 403]]) {
        for (const [method, url] of [
          ['GET', path], ['POST', path], ['GET', path + '/' + id()], ['PUT', path + '/' + id()],
          ['DELETE', path + '/' + id()], ['PATCH', path + '/' + id() + '/reactivate'],
        ]) expect(await api(url, { method, token: jwtValue }), status);
      }
    }
    assert.deepEqual(db.events, []);
  });

  await t.test('creates records, checks reported unique index definitions and handles duplicates', async () => {
    db.missingIndexes.add('items');
    expect(await post('/items', basicItem), 503);
    assert.equal(db.read().items.length, 0);
    db.missingIndexes.delete('items');
    item = expect(await post('/items', basicItem), 201).data;
    supplier = expect(await post('/suppliers', basicSupplier), 201).data;
    assert.equal(item.sku, 'GLOVE-01');
    assert.equal(item.createdBy, admin._id);
    assert.equal(item.stockVersion, undefined);
    assert.equal(item.onHandQuantity, undefined);
    assert.equal(db.read().batches.length, 0);
    assert.equal(supplier.code, 'SRC-01');
    assert.equal(supplier.email, 'contact@example.test');
    assert.equal(supplier.lifecycleVersion, undefined);
    assert.equal(db.read().suppliers.find((record) => record._id === supplier._id).lifecycleVersion, 0);
    await assert.rejects(new Supplier({ ...basicSupplier, createdBy: admin._id, lifecycleVersion: '1' }).validate(),
      (error) => Object.hasOwn(error.errors, 'lifecycleVersion'));
    expect(await post('/items', { ...basicItem, sku: 'GLOVE-01' }), 409);
    expect(await post('/suppliers', { ...basicSupplier, code: 'SRC-01' }), 409);
    expect(await post('/suppliers', { ...basicSupplier, code: 'src-02' }), 201);
    assert.equal(db.events.filter((event) => event === 'indexes:items').length, 2);
  });

  await t.test('validates types, identifiers, metadata and JSON limits', async () => {
    for (const patch of [
      { createdBy: id() }, { archivedBy: id() }, { isArchived: true }, { onHandQuantity: 5 }, { stockVersion: 4 },
      { tracksExpiry: 'false' }, { reorderLevel: '1' }, { reorderLevel: Number.MAX_SAFE_INTEGER + 1 },
      { sku: 7 }, { name: ['Invalid'] }, { category: 'Invalid' }, { stockUnit: ' ' },
    ]) expect(await post('/items', { ...basicItem, ...patch }), 400);
    for (const patch of [{ email: ['Invalid'] }, { email: 'invalid' }, { code: 'not spaced' }, { lifecycleVersion: 0 }, { createdAt: '2026-01-01' }]) {
      expect(await post('/suppliers', { ...basicSupplier, ...patch }), 400);
    }
    expect(await post('/items', '{'), 400);
    expect(await post('/items', { ...basicItem, description: 'a'.repeat(17 * 1024) }), 413);
    expect(await api('/items/invalid'), 400);
    expect(await api('/suppliers/' + id()), 404);
    expect(await api('/items/' + item._id, { method: 'DELETE', body: { archivedBy: id() } }), 400);
    expect(await api('/suppliers/' + supplier._id + '/reactivate', { method: 'PATCH', body: { archivedAt: 'unexpected' } }), 400);
  });

  await t.test('escapes search, filters records and returns bounded deterministic pages', async () => {
    expect(await post('/items', {
      name: 'Dummy masks', sku: 'mask-01', category: 'Consumable', stockUnit: 'box', manufacturer: 'Dummy Co. [1]',
    }), 201);
    const result = expect(await api('/items?category=Consumable&page=2&limit=1'), 200);
    assert.deepEqual(result.pagination, { page: 2, limit: 1, total: 2, totalPages: 2 });
    assert.equal(result.data[0].sku, 'MASK-01');
    const literal = expect(await api('/items?search=' + encodeURIComponent('[1]')), 200);
    assert.equal(literal.data[0].sku, 'MASK-01');
    assert.equal(expect(await api('/items?search=' + encodeURIComponent('.*')), 200).count, 0);
    assert.equal(expect(await api('/suppliers?search=contact'), 200).count, 2);
    assert.equal(expect(await api('/items?status=archived'), 200).count, 0);
    assert.equal(expect(await api('/items?status=all'), 200).count, 2);
    for (const query of ['limit=101', 'page=0', 'category=Invalid', 'status=wrong', 'unknown=1', 'search=a&search=b']) {
      expect(await api('/items?' + query), 400);
    }
    expect(await api('/suppliers?category=Other'), 400);
  });

  await t.test('updates suppliers and items, keeping identifiers and internal fields protected', async () => {
    const ip = '/items/' + item._id;
    const sp = '/suppliers/' + supplier._id;
    assert.equal(expect(await put(ip, { reorderLevel: 3, name: 'Dummy renamed gloves' }), 200).data.reorderLevel, 3);
    assert.equal(expect(await put(sp, { phone: '  9876543210  ' }), 200).data.phone, '9876543210');
    for (const invalid of [{ sku: 'NEW' }, { stockVersion: 1 }, { archivedAt: null }, { createdBy: admin._id }]) {
      expect(await put(ip, invalid), 400);
    }
    for (const invalid of [{ code: 'NEW' }, { isArchived: true }, { lifecycleVersion: 1 }]) {
      expect(await put(sp, invalid), 400);
    }
    assert.equal(expect(await api(ip), 200).data.sku, 'GLOVE-01');
    assert.equal(expect(await api(sp), 200).data.code, 'SRC-01');
  });

  await t.test('locks stock configuration and preserves it once any batch exists', async () => {
    const ip = '/items/' + item._id;
    db.events.length = 0;
    expect(await put(ip, { stockUnit: 'pack', tracksExpiry: true }), 200);
    assert.deepEqual(db.events, ['lock:items', 'batch-history', 'write:items']);
    db.read().batches.push({ item: item._id, supplier: supplier._id, onHandQuantity: 0 });
    const version = db.read().items.find((record) => record._id === item._id).stockVersion;
    expect(await put(ip, { stockUnit: 'piece' }), 409);
    expect(await put(ip, { tracksExpiry: false }), 409);
    expect(await put(ip, { stockUnit: 'pack', tracksExpiry: true, description: 'Updated details' }), 200);
    assert.equal(db.read().items.find((record) => record._id === item._id).stockVersion, version);
  });

  await t.test('archives and reactivates zero-stock items idempotently and reserves archived SKUs', async () => {
    const ip = '/items/' + item._id;
    db.events.length = 0;
    const first = expect(await archive(ip), 200).data;
    assert.equal(first.isArchived, true);
    assert.equal(first.archivedBy, admin._id);
    assert(first.archivedAt);
    assert.deepEqual(expect(await archive(ip), 200).data, first);
    assert.deepEqual(db.events, ['lock:items', 'physical-stock', 'write:items']);
    expect(await post('/items', basicItem), 409);
    expect(await put(ip, { name: 'Archived rename' }), 409);
    assert.equal(expect(await api('/items'), 200).count, 1);
    assert.equal(expect(await api('/items?status=archived'), 200).data[0]._id, item._id);
    assert.equal(expect(await api(ip), 200).data.isArchived, true);
    const active = expect(await reactivate(ip), 200).data;
    assert.equal(active.isArchived, false);
    assert.equal(active.archivedBy, undefined);
    assert.equal(active.archivedAt, undefined);
    assert.deepEqual(expect(await reactivate(ip), 200).data, active);
    assert.equal(db.events.filter((event) => event === 'lock:items').length, 2);
    assert.equal(db.read().batches[0].item, item._id);
  });

  await t.test('counts all physical stock and keeps supplier history available', async () => {
    const ip = '/items/' + item._id;
    const sp = '/suppliers/' + supplier._id;
    db.read().batches.push(
      { item: item._id, supplier: supplier._id, expiresOn: '2020-01-01', onHandQuantity: 1 },
      { item: item._id, supplier: supplier._id, isQuarantined: true, onHandQuantity: 2 },
      { item: item._id, supplier: supplier._id, onHandQuantity: 1 },
    );
    const before = structuredClone(db.read());
    const blocked = expect(await archive(ip), 409);
    assert.equal(blocked.blockerCount, 3);
    assert.deepEqual(db.read(), before);
    db.events.length = 0;
    const archived = expect(await archive(sp), 200).data;
    assert.equal(archived.isArchived, true);
    assert.deepEqual(expect(await archive(sp), 200).data, archived);
    assert.deepEqual(db.events, ['lock:suppliers', 'write:suppliers']);
    expect(await post('/suppliers', basicSupplier), 409);
    assert.deepEqual(db.read().batches, before.batches);
    assert.equal(expect(await api('/suppliers?status=archived'), 200).count, 1);
    const active = expect(await reactivate(sp), 200).data;
    assert.equal(active.archivedAt, undefined);
    assert.equal(active.isArchived, false);
    expect(await reactivate(sp), 200);
    assert.equal(db.events.filter((event) => event === 'lock:suppliers').length, 2);
  });

  await t.test('rolls back failed writes and rechecks a simulated concurrent receipt on retry', async () => {
    const sp = '/suppliers/' + supplier._id;
    const before = structuredClone(db.read());
    db.failWrite(true);
    try {
      expect(await archive(sp), 500);
    } finally {
      db.failWrite(false);
    }
    assert.deepEqual(db.read(), before);

    const fresh = expect(await post('/items', { ...basicItem, sku: 'RACE-01' }), 201).data;
    db.retryWith((committed) => {
      committed.items.find((record) => record._id === fresh._id).stockVersion++;
      committed.batches.push({ item: fresh._id, supplier: supplier._id, onHandQuantity: 1 });
    });
    const blocked = expect(await archive('/items/' + fresh._id), 409);
    assert.equal(blocked.blockerCount, 1);
    const current = db.read().items.find((record) => record._id === fresh._id);
    assert.equal(current.isArchived, false);
    assert.equal(current.stockVersion, 1);
    current.stockVersion = Number.MAX_SAFE_INTEGER;
    assert.match(expect(await archive('/items/' + fresh._id), 409).message, /version/);
  });

  await t.test('keeps the winning supplier archive metadata after a simulated concurrent archive', async () => {
    const sp = '/suppliers/' + supplier._id;
    const initial = db.read().suppliers.find((record) => record._id === supplier._id).lifecycleVersion;
    const winnerTime = new Date('2026-12-01T10:00:00Z');
    db.retryWith((committed) => {
      const record = committed.suppliers.find((candidate) => candidate._id === supplier._id);
      Object.assign(record, { isArchived: true, archivedAt: winnerTime, archivedBy: admin._id, lifecycleVersion: initial + 1 });
    });
    const archived = expect(await archive(sp), 200).data;
    assert.equal(archived.archivedAt, winnerTime.toISOString());
    assert.equal(db.read().suppliers.find((record) => record._id === supplier._id).lifecycleVersion, initial + 1);
  });
});

test('inventory batch APIs classify and audit stock with isolated database fixtures', async (t) => {
  const app = loadApp();
  const { InventoryBatch, InventoryItem, Supplier, InventoryBatchLifecycleEvent, User } = mongoose.models;
  const date = (value) => new Date(value + 'T00:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T23:59:59Z') });

  const dummyAdmin = new mongoose.Types.ObjectId();
  const inactiveAdmin = new mongoose.Types.ObjectId();
  const dummyDoctor = new mongoose.Types.ObjectId();
  const secret = randomBytes(32).toString('hex');
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
  t.mock.method(User, 'findById', async (key) => [
    { _id: dummyAdmin, role: 'admin', isActive: true }, { _id: inactiveAdmin, role: 'admin', isActive: false },
    { _id: dummyDoctor, role: 'doctor', isActive: true },
  ].find((user) => user._id.equals(key)));
  const token = (user) => jwt.sign({ sub: String(user) }, secret);
  const api = (path, options) => request(app, path, { token: token(dummyAdmin), ...options });
  const patch = (batch, action, body = { reason: '  Dummy quality inspection  ' }) =>
    api('/batches/' + batch._id + '/' + action, { method: 'PATCH', body });
  const person = { _id: new mongoose.Types.ObjectId(), name: 'Dummy vendor', code: 'SRC-01', isArchived: true, email: 'dummy@example.test' };
  const item = (sku, fields) => ({
    _id: new mongoose.Types.ObjectId(), name: 'Dummy ' + sku, sku, category: 'Consumable',
    stockUnit: 'pack', isArchived: false, tracksExpiry: true, stockVersion: 0, ...fields,
  });
  const tracked = item('TRACKED');
  const untracked = item('UNTRACKED', { tracksExpiry: false });
  const archived = item('ARCHIVED', { isArchived: true });
  const batch = (key, fields) => ({
    _id: new mongoose.Types.ObjectId(), batchNumber: 'B-' + key, item: tracked._id, supplier: person._id,
    receivedAt: date('2026-12-01'), manufacturedOn: date('2026-11-01'), receivedQuantity: 9, onHandQuantity: 5,
    unitCostPaise: 12345, currency: 'INR', isQuarantined: false, ...fields,
  });
  const today = batch('TODAY', { expiresOn: date('2026-12-08'), manufacturerLotNumber: '[safe].+' });
  const yesterday = batch('PAST', { expiresOn: date('2026-12-07') });
  const tomorrow = batch('TOMORROW', { expiresOn: date('2026-12-09') });
  const in30 = batch('30', { expiresOn: date('2027-01-07') });
  const in31 = batch('31', { expiresOn: date('2027-01-08') });
  const undated = batch('UNDATED', {});
  const invalidExpiry = batch('INVALID-DATE', { expiresOn: '2026-12-08' });
  const noExpiry = batch('NO-EXPIRY', { item: untracked._id });
  const old = batch('ARCHIVED', { item: archived._id, expiresOn: in31.expiresOn });
  const depleted = batch('DEPLETED', { onHandQuantity: 0, expiresOn: yesterday.expiresOn });
  const invalidQuantity = batch('INVALID-QUANTITY', { onHandQuantity: '5', expiresOn: today.expiresOn });
  const exact = batch('EXACT', { onHandQuantity: 1, unitCostPaise: Number.MAX_SAFE_INTEGER, expiresOn: today.expiresOn });
  const overflow = batch('OVERFLOW', { onHandQuantity: 2, unitCostPaise: Number.MAX_SAFE_INTEGER, expiresOn: today.expiresOn });
  const orphan = batch('ORPHAN', { supplier: new mongoose.Types.ObjectId(), expiresOn: today.expiresOn });
  const events = [];
  let auditFailure = false;
  let competingWrite;
  let committed = {
    items: [tracked, untracked, archived].map((record) => ({ ...record })),
    batches: [today, yesterday, tomorrow, in30, in31, undated, invalidExpiry, noExpiry, old, depleted,
      invalidQuantity, exact, overflow, orphan].map((record) => ({ ...record })),
    audit: [],
  };
  const find = (rows, key) => rows.find((row) => row._id.equals(key));
  function query(read) {
    let session;
    return {
      session(value) { session = value; return this; },
      async lean() { return read(session?.data ?? committed, session); },
      then(resolve, reject) { return Promise.resolve().then(() => this.lean()).then(resolve, reject); },
    };
  }
  t.mock.method(InventoryItem, 'exists', async ({ _id }) => Boolean(find(committed.items, _id)));
  t.mock.method(InventoryItem, 'findById', (key) => query((db, session) => {
    assert(session);
    return find(db.items, key);
  }));
  t.mock.method(InventoryBatch, 'findById', (key) => query((db, session) => {
    assert(session);
    return find(db.batches, key);
  }));
  t.mock.method(InventoryBatch, 'aggregate', (pipeline) => query((db) => runAnalyticsPipeline(db.batches, pipeline, {
    [InventoryItem.collection.name]: db.items, [Supplier.collection.name]: [person],
  })));
  t.mock.method(InventoryItem, 'updateOne', async ({ _id, stockVersion }, update, { session }) => {
    const record = find(session.data.items, _id);
    assert.equal(stockVersion, record.stockVersion);
    assert.deepEqual(update, { $inc: { stockVersion: 1 } });
    record.stockVersion++;
    events.push('item-lock');
    return { matchedCount: 1 };
  });
  t.mock.method(InventoryBatch, 'updateOne', async ({ _id }, update, { runValidators, session }) => {
    assert.equal(runValidators, true);
    assert(!Object.hasOwn(update.$set, 'onHandQuantity'));
    const record = find(session.data.batches, _id);
    Object.assign(record, update.$set);
    for (const key of Object.keys(update.$unset ?? {})) delete record[key];
    await new InventoryBatch({ ...record, createdBy: dummyAdmin }).validate();
    events.push('batch-update');
    return { matchedCount: 1 };
  });
  t.mock.method(InventoryBatchLifecycleEvent, 'create', async ([fields], { session }) => {
    if (auditFailure) throw new Error('Simulated audit failure');
    const event = new InventoryBatchLifecycleEvent(fields);
    await event.validate();
    session.data.audit.push(event.toObject());
    events.push('audit');
  });
  t.mock.method(mongoose.connection, 'transaction', async (run) => {
    const snapshot = () => ({ data: {
      items: committed.items.map((record) => ({ ...record })),
      batches: committed.batches.map((record) => ({ ...record })),
      audit: committed.audit.slice(),
    } });
    let session = snapshot();
    let result = await run(session);
    if (competingWrite) {
      const compete = competingWrite;
      competingWrite = null;
      compete();
      session = snapshot();
      result = await run(session);
    }
    committed = session.data;
    return result;
  });

  await t.test('requires an active administrator for all five batch routes', async () => {
    for (const [tokenValue, code] of [[undefined, 401], [token(inactiveAdmin), 403], [token(dummyDoctor), 403]]) {
      for (const [method, url] of [
        ['GET', '/batches'], ['GET', '/batches/' + today._id], ['GET', '/items/' + tracked._id + '/batches'],
        ['PATCH', '/batches/' + today._id + '/quarantine'], ['PATCH', '/batches/' + today._id + '/release'],
      ]) expect(await api(url, { method, token: tokenValue }), code);
    }
  });

  await t.test('classifies UTC boundaries and treats incomplete or malformed records conservatively', async () => {
    const result = expect(await api('/batches'), 200);
    assert.equal(result.expiringSoonDays, 30);
    assert.equal(result.asOf, '2026-12-08T23:59:59.000Z');
    const rows = new Map(result.data.map((entry) => [entry.batchNumber, entry]));
    for (const [record, expiryStatus, availability, usableQuantity] of [
      [today, 'Expiring Soon', 'Available', 5], [yesterday, 'Expired', 'Expired', 0],
      [tomorrow, 'Expiring Soon', 'Available', 5], [in30, 'Expiring Soon', 'Available', 5],
      [in31, 'Valid', 'Available', 5], [undated, 'Missing Required Expiry', 'Unavailable', 0],
      [invalidExpiry, 'Missing Required Expiry', 'Unavailable', 0], [noExpiry, 'Not Tracked', 'Available', 5],
      [old, 'Valid', 'Unavailable', 0], [depleted, 'Expired', 'Depleted', 0],
      [invalidQuantity, 'Expiring Soon', 'Unavailable', 0], [orphan, 'Expiring Soon', 'Unavailable', 0],
    ]) {
      const row = rows.get(record.batchNumber);
      assert.deepEqual([row.expiryStatus, row.availability, row.usableQuantity], [expiryStatus, availability, usableQuantity], record.batchNumber);
    }
    const current = rows.get(today.batchNumber);
    assert.equal(current.supplier.isArchived, true);
    assert.equal(current.supplier.email, undefined);
    assert.equal(current.item.stockVersion, undefined);
    assert.equal(current.item.stockUnit, 'pack');
    assert.equal(current.onHandQuantity, 5);
    assert.equal(current.receivedQuantity, 9);
    assert.equal(current.remainingCostPaise, 61725);
    assert.equal(rows.get(exact.batchNumber).remainingCostPaise, Number.MAX_SAFE_INTEGER);
    assert.equal(rows.get(overflow.batchNumber).remainingCostPaise, null);
    assert.equal(rows.get(overflow.batchNumber).availability, 'Unavailable');
    assert.equal(rows.get(invalidQuantity.batchNumber).onHandQuantity, null);
    const zeroDays = expect(await api('/batches/' + tomorrow._id + '?expiringSoonDays=0'), 200);
    assert.equal(zeroDays.data.expiryStatus, 'Valid');
    t.mock.timers.tick(1000);
    assert.equal(expect(await api('/batches/' + today._id), 200).data.expiryStatus, 'Expired');
    t.mock.timers.setTime(new Date('2026-12-08T23:59:59Z').getTime());
  });

  await t.test('joins historical batches and filters before sorting, paging and counting', async () => {
    const matching = expect(await api('/batches?supplierId=' + person._id + '&itemId=' + tracked._id +
      '&availability=Available&expiryStatus=Expiring+Soon&quarantined=false&page=2&limit=1'), 200);
    assert.deepEqual(matching.pagination, { total: 4, totalPages: 4, page: 2, limit: 1 });
    assert.equal(matching.data[0].batchNumber, in30.batchNumber);
    assert.equal(expect(await api('/batches?search=TRACKED&itemId=' + tracked._id), 200).pagination.total, 12);
    assert.equal(expect(await api('/batches?search=' + encodeURIComponent('[safe].+')), 200).data[0]._id, String(today._id));
    assert.equal(expect(await api('/batches?search=' + encodeURIComponent('.*')), 200).count, 0);
    assert.equal(expect(await api('/items/' + archived._id + '/batches'), 200).data[0].batchNumber, old.batchNumber);
    expect(await api('/items/' + id() + '/batches'), 404);
    expect(await api('/batches/' + id()), 404);
  });

  await t.test('quarantines and releases atomically, preserving expired stock and audit history', async () => {
    const result = expect(await patch(yesterday, 'quarantine'), 200).data;
    assert.equal(result.expiryStatus, 'Expired');
    assert.equal(result.availability, 'Quarantined');
    assert.equal(result.usableQuantity, 0);
    assert.equal(result.onHandQuantity, 5);
    assert.equal(result.quarantinedBy, String(dummyAdmin));
    assert.equal(result.quarantineReason, 'Dummy quality inspection');
    assert.deepEqual(events, ['item-lock', 'batch-update', 'audit']);
    expect(await patch(yesterday, 'quarantine'), 200);
    assert.equal(committed.audit.length, 1);
    const released = expect(await patch(yesterday, 'release'), 200).data;
    assert.equal(released.availability, 'Expired');
    assert.equal(released.usableQuantity, 0);
    assert.equal(released.onHandQuantity, 5);
    assert.equal(released.quarantinedAt, undefined);
    expect(await patch(yesterday, 'release'), 200);
    assert.deepEqual(committed.audit.map(({ action }) => action), ['Quarantine', 'Release']);
    for (const event of committed.audit) {
      assert.equal(String(event.batch), String(yesterday._id));
      assert.equal(String(event.item), String(tracked._id));
      assert.equal(String(event.actedBy), String(dummyAdmin));
      assert.equal(event.recordedAt.toISOString(), '2026-12-08T23:59:59.000Z');
      assert.equal(event.reason, 'Dummy quality inspection');
    }
    assert.equal(expect(await patch(today, 'quarantine'), 200).data.usableQuantity, 0);
    assert.equal(expect(await patch(today, 'release'), 200).data.usableQuantity, 5);
  });

  await t.test('rejects unauthorized fields, invalid options, archived and depleted transitions', async () => {
    for (const query of ['itemId=no', 'supplierId=no', 'quarantined=yes', 'availability=wrong', 'expiryStatus=wrong',
      'search=a&search=b', 'search=' + 'a'.repeat(101), 'expiringSoonDays=-1', 'expiringSoonDays=366',
      'expiringSoonDays=2.5', 'limit=101', 'unknown=1']) expect(await api('/batches?' + query), 400);
    expect(await api('/batches/invalid'), 400);
    expect(await patch({ _id: id() }, 'quarantine'), 404);
    for (const body of [{}, { reason: '   ' }, { reason: 5 }, { reason: 'x'.repeat(501) },
      { reason: 'Dummy', onHandQuantity: 4 }, { reason: 'Dummy', expiresOn: '2026-12-09' },
      { reason: 'Dummy', quarantinedBy: id() }]) expect(await patch(today, 'quarantine', body), 400);
    expect(await patch(depleted, 'quarantine'), 409);
    expect(await patch(old, 'quarantine'), 409);
  });

  await t.test('rolls back the item and batch on audit failure and rechecks stock on simulated retry', async () => {
    const version = find(committed.items, tracked._id).stockVersion;
    const audits = committed.audit.length;
    auditFailure = true;
    try { expect(await patch(today, 'quarantine'), 500); } finally { auditFailure = false; }
    assert.equal(find(committed.items, tracked._id).stockVersion, version);
    assert.equal(find(committed.batches, today._id).isQuarantined, false);
    assert.equal(committed.audit.length, audits);

    competingWrite = () => {
      find(committed.items, tracked._id).stockVersion++;
      find(committed.batches, today._id).onHandQuantity = 0;
    };
    expect(await patch(today, 'quarantine'), 409);
    assert.equal(find(committed.items, tracked._id).stockVersion, version + 1);
    assert.equal(find(committed.batches, today._id).isQuarantined, false);
    assert.equal(find(committed.batches, today._id).onHandQuantity, 0);
    assert.equal(committed.audit.length, audits);
  });
});
