const mongoose = require('mongoose');

const MAX_ALLOCATIONS = 25;
const objectId = mongoose.Schema.Types.ObjectId;
const safeInteger = { validator: Number.isSafeInteger, message: '{PATH} must be a safe integer.' };

const allocationSchema = new mongoose.Schema({
  movement: { type: objectId, ref: 'StockMovement', required: true },
  batch: { type: objectId, ref: 'InventoryBatch', required: true },
  movementNumber: { type: String, required: true, maxlength: 64, cast: false },
  batchNumber: { type: String, required: true, maxlength: 64, cast: false },
  quantity: { type: Number, required: true, min: 1, cast: false, validate: safeInteger },
  quantityBefore: { type: Number, required: true, min: 0, cast: false, validate: safeInteger },
  quantityAfter: { type: Number, required: true, min: 0, cast: false, validate: safeInteger },
  unitCostPaise: { type: Number, required: true, min: 0, cast: false, validate: safeInteger },
  valuePaise: { type: Number, required: true, min: 0, cast: false, validate: safeInteger },
}, { _id: false });

const resultSchema = new mongoose.Schema({
  allocatedQuantity: { type: Number, required: true, min: 1, cast: false, validate: safeInteger },
  totalCostPaise: { type: Number, required: true, min: 0, cast: false, validate: safeInteger },
  currency: { type: String, enum: ['INR'], required: true, default: 'INR', cast: false },
  allocations: {
    type: [allocationSchema],
    required: true,
    validate: {
      validator: (allocations) => allocations.length > 0 && allocations.length <= MAX_ALLOCATIONS,
      message: 'A stock operation must have between 1 and 25 allocations.',
    },
  },
}, { _id: false });

const inventoryOperationSchema = new mongoose.Schema({
  operationNumber: {
    type: String, required: true, trim: true, uppercase: true, maxlength: 64, unique: true, immutable: true,
    match: /^OP-[A-F0-9]{32}$/, cast: false,
  },
  idempotencyKey: {
    type: String, required: true, trim: true, maxlength: 128, select: false, cast: false, immutable: true,
    match: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  },
  type: {
    type: String, required: true, enum: ['Receipt', 'Issue', 'Adjustment', 'Disposal'], cast: false, immutable: true,
  },
  item: { type: objectId, ref: 'InventoryItem', required: true, immutable: true },
  recordedBy: { type: objectId, ref: 'User', required: true, immutable: true },
  requestFingerprint: {
    type: String, required: true, match: /^[a-f0-9]{64}$/, select: false, cast: false, immutable: true,
  },
  requestedQuantity: { type: Number, required: true, min: 1, cast: false, validate: safeInteger, immutable: true },
  result: { type: resultSchema, required: true, immutable: true },
  recordedAt: {
    type: Date, required: true, default: () => new Date(), cast: false, immutable: true,
    validate: { validator: (date) => Number.isFinite(date.getTime()), message: 'Recording time must be a valid date.' },
  },
}, { timestamps: true });

// Keys are scoped to the administrator and shared by all stock-write endpoints.
inventoryOperationSchema.index({ recordedBy: 1, idempotencyKey: 1 }, { unique: true });
inventoryOperationSchema.index({ recordedAt: -1, _id: -1 });
inventoryOperationSchema.statics.MAX_ALLOCATIONS = MAX_ALLOCATIONS;

module.exports = mongoose.model('InventoryOperation', inventoryOperationSchema);
