import { parsePaise, utcDay } from '../billing/billingApi.js';

export const stockTextLimits = { reason: 500, referenceNumber: 120, manufacturerLotNumber: 120 };
export const stockTypes = { Receipt: 'receiveStock', Issue: 'issueStock', Adjustment: 'adjustStock', Disposal: 'disposeStock' };
export const objectId = (value) => typeof value === 'string' && /^[\da-f]{24}$/i.test(value);
const safeAmount = (value) => Number.isSafeInteger(value) && value >= 0;

export function stockQuantity(text) {
  const value = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function utcCalendarDate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && utcDay(date) === text;
}

export function exactStockValue(quantity, unitCostPaise) {
  if (!safeAmount(quantity) || !safeAmount(unitCostPaise)) return null;
  const value = BigInt(quantity) * BigInt(unitCostPaise);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

export const emptyStockForm = {
  quantity: '', cost: '', manufacturerLotNumber: '', manufacturedOn: '', expiresOn: '',
  reason: '', referenceNumber: '', departmentId: '',
};

export function prepareStock(type, form, item, supplier, today = utcDay()) {
  const errors = {};
  const quantity = stockQuantity(form.quantity);
  const body = { itemId: item?._id, quantity };
  if (!objectId(item?._id) || item.isArchived !== false || typeof item.tracksExpiry !== 'boolean') {
    errors.item = 'Choose an active item with a valid expiry configuration.';
  }
  if (quantity === null) errors.quantity = 'Enter a positive whole number within the supported range.';
  const receiving = type === 'Receipt';
  for (const key of receiving ? Object.keys(stockTextLimits) : ['reason', 'referenceNumber']) {
    const text = form[key].trim();
    if (form[key].length > stockTextLimits[key] || (key === 'reason' && !text)) {
      errors[key] = key === 'reason' ? 'Enter a reason of 1 to 500 characters.' : 'Use at most 120 characters.';
    }
    if (text) body[key] = text;
  }
  if (receiving) {
    const cost = parsePaise(form.cost);
    if (!objectId(supplier?._id) || supplier.isArchived !== false) errors.supplier = 'Choose an active supplier.';
    body.supplierId = supplier?._id;
    body.unitCostPaise = cost;
    if (cost === null) errors.cost = 'Enter a non-negative INR amount with up to two decimal places.';
    else if (quantity !== null && exactStockValue(quantity, cost) === null) errors.cost = 'The total exceeds the supported amount in paise.';
    if (form.manufacturedOn && (!utcCalendarDate(form.manufacturedOn) || form.manufacturedOn > today)) {
      errors.manufacturedOn = 'Enter a valid manufacturing date on or before today (UTC).';
    }
    if ((item?.tracksExpiry && !form.expiresOn) || (form.expiresOn && (!utcCalendarDate(form.expiresOn) || form.expiresOn < today))) {
      errors.expiresOn = 'Enter a valid expiry date on or after today (UTC).';
    } else if (form.expiresOn && form.manufacturedOn && form.expiresOn < form.manufacturedOn) {
      errors.expiresOn = 'Expiry cannot be before manufacturing.';
    }
    for (const key of ['manufacturedOn', 'expiresOn']) if (form[key]) body[key] = form[key];
  } else {
    const usable = item?.stock?.usableQuantity;
    if (quantity !== null && safeAmount(usable) && quantity > usable) errors.quantity = 'Quantity exceeds the current usable stock.';
    if (form.departmentId) {
      if (!objectId(form.departmentId)) errors.departmentId = 'Choose an active department.';
      body.departmentId = form.departmentId;
    }
  }
  return { body, errors };
}

export function preparePhysicalStock(type, form, batch) {
  const quantity = stockQuantity(form.quantity);
  const errors = {};
  const increase = type === 'Adjustment' && form.direction === 'Increase';
  const before = batch?.onHandQuantity;
  const unitCost = batch?.unitCostPaise;
  const after = Number.isSafeInteger(before) && quantity !== null ? before + (increase ? quantity : -quantity) : null;
  const value = exactStockValue(quantity, unitCost);
  if (!objectId(batch?._id) || !batch.item ||
      !(batch.item.isArchived === false || (type === 'Disposal' && batch.item.isArchived === true))) {
    errors.batch = 'This operation requires a batch linked to an eligible item.';
  }
  if (batch?.currency !== 'INR' || exactStockValue(before, unitCost) === null) {
    errors.batch = 'Review the current physical quantity and acquisition cost before continuing.';
  }
  if (quantity === null) errors.quantity = 'Enter a positive safe whole number.';
  else if (!increase && after < 0) errors.quantity = 'Quantity exceeds the physical stock in this batch.';
  else if (value === null || exactStockValue(after, unitCost) === null) errors.quantity = 'The resulting quantity or acquisition value exceeds the supported range.';
  const body = { batchId: batch?._id, quantity, reason: form.reason.trim() };
  if (!body.reason || form.reason.length > 500) errors.reason = 'Enter a reason of 1 to 500 characters.';
  if (form.referenceNumber.length > 120) errors.referenceNumber = 'Use at most 120 characters.';
  if (form.referenceNumber.trim()) body.referenceNumber = form.referenceNumber.trim();
  if (type === 'Adjustment') {
    body.direction = form.direction;
    if (!['Increase', 'Decrease'].includes(body.direction)) errors.direction = 'Select Increase or Decrease.';
  }
  return { body, errors, after, value };
}
