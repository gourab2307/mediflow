import { objectId, stockTypes, stockTextLimits, utcCalendarDate, exactStockValue } from './inventoryStockForm.js';

const prefix = 'mediflow:inventory-stock:v1:';
const state = 'awaiting-confirmation';

export function recoveryKey(adminId) {
  if (!objectId(adminId)) throw new Error('Sign in as an administrator to record stock.');
  return prefix + adminId.toLowerCase();
}

// This only checks which session the browser is holding. The API authenticates the JWT.
export function stockAdminId(user, token) {
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    return user?.role === 'admin' && objectId(user.id) && claims.sub === user.id ? user.id.toLowerCase() : null;
  } catch {
    return null;
  }
}

function validPayload(type, body) {
  const physical = ['Adjustment', 'Disposal'].includes(type);
  if (!body || Object.getPrototypeOf(body) !== Object.prototype ||
    typeof body.idempotencyKey !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.idempotencyKey) ||
    !objectId(physical ? body.batchId : body.itemId) || !Number.isSafeInteger(body.quantity) || body.quantity < 1 ||
    typeof body.reason !== 'string' || !body.reason.trim()) return false;
  const text = (key) => typeof body[key] === 'string' && body[key].length > 0 &&
    body[key].length <= stockTextLimits[key] && body[key] === body[key].trim();
  const common = [physical ? 'batchId' : 'itemId', 'idempotencyKey', 'quantity'];
  return Object.keys(body).every((key) => {
    if (common.includes(key)) return true;
    if (key === 'reason' || key === 'referenceNumber') return text(key);
    if (physical) return type === 'Adjustment' && key === 'direction' && ['Increase', 'Decrease'].includes(body[key]);
    if (type === 'Issue') return key === 'departmentId' && objectId(body[key]);
    if (key === 'supplierId') return objectId(body[key]);
    if (key === 'unitCostPaise') return exactStockValue(body.quantity, body[key]) !== null;
    if (key === 'manufacturerLotNumber') return text(key);
    return ['manufacturedOn', 'expiresOn'].includes(key) && utcCalendarDate(body[key]);
  }) && (type === 'Adjustment' ? ['Increase', 'Decrease'].includes(body.direction) : type !== 'Receipt' ||
    (objectId(body.supplierId) && exactStockValue(body.quantity, body.unitCostPaise) !== null));
}

function decode(raw, adminId) {
  const saved = JSON.parse(raw);
  if (saved?.adminId !== adminId || saved.state !== state || !Object.hasOwn(stockTypes, saved.type) ||
    typeof saved.savedAt !== 'string' || !Number.isFinite(Date.parse(saved.savedAt)) ||
    typeof saved.payload !== 'string' || Object.keys(saved).length !== 5 ||
    !validPayload(saved.type, JSON.parse(saved.payload))) throw new Error('Invalid saved stock operation.');
  return saved;
}

export function loadStockRecovery(adminId, storage) {
  if (!adminId) return { pending: null, storageError: '' };
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(recoveryKey(adminId));
    return { pending: raw === null ? null : decode(raw, adminId), storageError: '' };
  } catch {
    return { pending: null, storageError: 'Saved stock data is unavailable. Restore browser storage before recording or retrying stock.' };
  }
}

export async function executeStockOperation({
  adminId, type, body, prepare, retry, signal, send, onPersist, storage = globalThis.localStorage,
  locks = globalThis.navigator?.locks, makeKey = () => globalThis.crypto.randomUUID(),
}) {
  const key = recoveryKey(adminId);
  if (!locks?.request) throw new Error('Stock recording requires Web Locks to coordinate this administrator’s tabs. Use a compatible browser.');
  return locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error('This administrator has a stock operation in progress in another tab. Check its result before continuing.');
    signal?.throwIfAborted();
    let raw;
    let saved;
    try {
      raw = storage.getItem(key);
      if (raw !== null) saved = decode(raw, adminId);
    } catch {
      throw new Error('Saved stock data could not be read. No request was sent.');
    }
    if (retry) {
      if (!saved || saved.payload !== retry.payload || saved.type !== retry.type) {
        throw new Error('The saved operation changed in another tab. Review the current recovery record.');
      }
    } else {
      if (saved) throw new Error('Verify the saved stock operation before starting another.');
      const draft = prepare ? await prepare() : body;
      signal?.throwIfAborted();
      if (!draft) return { state: 'review' };
      const payload = { ...draft, idempotencyKey: makeKey() };
      if (!Object.hasOwn(stockTypes, type) || !validPayload(type, payload)) throw new Error('The stock request is incomplete.');
      saved = { adminId, type, state, savedAt: new Date().toISOString(), payload: JSON.stringify(payload) };
      raw = JSON.stringify(saved);
      try {
        storage.setItem(key, raw);
        if (storage.getItem(key) !== raw) throw new Error('Saved payload did not match.');
      } catch {
        throw new Error('The stock request could not be saved. No request was sent.');
      }
    }
    onPersist?.();
    signal?.throwIfAborted();
    const payload = JSON.parse(saved.payload);
    const clear = () => {
      try {
        if (storage.getItem(key) !== raw) return false;
        storage.removeItem(key);
        return storage.getItem(key) === null;
      } catch { return false; }
    };
    try {
      const response = await send(stockTypes[saved.type], saved.payload);
      signal?.throwIfAborted();
      const result = response.data;
      const matchesTarget = payload.batchId ? result.result.allocations.length === 1 &&
        result.result.allocations[0].batch === payload.batchId && (saved.type !== 'Adjustment' ||
          Math.sign(result.result.allocations[0].quantityAfter - result.result.allocations[0].quantityBefore) === (payload.direction === 'Increase' ? 1 : -1)) : result.item === payload.itemId;
      if (result.recordedBy !== adminId || result.type !== saved.type || !matchesTarget ||
        result.requestedQuantity !== payload.quantity || result.result.allocatedQuantity !== payload.quantity) {
        return { state: 'pending' };
      }
      return { state: 'confirmed', response, cleared: clear() };
    } catch (error) {
      // A rejection of an identical retry does not establish the fate of the original submission.
      if (!signal?.aborted && !retry && error.stockRejected && clear()) return { state: 'rejected', error };
      return { state: 'pending', error };
    }
  });
}
