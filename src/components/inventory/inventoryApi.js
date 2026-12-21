import { API_BASE_URL } from '../../api/config.js';
import { useCallback, useEffect, useState } from 'react';
import { useDebouncedValue } from '../billing/billingApi.js';

const API_URL = API_BASE_URL + '/api';
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const nullableCount = (value) => value === null || count(value);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const date = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const optionalText = (value) => value == null || typeof value === 'string';

export const summaryFields = [
  'activeItemCount', 'lowStockItemCount', 'outOfStockItemCount', 'activeSupplierCount',
  'expiringSoonBatchCount', 'expiredBatchCount', 'quarantinedBatchCount',
];

export const movementTypes = ['Receipt', 'Issue', 'Adjustment Increase', 'Adjustment Decrease', 'Disposal', 'Other'];

export const alertTypes = {
  'out-of-stock': { label: 'Out of stock', tone: 'danger' },
  'low-stock': { label: 'Low stock', tone: 'warn' },
  expired: { label: 'Expired', tone: 'danger' },
  quarantined: { label: 'Quarantined', tone: 'violet' },
  'missing-expiry': { label: 'Missing required expiry', tone: 'warn' },
  unavailable: { label: 'Unavailable stock', tone: 'info' },
  'expiring-soon': { label: 'Expiring soon', tone: 'warn' },
};

function valuation(value) {
  return object(value) && value.currency === 'INR' && nullableCount(value.physicalCostPaise) &&
    nullableCount(value.usableCostPaise) && Array.isArray(value.incompleteFields) && Array.isArray(value.overflowingFields);
}

function paged(result, validate) {
  return Array.isArray(result.data) && result.data.every(validate) && object(result.pagination) &&
    ['page', 'limit', 'total', 'totalPages'].every((key) => count(result.pagination[key])) &&
    result.pagination.page > 0 && result.pagination.limit > 0 && result.data.length <= result.pagination.limit;
}

function alert(row) {
  if (!object(row) || !Object.hasOwn(alertTypes, row.type)) return false;
  if (row.type === 'out-of-stock' || row.type === 'low-stock') {
    return id(row.itemId) && typeof row.name === 'string' && optionalText(row.stockUnit) &&
      ['usableQuantity', 'reorderThreshold', 'shortfall'].every((key) => nullableCount(row[key]));
  }
  return id(row.batchId) && typeof row.batchNumber === 'string' && (row.expiresOn === null || date(row.expiresOn)) &&
    optionalText(row.item?.name);
}

function analytics(result) {
  const data = result.data;
  if (!object(data) || data.currency !== 'INR' || !object(data.range)) return false;
  const { interval, from, to } = data.range;
  const daily = interval === 'daily';
  const periodPattern = daily ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}$/;
  return (daily || interval === 'monthly') && date(from) && date(to) &&
    Array.isArray(data.currentByCategory) && data.currentByCategory.every((row) =>
      object(row) && typeof row.category === 'string' && count(row.activeItemCount) && valuation(row.valuation)) &&
    Array.isArray(data.trends) && data.trends.length <= (daily ? 92 : 24) && data.trends.every((row) =>
      object(row) && periodPattern.test(row.period) && date(row.period) &&
      count(row.movementCount) && count(row.logicalOperationCount) && object(row.byType) &&
      movementTypes.every((type) => object(row.byType[type]) && nullableCount(row.byType[type].acquisitionCostPaise)));
}

function movement(row) {
  return object(row) && id(row._id) && typeof row.operationId === 'string' && typeof row.type === 'string' &&
    count(row.quantity) && date(row.recordedAt) && optionalText(row.currentItem?.name) &&
    optionalText(row.currentBatch?.batchNumber) && optionalText(row.batchId);
}

const record = (row) => object(row) && id(row._id);
const itemRecord = (row) => record(row) && ['name', 'sku', 'category', 'stockUnit'].every((key) =>
  typeof row[key] === 'string') && optionalText(row.manufacturer) && optionalText(row.description);
const itemStock = (row) => itemRecord(row) && object(row.stock) && count(row.stock.batchCount) &&
  typeof row.stock.stockStatus === 'string' && valuation(row.stock.valuation) &&
  ['physicalOnHandQuantity', 'usableQuantity', 'unavailableQuantity'].every((key) => nullableCount(row.stock[key]));
const batchPreview = (row) => record(row) && typeof row.batchNumber === 'string' &&
  typeof row.availability === 'string' && nullableCount(row.onHandQuantity);
const batchRecord = (row) => batchPreview(row) && typeof row.expiryStatus === 'string' &&
  optionalText(row.manufacturerLotNumber) && optionalText(row.quarantineReason) &&
  optionalText(row.item?.name) && optionalText(row.item?.sku) && optionalText(row.item?.category) &&
  optionalText(row.item?.stockUnit) && optionalText(row.supplier?.name) && optionalText(row.supplier?.code);
const supplierRecord = (row) => record(row) && typeof row.name === 'string' && typeof row.code === 'string' &&
  ['contactPerson', 'email', 'phone', 'address', 'notes'].every((key) => optionalText(row[key]));
const departmentRecord = (row) => record(row) && typeof row.name === 'string';

function operation(row) {
  if (!record(row) || !/^OP-[A-F\d]{32}$/i.test(row.operationNumber) ||
    !['Receipt', 'Issue', 'Adjustment', 'Disposal'].includes(row.type) || !id(row.item) || !id(row.recordedBy) ||
    !date(row.recordedAt) || !count(row.requestedQuantity) || row.requestedQuantity < 1) return false;
  const { result } = row;
  if (!object(result) || result.currency !== 'INR' || !count(result.totalCostPaise) ||
    result.allocatedQuantity !== row.requestedQuantity || !Array.isArray(result.allocations) ||
    !result.allocations.length || result.allocations.length > 25) return false;
  return result.allocations.every((allocation) => object(allocation) && id(allocation.batch) &&
    typeof allocation.batchNumber === 'string' && typeof allocation.movementNumber === 'string' &&
    ['quantity', 'quantityBefore', 'quantityAfter', 'unitCostPaise', 'valuePaise'].every((key) => count(allocation[key]))) &&
    result.allocations.reduce((total, allocation) => total + BigInt(allocation.quantity), 0n) === BigInt(result.allocatedQuantity) &&
    result.allocations.reduce((total, allocation) => total + BigInt(allocation.valuePaise), 0n) === BigInt(result.totalCostPaise);
}

const stockResponse = (r) => typeof r.replayed === 'boolean' && operation(r.data);
const read = {
  departments: { path: '/departments', outsideInventory: true,
    validate: (r) => Array.isArray(r.data) && r.data.every(departmentRecord) },
  summary: { path: '/summary', validate: (r) => date(r.asOf) && count(r.expiringSoonDays) && object(r.data) &&
    summaryFields.every((key) => count(r.data[key])) && valuation(r.data.valuation) },
  analytics: { path: '/analytics', validate: analytics },
  alerts: { path: '/alerts', validate: (r) => count(r.expiringSoonDays) && paged(r, alert) },
  items: { path: '/items', validate: (r) => paged(r, itemStock) },
  item: { path: '/items', detail: true, validate: (r) => itemStock(r.data) },
  itemBatches: { path: '/items', detail: true, suffix: '/batches', validate: (r) => paged(r, batchPreview) },
  batches: { path: '/batches', validate: (r) => paged(r, batchRecord) },
  batch: { path: '/batches', detail: true, validate: (r) => batchRecord(r.data) },
  suppliers: { path: '/suppliers', validate: (r) => paged(r, supplierRecord) },
  supplier: { path: '/suppliers', detail: true, validate: (r) => supplierRecord(r.data) },
  supplierBatches: { path: '/batches', validate: (r) => paged(r, (batch) => batchPreview(batch) &&
    optionalText(batch.item?.name) && optionalText(batch.item?.sku) && optionalText(batch.item?.stockUnit) &&
    optionalText(batch.manufacturerLotNumber) && typeof batch.expiryStatus === 'string') },
  movement: { path: '/movements', detail: true, validate: (r) => movement(r.data) },
  movements: { path: '/movements', validate: (r) => paged(r, movement) },
  operation: { path: '/operations', detail: true, validate: (r) => operation(r.data) },
};

const writes = {
  adjustStock: { path: '/stock/adjust', method: 'POST', validate: stockResponse, stock: true },
  disposeStock: { path: '/stock/dispose', method: 'POST', validate: stockResponse, stock: true },
  receiveStock: { path: '/stock/receive', method: 'POST', validate: stockResponse, stock: true },
  issueStock: { path: '/stock/issue', method: 'POST', validate: stockResponse, stock: true },
  createItem: { path: '/items', method: 'POST', validate: (r) => itemRecord(r.data) },
  updateItem: { path: '/items', method: 'PUT', detail: true, validate: (r) => itemRecord(r.data) },
  archiveItem: { path: '/items', method: 'DELETE', detail: true, validate: (r) => itemRecord(r.data) && r.data.isArchived === true },
  reactivateItem: { path: '/items', method: 'PATCH', detail: true, suffix: '/reactivate',
    validate: (r) => itemRecord(r.data) && r.data.isArchived === false },
  createSupplier: { path: '/suppliers', method: 'POST', validate: (r) => supplierRecord(r.data) },
  updateSupplier: { path: '/suppliers', method: 'PUT', detail: true, validate: (r) => supplierRecord(r.data) },
  archiveSupplier: { path: '/suppliers', method: 'DELETE', detail: true, validate: (r) => supplierRecord(r.data) && r.data.isArchived === true },
  reactivateSupplier: { path: '/suppliers', method: 'PATCH', detail: true, suffix: '/reactivate',
    validate: (r) => supplierRecord(r.data) && r.data.isArchived === false },
  quarantineBatch: { path: '/batches', method: 'PATCH', detail: true, suffix: '/quarantine',
    validate: (r) => batchRecord(r.data) && r.data.isQuarantined === true },
  releaseBatch: { path: '/batches', method: 'PATCH', detail: true, suffix: '/release',
    validate: (r) => batchRecord(r.data) && r.data.isQuarantined === false },
};

// These responses are explicit input rejections or domain errors that abort the
// current transaction. Unknown outcomes and idempotency conflicts stay pending.
const stockRejections = {
  'The request exceeds the physical stock in this batch.': 409,
  'The batch quantity or acquisition cost needs review.': 409,
  'The resulting quantity exceeds the safe integer range.': 409,
  'Inventory batch not found.': 404,
  'Provide a JSON inventory request body.': 400,
  'Provide a valid JSON inventory request.': 400,
  'Provide only fields supported for this stock operation.': 400,
  'Invalid inventory record ID.': 400,
  'quantity must be a positive safe integer.': 400,
  'unitCostPaise must be a non-negative safe integer.': 400,
  'reason must be non-empty text of at most 500 characters.': 400,
  'referenceNumber must be text of at most 120 characters.': 400,
  'manufacturerLotNumber must be text of at most 120 characters.': 400,
  'manufacturedOn must be a real UTC calendar date in YYYY-MM-DD format.': 400,
  'expiresOn must be a real UTC calendar date in YYYY-MM-DD format.': 400,
  'There is not enough usable stock to fill the request.': 409,
  'The request cannot be filled within the batch allocation limit.': 409,
  'The inventory item must be active for this stock operation.': 409,
  'Stock receipts require an active supplier.': 409,
  'The destination department must be active.': 409,
  'The item expiry configuration is invalid.': 409,
  'Batch valuation exceeds the safe integer range in paise.': 409,
  'The combined acquisition value exceeds the safe integer range in paise.': 409,
  'Inventory item not found.': 404,
  'Supplier not found.': 404,
  'Destination department not found.': 404,
  'An expiry date is required for this item.': 400,
  'Manufacturing date cannot be in the future.': 400,
  'Expiry date cannot be before manufacturing date.': 400,
  'An already-expired batch cannot be received.': 400,
};

// Only expose the inventory conflicts this client can help the administrator resolve.
const conflictMessages = {
  'That SKU or supplier code is already in use.': ['duplicateSku', 'This SKU is already in use, including by archived items.'],
  'Stock unit and expiry tracking cannot change after the first batch is recorded.':
    ['batchHistory', 'A batch has been recorded. Stock unit and expiry tracking are locked.'],
  'Reactivate the inventory item before editing it.': ['archived', 'Reactivate this item before editing it.'],
  'Reactivate the supplier before editing it.': ['archived', 'Reactivate this supplier before editing it.'],
  'The linked inventory item must be active to change quarantine.': ['batchState', 'The linked inventory item must be active to change quarantine.'],
  'The inventory item linked to this batch is missing.': ['batchState', 'The inventory item linked to this batch is missing.'],
  'Quarantine changes require a batch with positive physical stock.': ['batchState', 'Quarantine changes require a batch with positive physical stock.'],
  'Review the invalid quarantine state before releasing this batch.': ['batchState', 'The quarantine state needs review before this batch can be released.'],
  'Clear physical stock from all batches before archiving this item. Expired and quarantined stock also counts.':
    ['physicalStock', 'Clear physical stock from all batches before archiving. Expired and quarantined stock also counts.'],
};

export class InventoryRequestError extends Error {
  constructor(message, { status, code, blockerCount, uncertain = false, stockRejected = false, stockDetails } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.blockerCount = blockerCount;
    this.uncertain = uncertain;
    this.stockRejected = stockRejected;
    this.stockDetails = stockDetails;
  }
}

export async function inventoryRequest(token, resource, { identifier, params, body: input, serializedBody, signal } = {}) {
  const { path, detail, suffix = '', method, validate, stock, outsideInventory } = read[resource] ?? writes[resource];
  const writing = Boolean(method);
  const payload = stock ? serializedBody : JSON.stringify(method === 'PATCH' ? input ?? {} : input);
  const search = new URLSearchParams(Object.entries(params ?? {}).filter(([, value]) => value !== '' && value != null));
  const url = API_URL + (outsideInventory ? '' : '/inventory') + path +
    (detail ? '/' + encodeURIComponent(identifier) : '') + suffix + (search.size ? '?' + search : '');
  const timeout = AbortSignal.timeout(20000);
  let response;
  let body;
  try {
    response = await fetch(url, {
      method: method ?? 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json',
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: payload,
      cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    body = await response.json().catch(() => null);
    signal?.throwIfAborted();
    timeout.throwIfAborted();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new InventoryRequestError(timeout.aborted ? 'Inventory took too long to respond. Try again.' :
      'Could not reach Inventory. Check your connection and try again.', { uncertain: writing });
  }
  if (!response.ok) {
    if (stock) {
      const rejected = body?.success === false && typeof body.message === 'string' &&
        Object.hasOwn(stockRejections, body.message) && stockRejections[body.message] === response.status;
      const stockDetails = rejected ? Object.fromEntries(['requestedQuantity', 'availableQuantity', 'availableWithinLimit', 'maxBatches', 'onHandQuantity']
        .filter((key) => count(body[key])).map((key) => [key, body[key]])) : undefined;
      throw new InventoryRequestError(rejected ? body.message : 'Inventory could not confirm this stock operation.', {
        status: response.status, uncertain: !rejected, stockRejected: rejected, stockDetails,
      });
    }
    const messages = {
      401: 'Your session expired. Sign in again to use Inventory.',
      403: 'Only active administrators can access Inventory.',
      404: 'This inventory record could not be found.',
      400: writing ? 'Inventory rejected the submitted fields. Review the values and try again.' :
        'Inventory rejected these filters. Check the selected values and try again.',
      409: 'This inventory record changed. Refresh its details before retrying.',
    };
    const duplicateSupplier = resource === 'createSupplier' &&
      body?.message === 'That SKU or supplier code is already in use.';
    const [code, message] = response.status === 409 && Object.hasOwn(conflictMessages, body?.message)
      ? (duplicateSupplier ? ['duplicateSupplierCode', 'This supplier code is already in use, including by archived suppliers.']
        : conflictMessages[body.message]) : [];
    throw new InventoryRequestError(message ?? messages[response.status] ??
      (writing ? 'Inventory could not confirm the change.' : 'Inventory could not load this data. Try again.'), {
      status: response.status, code, blockerCount: count(body?.blockerCount) ? body.blockerCount : undefined,
      uncertain: writing && ![400, 401, 403, 404, 409, 413, 415, 422].includes(response.status),
    });
  }
  if (body?.success !== true || !validate(body) ||
    (stock && response.status !== (body.replayed ? 200 : 201))) {
    throw new InventoryRequestError('Inventory returned an incomplete response.', { uncertain: writing });
  }
  return body;
}

export function useInventoryRead(load, key, revision, enabled = true) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      (value) => { if (!signal.aborted) setResult({ key, revision, load, value, refreshedAt: new Date() }); },
      (error) => {
        if (signal.aborted) return;
        setResult((previous) => ({
          ...(previous?.key === key && error.status !== 403 ? previous : {}),
          key, revision, load, error,
        }));
      },
    );
    return () => controller.abort();
  }, [enabled, key, load, revision]);

  const sameKey = enabled && result?.key === key;
  const current = sameKey && result.revision === revision && result.load === load;
  return {
    value: sameKey ? result.value : null,
    refreshedAt: sameKey ? result.refreshedAt : null,
    error: current ? result.error : null,
    loading: !current,
  };
}

export function useInventoryDirectory(request, resource, { search, page, status, category, stockStatus }, revision, reload) {
  const settledSearch = useDebouncedValue(search);
  const searching = settledSearch !== search;
  const load = useCallback((signal) => readInventoryPage(request, resource,
    { search: settledSearch, status, category, stockStatus, page, limit: 10 }, signal),
  [request, resource, settledSearch, status, category, stockStatus, page]);
  const result = useInventoryRead(load, JSON.stringify([resource, revision, settledSearch, status, category, stockStatus, page]),
    reload, !searching);
  return { result, searching };
}

export async function readInventoryPage(request, resource, params, signal, identifier) {
  const result = await request(resource, { params, signal, identifier });
  const lastPage = Math.max(1, result.pagination.totalPages);
  return params.page > lastPage ? request(resource, { params: { ...params, page: lastPage }, signal, identifier }) : result;
}

// The movement projection has no stock unit. Resolve at most one profile per
// distinct item on the bounded activity page, including archived profiles.
export async function recentInventoryMovements(request, signal) {
  const result = await request('movements', { params: { limit: 6 }, signal });
  const itemIds = [...new Set(result.data.map((row) => row.itemId).filter(id))];
  const units = await Promise.all(itemIds.map(async (itemId) => {
    try {
      const { data } = await request('item', { identifier: itemId, signal });
      return [itemId, data.stockUnit];
    } catch (error) {
      if (signal.aborted || [401, 403].includes(error.status)) throw error;
      return [itemId, null];
    }
  }));
  const byItem = new Map(units);
  return result.data.map((row) => ({ ...row, stockUnit: byItem.get(row.itemId) }));
}

export function movementValue({ quantity, unitCostPaise }) {
  if (!count(quantity) || !count(unitCostPaise)) return null;
  const paise = BigInt(quantity) * BigInt(unitCostPaise);
  return paise <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(paise) : null;
}
