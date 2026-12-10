const ActivityLog = require('../models/ActivityLog');
const PatientLifecycleEvent = require('../models/PatientLifecycleEvent');
const InventoryBatchLifecycleEvent = require('../models/InventoryBatchLifecycleEvent');
const StockMovement = require('../models/StockMovement');
const { actions } = require('./activityCatalog');

class ActivityQueryError extends Error {}
const fail = () => { throw new ActivityQueryError('Invalid activity log filters.'); };
const numeric = (value, fallback, max) => {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) fail();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > max) fail();
  return number;
};
const day = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail();
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail();
  return date;
};

function readFilters(query) {
  if (Object.keys(query).some((key) => !['page', 'limit', 'search', 'module', 'action', 'role', 'from', 'to'].includes(key))) fail();
  if (Object.values(query).some((value) => typeof value !== 'string')) fail();
  const page = numeric(query.page, 1, 10000);
  const limit = numeric(query.limit, 20, 100);
  const { module, action, role, search, from, to } = query;
  if (module !== undefined && !Object.hasOwn(actions, module)) fail();
  if (action !== undefined && !Object.values(actions).some((entry) => Object.hasOwn(entry, action))) fail();
  if (role !== undefined && !['admin', 'doctor', 'patient'].includes(role)) fail();
  if (search !== undefined && (search.length > 80 || /[\x00-\x1f]/.test(search))) fail();
  const start = from === undefined ? undefined : day(from);
  const end = to === undefined ? undefined : day(to);
  if (start && end && start > end) fail();
  return { page, limit, module, action, role, search: search?.trim(), start, end };
}

const legacy = (collection, pipeline) => ({ $unionWith: { coll: collection, pipeline } });
const fixed = (module, action, summary, actor, timestamp, entityType, entityId) => ({
  $project: { _id: 1, sourceId: '$_id', module: { $literal: module }, action, summary,
    actor, actorRole: { $literal: 'admin' }, timestamp, entityType: { $literal: entityType }, entityId },
});

function activityPipeline(filters) {
  const patient = [fixed('Patient', '$action', { $cond: [{ $eq: ['$action', 'Archive'] }, actions.Patient.Archive, actions.Patient.Reactivate] }, '$actedBy', '$createdAt', 'Patient', '$patient'),
    { $addFields: { source: 'patientLifecycle', sourceOrder: 1 } }];
  const batch = [fixed('Inventory', '$action', { $cond: [{ $eq: ['$action', 'Quarantine'] }, actions.Inventory.Quarantine, actions.Inventory.Release] }, '$actedBy', '$recordedAt', 'InventoryBatch', '$batch'),
    { $addFields: { source: 'inventoryBatchLifecycle', sourceOrder: 2 } }];
  const stock = [
    { $sort: { recordedAt: 1, _id: 1 } },
    { $group: { _id: '$operationId', sourceId: { $first: '$_id' }, actor: { $first: '$recordedBy' },
      timestamp: { $first: '$recordedAt' }, entityId: { $first: '$item' }, type: { $first: '$type' } } },
    { $project: { sourceId: 1, actor: 1, timestamp: 1, entityId: 1, module: { $literal: 'Inventory' },
      action: { $switch: { branches: [
        { case: { $eq: ['$type', 'Receipt'] }, then: 'Receipt' },
        { case: { $eq: ['$type', 'Issue'] }, then: 'Issue' },
        { case: { $eq: ['$type', 'Disposal'] }, then: 'Disposal' },
      ], default: 'Adjustment' } }, actorRole: { $literal: 'admin' }, entityType: { $literal: 'InventoryItem' } } },
    { $addFields: { source: 'stockMovement', sourceOrder: 3,
      summary: { $switch: { branches: [
        { case: { $eq: ['$action', 'Receipt'] }, then: actions.Inventory.Receipt },
        { case: { $eq: ['$action', 'Issue'] }, then: actions.Inventory.Issue },
        { case: { $eq: ['$action', 'Disposal'] }, then: actions.Inventory.Disposal },
      ], default: actions.Inventory.Adjustment } } } },
  ];
  const match = {};
  if (filters.module) match.module = filters.module;
  if (filters.action) match.action = filters.action;
  if (filters.role) match.actorRole = filters.role;
  if (filters.start || filters.end) match.timestamp = {
    ...(filters.start ? { $gte: filters.start } : {}),
    ...(filters.end ? { $lt: new Date(filters.end.getTime() + 86400000) } : {}),
  };
  const pipeline = [
    { $project: { sourceId: '$_id', actor: 1, actorRole: 1, module: 1, action: 1, summary: 1,
      timestamp: '$recordedAt', entityType: 1, entityId: 1, source: { $literal: 'activityLog' }, sourceOrder: { $literal: 0 } } },
    legacy(PatientLifecycleEvent.collection.name, patient),
    legacy(InventoryBatchLifecycleEvent.collection.name, batch),
    legacy(StockMovement.collection.name, stock),
    { $match: match },
    { $lookup: { from: 'users', localField: 'actor', foreignField: '_id', as: 'actorRecord', pipeline: [{ $project: { name: 1, role: 1 } }] } },
    { $addFields: { actorName: { $cond: [{ $eq: ['$actorRole', 'patient'] }, 'Patient', { $ifNull: [{ $arrayElemAt: ['$actorRecord.name', 0] }, 'Unknown user'] }] } } },
  ];
  if (filters.search) {
    const pattern = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pipeline.push({ $match: { $or: ['summary', 'module', 'action', 'actorName'].map((field) => ({ [field]: { $regex: pattern, $options: 'i' } })) } });
  }
  pipeline.push({ $facet: {
    data: [{ $sort: { timestamp: -1, sourceOrder: 1, sourceId: -1 } }, { $skip: (filters.page - 1) * filters.limit },
      { $limit: filters.limit }, { $project: { _id: 0, id: { $concat: ['$source', ':', { $toString: '$sourceId' }] },
        source: 1, module: 1, action: 1, summary: 1, timestamp: 1, entityType: 1, entityId: 1,
        actor: { id: '$actor', name: '$actorName', role: '$actorRole' } } }],
    count: [{ $count: 'total' }],
  } });
  return pipeline;
}

async function readActivity(query) {
  const filters = readFilters(query);
  const [result] = await ActivityLog.aggregate(activityPipeline(filters)).option({ maxTimeMS: 10000, allowDiskUse: true });
  const total = result?.count?.[0]?.total ?? 0;
  return { data: result?.data ?? [], pagination: { page: filters.page, limit: filters.limit, total,
    totalPages: Math.ceil(total / filters.limit) } };
}

module.exports = { readFilters, activityPipeline, readActivity, ActivityQueryError };
