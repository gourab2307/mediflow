const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const InventoryItem = require('../models/InventoryItem');
const Supplier = require('../models/Supplier');
const InventoryBatch = require('../models/InventoryBatch');
const StockMovement = require('../models/StockMovement');

const admin = new Types.ObjectId();
const itemId = new Types.ObjectId();
const supplierId = new Types.ObjectId();
const batchId = new Types.ObjectId();
const departmentId = new Types.ObjectId();

const item = {
  name: 'Dummy testing supplies', sku: ' cs-001 ', category: 'Consumable', stockUnit: 'pack', createdBy: admin,
};
const supplier = {
  name: 'Dummy supplier', code: ' sup-001 ', email: ' CONTACT@example.test ', phone: ' +91 555-0100 ', createdBy: admin,
};
const batch = {
  item: itemId, supplier: supplierId, batchNumber: ' batch-001 ', manufacturerLotNumber: 'Lot-a',
  receivedAt: new Date('2026-12-02T10:30:00Z'), receivedQuantity: 8, onHandQuantity: 6, unitCostPaise: 1001,
  createdBy: admin,
};
const issue = {
  movementNumber: ' move-001 ', item: itemId, batch: batchId, type: 'Issue',
  quantity: 2, quantityBefore: 8, quantityAfter: 6, unitCostPaise: 1001, department: departmentId,
  reason: 'Dummy issue of supplies', recordedBy: admin, operationId: 'request-001',
};

async function invalid(Model, values, path) {
  await assert.rejects(new Model(values).validate(),
    (error) => error.name === 'ValidationError' && Object.hasOwn(error.errors, path),
    Model.modelName + '.' + path + ' should reject the supplied value.');
}

function hasIndex(Model, expected, unique = false) {
  assert(Model.schema.indexes().some(([keys, options]) =>
    JSON.stringify(keys) === JSON.stringify(expected) && Boolean(options.unique) === unique
  ), Model.modelName + ' should declare index ' + JSON.stringify(expected));
}

test('normalizes SKU, supplier code, email and internal identifiers', async () => {
  const documents = [new InventoryItem(item), new Supplier(supplier), new InventoryBatch(batch), new StockMovement(issue)];
  await Promise.all(documents.map((doc) => doc.validate()));
  const [inventory, vendor, receipt, movement] = documents;
  assert.equal(inventory.sku, 'CS-001');
  assert.equal(inventory.reorderLevel, 0);
  assert.equal(inventory.stockVersion, 0);
  assert.equal(inventory.tracksExpiry, false);
  assert.equal(InventoryItem.schema.path('onHandQuantity'), undefined);
  assert.equal(vendor.code, 'SUP-001');
  assert.equal(vendor.email, 'contact@example.test');
  assert.equal(vendor.phone, '+91 555-0100');
  assert.equal(receipt.batchNumber, 'BATCH-001');
  assert.equal(receipt.manufacturerLotNumber, 'Lot-a');
  assert.equal(receipt.currency, 'INR');
  assert.equal(movement.movementNumber, 'MOVE-001');
  assert(movement.recordedAt instanceof Date);
  for (const doc of documents) assert.equal(doc.schema.options.timestamps, true);
});

test('requires references and validates categories, identifiers and bounded text', async () => {
  await invalid(InventoryItem, { ...item, category: 'Invalid' }, 'category');
  await invalid(InventoryItem, { ...item, sku: 'not a sku' }, 'sku');
  await invalid(InventoryItem, { ...item, sku: 123 }, 'sku');
  await invalid(InventoryItem, { ...item, tracksExpiry: 'false' }, 'tracksExpiry');
  await invalid(InventoryItem, { ...item, name: 'x'.repeat(161) }, 'name');
  await invalid(Supplier, { ...supplier, email: 'invalid' }, 'email');
  await invalid(Supplier, { ...supplier, notes: 'x'.repeat(1001) }, 'notes');
  await invalid(StockMovement, { ...issue, operationId: 'x'.repeat(129) }, 'operationId');
  await invalid(StockMovement, { ...issue, reason: ' ' }, 'reason');

  for (const [Model, values, paths] of [
    [InventoryItem, item, ['createdBy']],
    [Supplier, supplier, ['createdBy']],
    [InventoryBatch, batch, ['item', 'supplier', 'createdBy']],
    [StockMovement, issue, ['item', 'batch', 'recordedBy', 'operationId']],
  ]) {
    for (const path of paths) await invalid(Model, { ...values, [path]: undefined }, path);
  }

  assert.equal(InventoryBatch.schema.path('item').options.ref, 'InventoryItem');
  assert.equal(InventoryBatch.schema.path('supplier').options.ref, 'Supplier');
  assert.equal(StockMovement.schema.path('batch').options.ref, 'InventoryBatch');
  assert.equal(StockMovement.schema.path('department').options.ref, 'Department');
});

test('rejects negative, fractional, unsafe and coerced inventory quantities', async () => {
  for (const [Model, values, paths] of [
    [InventoryItem, item, ['reorderLevel', 'stockVersion']],
    [InventoryBatch, batch, ['receivedQuantity', 'onHandQuantity']],
    [StockMovement, issue, ['quantity', 'quantityBefore', 'quantityAfter']],
  ]) {
    for (const path of paths) {
      for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '4', true, NaN, Infinity]) {
        await invalid(Model, { ...values, [path]: value }, path);
      }
    }
  }
  await invalid(StockMovement, { ...issue, quantity: 0 }, 'quantity');
  await invalid(InventoryBatch, { ...batch, receivedQuantity: 0 }, 'receivedQuantity');
  await new InventoryBatch({ ...batch, onHandQuantity: 0 }).validate();
  // A correction can increase physical stock beyond the original receipt.
  await new InventoryBatch({ ...batch, onHandQuantity: 9 }).validate();
});

test('validates costs and computes valuation bounds without rounding', async () => {
  for (const cost of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '5', true, NaN, Infinity]) {
    await invalid(InventoryBatch, { ...batch, unitCostPaise: cost }, 'unitCostPaise');
    await invalid(StockMovement, { ...issue, unitCostPaise: cost }, 'unitCostPaise');
  }
  const max = Number.MAX_SAFE_INTEGER;
  await new InventoryBatch({ ...batch, receivedQuantity: max, onHandQuantity: max, unitCostPaise: 1 }).validate();
  await new InventoryBatch({ ...batch, unitCostPaise: 0 }).validate();
  await invalid(InventoryBatch, { ...batch, receivedQuantity: max, unitCostPaise: 2 }, 'unitCostPaise');
  await invalid(InventoryBatch, { ...batch, onHandQuantity: max, unitCostPaise: 2 }, 'onHandQuantity');
  await invalid(InventoryBatch, { ...batch, currency: 'USD' }, 'currency');
  await invalid(StockMovement, { ...issue, unitCostPaise: max }, 'unitCostPaise');
});

test('accepts optional expiry and requires valid UTC dates and ordering when supplied', async () => {
  const undated = new InventoryBatch(batch);
  await undated.validate();
  assert.equal(undated.expiresOn, undefined);
  const dated = {
    ...batch, manufacturedOn: new Date('2026-12-01T00:00:00Z'), expiresOn: new Date('2026-12-02T00:00:00Z'),
  };
  await new InventoryBatch(dated).validate();
  // Even expired stock can exist physically. An issue service must exclude it.
  await new InventoryBatch({ ...dated, receivedAt: new Date('2026-12-05T00:00:00Z') }).validate();
  await invalid(InventoryBatch, { ...dated, manufacturedOn: new Date('2026-12-03T00:00:00Z') }, 'manufacturedOn');
  await invalid(InventoryBatch, { ...dated, expiresOn: new Date('2026-11-30T00:00:00Z') }, 'expiresOn');
  await invalid(InventoryBatch, { ...dated, expiresOn: new Date('2026-12-02T06:00:00Z') }, 'expiresOn');
  await invalid(InventoryBatch, { ...dated, manufacturedOn: '2026-12-01' }, 'manufacturedOn');
  await invalid(InventoryBatch, { ...dated, receivedAt: new Date(NaN) }, 'receivedAt');
  await invalid(StockMovement, { ...issue, recordedAt: new Date(NaN) }, 'recordedAt');
});

test('requires consistent archive and quarantine metadata', async () => {
  const now = new Date();
  for (const [Model, values] of [[InventoryItem, item], [Supplier, supplier]]) {
    await new Model({ ...values, isArchived: true, archivedAt: now, archivedBy: admin }).validate();
    await invalid(Model, { ...values, isArchived: true, archivedBy: admin }, 'archivedAt');
    await invalid(Model, { ...values, isArchived: true, archivedAt: now }, 'archivedBy');
    await invalid(Model, { ...values, isArchived: true, archivedAt: new Date(NaN), archivedBy: admin }, 'archivedAt');
    await invalid(Model, { ...values, archivedAt: now }, 'isArchived');
  }

  const quarantined = {
    ...batch, isQuarantined: true, quarantinedAt: now, quarantinedBy: admin, quarantineReason: 'Dummy hold',
  };
  const held = new InventoryBatch(quarantined);
  await held.validate();
  assert.equal(held.onHandQuantity, batch.onHandQuantity);
  for (const path of ['quarantinedAt', 'quarantinedBy', 'quarantineReason']) {
    await invalid(InventoryBatch, { ...quarantined, [path]: undefined }, path);
  }
  await invalid(InventoryBatch, { ...quarantined, isQuarantined: false }, 'isQuarantined');
});

test('checks quantities for every movement direction and supports one operation across batches', async () => {
  for (const [type, before, after] of [
    ['Receipt', 0, 2], ['Adjustment Increase', 8, 10],
    ['Issue', 8, 6], ['Adjustment Decrease', 8, 6], ['Disposal', 8, 6],
  ]) {
    const values = { ...issue, type, quantityBefore: before, quantityAfter: after, department: undefined };
    await new StockMovement(values).validate();
    await invalid(StockMovement, { ...values, quantityAfter: after + 1 }, 'quantityAfter');
  }
  await invalid(StockMovement, { ...issue, quantity: 9 }, 'quantityAfter');
  await invalid(StockMovement, { ...issue, type: 'Receipt', department: undefined, quantityAfter: 10 }, 'quantityAfter');
  await invalid(StockMovement, { ...issue, type: 'Disposal' }, 'department');
  await invalid(StockMovement, {
    ...issue, department: undefined, type: 'Adjustment Increase', quantity: 1,
    quantityBefore: Number.MAX_SAFE_INTEGER, quantityAfter: Number.MAX_SAFE_INTEGER, unitCostPaise: 0,
  }, 'quantityAfter');
  const other = new StockMovement({ ...issue, batch: new Types.ObjectId(), movementNumber: 'move-002' });
  await other.validate();
  assert.equal(other.operationId, issue.operationId);
  assert(!other.batch.equals(issue.batch));
});

test('declares unique identifiers and inventory lookup indexes without duplicate uniqueness rules', () => {
  hasIndex(InventoryItem, { sku: 1 }, true);
  hasIndex(Supplier, { code: 1 }, true);
  assert.equal(Supplier.schema.indexes().filter(([, options]) => options.unique).length, 1);
  hasIndex(InventoryBatch, { batchNumber: 1 }, true);
  hasIndex(InventoryBatch, { item: 1, isQuarantined: 1, expiresOn: 1, receivedAt: 1, _id: 1 });
  hasIndex(InventoryBatch, { supplier: 1, receivedAt: -1, _id: -1 });
  hasIndex(StockMovement, { movementNumber: 1 }, true);
  hasIndex(StockMovement, { operationId: 1, batch: 1 }, true);
  hasIndex(StockMovement, { item: 1, recordedAt: -1, _id: -1 });
  hasIndex(StockMovement, { batch: 1, recordedAt: -1, _id: -1 });
});
