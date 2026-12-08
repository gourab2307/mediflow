const mongoose = require('mongoose');
const InventoryItem = require('../models/InventoryItem');
const InventoryBatch = require('../models/InventoryBatch');
const StockMovement = require('../models/StockMovement');
const InventoryOperation = require('../models/InventoryOperation');
const Department = require('../models/Department');
const User = require('../models/User');
const { InventoryError, inventoryJson, checkFields, validateId, readPage, searchPattern, rejectQuery } = require('../inventory/common');
const { readStockRequest, readUtcDay } = require('../inventory/stockRequest');
const { recordStock, operationResponse } = require('../inventory/stockService');

const operationNumberFormat = /^OP-[A-F0-9]{32}$/i;
const movementTypes = StockMovement.schema.path('type').enumValues;
const dayMs = 86400000;

function operationNumber(value) {
  if (typeof value !== 'string' || !operationNumberFormat.test(value)) {
    throw new InventoryError(400, 'Provide a valid stock operation number.');
  }
  return value.toUpperCase();
}

function lookUpDisplay(Model, localField, alias, fields) {
  return [
    { $lookup: {
      from: Model.collection.name, localField, foreignField: '_id', as: alias,
      pipeline: [{ $project: fields }],
    } },
    { $unwind: { path: '$' + alias, preserveNullAndEmptyArrays: true } },
  ];
}

const itemAndBatchDisplay = [
  ...lookUpDisplay(InventoryItem, 'item', 'currentItem', { name: 1, sku: 1 }),
  ...lookUpDisplay(InventoryBatch, 'batch', 'currentBatch', { batchNumber: 1 }),
];
const actorAndDepartmentDisplay = [
  ...lookUpDisplay(User, 'recordedBy', 'currentAdministrator', { name: 1 }),
  ...lookUpDisplay(Department, 'department', 'currentDepartment', { name: 1 }),
];
const movementProjection = {
  $project: {
    movementNumber: 1, operationId: 1, type: 1, quantity: 1, quantityBefore: 1, quantityAfter: 1, unitCostPaise: 1,
    reason: 1, referenceNumber: 1, recordedAt: 1,
    itemId: '$item', batchId: '$batch', departmentId: '$department', recordedBy: 1,
    currentItem: { $ifNull: ['$currentItem', null] },
    currentBatch: { $ifNull: ['$currentBatch', null] },
    currentAdministrator: { $ifNull: ['$currentAdministrator', null] },
    currentDepartment: { $ifNull: ['$currentDepartment', null] },
  },
};

function readMovementFilters(query) {
  checkFields(query, ['itemId', 'batchId', 'departmentId', 'type', 'operationId', 'from', 'to', 'search', 'page', 'limit'],
    'An unsupported movement query parameter was provided.');
  const { type, operationId, from, to } = query;
  const filter = {};
  for (const [field, key] of [['item', 'itemId'], ['batch', 'batchId'], ['department', 'departmentId']]) {
    if (query[key] === undefined) continue;
    validateId(query[key]);
    filter[field] = new mongoose.Types.ObjectId(query[key]);
  }
  if (type !== undefined) {
    if (!movementTypes.includes(type)) throw new InventoryError(400, 'Use a supported stock movement type.');
    filter.type = type;
  }
  if (operationId !== undefined) filter.operationId = operationNumber(operationId);

  const start = from === undefined ? null : readUtcDay(from, 'from');
  const end = to === undefined ? null : readUtcDay(to, 'to');
  if (start && end && start > end) throw new InventoryError(400, 'from must be on or before to.');
  if (start || end) {
    filter.recordedAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lt: new Date(end.getTime() + dayMs) } : {}),
    };
  }
  return {
    filter, search: searchPattern(query.search), page: readPage(query.page, 'page', 1, 10000),
    limit: readPage(query.limit, 'limit', 20, 100),
  };
}

module.exports = function mountStockRoutes(router) {
  for (const [path, type] of [
    ['receive', 'Receipt'], ['issue', 'Issue'], ['adjust', 'Adjustment'], ['dispose', 'Disposal'],
  ]) {
    router.post('/stock/' + path, inventoryJson(true), async (req, res) => {
      rejectQuery(req.query);
      const request = readStockRequest(type, req.body);
      const { data, replayed } = await recordStock(request, req.user._id);
      return res.status(replayed ? 200 : 201).json({
        success: true, message: replayed ? 'Existing stock operation returned.' : 'Stock operation recorded successfully.',
        data, replayed,
      });
    });
  }

  router.get('/movements', async (req, res) => {
    const { filter, search, page, limit } = readMovementFilters(req.query);
    const [result] = await StockMovement.aggregate([
      { $match: filter },
      ...(search ? [
        ...itemAndBatchDisplay,
        { $match: { $or: ['movementNumber', 'operationId', 'referenceNumber', 'reason',
          'currentItem.name', 'currentItem.sku', 'currentBatch.batchNumber'].map((field) => ({ [field]: search })) } },
      ] : []),
      { $facet: {
        data: [
          { $sort: { recordedAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
          ...(search ? [] : itemAndBatchDisplay), ...actorAndDepartmentDisplay, movementProjection,
        ],
        count: [{ $count: 'total' }],
      } },
    ]).option({ maxTimeMS: 5000 });
    const data = result?.data ?? [];
    const total = result?.count?.[0]?.total ?? 0;
    return res.status(200).json({
      success: true, count: data.length, data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  });

  router.get('/movements/:id', async (req, res) => {
    rejectQuery(req.query);
    validateId(req.params.id);
    const [data] = await StockMovement.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.params.id) } },
      ...itemAndBatchDisplay, ...actorAndDepartmentDisplay, movementProjection,
    ]);
    if (!data) throw new InventoryError(404, 'Stock movement not found.');
    return res.status(200).json({ success: true, data });
  });

  router.get('/operations/:id', async (req, res) => {
    rejectQuery(req.query);
    const { id } = req.params;
    const filter = mongoose.isObjectIdOrHexString(id) ? { _id: id } : { operationNumber: operationNumber(id) };
    const operation = await InventoryOperation.findOne(filter).lean();
    if (!operation) throw new InventoryError(404, 'Stock operation not found.');
    return res.status(200).json({ success: true, data: operationResponse(operation) });
  });
};
