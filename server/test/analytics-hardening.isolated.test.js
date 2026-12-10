const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const router = require('../routes/analytics');
const User = require('../models/User');
const Patient = require('../models/Patient');
const { currentInventory, currentInventorySnapshot } = require('../inventory/stockSnapshot');
const { withReadBudget, readOptions } = require('../reporting/readBudget');
const { id, referenceTime, inventoryFixture } = require('./helpers/reporting-fixtures');
const { overviewFixture } = require('./helpers/overview-fixture');
const { mockAggregations, request } = require('./helpers/analytics-fixtures');
const { generateScenario, scenarios } = require('./helpers/analytics-performance-fixture');

function privateKeys(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => [
    ...(['patientName', 'phone', 'email', 'password', 'consultationNotes', 'reason', 'remarks', 'token', 'patientId'].includes(key) ? [key] : []),
    ...privateKeys(child),
  ]);
}
for (const domain of ['patients', 'appointments', 'clinical-activity', 'financial', 'inventory', 'overview']) {
  test(domain + ' security: authorization, strict query boundaries, private data and safe failure', async (t) => {
    process.env.JWT_SECRET = randomBytes(32).toString('hex'); t.after(() => { delete process.env.JWT_SECRET; });
    const accounts = ['admin', 'doctor', 'patient', 'admin'].map((role, n) => ({ _id: id(90000 + n), role, isActive: n !== 3 }));
    const token = (account) => jwt.sign({ sub: account._id.toString(), role: 'admin' }, process.env.JWT_SECRET);
    t.mock.method(User, 'findById', async (key) => accounts.find((account) => account._id.equals(key)));
    mockAggregations(t, overviewFixture());
    t.mock.method(mongoose.connection, 'transaction', async (fn) => fn({}));
    const url = '/' + domain;
    for (const auth of [undefined, 'invalid', token({ _id: id(99999) })]) {
      const response = await request(router, url, auth); assert.equal(response.status, 401); assert.equal(response.cache, 'private, no-store');
    }
    for (const account of accounts.slice(1)) assert.equal((await request(router, url, token(account))).status, 403);
    const invalidQueries = ['unknown=1', 'limit=9007199254740992', 'from=2026-1-01&to=2026-01-02', 'from=2026-02-29&to=2026-03-01',
      'from=2026-04-31&to=2026-05-01', 'from=2026-02-02&to=2026-01-01', 'from=2026-01-01', 'interval=yearly',
      'interval=', 'interval=daily&interval=monthly', 'from=2026-01-01&from=2026-01-02&to=2026-01-03',
      'from=2026-01-01&to=2026-01-02&to=2026-01-03', 'from[$gte]=2026-01-01&to=2026-01-02',
      '__proto__[polluted]=yes', 'from=2026-01-01&to=2026-04-04', 'from=2024-01-01&to=2026-01-01&interval=monthly'];
    if (['financial', 'inventory', 'overview'].includes(domain)) invalidQueries.push('interval=weekly');
    for (const query of invalidQueries) {
      const response = await request(router, url + '?' + query, token(accounts[0]));
      assert.equal(response.status, 400, query); assert.equal(response.cache, 'private, no-store'); assert.equal(response.body.stack, undefined);
    }
    assert.equal({}.polluted, undefined);
    const response = await request(router, url + '?from=2026-01-01&to=2026-01-02', token(accounts[0]));
    assert.equal(response.status, 200); assert.deepEqual(privateKeys(response.body), []); assert.ok(!JSON.stringify(response.body).includes('PRIVATE'));
    t.mock.method(Patient, 'aggregate', () => { throw new Error('PRIVATE internal connection detail'); });
    // All domains share the same handler. Inject a transaction failure for domains that do not read Patient.
    t.mock.method(mongoose.connection, 'transaction', async () => { throw new Error('PRIVATE internal connection detail'); });
    const failure = await request(router, url, token(accounts[0]));
    assert.equal(failure.status, 500); assert.deepEqual(failure.body, { success: false, message: 'Unable to retrieve analytics.' });
    t.mock.method(mongoose.connection, 'transaction', async () => { throw Object.assign(new Error('PRIVATE timeout detail'), { code: 50 }); });
    const timedOut = await request(router, url, token(accounts[0]));
    assert.equal(timedOut.status, 503); assert.match(timedOut.body.message, /execution limit/); assert.ok(!JSON.stringify(timedOut.body).includes('PRIVATE'));
  });
}

test('combined Inventory snapshot exactly preserves existing rollups and diagnostics', async (t) => {
  const data = inventoryFixture(); mockAggregations(t, data);
  for (const mode of ['valid', 'unknown', 'overflow', 'legacy']) {
    if (mode === 'unknown') data.batches[0].unitCostPaise = null;
    if (mode === 'overflow') data.batches[0].unitCostPaise = Number.MAX_SAFE_INTEGER;
    if (mode === 'legacy') { delete data.items[0].isArchived; data.batches[0].unitCostPaise = 100; }
    const combined = await currentInventorySnapshot(referenceTime, 30, {});
    assert.deepEqual(combined.snapshot, await currentInventory(referenceTime, 30, {}));
    assert.deepEqual(combined.categories, await currentInventory(referenceTime, 30, {}, true));
  }
});

test('request cancellation aborts the shared read signal and prevents subsequent reads', async () => {
  const client = new AbortController(); let signal, progressed = false;
  await assert.rejects(withReadBudget(async () => {
    signal = readOptions({ maxTimeMS: 5000 }).signal;
    client.abort();
    readOptions({ maxTimeMS: 5000 }); progressed = true;
  }, { signal: client.signal }), { status: 503 });
  assert.equal(signal.aborted, true); assert.equal(progressed, false);
  const alreadyGone = new AbortController(); alreadyGone.abort();
  await assert.rejects(withReadBudget(async () => { progressed = true; }, { signal: alreadyGone.signal }), { status: 503 });
  assert.equal(progressed, false);
});

test('deterministic performance fixtures preserve relations, financial balances and stock ledgers', () => {
  const { data } = generateScenario(scenarios[0]);
  const paid = new Map();
  for (const payment of data.Payment) paid.set(String(payment.invoice), (paid.get(String(payment.invoice)) ?? 0) + payment.amountPaise);
  for (const invoice of data.Invoice) {
    assert.ok((paid.get(String(invoice._id)) ?? 0) <= invoice.totalAmountPaise);
    assert.equal(invoice.lineItems.reduce((sum, item) => sum + item.amountPaise, 0), invoice.totalAmountPaise);
  }
  const patientDates = new Map(data.Patient.map((row) => [String(row._id), row.createdAt]));
  for (const appointment of data.Appointment) assert.ok(patientDates.get(String(appointment.patient)) <= appointment.createdAt);
  const ledger = new Map();
  for (const movement of data.StockMovement) {
    const increase = ['Receipt', 'Adjustment Increase'].includes(movement.type);
    assert.equal(movement.quantityAfter - movement.quantityBefore, (increase ? 1 : -1) * movement.quantity);
    assert.equal(ledger.get(String(movement.batch)) ?? 0, movement.quantityBefore);
    ledger.set(String(movement.batch), movement.quantityAfter);
  }
  for (const batch of data.InventoryBatch) assert.equal(ledger.get(String(batch._id)), batch.onHandQuantity);
  for (const operation of data.InventoryOperation) assert.equal(operation.result.totalCostPaise, operation.result.allocations.reduce((sum, row) => sum + row.valuePaise, 0));
});
