import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inventoryRequest } from './inventoryApi.js';
import { emptyStockForm, prepareStock } from './inventoryStockForm.js';
import { executeStockOperation, loadStockRecovery, recoveryKey, stockAdminId } from './inventoryStockRecovery.js';

const admin = 'a'.repeat(24);
const otherAdmin = 'b'.repeat(24);
const item = { _id: '1'.repeat(24), isArchived: false, tracksExpiry: true, stock: { usableQuantity: 4 } };
const supplier = { _id: '2'.repeat(24), isArchived: false };
const form = { ...emptyStockForm, quantity: '2', reason: 'Dummy recovery example', cost: '0.29', expiresOn: '2031-01-01' };
const operation = {
  _id: '3'.repeat(24), operationNumber: 'OP-' + '1'.repeat(32), recordedBy: admin, type: 'Receipt',
  item: item._id, recordedAt: '2030-01-01T00:00:00Z', requestedQuantity: 2,
  result: { currency: 'INR', allocatedQuantity: 2, totalCostPaise: 58, allocations: [{
    batch: '4'.repeat(24), movementNumber: 'MOV-' + '1'.repeat(32), batchNumber: 'BAT-' + '1'.repeat(32),
    quantity: 2, quantityBefore: 0, quantityAfter: 2, unitCostPaise: 29, valuePaise: 58,
  }] },
};

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

function fixtures() {
  const storage = memoryStorage();
  const active = new Set();
  const locks = {
    async request(key, { ifAvailable }, callback) {
      assert.equal(ifAvailable, true);
      if (active.has(key)) return callback(null);
      active.add(key);
      try { return await callback({ name: key }); }
      finally { active.delete(key); }
    },
  };
  return {
    adminId: admin, type: 'Receipt', storage, locks, makeKey: () => '12345678-1234-1234-1234-123456789abc',
    body: prepareStock('Receipt', form, item, supplier, '2031-01-01').body,
  };
}

test('stock validation mirrors UTC date, numeric, and active-item rules', () => {
  const parse = (changes, target = item) => prepareStock('Receipt', { ...form, ...changes }, target, supplier, '2031-01-01');
  assert.equal(parse({}).body.unitCostPaise, 29);
  assert.equal(parse({ cost: '0.00' }).body.unitCostPaise, 0);
  assert.ok(parse({ cost: '0.001' }).errors.cost);
  assert.ok(parse({ cost: '90071992547409.91' }).errors.cost);
  for (const quantity of ['0', '-1', '1.5', '9007199254740992']) assert.ok(parse({ quantity }).errors.quantity);
  assert.ok(parse({ expiresOn: '' }).errors.expiresOn);
  assert.ok(parse({ expiresOn: '2030-12-31' }).errors.expiresOn);
  assert.ok(parse({ expiresOn: '2031-02-29' }).errors.expiresOn);
  assert.ok(parse({ manufacturedOn: '2031-01-02' }).errors.manufacturedOn);
  assert.deepEqual(parse({ expiresOn: '' }, { ...item, tracksExpiry: false }).errors, {});
  assert.ok(prepareStock('Issue', { ...form, quantity: '5' }, item).errors.quantity);
  assert.ok(prepareStock('Issue', form, { ...item, isArchived: true }).errors.item);
  assert.ok(prepareStock('Receipt', form, item, { ...supplier, isArchived: true }).errors.supplier);
});

test('recovery stores the exact request before sending and survives a lost response', async () => {
  const options = fixtures();
  let original;
  const pending = await executeStockOperation({ ...options, send: async (resource, payload) => {
    assert.equal(resource, 'receiveStock');
    original = payload;
    assert.equal(loadStockRecovery(admin, options.storage).pending.payload, payload);
    assert.deepEqual(Object.keys(loadStockRecovery(admin, options.storage).pending).sort(),
      ['adminId', 'payload', 'savedAt', 'state', 'type']);
    throw new TypeError('Dummy lost response');
  } });
  assert.equal(pending.state, 'pending');
  assert.equal(loadStockRecovery(otherAdmin, options.storage).pending, null);
  const retry = loadStockRecovery(admin, options.storage).pending;
  await assert.rejects(executeStockOperation({ ...options, adminId: otherAdmin, retry, send: assert.fail }), /changed/);
  await assert.rejects(executeStockOperation({ ...options, send: assert.fail }), /Verify the saved/);
  const replay = await executeStockOperation({ ...options, retry, send: async (resource, payload) => {
    assert.equal(resource, 'receiveStock');
    assert.equal(payload, original);
    return { data: operation, replayed: true };
  } });
  assert.equal(replay.state, 'confirmed');
  assert.equal(replay.cleared, true);
  assert.equal(loadStockRecovery(admin, options.storage).pending, null);
});

test('a disputed retry stays recoverable even after authentication or a definitive domain rejection', async () => {
  const options = fixtures();
  await executeStockOperation({ ...options, send: async () => { throw Error('Dummy interrupted response'); } });
  const retry = loadStockRecovery(admin, options.storage).pending;
  for (const error of [{ status: 401 }, { status: 409, stockRejected: true }]) {
    const result = await executeStockOperation({ ...options, retry, send: async () => { throw error; } });
    assert.equal(result.state, 'pending');
    assert.deepEqual(loadStockRecovery(admin, options.storage).pending, retry);
  }
});

test('storage, coordination, and administrator verification fail closed', async () => {
  const options = fixtures();
  await assert.rejects(executeStockOperation({ ...options, locks: null, send: assert.fail }), /Web Locks/);
  const failing = { ...options.storage, setItem() { throw Error('Dummy storage quota'); } };
  await assert.rejects(executeStockOperation({ ...options, storage: failing, send: assert.fail }), /No request was sent/);
  const corrupt = { ...options.storage, getItem: () => '{"payload":"invalid"}' };
  await assert.rejects(executeStockOperation({ ...options, storage: corrupt, send: assert.fail }), /No request was sent/);
  const token = 'dummy.' + btoa(JSON.stringify({ sub: admin })) + '.dummy';
  assert.equal(stockAdminId({ id: admin, role: 'admin' }, token), admin);
  assert.equal(stockAdminId({ id: otherAdmin, role: 'admin' }, token), null);
  assert.equal(stockAdminId({ id: admin, role: 'patient' }, token), null);
});

test('an in-progress submission holds the administrator lock through confirmation', async () => {
  const options = fixtures();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = executeStockOperation({ ...options, send: async () => {
    await gate;
    return { data: operation, replayed: false };
  } });
  try {
    await assert.rejects(executeStockOperation({ ...options, type: 'Issue', send: assert.fail }), /another tab/);
  } finally { release(); }
  assert.equal((await first).state, 'confirmed');
});

test('only proven initial rejections clear pending data and API success envelopes are validated', async (t) => {
  const options = fixtures();
  const shortfall = { success: false, message: 'There is not enough usable stock to fill the request.', requestedQuantity: 7, availableQuantity: 3 };
  let reply = new Response(JSON.stringify(shortfall), { status: 409 });
  t.mock.method(globalThis, 'fetch', async () => reply);
  const send = (resource, serializedBody) => inventoryRequest('dummy-token', resource, { serializedBody });
  const rejected = await executeStockOperation({ ...options, send });
  assert.equal(rejected.state, 'rejected');
  assert.deepEqual(rejected.error.stockDetails, { requestedQuantity: 7, availableQuantity: 3 });
  assert.equal(loadStockRecovery(admin, options.storage).pending, null);
  reply = new Response(JSON.stringify({ success: false, message: 'This idempotency key already belongs to a different stock request.' }), { status: 409 });
  assert.equal((await executeStockOperation({ ...options, send })).state, 'pending');
  const retry = loadStockRecovery(admin, options.storage).pending;
  reply = new Response(JSON.stringify({ success: true, replayed: true, data: { ...operation, result: {} } }), { status: 200 });
  assert.equal((await executeStockOperation({ ...options, retry, send })).state, 'pending');
  reply = new Response(JSON.stringify({ success: true, replayed: true, data: operation }), { status: 200 });
  assert.equal((await executeStockOperation({ ...options, retry, send })).state, 'confirmed');
  assert.equal(options.storage.getItem(recoveryKey(admin)), null);
});

test('physical stock rules allow depleted increases and archived disposal while bounding quantity and value', async () => {
  const { preparePhysicalStock } = await import('./inventoryStockForm.js');
  const batch = { _id: '4'.repeat(24), item, onHandQuantity: 5, unitCostPaise: 29, currency: 'INR' };
  const change = { ...form, direction: 'Decrease' };
  assert.equal(preparePhysicalStock('Adjustment', change, batch).after, 3);
  assert.equal(preparePhysicalStock('Disposal', change, batch).value, 58);
  for (const type of ['Adjustment', 'Disposal']) {
    assert.ok(preparePhysicalStock(type, { ...change, quantity: '6' }, batch).errors.quantity);
  }
  const archived = { ...batch, item: { ...item, isArchived: true } };
  assert.ok(preparePhysicalStock('Adjustment', change, archived).errors.batch);
  assert.deepEqual(preparePhysicalStock('Disposal', change, archived).errors, {});
  assert.deepEqual(preparePhysicalStock('Adjustment', { ...change, direction: 'Increase' },
    { ...batch, onHandQuantity: 0, availability: 'Depleted' }).errors, {});
  assert.ok(preparePhysicalStock('Adjustment', { ...change, direction: 'Increase' },
    { ...batch, onHandQuantity: Number.MAX_SAFE_INTEGER, unitCostPaise: 0 }).errors.quantity);
});

test('physical operations replay their exact payload after a lost response without live stock preconditions', async () => {
  for (const type of ['Adjustment', 'Disposal']) {
    const options = fixtures();
    const batchId = operation.result.allocations[0].batch;
    const body = { batchId, quantity: 2, reason: 'Dummy correction', ...(type === 'Adjustment' ? { direction: 'Decrease' } : {}) };
    let original;
    assert.equal((await executeStockOperation({ ...options, type, body, send: async (_, raw) => {
      original = raw;
      throw new TypeError('Dummy lost response');
    } })).state, 'pending');
    await assert.rejects(executeStockOperation({ ...options, send: assert.fail }), /Verify the saved/);
    const retry = loadStockRecovery(admin, options.storage).pending;
    const outcome = await executeStockOperation({ ...options, retry, prepare: assert.fail, send: async (resource, raw) => {
      assert.equal(resource, type === 'Adjustment' ? 'adjustStock' : 'disposeStock');
      assert.equal(raw, original);
      return { replayed: true, data: { ...operation, type, result: { ...operation.result, allocations: [
        { ...operation.result.allocations[0], quantityBefore: 2, quantityAfter: 0 },
      ] } } };
    } });
    assert.equal(outcome.state, 'confirmed');
  }
});
