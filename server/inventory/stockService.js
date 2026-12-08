const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const InventoryItem = require('../models/InventoryItem');
const Supplier = require('../models/Supplier');
const InventoryBatch = require('../models/InventoryBatch');
const StockMovement = require('../models/StockMovement');
const InventoryOperation = require('../models/InventoryOperation');
const Department = require('../models/Department');
const { batchPipeline } = require('./batchAvailability');
const { InventoryError, prepareIndexes, lockRecord, transactionOptions } = require('./common');

const itemLock = { Model: InventoryItem, counter: 'stockVersion', label: 'Inventory item' };
const supplierLock = { Model: Supplier, counter: 'lifecycleVersion', label: 'Supplier' };
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const QUERY_LIMIT_MS = 5000;
const WRITE_BUDGET_MS = 15000;
const MAX_ALLOCATIONS = InventoryOperation.MAX_ALLOCATIONS;
const ensureIndexes = [
  prepareIndexes(InventoryBatch, [{ batchNumber: 1 }]),
  prepareIndexes(StockMovement, [{ movementNumber: 1 }, { operationId: 1, batch: 1 }]),
  prepareIndexes(InventoryOperation, [{ operationNumber: 1 }, { recordedBy: 1, idempotencyKey: 1 }]),
];

function identifier(prefix) {
  return prefix + '-' + randomUUID().replaceAll('-', '').toUpperCase();
}

function checkedNumber(value, message) {
  if (value < 0n || value > MAX_SAFE) throw new InventoryError(409, message);
  return Number(value);
}

function batchValue(quantity, cost) {
  return checkedNumber(BigInt(quantity) * BigInt(cost), 'Batch valuation exceeds the safe integer range in paise.');
}

async function loadItem(itemId, session, allowArchived) {
  const item = await InventoryItem.findById(itemId).session(session).lean();
  if (!item) throw new InventoryError(404, 'Inventory item not found.');
  if (item.isArchived !== false && !(allowArchived && item.isArchived === true)) {
    throw new InventoryError(409, 'The inventory item must be active for this stock operation.');
  }
  await lockRecord(itemLock, item, session);
  return item;
}

async function receive(input, item, adminId, session) {
  // Supplier changes and item changes use the same locks as their respective lifecycle routes.
  const supplier = await Supplier.findById(input.supplierId).session(session).lean();
  if (!supplier) throw new InventoryError(404, 'Supplier not found.');
  if (supplier.isArchived !== false) throw new InventoryError(409, 'Stock receipts require an active supplier.');
  await lockRecord(supplierLock, supplier, session);

  const now = new Date();
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const { manufacturedOn, expiresOn, manufacturerLotNumber, quantity, unitCostPaise } = input;
  if (typeof item.tracksExpiry !== 'boolean') throw new InventoryError(409, 'The item expiry configuration is invalid.');
  if (item.tracksExpiry && !expiresOn) throw new InventoryError(400, 'An expiry date is required for this item.');
  if (manufacturedOn && manufacturedOn > today) throw new InventoryError(400, 'Manufacturing date cannot be in the future.');
  if (manufacturedOn && expiresOn && expiresOn < manufacturedOn) {
    throw new InventoryError(400, 'Expiry date cannot be before manufacturing date.');
  }
  if (expiresOn && expiresOn < today) throw new InventoryError(400, 'An already-expired batch cannot be received.');
  const valuePaise = batchValue(quantity, unitCostPaise);
  const [batch] = await InventoryBatch.create([{
    item: item._id, supplier: supplier._id, batchNumber: identifier('BAT'), manufacturerLotNumber,
    manufacturedOn, expiresOn, receivedAt: now, receivedQuantity: quantity, onHandQuantity: quantity,
    unitCostPaise, createdBy: adminId,
  }], { session });
  return { now, allocations: [{ batch, quantity, before: 0, after: quantity, valuePaise, type: 'Receipt' }] };
}

async function planIssue(input, item, session) {
  if (typeof item.tracksExpiry !== 'boolean') throw new InventoryError(409, 'The item expiry configuration is invalid.');
  if (input.departmentId) {
    const department = await Department.findById(input.departmentId).select('isActive').session(session).lean();
    if (!department) throw new InventoryError(404, 'Destination department not found.');
    if (department.isActive !== true) throw new InventoryError(409, 'The destination department must be active.');
  }
  const now = new Date();
  const candidates = await InventoryBatch.aggregate([
    ...batchPipeline({ item: item._id, isQuarantined: false, onHandQuantity: { $gt: 0 } }, null, now),
    { $match: { availability: 'Available' } },
    { $sort: { ...(item.tracksExpiry ? { expiresOn: 1 } : {}), receivedAt: 1, _id: 1 } },
    { $limit: MAX_ALLOCATIONS + 1 },
    { $project: { batchNumber: 1, onHandQuantity: 1, unitCostPaise: 1, currency: 1 } },
  ]).session(session).option({ maxTimeMS: QUERY_LIMIT_MS });

  let remaining = input.quantity;
  const allocations = [];
  for (const batch of candidates.slice(0, MAX_ALLOCATIONS)) {
    const quantity = Math.min(remaining, batch.onHandQuantity);
    allocations.push({
      batch, quantity, before: batch.onHandQuantity, after: batch.onHandQuantity - quantity,
      valuePaise: batchValue(quantity, batch.unitCostPaise), type: 'Issue',
    });
    remaining -= quantity;
    if (!remaining) break;
  }
  if (remaining) {
    if (candidates.length > MAX_ALLOCATIONS) {
      throw new InventoryError(409, 'The request cannot be filled within the batch allocation limit.', {
        requestedQuantity: input.quantity, availableWithinLimit: input.quantity - remaining, maxBatches: MAX_ALLOCATIONS,
      });
    }
    throw new InventoryError(409, 'There is not enough usable stock to fill the request.', {
      requestedQuantity: input.quantity, availableQuantity: input.quantity - remaining,
    });
  }
  return { now, allocations };
}

function planPhysicalChange(input, batch) {
  const { quantity } = input;
  const { onHandQuantity: before, unitCostPaise, currency } = batch;
  if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(unitCostPaise) || unitCostPaise < 0 || currency !== 'INR') {
    throw new InventoryError(409, 'The batch quantity or acquisition cost needs review.');
  }
  const increasing = input.direction === 'Increase';
  if (!increasing && quantity > before) {
    throw new InventoryError(409, 'The request exceeds the physical stock in this batch.', {
      requestedQuantity: quantity, onHandQuantity: before,
    });
  }
  const after = checkedNumber(BigInt(before) + BigInt(quantity) * (increasing ? 1n : -1n),
    'The resulting quantity exceeds the safe integer range.');
  batchValue(before, unitCostPaise);
  batchValue(after, unitCostPaise);
  const type = input.type === 'Disposal' ? 'Disposal' : 'Adjustment ' + input.direction;
  return { now: new Date(), allocations: [{ batch, quantity, before, after, valuePaise: batchValue(quantity, unitCostPaise), type }] };
}

function operationResponse(operation) {
  return {
    _id: operation._id,
    operationNumber: operation.operationNumber,
    type: operation.type,
    item: operation.item,
    recordedBy: operation.recordedBy,
    recordedAt: operation.recordedAt,
    requestedQuantity: operation.requestedQuantity,
    result: operation.result,
  };
}

function replay(operation, fingerprint) {
  if (operation.requestFingerprint !== fingerprint) {
    throw new InventoryError(409, 'This idempotency key already belongs to a different stock request.');
  }
  return { data: operationResponse(operation), replayed: true };
}

function assertWriteTime(deadline) {
  if (performance.now() >= deadline) {
    throw new InventoryError(503, 'The stock operation took too long. Retry with the same idempotency key.');
  }
}

async function transact({ input, fingerprint }, scope, deadline, session) {
  assertWriteTime(deadline);
  const previous = await InventoryOperation.findOne(scope).select('+requestFingerprint').session(session).lean();
  if (previous) return replay(previous, fingerprint);

  let batch;
  if (input.batchId) {
    batch = await InventoryBatch.findById(input.batchId).session(session).lean();
    if (!batch) throw new InventoryError(404, 'Inventory batch not found.');
    if (!mongoose.isObjectIdOrHexString(batch.item)) throw new InventoryError(409, 'Batch item reference is invalid.');
  }
  const item = await loadItem(batch?.item ?? input.itemId, session, input.type === 'Disposal');
  if (batch && String(batch.item) !== String(item._id)) throw new InventoryError(409, 'Batch does not belong to the locked item.');

  const { now, allocations } = input.type === 'Receipt'
    ? await receive(input, item, scope.recordedBy, session)
    : input.type === 'Issue' ? await planIssue(input, item, session) : planPhysicalChange(input, batch);
  const totalCostPaise = checkedNumber(allocations.reduce((sum, entry) => sum + BigInt(entry.valuePaise), 0n),
    'The combined acquisition value exceeds the safe integer range in paise.');
  const operationNumber = identifier('OP');
  const operationAllocations = [];
  const movementRecords = [];

  for (const allocation of allocations) {
    assertWriteTime(deadline);
    const { batch: allocated, quantity, before, after, valuePaise, type } = allocation;
    if (type !== 'Receipt') {
      const update = await InventoryBatch.updateOne(
        { _id: allocated._id, item: item._id, onHandQuantity: before },
        { $set: { onHandQuantity: after } },
        { session, runValidators: true }
      );
      if (update.matchedCount !== 1) throw new InventoryError(409, 'A batch changed. Retry with the same idempotency key.');
    }
    const movement = new mongoose.Types.ObjectId();
    const movementNumber = identifier('MOV');
    movementRecords.push({
      _id: movement, movementNumber, operationId: operationNumber, item: item._id, batch: allocated._id, type,
      quantity, quantityBefore: before, quantityAfter: after, unitCostPaise: allocated.unitCostPaise,
      department: input.departmentId, reason: input.reason, referenceNumber: input.referenceNumber,
      recordedBy: scope.recordedBy, recordedAt: now,
    });
    operationAllocations.push({
      movement, movementNumber, batch: allocated._id, batchNumber: allocated.batchNumber, quantity,
      quantityBefore: before, quantityAfter: after, unitCostPaise: allocated.unitCostPaise, valuePaise,
    });
  }

  assertWriteTime(deadline);
  await StockMovement.create(movementRecords, { session, ordered: true });
  assertWriteTime(deadline);
  const [operation] = await InventoryOperation.create([{
    ...scope, operationNumber, type: input.type, item: item._id, requestFingerprint: fingerprint,
    requestedQuantity: input.quantity, recordedAt: now,
    result: { allocatedQuantity: input.quantity, totalCostPaise, currency: 'INR', allocations: operationAllocations },
  }], { session });
  return { data: operationResponse(operation), replayed: false };
}

async function committedOperation(scope) {
  return InventoryOperation.findOne(scope).select('+requestFingerprint')
    .readConcern('majority').maxTimeMS(QUERY_LIMIT_MS).lean().catch(() => null);
}

async function recordStock(request, adminId) {
  await Promise.all(ensureIndexes.map((ensure) => ensure()));
  const scope = { recordedBy: adminId, idempotencyKey: request.key };
  const deadline = performance.now() + WRITE_BUDGET_MS;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await mongoose.connection.transaction((session) => transact(request, scope, deadline, session), {
        ...transactionOptions, maxCommitTimeMS: QUERY_LIMIT_MS,
      });
    } catch (error) {
      const keys = error.keyPattern ?? error.keyValue ?? {};
      const duplicate = error.code === 11000;
      const keyRace = duplicate && Object.hasOwn(keys, 'idempotencyKey');
      const uncertain = error.hasErrorLabel?.('UnknownTransactionCommitResult') ||
        error.hasErrorLabel?.('TransientTransactionError') ||
        ['MongoOperationTimeoutError', 'MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoServerSelectionError'].includes(error.name);
      if (keyRace || uncertain) {
        const existing = await committedOperation(scope);
        if (existing) return replay(existing, request.fingerprint);
        if (uncertain) {
          throw new InventoryError(503, 'The stock operation outcome is unavailable. Retry with the same idempotency key.');
        }
      }
      // Duplicate identifiers abort the entire transaction, so retry with fresh identifiers.
      if (keyRace || (duplicate && ['batchNumber', 'movementNumber', 'operationNumber'].some((key) => Object.hasOwn(keys, key)))) continue;
      if (duplicate) throw new InventoryError(503, 'A stock index conflict prevented the operation. Retry with the same idempotency key.');
      if (error.code === 50) throw new InventoryError(503, 'The stock query timed out. Retry with the same idempotency key.');
      throw error;
    }
  }
  throw new InventoryError(503, 'Unable to allocate a stock identifier. Retry with the same idempotency key.');
}

module.exports = { recordStock, operationResponse };
