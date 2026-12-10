const { readOptions } = require('../reporting/readBudget');
const InventoryBatch = require('../models/InventoryBatch');
const InventoryItem = require('../models/InventoryItem');
const Supplier = require('../models/Supplier');
const { batchPipeline, safeWholeNumber, DEFAULT_EXPIRING_SOON_DAYS, MAX_EXPIRING_SOON_DAYS } = require('./batchAvailability');
const { InventoryError } = require('./common');

const itemCategories = InventoryItem.schema.path('category').enumValues;
const stockStatuses = ['In Stock', 'Low Stock', 'Out of Stock', 'Archived', 'Unknown'];
const inStock = { $eq: ['$stockStatus', 'In Stock'] };
const lowStock = { $eq: ['$stockStatus', 'Low Stock'] };
const outOfStock = { $eq: ['$stockStatus', 'Out of Stock'] };
const knownPositive = { $and: ['$validQuantity', { $gt: ['$onHandQuantity', 0] }] };
const usable = { $eq: ['$availability', 'Available'] };
const invalidQuantity = { $eq: ['$validQuantity', false] };
const physicalOrUnknown = { $or: [knownPositive, invalidQuantity] };
const unknownValue = { $and: [physicalOrUnknown, { $eq: ['$batchValue', null] }] };
const missingExpiry = { $eq: ['$expiryStatus', 'Missing Required Expiry'] };
const notUsable = { $ne: ['$availability', 'Available'] };

const batchAlertConditions = {
  'expired': { $and: [knownPositive, { $eq: ['$expiryStatus', 'Expired'] }] },
  'quarantined': { $and: [knownPositive, { $eq: ['$isQuarantined', true] }] },
  'missing-expiry': { $and: [knownPositive, missingExpiry] },
  'unavailable': { $or: [invalidQuantity, { $and: [
    knownPositive, { $eq: ['$availability', 'Unavailable'] }, { $ne: ['$expiryStatus', 'Missing Required Expiry'] },
  ] }] },
  'expiring-soon': { $and: [knownPositive, { $eq: ['$expiryStatus', 'Expiring Soon'] }] },
};

function readExpiryThreshold(value) {
  if (value === undefined) return DEFAULT_EXPIRING_SOON_DAYS;
  const days = typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(days) || days > MAX_EXPIRING_SOON_DAYS) {
    throw new InventoryError(400, 'expiringSoonDays must be an integer from 0 to ' + MAX_EXPIRING_SOON_DAYS + '.');
  }
  return days;
}

function sumWhen(condition, value = 1) {
  return { $sum: { $cond: [condition, value, 0] } };
}

function exactNumber(value) {
  if (value == null) return 0;
  const digits = value.toString();
  if (!/^\d+$/.test(digits)) return null;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : null;
}

function exactCount(value) {
  const number = exactNumber(value);
  if (number === null) throw new InventoryError(500, 'Inventory count exceeds the supported safe integer range.');
  return number;
}

function snapshotBatchStages(filter, search, now, days) {
  return [
    ...batchPipeline(filter, search, now, days),
    { $set: {
      // Hold takes precedence over expiry for costing; alerts can report both.
      costBucket: { $switch: {
        branches: [
          { case: usable, then: 'usable' },
          { case: { $eq: ['$availability', 'Quarantined'] }, then: 'quarantined' },
          { case: { $eq: ['$availability', 'Expired'] }, then: 'expired' },
          { case: { $and: [knownPositive, missingExpiry] }, then: 'missingExpiry' },
        ],
        default: 'otherUnavailable',
      } },
    } },
  ];
}

const costConditions = {
  physical: physicalOrUnknown,
  usable,
  unavailable: { $and: [physicalOrUnknown, notUsable] },
  quarantined: { $eq: ['$costBucket', 'quarantined'] },
  expired: { $eq: ['$costBucket', 'expired'] },
  missingExpiry: { $eq: ['$costBucket', 'missingExpiry'] },
  otherUnavailable: { $and: [physicalOrUnknown, { $eq: ['$costBucket', 'otherUnavailable'] }] },
};
const alertCounts = {
  expiringSoonBatchCount: batchAlertConditions['expiring-soon'],
  expiredBatchCount: batchAlertConditions.expired,
  quarantinedBatchCount: batchAlertConditions.quarantined,
  missingExpiryBatchCount: batchAlertConditions['missing-expiry'],
  otherUnavailableBatchCount: batchAlertConditions.unavailable,
};

function batchRollup(groupBy, includeQuantities = false) {
  const group = {
    _id: groupBy,
    batchCount: { $sum: 1 },
    stockedBatchCount: sumWhen(knownPositive),
    invalidQuantityBatchCount: sumWhen(invalidQuantity),
    unknownValueBatchCount: sumWhen(unknownValue),
    overflowingValueBatchCount: sumWhen({ $gt: ['$batchValue', Number.MAX_SAFE_INTEGER] }),
  };
  for (const [key, condition] of Object.entries(alertCounts)) group[key] = sumWhen(condition);
  for (const [key, condition] of Object.entries(costConditions)) {
    group[key + 'CostPaise'] = sumWhen(condition, { $ifNull: ['$batchValue', 0] });
    group[key + 'Unknown'] = sumWhen({ $and: [condition, unknownValue] });
  }
  if (includeQuantities) {
    const quantity = { $toDecimal: { $toLong: '$onHandQuantity' } };
    group.physicalQuantity = sumWhen('$validQuantity', quantity);
    group.usableQuantity = sumWhen(usable, quantity);
    group.unavailableQuantity = sumWhen({ $and: ['$validQuantity', notUsable] }, quantity);
  }
  return { $group: group };
}

function valuation(row = {}) {
  const incompleteFields = [];
  const overflowingFields = [];
  const totals = {};
  for (const key of Object.keys(costConditions)) {
    const field = key + 'CostPaise';
    const amount = exactNumber(row[field]);
    const incomplete = exactCount(row[key + 'Unknown']) > 0;
    if (incomplete) incompleteFields.push(field);
    if (amount === null) overflowingFields.push(field);
    totals[field] = incomplete ? null : amount;
  }
  return { currency: 'INR', ...totals, incompleteFields, overflowingFields };
}

function batchCounts(row = {}) {
  const keys = ['batchCount', 'stockedBatchCount', 'invalidQuantityBatchCount', 'unknownValueBatchCount', 'overflowingValueBatchCount',
    ...Object.keys(alertCounts)];
  return Object.fromEntries(keys.map((key) => [key, exactCount(row[key])]));
}

function itemStockStages(now, days) {
  return [
    { $lookup: {
      from: InventoryBatch.collection.name, localField: '_id', foreignField: 'item', as: 'itemStock',
      pipeline: [...snapshotBatchStages({}, null, now, days), batchRollup(null, true)],
    } },
    { $set: { itemStock: { $arrayElemAt: ['$itemStock', 0] } } },
    { $set: {
      stockStatus: { $switch: {
        branches: [
          { case: { $eq: ['$isArchived', true] }, then: 'Archived' },
          { case: { $eq: [{ $ifNull: ['$itemStock.usableQuantity', 0] }, 0] }, then: 'Out of Stock' },
          { case: { $eq: [safeWholeNumber('$reorderLevel'), false] }, then: 'Unknown' },
          { case: { $lte: ['$itemStock.usableQuantity', '$reorderLevel'] }, then: 'Low Stock' },
        ],
        default: 'In Stock',
      } },
    } },
  ];
}

function itemStockResponse(item) {
  const row = item.itemStock ?? {};
  const counts = batchCounts(row);
  const invalidPhysical = counts.invalidQuantityBatchCount > 0;
  const quantityFields = ['physicalQuantity', 'usableQuantity', 'unavailableQuantity'];
  const quantities = Object.fromEntries(quantityFields.map((key) => [key, exactNumber(row[key])]));
  const overflowingQuantityFields = quantityFields.filter((key) => quantities[key] === null);
  return {
    physicalOnHandQuantity: invalidPhysical ? null : quantities.physicalQuantity,
    usableQuantity: quantities.usableQuantity,
    unavailableQuantity: invalidPhysical ? null : quantities.unavailableQuantity,
    overflowingQuantityFields,
    stockStatus: item.stockStatus,
    ...counts,
    valuation: valuation(row),
  };
}

const category = (path) => ({ $cond: [{ $in: [path, itemCategories] }, path, 'Unassigned'] });
function itemCountGroup(byCategory) {
  return { $group: {
    _id: byCategory ? category('$category') : null,
    activeItemCount: sumWhen({ $ne: ['$isArchived', true] }),
    archivedItemCount: sumWhen({ $eq: ['$isArchived', true] }),
    ...(!byCategory ? {
      lowStockItemCount: sumWhen(lowStock), outOfStockItemCount: sumWhen(outOfStock),
      inStockItemCount: sumWhen(inStock), unknownStockItemCount: sumWhen({ $eq: ['$stockStatus', 'Unknown'] }),
    } : {}),
  } };
}
function categoryResponse(itemCounts, batches) {
  const itemMap = new Map(itemCounts.map((row) => [row._id, row]));
  const batchMap = new Map(batches.map((row) => [row._id, row]));
  const categories = [...itemCategories];
  if (itemMap.has('Unassigned') || batchMap.has('Unassigned')) categories.push('Unassigned');
  return categories.map((key) => ({
    category: key, activeItemCount: exactCount(itemMap.get(key)?.activeItemCount),
    archivedItemCount: exactCount(itemMap.get(key)?.archivedItemCount), valuation: valuation(batchMap.get(key)),
  }));
}
const supplierGroup = { $group: {
  _id: null, activeSupplierCount: sumWhen({ $ne: ['$isArchived', true] }),
  archivedSupplierCount: sumWhen({ $eq: ['$isArchived', true] }),
} };
function summaryResponse(item, batch, suppliers) {
  const counts = { ...item, ...suppliers };
  const fields = ['activeItemCount', 'archivedItemCount', 'activeSupplierCount', 'archivedSupplierCount',
    'lowStockItemCount', 'outOfStockItemCount', 'inStockItemCount', 'unknownStockItemCount'];
  return { ...Object.fromEntries(fields.map((key) => [key, exactCount(counts[key])])), ...batchCounts(batch), valuation: valuation(batch) };
}

async function currentInventory(now, days, session, byCategory = false) {
  const itemCounts = await InventoryItem.aggregate([
    ...(!byCategory ? itemStockStages(now, days) : []), itemCountGroup(byCategory),
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  const batches = await InventoryBatch.aggregate([
    ...snapshotBatchStages({}, null, now, days), batchRollup(byCategory ? category('$itemDetails.category') : null),
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  if (byCategory) return categoryResponse(itemCounts, batches);
  const [suppliers] = await Supplier.aggregate([supplierGroup]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  return summaryResponse(itemCounts[0], batches[0], suppliers);
}

// The same classifiers/rollups serve total and category facets. This removes two
// queries and a repeated batch classification without changing management APIs.
async function currentInventorySnapshot(now, days, session) {
  const [items] = await InventoryItem.aggregate([
    ...itemStockStages(now, days), { $facet: { summary: [itemCountGroup(false)], categories: [itemCountGroup(true)] } },
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  const [batches] = await InventoryBatch.aggregate([
    ...snapshotBatchStages({}, null, now, days), { $facet: {
      summary: [batchRollup(null)], categories: [batchRollup(category('$itemDetails.category'))],
    } },
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  const [suppliers] = await Supplier.aggregate([supplierGroup]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  return { snapshot: summaryResponse(items.summary[0], batches.summary[0], suppliers), categories: categoryResponse(items.categories, batches.categories) };
}

module.exports = {
  readExpiryThreshold, exactNumber, exactCount, itemStockStages, itemStockResponse, batchAlertConditions,
  lowStock, outOfStock, stockStatuses, itemCategories, currentInventory, currentInventorySnapshot, snapshotBatchStages, sumWhen,
};
