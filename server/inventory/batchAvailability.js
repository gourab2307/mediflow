const InventoryItem = require('../models/InventoryItem');
const Supplier = require('../models/Supplier');

const DAY_MS = 86_400_000;
const DEFAULT_EXPIRING_SOON_DAYS = 30;
const MAX_EXPIRING_SOON_DAYS = 365;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const EXPIRY_STATUSES = ['Not Tracked', 'Valid', 'Expiring Soon', 'Expired', 'Missing Required Expiry'];
const AVAILABILITY_STATUSES = ['Available', 'Depleted', 'Quarantined', 'Expired', 'Unavailable'];

function safeWholeNumber(path) {
  return {
    $cond: [
      { $in: [{ $type: path }, ['int', 'long', 'double']] },
      { $and: [{ $gte: [path, 0] }, { $lte: [path, MAX_SAFE] }, { $eq: [path, { $trunc: path }] }] },
      false,
    ],
  };
}

// Expects itemDetails and supplierDetails objects joined by the caller.
// Use the same stages before filtering stock for future issues or analytics.
function batchAvailabilityStages(now, expiringSoonDays = DEFAULT_EXPIRING_SOON_DAYS) {
  if (!Number.isFinite(now?.getTime()) || !Number.isSafeInteger(expiringSoonDays) ||
      expiringSoonDays < 0 || expiringSoonDays > MAX_EXPIRING_SOON_DAYS) {
    throw new RangeError('Invalid batch classification date or expiry threshold.');
  }
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const threshold = new Date(today.getTime() + expiringSoonDays * DAY_MS);

  return [
    {
      $set: {
        validQuantity: safeWholeNumber('$onHandQuantity'),
        validCost: safeWholeNumber('$unitCostPaise'),
        validExpiry: {
          $cond: [
            { $eq: [{ $type: '$expiresOn' }, 'date'] },
            { $eq: ['$expiresOn', { $dateTrunc: { date: '$expiresOn', unit: 'day', timezone: 'UTC' } }] },
            false,
          ],
        },
      },
    },
    {
      $set: {
        batchValue: {
          $cond: [
            { $and: ['$validQuantity', '$validCost', { $eq: ['$currency', 'INR'] }] },
            // Convert through Long so all safe integer paise survive conversion from Double.
            { $multiply: [{ $toDecimal: { $toLong: '$onHandQuantity' } }, { $toDecimal: { $toLong: '$unitCostPaise' } }] },
            null,
          ],
        },
        expiryStatus: {
          $switch: {
            branches: [
              { case: { $and: [
                { $eq: ['$itemDetails.tracksExpiry', false] },
                { $in: [{ $type: '$expiresOn' }, ['missing', 'null']] },
              ] }, then: 'Not Tracked' },
              { case: { $eq: ['$validExpiry', false] }, then: 'Missing Required Expiry' },
              { case: { $lt: ['$expiresOn', today] }, then: 'Expired' },
              { case: { $lte: ['$expiresOn', threshold] }, then: 'Expiring Soon' },
            ],
            default: 'Valid',
          },
        },
      },
    },
    {
      $set: {
        remainingCostPaise: {
          $cond: [
            { $and: [{ $ne: ['$batchValue', null] }, { $lte: ['$batchValue', MAX_SAFE] }] },
            { $toDouble: '$batchValue' },
            null,
          ],
        },
      },
    },
    {
      $set: {
        availability: {
          $switch: {
            branches: [
              { case: { $eq: ['$validQuantity', false] }, then: 'Unavailable' },
              { case: { $eq: ['$onHandQuantity', 0] }, then: 'Depleted' },
              { case: { $eq: ['$isQuarantined', true] }, then: 'Quarantined' },
              { case: { $eq: ['$expiryStatus', 'Expired'] }, then: 'Expired' },
              { case: { $and: [
                { $eq: ['$isQuarantined', false] },
                { $eq: ['$itemDetails.isArchived', false] },
                { $eq: [{ $type: '$itemDetails.tracksExpiry' }, 'bool'] },
                { $eq: [{ $type: '$supplierDetails._id' }, 'objectId'] },
                { $ne: ['$remainingCostPaise', null] },
                { $ne: ['$expiryStatus', 'Missing Required Expiry'] },
              ] }, then: 'Available' },
            ],
            default: 'Unavailable',
          },
        },
      },
    },
    { $set: { usableQuantity: { $cond: [{ $eq: ['$availability', 'Available'] }, '$onHandQuantity', 0] } } },
  ];
}

function batchPipeline(filter, search, now, days) {
  return [
    { $match: filter },
    { $lookup: {
      from: InventoryItem.collection.name, localField: 'item', foreignField: '_id', as: 'itemDetails',
      pipeline: [{ $project: { name: 1, sku: 1, category: 1, stockUnit: 1, tracksExpiry: 1, isArchived: 1 } }],
    } },
    { $unwind: { path: '$itemDetails', preserveNullAndEmptyArrays: true } },
    ...(search ? [{ $match: { $or: ['batchNumber', 'manufacturerLotNumber', 'itemDetails.name', 'itemDetails.sku']
      .map((key) => ({ [key]: search })) } }] : []),
    { $lookup: {
      from: Supplier.collection.name, localField: 'supplier', foreignField: '_id', as: 'supplierDetails',
      pipeline: [{ $project: { name: 1, code: 1, isArchived: 1 } }],
    } },
    { $unwind: { path: '$supplierDetails', preserveNullAndEmptyArrays: true } },
    ...batchAvailabilityStages(now, days),
  ];
}

module.exports = {
  batchAvailabilityStages, batchPipeline, safeWholeNumber,
  EXPIRY_STATUSES, AVAILABILITY_STATUSES, DEFAULT_EXPIRING_SOON_DAYS, MAX_EXPIRING_SOON_DAYS,
};
