const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const { actions, entities } = require('./activityCatalog');

class ActivityValidationError extends Error {
  constructor(message) { super(message); this.name = 'ActivityValidationError'; }
}
const invalid = (message) => { throw new ActivityValidationError(message); };
const objectId = (value) => mongoose.isObjectIdOrHexString(value);
const metadataKeys = new Set(['count', 'quantity', 'amountPaise', 'outcome', 'status']);
const statuses = new Set(['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Issued', 'Void', 'Quarantined', 'Released']);

function safeMetadata(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    invalid('Activity metadata must be a plain object.');
  }
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!metadataKeys.has(key)) invalid('Activity metadata contains an unsupported field.');
    if (['count', 'quantity', 'amountPaise'].includes(key)) {
      if (!Number.isSafeInteger(entry) || entry < 0) invalid('Activity metadata contains an invalid count or amount.');
    } else if (key === 'outcome') {
      if (!['Success', 'Failure'].includes(entry)) invalid('Activity outcome is invalid.');
    } else if (!statuses.has(entry)) invalid('Activity status is invalid.');
    result[key] = entry;
  }
  return result;
}

function prepareActivity({ actor, module, action, entity, metadata = {}, recordedAt = new Date() } = {}) {
  if (!actor || !objectId(actor._id) || !['patient', 'doctor', 'admin'].includes(actor.role) || actor.isActive === false) {
    invalid('An active authenticated actor is required.');
  }
  if (!Object.hasOwn(actions, module) || !Object.hasOwn(actions[module], action)) invalid('Unsupported activity action.');
  if (!entity || !entities[module].includes(entity.type) || !objectId(entity.id)) invalid('Unsupported activity entity.');
  if (!(recordedAt instanceof Date) || !Number.isFinite(recordedAt.getTime())) invalid('Activity time is invalid.');
  return {
    actor: actor._id, actorRole: actor.role, module, action, entityType: entity.type, entityId: entity.id,
    summary: actions[module][action], metadata: safeMetadata(metadata), recordedAt: new Date(recordedAt),
  };
}

async function recordActivity(input, { session } = {}) {
  const document = new ActivityLog(prepareActivity(input));
  await document.validate();
  await document.save(session ? { session } : undefined);
  return document;
}

module.exports = { recordActivity, prepareActivity, safeMetadata, ActivityValidationError };
