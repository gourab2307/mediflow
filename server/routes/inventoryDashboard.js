const mongoose = require('mongoose');
const InventoryItem = require('../models/InventoryItem');
const InventoryBatch = require('../models/InventoryBatch');
const { InventoryError, checkFields, validateId, readPage, searchPattern, transactionOptions } = require('../inventory/common');
const {
  readExpiryThreshold, exactCount, itemStockStages, itemStockResponse, batchAlertConditions, lowStock, outOfStock,
  itemCategories, currentInventory, snapshotBatchStages,
} = require('../inventory/stockSnapshot');
const { readMovementRange, movementAnalytics } = require('../inventory/movementAnalytics');

const DAY_MS = 86_400_000;
const itemAlerts = { 'out-of-stock': outOfStock, 'low-stock': lowStock };
const alertPriority = [...Object.keys(itemAlerts), ...Object.keys(batchAlertConditions)];

function readAlerts(query) {
  checkFields(query, ['type', 'itemId', 'category', 'search', 'page', 'limit', 'expiringSoonDays'],
    'An unsupported inventory alert query parameter was provided.');
  if (query.type !== undefined && !alertPriority.includes(query.type)) {
    throw new InventoryError(400, 'Use a supported inventory alert type.');
  }
  if (query.category !== undefined && !itemCategories.includes(query.category)) {
    throw new InventoryError(400, 'Use a supported inventory category.');
  }
  if (query.itemId !== undefined) validateId(query.itemId);
  return {
    type: query.type, itemId: query.itemId === undefined ? undefined : new mongoose.Types.ObjectId(query.itemId),
    category: query.category, search: searchPattern(query.search), days: readExpiryThreshold(query.expiringSoonDays),
    page: readPage(query.page, 'page', 1, 10000), limit: readPage(query.limit, 'limit', 20, 100),
  };
}

function alertStages(definitions, type) {
  const types = type ? [type] : Object.keys(definitions);
  return [
    { $set: { alertType: types.map((key) => ({ $cond: [definitions[key], key, null] })) } },
    { $unwind: '$alertType' },
    { $match: { alertType: { $in: types } } },
    { $set: { priority: { $switch: {
      branches: types.map((key) => ({ case: { $eq: ['$alertType', key] }, then: alertPriority.indexOf(key) + 1 })),
      default: alertPriority.length + 1,
    } } } },
  ];
}

async function alertPage(Model, stages, sort, skip, limit, projection, session) {
  const [result] = await Model.aggregate([
    ...stages,
    { $facet: {
      count: [{ $count: 'total' }],
      ...(limit ? { data: [{ $sort: sort }, { $skip: skip }, { $limit: limit }, projection] } : {}),
    } },
  ]).session(session).option({ maxTimeMS: 5000 });
  return { total: exactCount(result?.count?.[0]?.total), data: result?.data ?? [] };
}

async function inventoryAlerts(query, now, session) {
  const { type, itemId, category, search, days, page, limit } = query;
  const offset = (page - 1) * limit;
  // Item alert priorities precede batch priorities, so each source can page independently.
  const items = !type || Object.hasOwn(itemAlerts, type) ? await alertPage(InventoryItem, [
    { $match: {
      isArchived: { $ne: true },
      ...(itemId ? { _id: itemId } : {}), ...(category ? { category } : {}),
      ...(search ? { $or: ['name', 'sku', 'manufacturer'].map((key) => ({ [key]: search })) } : {}),
    } },
    ...itemStockStages(now, days), ...alertStages(itemAlerts, type),
  ], { priority: 1, name: 1, _id: 1 }, offset, limit,
  { $project: { name: 1, sku: 1, category: 1, stockUnit: 1, reorderLevel: 1, itemStock: 1, alertType: 1, priority: 1 } },
  session) : { total: 0, data: [] };

  const batches = !type || Object.hasOwn(batchAlertConditions, type) ? await alertPage(InventoryBatch, [
    ...snapshotBatchStages(itemId ? { item: itemId } : {}, search, now, days),
    ...(category ? [{ $match: { 'itemDetails.category': category } }] : []),
    ...alertStages(batchAlertConditions, type),
  ], { priority: 1, expiresOn: 1, _id: 1 }, Math.max(0, offset - items.total), limit - items.data.length,
  { $project: {
    batchNumber: 1, alertType: 1, priority: 1, itemId: '$item', item: { $ifNull: ['$itemDetails', null] },
    physicalQuantity: { $cond: ['$validQuantity', '$onHandQuantity', null] }, usableQuantity: 1,
    expiresOn: { $cond: ['$validExpiry', '$expiresOn', null] }, isQuarantined: 1,
    expiryStatus: 1, availability: 1, remainingCostPaise: 1,
  } }, session) : { total: 0, data: [] };

  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const data = [
    ...items.data.map((record) => {
      const { usableQuantity, physicalOnHandQuantity } = itemStockResponse(record);
      const { _id, name, sku, category: itemCategory, stockUnit, reorderLevel, alertType, priority } = record;
      const reorderThreshold = Number.isSafeInteger(reorderLevel) && reorderLevel >= 0 ? reorderLevel : null;
      return {
        type: alertType, priority, itemId: _id, name, sku, category: itemCategory, stockUnit,
        physicalQuantity: physicalOnHandQuantity, usableQuantity, reorderThreshold,
        shortfall: reorderThreshold === null || usableQuantity === null ? null : Math.max(0, reorderThreshold - usableQuantity),
      };
    }),
    ...batches.data.map(({ _id, alertType, expiresOn, ...record }) => ({
      ...record, type: alertType, batchId: _id, expiresOn: expiresOn ?? null,
      daysUntilExpiry: expiresOn instanceof Date ? (expiresOn - today) / DAY_MS : null,
    })),
  ];
  const total = exactCount(BigInt(items.total) + BigInt(batches.total));
  return { data, count: data.length, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

module.exports = function mountInventoryDashboard(router) {
  router.get('/summary', async (req, res) => {
    checkFields(req.query, ['expiringSoonDays'], 'The summary accepts only expiringSoonDays.');
    const now = new Date();
    const days = readExpiryThreshold(req.query.expiringSoonDays);
    const data = await mongoose.connection.transaction(
      (session) => currentInventory(now, days, session), transactionOptions
    );
    return res.status(200).json({ success: true, asOf: now, expiringSoonDays: days, data });
  });

  router.get('/alerts', async (req, res) => {
    const now = new Date();
    const query = readAlerts(req.query);
    const result = await mongoose.connection.transaction((session) => inventoryAlerts(query, now, session), transactionOptions);
    return res.status(200).json({ success: true, asOf: now, expiringSoonDays: query.days, ...result });
  });

  router.get('/analytics', async (req, res) => {
    const now = new Date();
    const range = readMovementRange(req.query, now);
    const days = readExpiryThreshold(req.query.expiringSoonDays);
    const data = await mongoose.connection.transaction(async (session) => {
      const history = await movementAnalytics(range, session);
      const current = await currentInventory(now, days, session, true);
      return { currency: 'INR', ...history, currentByCategory: current };
    }, transactionOptions);
    return res.status(200).json({ success: true, asOf: now, expiringSoonDays: days, data });
  });
};
module.exports.readAlerts = readAlerts;
module.exports.inventoryAlerts = inventoryAlerts;
