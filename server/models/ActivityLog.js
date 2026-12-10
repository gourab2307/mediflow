const mongoose = require('mongoose');
const { actions, entities } = require('../activity/activityCatalog');

const safeCount = { validator: (value) => Number.isSafeInteger(value) && value >= 0,
  message: '{PATH} must be a non-negative safe integer.' };
const metadataSchema = new mongoose.Schema({
  count: { type: Number, cast: false, validate: safeCount, immutable: true },
  quantity: { type: Number, cast: false, validate: safeCount, immutable: true },
  amountPaise: { type: Number, cast: false, validate: safeCount, immutable: true },
  outcome: { type: String, enum: ['Success', 'Failure'], cast: false, immutable: true },
  status: { type: String, enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Issued', 'Void', 'Quarantined', 'Released'], cast: false, immutable: true },
}, { _id: false, strict: 'throw' });

const activityLogSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, cast: false, immutable: true },
  actorRole: { type: String, enum: ['patient', 'doctor', 'admin'], required: true, cast: false, immutable: true },
  module: { type: String, enum: Object.keys(actions), required: true, cast: false, immutable: true },
  action: { type: String, required: true, cast: false, immutable: true },
  entityType: { type: String, required: true, cast: false, immutable: true },
  entityId: { type: mongoose.Schema.Types.ObjectId, required: true, cast: false, immutable: true },
  summary: { type: String, required: true, cast: false, immutable: true },
  metadata: { type: metadataSchema, default: () => ({}), immutable: true },
  recordedAt: { type: Date, required: true, cast: false, immutable: true,
    default: () => new Date(), validate: { validator: (value) => Number.isFinite(value.getTime()), message: 'Recording time must be valid.' } },
}, { strict: 'throw', versionKey: false });

activityLogSchema.path('action').validate(function (value) { return Object.hasOwn(actions[this.module] ?? {}, value); }, 'Unsupported activity action.');
activityLogSchema.path('entityType').validate(function (value) { return entities[this.module]?.includes(value) ?? false; }, 'Unsupported activity entity.');
activityLogSchema.path('summary').validate(function (value) { return value === actions[this.module]?.[this.action]; }, 'Activity summary must match its action.');

activityLogSchema.index({ recordedAt: -1, _id: -1 });
activityLogSchema.index({ module: 1, recordedAt: -1, _id: -1 });
activityLogSchema.index({ actor: 1, recordedAt: -1, _id: -1 });
activityLogSchema.index({ entityType: 1, entityId: 1, recordedAt: -1, _id: -1 });

function appendOnly() { throw new Error('Activity logs are append-only.'); }
activityLogSchema.pre('save', function () { if (!this.isNew) appendOnly(); });
for (const operation of ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite']) activityLogSchema.pre(operation, appendOnly);

module.exports = mongoose.model('ActivityLog', activityLogSchema);
