import { PAYMENT_METHODS } from './billingApi.js';

const objectId = /^[\da-f]{24}$/i;
const keyPrefix = 'mediflow:payment-retries:v1:';
const optionalFields = { transactionReference: 120, paymentDate: 10, remarks: 500 };

function storageKey(adminId) {
  if (typeof adminId !== 'string' || !objectId.test(adminId)) throw new Error('The administrator session could not be verified.');
  return keyPrefix + adminId.toLowerCase();
}

function validOperation(body) {
  return body && Object.getPrototypeOf(body) === Object.prototype &&
    Number.isSafeInteger(body.amountPaise) && body.amountPaise > 0 &&
    PAYMENT_METHODS.includes(body.method) && typeof body.idempotencyKey === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.idempotencyKey) &&
    Object.keys(body).every((key) => {
      if (['amountPaise', 'method', 'idempotencyKey'].includes(key)) return true;
      if (!Object.hasOwn(optionalFields, key)) return false;
      const value = body[key];
      return typeof value === 'string' && value.length > 0 && value.length <= optionalFields[key] &&
        value === value.trim() && (key !== 'paymentDate' || (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value));
    });
}

export function readPaymentRetries(adminId, storage = globalThis.sessionStorage) {
  const raw = storage.getItem(storageKey(adminId));
  const saved = raw === null ? {} : JSON.parse(raw);
  if (!saved || Object.getPrototypeOf(saved) !== Object.prototype ||
    !Object.entries(saved).every(([id, body]) => objectId.test(id) && validOperation(body))) {
    throw new Error('Saved payment data is invalid.');
  }
  return saved;
}

export function loadPaymentRetries(adminId) {
  try {
    return { pending: readPaymentRetries(adminId), storageError: false };
  } catch {
    return { pending: {}, storageError: true };
  }
}

export function savePaymentRetry(adminId, invoiceId, body, expected, storage = globalThis.sessionStorage) {
  const stored = readPaymentRetries(adminId, storage);
  if (!objectId.test(invoiceId) || (body !== null && !validOperation(body))) throw new Error('The payment submission is invalid.');
  if (JSON.stringify(stored[invoiceId]) !== JSON.stringify(expected)) {
    throw new Error('A saved payment changed. Review and retry the saved payment before recording another.');
  }
  if (body) stored[invoiceId] = body;
  else delete stored[invoiceId];

  if (Object.keys(stored).length) storage.setItem(storageKey(adminId), JSON.stringify(stored));
  else storage.removeItem(storageKey(adminId));
  return stored;
}
