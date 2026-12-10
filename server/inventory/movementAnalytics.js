const { readOptions } = require('../reporting/readBudget');
const StockMovement = require('../models/StockMovement');
const InventoryOperation = require('../models/InventoryOperation');
const InventoryBatch = require('../models/InventoryBatch');
const Department = require('../models/Department');
const Supplier = require('../models/Supplier');
const { InventoryError, checkFields, readPage } = require('./common');
const { readUtcDay } = require('./stockRequest');
const { safeWholeNumber } = require('./batchAvailability');
const { sumWhen, exactNumber, exactCount } = require('./stockSnapshot');

const DAY_MS = 86_400_000;
const BREAKDOWN_LIMIT = 20;
const movementTypes = StockMovement.schema.path('type').enumValues;
const operationTypes = InventoryOperation.schema.path('type').enumValues;

function monthStart(date) {
  const result = new Date(date);
  result.setUTCDate(1);
  return result;
}

function moveMonth(date, offset) {
  const result = monthStart(date);
  result.setUTCMonth(result.getUTCMonth() + offset);
  return result;
}

function readMovementRange(query, now) {
  checkFields(query, ['from', 'to', 'interval', 'recentLimit', 'expiringSoonDays'], 'An unsupported analytics query parameter was provided.');
  const { interval = 'daily' } = query;
  if (!['daily', 'monthly'].includes(interval)) throw new InventoryError(400, 'Use interval=daily or interval=monthly.');
  if ((query.from === undefined) !== (query.to === undefined)) throw new InventoryError(400, 'Provide both from and to dates.');
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const to = query.to === undefined ? today : readUtcDay(query.to, 'to');
  const from = query.from === undefined
    ? interval === 'daily' ? new Date(to.getTime() - 29 * DAY_MS) : moveMonth(to, -11)
    : readUtcDay(query.from, 'from');
  if (from > to) throw new InventoryError(400, 'from must be on or before to.');
  const daily = interval === 'daily';
  const months = (date) => date.getUTCFullYear() * 12 + date.getUTCMonth();
  const count = daily ? (to - from) / DAY_MS + 1 : months(to) - months(from) + 1;
  if (count > (daily ? 92 : 24)) {
    throw new InventoryError(400, daily ? 'Daily analytics supports at most 92 days.' : 'Monthly analytics supports at most 24 months.');
  }
  return {
    from, to, interval, periodCount: count, unit: daily ? 'day' : 'month',
    recentLimit: readPage(query.recentLimit, 'recentLimit', 5, 20),
  };
}

const movementCost = {
  $cond: [
    { $and: [safeWholeNumber('$quantity'), { $gt: ['$quantity', 0] }, safeWholeNumber('$unitCostPaise')] },
    { $multiply: [{ $toDecimal: { $toLong: '$quantity' } }, { $toDecimal: { $toLong: '$unitCostPaise' } }] },
    null,
  ],
};

function valueGroup(id) {
  return { $group: {
    _id: id,
    count: { $sum: 1 },
    amount: { $sum: { $ifNull: ['$movementCost', 0] } },
    invalidCount: sumWhen({ $eq: ['$movementCost', null] }),
  } };
}

function currentName(Model, bounded = false) {
  return [
    { $lookup: {
      from: Model.collection.name, localField: '_id', foreignField: '_id', as: 'display',
      pipeline: [{ $project: { name: bounded ? { $cond: [{ $eq: [{ $type: '$name' }, 'string'] }, { $substrCP: ['$name', 0, 160] }, null] } : 1 } }],
    } },
    { $set: { currentName: { $arrayElemAt: ['$display.name', 0] } } },
    { $project: { _id: 1, currentName: 1, count: 1, amount: 1, invalidCount: 1 } },
  ];
}

function reportingReference(id, enabled) {
  return enabled ? { $cond: [{ $eq: [{ $type: id }, 'objectId'] }, id, null] } : id;
}
function breakdown(Model, id, bounded = false) {
  return [valueGroup(reportingReference(id, bounded)), { $sort: { count: -1, _id: 1 } }, { $limit: BREAKDOWN_LIMIT }, ...currentName(Model, bounded)];
}
function omittedStages(id) {
  return [valueGroup(reportingReference(id, true)), { $sort: { count: -1, _id: 1 } }, { $skip: BREAKDOWN_LIMIT }, { $group: {
    _id: null, count: { $sum: '$count' }, amount: { $sum: '$amount' }, invalidCount: { $sum: '$invalidCount' }, groups: { $sum: 1 },
  } }];
}
function ranking(groups = [], omitted = [], rows = []) {
  const other = omitted[0];
  return { limit: BREAKDOWN_LIMIT, totalGroups: exactCount(groups[0]?.count),
    returnedGroups: rows.length, omittedGroups: exactCount(other?.groups),
    order: 'movement count descending, reference ascending', other: other ? acquisitionValue(other) : null };
}

function acquisitionValue(row = {}) {
  const amount = exactNumber(row.amount);
  const invalidValueCount = exactCount(row.invalidCount);
  return {
    count: exactCount(row.count),
    acquisitionCostPaise: invalidValueCount ? null : amount,
    invalidValueCount,
    valueOverflow: amount === null,
  };
}

function periodStarts(range) {
  const daily = range.interval === 'daily';
  return Array.from({ length: range.periodCount }, (_, offset) =>
    daily ? new Date(range.from.getTime() + offset * DAY_MS) : moveMonth(range.from, offset));
}

function fillTrends(range, movements, operations) {
  const key = (period, type) => period.toISOString() + '|' + type;
  const byPeriod = new Map(movements.map((row) => [key(row._id.period, row._id.type), row]));
  const operationsByPeriod = new Map(operations.map((row) => [row._id.toISOString(), exactCount(row.count)]));
  return periodStarts(range).map((date) => {
    const byType = Object.fromEntries([...movementTypes, 'Other'].map((type) => [
      type, acquisitionValue(byPeriod.get(key(date, type))),
    ]));
    return {
      period: date.toISOString().slice(0, range.interval === 'daily' ? 10 : 7),
      movementCount: exactCount(Object.values(byType).reduce((total, entry) => total + BigInt(entry.count), 0n)),
      logicalOperationCount: operationsByPeriod.get(date.toISOString()) ?? 0,
      byType,
    };
  });
}

async function movementAnalytics(range, session, options = {}) {
  const recordedAt = { $gte: range.from, $lt: new Date(range.to.getTime() + DAY_MS) };
  const period = { $dateTrunc: { date: '$recordedAt', unit: range.unit, timezone: 'UTC' } };
  const type = (allowed) => ({ $cond: [{ $in: ['$type', allowed] }, '$type', 'Other'] });
  const departmentRef = { $ifNull: ['$department', null] };
  const supplierRef = { $ifNull: [{ $arrayElemAt: ['$receiptBatch.supplier', 0] }, null] };
  const supplierStages = [{ $match: { type: 'Receipt' } }, { $lookup: {
    from: InventoryBatch.collection.name, localField: 'batch', foreignField: '_id', as: 'receiptBatch',
    pipeline: [{ $project: { supplier: 1 } }],
  } }];
  const [movement = {}] = await StockMovement.aggregate([
    { $match: { recordedAt } },
    { $set: { movementCost, analyticsType: type(movementTypes) } },
    { $facet: {
      periods: [valueGroup({ period, type: '$analyticsType' })],
      types: [valueGroup('$analyticsType')],
      ...(options.compact ? {} : {
        departments: [{ $match: { type: 'Issue' } }, ...breakdown(Department, departmentRef, options.reconcileBreakdowns)],
        suppliers: [...supplierStages, ...breakdown(Supplier, supplierRef, options.reconcileBreakdowns)],
      }),
      ...(options.reconcileBreakdowns ? {
        departmentGroups: [{ $match: { type: 'Issue' } }, valueGroup(reportingReference(departmentRef, true)), { $count: 'count' }],
        departmentOmitted: [{ $match: { type: 'Issue' } }, ...omittedStages(departmentRef)],
        supplierGroups: [...supplierStages, valueGroup(reportingReference(supplierRef, true)), { $count: 'count' }],
        supplierOmitted: [...supplierStages, ...omittedStages(supplierRef)],
      } : {}),
      ...(options.aggregateOnly ? {} : { recent: [
        { $sort: { recordedAt: -1, _id: -1 } }, { $limit: range.recentLimit },
        { $project: { movementNumber: 1, operationId: 1, type: 1, item: 1, batch: 1, department: 1, recordedAt: 1, movementCost: 1 } },
      ] }),
    } },
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));
  const [operations = {}] = await InventoryOperation.aggregate([
    { $match: { recordedAt } },
    { $facet: {
      periods: [{ $group: { _id: period, count: { $sum: 1 } } }],
      types: [{ $group: { _id: type(operationTypes), count: { $sum: 1 } } }],
      ...(options.aggregateOnly ? {} : { recent: [
        { $sort: { recordedAt: -1, _id: -1 } }, { $limit: range.recentLimit },
        { $project: { operationNumber: 1, type: 1, item: 1, recordedAt: 1, 'result.totalCostPaise': 1 } },
      ] }),
    } },
  ]).session(session).option(readOptions({ maxTimeMS: 5000 }));

  const movementTotals = new Map((movement.types ?? []).map((row) => [row._id, row]));
  const operationTotals = new Map((operations.types ?? []).map((row) => [row._id, exactCount(row.count)]));
  return {
    range: { from: range.from.toISOString().slice(0, 10), to: range.to.toISOString().slice(0, 10), interval: range.interval, timezone: 'UTC' },
    trends: fillTrends(range, movement.periods ?? [], operations.periods ?? []),
    movementTotalsByType: Object.fromEntries([...movementTypes, 'Other'].map((key) => [key, acquisitionValue(movementTotals.get(key))])),
    logicalOperationCountsByType: Object.fromEntries([...operationTypes, 'Other'].map((key) => [key, operationTotals.get(key) ?? 0])),
    breakdownLimit: BREAKDOWN_LIMIT,
    issuedByDepartment: (movement.departments ?? []).map((row) => ({
      departmentId: row._id, currentName: row.currentName ?? null, ...acquisitionValue(row),
    })),
    receivedBySupplier: (movement.suppliers ?? []).map((row) => ({
      supplierId: row._id, currentName: row.currentName ?? null, ...acquisitionValue(row),
    })),
    ...(options.reconcileBreakdowns ? { departmentRanking: ranking(movement.departmentGroups, movement.departmentOmitted, movement.departments), supplierRanking: ranking(movement.supplierGroups, movement.supplierOmitted, movement.suppliers) } : {}),
    recentMovements: (movement.recent ?? []).map(({ movementCost, ...row }) => ({
      ...row, acquisitionCostPaise: movementCost == null ? null : exactNumber(movementCost),
    })),
    recentOperations: (operations.recent ?? []).map(({ result, ...row }) => ({
      ...row, acquisitionCostPaise: result?.totalCostPaise == null ? null : exactNumber(result.totalCostPaise),
    })),
  };
}

module.exports = { readMovementRange, movementAnalytics };
