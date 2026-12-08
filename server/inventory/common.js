const express = require('express');
const mongoose = require('mongoose');

const jsonBody = express.json({ limit: '16kb', inflate: false });
const transactionOptions = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };

class InventoryError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function inventoryJson(required) {
  return (req, res, next) => {
    const contentType = req.is('application/json');
    if (contentType === null && !required) return next();
    if (contentType === null) throw new InventoryError(400, 'Provide a JSON inventory request body.');
    if (!contentType) throw new InventoryError(415, 'Use Content-Type: application/json for inventory writes.');
    return jsonBody(req, res, next);
  };
}

function checkFields(input, allowed, message) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new InventoryError(400, message);
  }
}

function validateId(id) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new InventoryError(400, 'Invalid inventory record ID.');
}

function readPage(value, name, fallback, max) {
  if (value === undefined) return fallback;
  const parsed = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new InventoryError(400, name + ' must be an integer from 1 to ' + max + '.');
  }
  return parsed;
}

function searchPattern(search = '') {
  if (typeof search !== 'string' || search.length > 100) {
    throw new InventoryError(400, 'Search must be text of at most 100 characters.');
  }
  const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escaped ? new RegExp(escaped, 'i') : null;
}

function prepareIndexes(Model, keys) {
  let ready;
  return function ensureIndexes() {
    if (!ready) {
      ready = (async () => {
        await Model.createIndexes();
        const indexes = await Model.listIndexes();
        if (!keys.every((pattern) => indexes.some((index) =>
          index.unique === true && !index.sparse && !index.partialFilterExpression &&
          JSON.stringify(index.key) === JSON.stringify(pattern)
        ))) {
          throw new Error('Missing unique inventory identifier index.');
        }
      })().catch(() => {
        ready = undefined;
        throw new InventoryError(503, 'Inventory writes are unavailable while identifier indexes are being prepared.');
      });
    }
    return ready;
  };
}

// Receipt services must lock the item first, then the supplier, in the same
// transaction as the receipt. Read and recheck both archival states there.
async function lockRecord(resource, record, session) {
  const { Model, counter, label } = resource;
  const current = record[counter] === undefined ? 0 : record[counter];
  if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
    throw new InventoryError(409, label + ' version is invalid or has reached its limit.');
  }
  const version = record[counter] === undefined ? { $exists: false } : current;
  const lock = await Model.updateOne({ _id: record._id, [counter]: version }, { $inc: { [counter]: 1 } }, { session });
  if (lock.matchedCount !== 1) throw new InventoryError(409, label + ' changed. Refresh the record and try again.');
}

function rejectQuery(query) {
  checkFields(query, [], 'This inventory endpoint does not accept query parameters.');
}

module.exports = {
  InventoryError, inventoryJson, checkFields, validateId, readPage, searchPattern, prepareIndexes,
  lockRecord, rejectQuery, transactionOptions,
};
