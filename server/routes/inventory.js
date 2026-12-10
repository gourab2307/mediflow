const express = require('express');
const mongoose = require('mongoose');
const InventoryItem = require('../models/InventoryItem');
const Supplier = require('../models/Supplier');
const InventoryBatch = require('../models/InventoryBatch');
const InventoryBatchLifecycleEvent = require('../models/InventoryBatchLifecycleEvent');
const {
  batchPipeline, EXPIRY_STATUSES, AVAILABILITY_STATUSES, DEFAULT_EXPIRING_SOON_DAYS,
} = require('../inventory/batchAvailability');
const {
  InventoryError, inventoryJson, checkFields, validateId, readPage, searchPattern, prepareIndexes,
  lockRecord, rejectQuery, transactionOptions,
} = require('../inventory/common');
const mountStockRoutes = require('./inventoryStock');
const mountInventoryDashboard = require('./inventoryDashboard');
const { readExpiryThreshold, itemStockStages, itemStockResponse, stockStatuses, exactCount } = require('../inventory/stockSnapshot');
const { protect, authorize } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');

const router = express.Router();
const categories = InventoryItem.schema.path('category').enumValues;
const configurationFields = ['stockUnit', 'tracksExpiry'];

router.use(protect, authorize('admin'));

function readFields(resource, input, creating) {
  const { Model, identifier, fields, required } = resource;
  const allowed = creating ? [identifier, ...fields] : fields;
  checkFields(input, allowed, 'Provide only editable fields. SKU and supplier code are set at creation.');
  if (!Object.keys(input).length) throw new InventoryError(400, 'Provide at least one inventory field.');
  if (creating && required.some((key) => !Object.hasOwn(input, key))) {
    throw new InventoryError(400, 'Required fields: ' + required.join(', ') + '.');
  }

  const values = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'reorderLevel') {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new InventoryError(400, 'reorderLevel must be a non-negative safe integer.');
      }
      values[key] = value;
    } else if (key === 'tracksExpiry') {
      if (typeof value !== 'boolean') throw new InventoryError(400, 'tracksExpiry must be true or false.');
      values[key] = value;
    } else {
      const { maxlength, match } = Model.schema.path(key).options;
      if (typeof value !== 'string' || (maxlength && value.length > maxlength)) {
        throw new InventoryError(400, key + ' must be text' + (maxlength ? ' of at most ' + maxlength + ' characters.' : '.'));
      }
      const text = value.trim();
      const normalized = key === identifier ? text.toUpperCase() : key === 'email' ? text.toLowerCase() : text;
      if ((required.includes(key) && !normalized) || (normalized && match && !match.test(normalized))) {
        throw new InventoryError(400, key + ' has an invalid value.');
      }
      if (key === 'category' && !categories.includes(normalized)) {
        throw new InventoryError(400, 'Use a supported inventory category.');
      }
      values[key] = normalized;
    }
  }
  return values;
}

function readList(resource, query) {
  const { counter, searchFields } = resource;
  const items = counter === 'stockVersion';
  checkFields(query, ['status', 'page', 'limit', 'search', ...(items ? ['category', 'stockStatus', 'expiringSoonDays'] : [])],
    'An unsupported inventory query parameter was provided.');
  const { status = 'active', search = '', category } = query;
  if (!['active', 'archived', 'all'].includes(status)) {
    throw new InventoryError(400, 'Use status=active, status=archived or status=all.');
  }
  const filter = status === 'all' ? {} : { isArchived: status === 'archived' ? true : { $ne: true } };
  if (category !== undefined) {
    if (!categories.includes(category)) throw new InventoryError(400, 'Use a supported inventory category.');
    filter.category = category;
  }
  const pattern = searchPattern(search);
  if (pattern) {
    filter.$or = searchFields.map((key) => ({ [key]: pattern }));
  }
  const { stockStatus } = query;
  if (stockStatus !== undefined && !stockStatuses.includes(stockStatus)) {
    throw new InventoryError(400, 'Use a supported inventory stock status.');
  }
  return {
    filter, stockStatus, days: readExpiryThreshold(query.expiringSoonDays),
    page: readPage(query.page, 'page', 1, 10000), limit: readPage(query.limit, 'limit', 20, 100),
  };
}

function publicRecord(resource, document) {
  const fields = ['_id', resource.identifier, ...resource.fields, 'isArchived', 'archivedAt', 'archivedBy', 'createdBy', 'createdAt', 'updatedAt'];
  return Object.fromEntries(fields.filter((key) => document[key] !== undefined).map((key) => [key, document[key]]));
}

async function readRecord(resource, id, session) {
  const record = await resource.Model.findById(id).session(session).lean();
  if (!record) throw new InventoryError(404, resource.label + ' not found.');
  return record;
}

function requireActive(resource, record) {
  if (record.isArchived === true) throw new InventoryError(409, 'Reactivate the ' + resource.label.toLowerCase() + ' before editing it.');
}

async function writeRecord(resource, filter, changes, session) {
  return resource.Model.findOneAndUpdate(filter, changes, {
    returnDocument: 'after', runValidators: true, session,
  }).lean();
}

function activityKind(resource) { return resource.counter === 'stockVersion' ? 'Item' : 'Supplier'; }
function activityEntity(resource) { return resource.counter === 'stockVersion' ? 'InventoryItem' : 'Supplier'; }

async function updateItemConfiguration(resource, id, values, actor) {
  return mongoose.connection.transaction(async (session) => {
    const record = await readRecord(resource, id, session);
    requireActive(resource, record);
    if (Object.entries(values).every(([key, value]) => record[key] === value)) return record;
    const changing = configurationFields.some((key) => Object.hasOwn(values, key) && record[key] !== values[key]);
    if (changing) {
      await lockRecord(resource, record, session);
      if (await InventoryBatch.exists({ item: record._id }).session(session)) {
        throw new InventoryError(409, 'Stock unit and expiry tracking cannot change after the first batch is recorded.');
      }
    }
    const updated = await writeRecord(resource, { _id: record._id }, { $set: values }, session);
    await recordMutation(actor, 'Inventory', activityKind(resource) + 'Update', activityEntity(resource), updated._id, session);
    return updated;
  }, transactionOptions);
}

async function changeArchiveState(resource, id, archive, actor) {
  return mongoose.connection.transaction(async (session) => {
    const record = await readRecord(resource, id, session);
    if ((record.isArchived === true) === archive) return record;

    await lockRecord(resource, record, session);
    if (archive && resource.counter === 'stockVersion') {
      const blockerCount = await InventoryBatch.countDocuments({
        item: record._id, onHandQuantity: { $gt: 0 },
      }).session(session);
      if (blockerCount > 0) {
        throw new InventoryError(409, 'Clear physical stock from all batches before archiving this item. Expired and quarantined stock also counts.', { blockerCount });
      }
    }
    const changes = archive
      ? { $set: { isArchived: true, archivedAt: new Date(), archivedBy: actor._id } }
      : { $set: { isArchived: false }, $unset: { archivedAt: 1, archivedBy: 1 } };
    const updated = await writeRecord(resource, { _id: record._id }, changes, session);
    await recordMutation(actor, 'Inventory', activityKind(resource) + (archive ? 'Archive' : 'Reactivate'), activityEntity(resource), updated._id, session);
    return updated;
  }, transactionOptions);
}

function registerResource(resource) {
  const { Model, path, label, identifier, counter } = resource;
  const ensureIndexes = prepareIndexes(Model, [{ [identifier]: 1 }]);

  router.post(path, inventoryJson(true), async (req, res) => {
    rejectQuery(req.query);
    const values = readFields(resource, req.body, true);
    await ensureIndexes();
    const record = await mongoose.connection.transaction(async (session) => {
      const [created] = await Model.create([{ ...values, createdBy: req.user._id }], { session });
      await recordMutation(req.user, 'Inventory', activityKind(resource) + 'Create', activityEntity(resource), created._id, session);
      return created;
    }, transactionOptions);
    return res.status(201).json({ success: true, message: label + ' created successfully.', data: publicRecord(resource, record) });
  });

  router.get(path, async (req, res) => {
    const now = new Date();
    const { filter, stockStatus, days, page, limit } = readList(resource, req.query);
    const items = counter === 'stockVersion';
    const stock = items ? itemStockStages(now, days) : [];
    const pipeline = [
      { $match: filter },
      ...(stockStatus ? [...stock, { $match: { stockStatus } }] : []),
      { $facet: {
        data: [{ $sort: { name: 1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
          ...(!stockStatus ? stock : []), { $unset: counter }],
        count: [{ $count: 'total' }],
      } },
    ];
    const query = Model.aggregate(pipeline);
    const [result] = items ? await query.readConcern('snapshot').option({ maxTimeMS: 5000 }) : await query;
    const data = (result?.data ?? []).map((record) => ({
      ...publicRecord(resource, record), ...(items ? { stock: itemStockResponse(record) } : {}),
    }));
    const total = exactCount(result?.count?.[0]?.total);
    return res.status(200).json({
      success: true, count: data.length, data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      ...(items ? { asOf: now, expiringSoonDays: days } : {}),
    });
  });

  router.get(path + '/:id', async (req, res) => {
    validateId(req.params.id);
    if (counter !== 'stockVersion') {
      rejectQuery(req.query);
      const record = await readRecord(resource, req.params.id, null);
      return res.status(200).json({ success: true, data: publicRecord(resource, record) });
    }
    const now = new Date();
    checkFields(req.query, ['expiringSoonDays'], 'Item details accept only expiringSoonDays.');
    const days = readExpiryThreshold(req.query.expiringSoonDays);
    const [record] = await Model.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.params.id) } }, ...itemStockStages(now, days),
    ]).readConcern('snapshot').option({ maxTimeMS: 5000 });
    if (!record) throw new InventoryError(404, label + ' not found.');
    return res.status(200).json({
      success: true, data: { ...publicRecord(resource, record), stock: itemStockResponse(record) },
      asOf: now, expiringSoonDays: days,
    });
  });

  router.put(path + '/:id', inventoryJson(true), async (req, res) => {
    rejectQuery(req.query);
    const { id } = req.params;
    validateId(id);
    const values = readFields(resource, req.body, false);
    await ensureIndexes();

    let record;
    if (counter === 'stockVersion' && configurationFields.some((key) => Object.hasOwn(values, key))) {
      record = await updateItemConfiguration(resource, id, values, req.user);
    } else {
      record = await mongoose.connection.transaction(async (session) => {
        const current = await readRecord(resource, id, session);
        requireActive(resource, current);
        if (Object.entries(values).every(([key, value]) => current[key] === value)) return current;
        const updated = await writeRecord(resource, { _id: id, isArchived: { $ne: true } }, { $set: values }, session);
        if (updated) await recordMutation(req.user, 'Inventory', activityKind(resource) + 'Update', activityEntity(resource), updated._id, session);
        return updated;
      }, transactionOptions);
      if (!record) {
        const current = await readRecord(resource, id, null);
        requireActive(resource, current);
        throw new InventoryError(409, label + ' changed. Refresh the record and try again.');
      }
    }
    return res.status(200).json({ success: true, message: label + ' updated successfully.', data: publicRecord(resource, record) });
  });

  function lifecycle(archive) {
    return async (req, res) => {
      rejectQuery(req.query);
      validateId(req.params.id);
      checkFields(req.body === undefined ? {} : req.body, [], 'This inventory endpoint does not accept body fields.');
      await ensureIndexes();
      const record = await changeArchiveState(resource, req.params.id, archive, req.user);
      return res.status(200).json({
        success: true, message: label + (archive ? ' archived successfully.' : ' reactivated successfully.'),
        data: publicRecord(resource, record),
      });
    };
  }

  router.delete(path + '/:id', inventoryJson(false), lifecycle(true));
  router.patch(path + '/:id/reactivate', inventoryJson(false), lifecycle(false));
}

const itemResource = {
  Model: InventoryItem, path: '/items', label: 'Inventory item', identifier: 'sku', counter: 'stockVersion',
  fields: ['name', 'category', 'stockUnit', 'manufacturer', 'description', 'reorderLevel', 'tracksExpiry'],
  required: ['name', 'sku', 'category', 'stockUnit'],
  searchFields: ['name', 'sku', 'manufacturer'],
};
registerResource(itemResource);
registerResource({
  Model: Supplier, path: '/suppliers', label: 'Supplier', identifier: 'code', counter: 'lifecycleVersion',
  fields: ['name', 'contactPerson', 'email', 'phone', 'address', 'notes'],
  required: ['name', 'code'],
  searchFields: ['name', 'code', 'contactPerson', 'email', 'phone'],
});

const batchProjection = { $project: {
  batchNumber: 1, manufacturerLotNumber: 1, manufacturedOn: 1, expiresOn: 1, receivedAt: 1,
  receivedQuantity: 1, usableQuantity: 1, currency: 1, remainingCostPaise: 1,
  onHandQuantity: { $cond: ['$validQuantity', '$onHandQuantity', null] },
  unitCostPaise: { $cond: ['$validCost', '$unitCostPaise', null] },
  isQuarantined: 1, quarantinedAt: 1, quarantinedBy: 1, quarantineReason: 1, expiryStatus: 1, availability: 1,
  itemId: '$item', supplierId: '$supplier', item: { $ifNull: ['$itemDetails', null] },
  supplier: { $ifNull: ['$supplierDetails', null] },
} };

async function listBatches(req, res, itemId) {
  const now = new Date();
  const query = req.query;
  checkFields(query, [
    'search', 'supplierId', 'expiryStatus', 'quarantined', 'availability', 'page', 'limit', 'expiringSoonDays',
    ...(itemId ? [] : ['itemId']),
  ], 'An unsupported batch query parameter was provided.');
  const { expiryStatus, quarantined, availability } = query;
  const search = searchPattern(query.search);
  const days = readExpiryThreshold(query.expiringSoonDays);
  const page = readPage(query.page, 'page', 1, 10000);
  const limit = readPage(query.limit, 'limit', 20, 100);
  const filter = {};
  for (const [key, value] of [['item', itemId ?? query.itemId], ['supplier', query.supplierId]]) {
    if (value === undefined) continue;
    validateId(value);
    filter[key] = new mongoose.Types.ObjectId(value);
  }
  if (quarantined !== undefined) {
    if (!['true', 'false'].includes(quarantined)) throw new InventoryError(400, 'Use quarantined=true or quarantined=false.');
    filter.isQuarantined = quarantined === 'true';
  }
  if (expiryStatus !== undefined && !EXPIRY_STATUSES.includes(expiryStatus)) {
    throw new InventoryError(400, 'Use a supported expiry classification.');
  }
  if (availability !== undefined && !AVAILABILITY_STATUSES.includes(availability)) {
    throw new InventoryError(400, 'Use a supported availability classification.');
  }
  if (itemId && !await InventoryItem.exists({ _id: itemId })) throw new InventoryError(404, 'Inventory item not found.');

  const [result] = await InventoryBatch.aggregate([
    ...batchPipeline(filter, search, now, days),
    { $match: { ...(expiryStatus ? { expiryStatus } : {}), ...(availability ? { availability } : {}) } },
    { $facet: {
      data: [{ $sort: { receivedAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, batchProjection],
      count: [{ $count: 'total' }],
    } },
  ]);
  const data = result?.data ?? [];
  const total = result?.count?.[0]?.total ?? 0;
  return res.status(200).json({
    success: true, count: data.length, data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    asOf: now, expiringSoonDays: days,
  });
}

async function batchDetail(id, now, days, session = null) {
  const [batch] = await InventoryBatch.aggregate([
    ...batchPipeline({ _id: new mongoose.Types.ObjectId(id) }, null, now, days), batchProjection,
  ]).session(session);
  if (!batch) throw new InventoryError(404, 'Inventory batch not found.');
  return batch;
}

router.get('/batches', (req, res) => listBatches(req, res));
router.get('/items/:id/batches', (req, res) => listBatches(req, res, req.params.id));
router.get('/batches/:id', async (req, res) => {
  const now = new Date();
  validateId(req.params.id);
  checkFields(req.query, ['expiringSoonDays'], 'This batch endpoint accepts only expiringSoonDays.');
  const days = readExpiryThreshold(req.query.expiringSoonDays);
  const data = await batchDetail(req.params.id, now, days);
  return res.status(200).json({ success: true, data, asOf: now, expiringSoonDays: days });
});

function quarantineAction(quarantine) {
  return async (req, res) => {
    const now = new Date();
    rejectQuery(req.query);
    const { id } = req.params;
    validateId(id);
    checkFields(req.body, ['reason'], 'Provide only a reason for the quarantine change.');
    const { reason } = req.body;
    if (typeof reason !== 'string' || reason.length > 500 || !reason.trim()) {
      throw new InventoryError(400, 'Provide a reason of 1 to 500 characters.');
    }
    const days = DEFAULT_EXPIRING_SOON_DAYS;
    const data = await mongoose.connection.transaction(async (session) => {
      const batch = await InventoryBatch.findById(id).session(session).lean();
      if (!batch) throw new InventoryError(404, 'Inventory batch not found.');
      if (!mongoose.isObjectIdOrHexString(batch.item)) throw new InventoryError(409, 'Batch item reference is invalid.');
      const item = await InventoryItem.findById(batch.item).session(session).lean();
      if (!item) throw new InventoryError(409, 'The inventory item linked to this batch is missing.');
      if (batch.isQuarantined === quarantine) return batchDetail(id, now, days, session);
      if (item.isArchived !== false) throw new InventoryError(409, 'The linked inventory item must be active to change quarantine.');
      await lockRecord(itemResource, item, session);

      if (!Number.isSafeInteger(batch.onHandQuantity) || batch.onHandQuantity <= 0) {
        throw new InventoryError(409, 'Quarantine changes require a batch with positive physical stock.');
      }
      // Only a true quarantine can be released. A legacy missing flag can be
      // put on hold for review, but cannot be released straight into stock.
      if (!quarantine && batch.isQuarantined !== true) {
        throw new InventoryError(409, 'Review the invalid quarantine state before releasing this batch.');
      }
      const change = quarantine
        ? { $set: { isQuarantined: true, quarantinedAt: now, quarantinedBy: req.user._id, quarantineReason: reason.trim() } }
        : { $set: { isQuarantined: false }, $unset: { quarantinedAt: 1, quarantinedBy: 1, quarantineReason: 1 } };
      const result = await InventoryBatch.updateOne({ _id: batch._id }, change, { runValidators: true, session });
      if (result.matchedCount !== 1) throw new InventoryError(409, 'Inventory batch changed. Refresh the record and try again.');
      await InventoryBatchLifecycleEvent.create([{
        batch: batch._id, item: item._id, actedBy: req.user._id, action: quarantine ? 'Quarantine' : 'Release',
        reason: reason.trim(), recordedAt: now,
      }], { session });
      return batchDetail(id, now, days, session);
    }, transactionOptions);
    return res.status(200).json({
      success: true, message: quarantine ? 'Inventory batch is quarantined.' : 'Inventory batch is released from quarantine.',
      data, asOf: now, expiringSoonDays: days,
    });
  };
}

router.patch('/batches/:id/quarantine', inventoryJson(true), quarantineAction(true));
router.patch('/batches/:id/release', inventoryJson(true), quarantineAction(false));

mountStockRoutes(router);
mountInventoryDashboard(router);

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof InventoryError) {
    return res.status(error.status).json({ success: false, message: error.message, ...error.details });
  }
  if (error.code === 11000) {
    return res.status(409).json({ success: false, message: 'That SKU or supplier code is already in use.' });
  }
  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return res.status(400).json({ success: false, message: 'Invalid inventory data.' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Inventory requests are limited to 16 KB.' });
  }
  if (['entity.parse.failed', 'request.size.invalid', 'request.aborted'].includes(error.type)) {
    return res.status(400).json({ success: false, message: 'Provide a valid JSON inventory request.' });
  }
  if (['encoding.unsupported', 'charset.unsupported'].includes(error.type)) {
    return res.status(415).json({ success: false, message: 'The request encoding is not supported.' });
  }
  if (error.code === 50 || error.hasErrorLabel?.('TransientTransactionError') || error.hasErrorLabel?.('UnknownTransactionCommitResult') ||
      ['MongoServerSelectionError', 'MongooseServerSelectionError', 'MongoNetworkError'].includes(error.name)) {
    return res.status(503).json({ success: false, message: 'Inventory is temporarily unavailable. Refresh the record and try again.' });
  }
  console.error('Inventory request failed.');
  return res.status(500).json({ success: false, message: 'Unable to complete the inventory request.' });
});

module.exports = router;
