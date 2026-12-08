const { createHash } = require('node:crypto');
const { InventoryError, checkFields, validateId } = require('./common');

const operationFields = {
  Receipt: ['itemId', 'supplierId', 'manufacturerLotNumber', 'manufacturedOn', 'expiresOn', 'unitCostPaise'],
  Issue: ['itemId', 'departmentId'],
  Adjustment: ['batchId', 'direction'],
  Disposal: ['batchId'],
};

function readText(value, name, max, required = false) {
  if (!required && (value === undefined || value === null)) return undefined;
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new InventoryError(400, name + ' must be ' + (required ? 'non-empty ' : '') + 'text of at most ' + max + ' characters.');
  }
  return value.trim() || undefined;
}

function readId(value, optional = false) {
  if (optional && (value === null || value === undefined)) return undefined;
  validateId(value);
  return value.toLowerCase();
}

function readUtcDay(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new InventoryError(400, field + ' must be a real UTC calendar date in YYYY-MM-DD format.');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new InventoryError(400, field + ' must be a real UTC calendar date in YYYY-MM-DD format.');
  }
  return date;
}

function optionalDay(value, field) {
  return value == null ? undefined : readUtcDay(value, field);
}

function readStockRequest(type, body) {
  checkFields(body, [...operationFields[type], 'quantity', 'reason', 'referenceNumber', 'idempotencyKey'],
    'Provide only fields supported for this stock operation.');
  const { quantity } = body;
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new InventoryError(400, 'quantity must be a positive safe integer.');
  }
  const key = readText(body.idempotencyKey, 'idempotencyKey', 128, true);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key)) throw new InventoryError(400, 'idempotencyKey contains invalid characters.');

  // Build the payload in a fixed order and exclude the key and generated values.
  const input = {
    type,
    quantity,
    reason: readText(body.reason, 'reason', 500, true),
    referenceNumber: readText(body.referenceNumber, 'referenceNumber', 120),
  };
  if (type === 'Receipt') {
    const { unitCostPaise } = body;
    if (!Number.isSafeInteger(unitCostPaise) || unitCostPaise < 0) {
      throw new InventoryError(400, 'unitCostPaise must be a non-negative safe integer.');
    }
    Object.assign(input, {
      itemId: readId(body.itemId),
      supplierId: readId(body.supplierId),
      manufacturerLotNumber: readText(body.manufacturerLotNumber, 'manufacturerLotNumber', 120),
      manufacturedOn: optionalDay(body.manufacturedOn, 'manufacturedOn'),
      expiresOn: optionalDay(body.expiresOn, 'expiresOn'),
      unitCostPaise,
    });
  } else if (type === 'Issue') {
    input.itemId = readId(body.itemId);
    input.departmentId = readId(body.departmentId, true);
  } else {
    input.batchId = readId(body.batchId);
    if (type === 'Adjustment') {
      if (!['Increase', 'Decrease'].includes(body.direction)) throw new InventoryError(400, 'Use direction=Increase or Decrease.');
      input.direction = body.direction;
    }
  }
  return { key, input, fingerprint: createHash('sha256').update(JSON.stringify(input)).digest('hex') };
}

module.exports = { readStockRequest, readUtcDay };
