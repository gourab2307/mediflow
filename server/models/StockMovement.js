const mongoose = require('mongoose');

const increases = ['Receipt', 'Adjustment Increase'];
const decreases = ['Issue', 'Adjustment Decrease', 'Disposal'];
const safeInteger = {
  validator: Number.isSafeInteger,
  message: '{PATH} must be a safe integer.',
};

const stockMovementSchema = new mongoose.Schema(
  {
    movementNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 64,
      match: /^[A-Z0-9][A-Z0-9._-]*$/,
      cast: false,
      immutable: true,
    },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true, immutable: true },
    batch: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryBatch', required: true, immutable: true },
    type: { type: String, required: true, enum: [...increases, ...decreases], cast: false, immutable: true },
    quantity: { type: Number, required: true, cast: false, min: 1, validate: safeInteger, immutable: true },
    quantityBefore: { type: Number, required: true, cast: false, min: 0, validate: safeInteger, immutable: true },
    quantityAfter: {
      type: Number,
      required: true,
      cast: false,
      min: 0,
      validate: [
        safeInteger,
        {
          validator: function (after) {
            const { quantityBefore: before, quantity, type } = this;
            if (![before, quantity, after].every(Number.isSafeInteger)) return true;
            if (!increases.includes(type) && !decreases.includes(type)) return true;
            if (type === 'Receipt' && before !== 0) return false;
            const difference = BigInt(after) - BigInt(before);
            const expected = BigInt(quantity);
            return difference === (increases.includes(type) ? expected : -expected);
          },
          message: 'Stock before and after must match the movement type and quantity. A receipt starts at zero.',
        },
      ],
      immutable: true,
    },
    unitCostPaise: {
      type: Number,
      required: true,
      cast: false,
      min: 0,
      validate: [
        safeInteger,
        {
          validator: function (cost) {
            if (!Number.isSafeInteger(cost) || cost < 0) return true;
            return [this.quantity, this.quantityBefore, this.quantityAfter].every((quantity) =>
              !Number.isSafeInteger(quantity) || quantity < 0 ||
              BigInt(cost) * BigInt(quantity) <= BigInt(Number.MAX_SAFE_INTEGER)
            );
          },
          message: 'The movement value exceeds the safe integer limit in paise.',
        },
      ],
      immutable: true,
    },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      validate: {
        validator: function (department) { return department == null || this.type === 'Issue'; },
        message: 'A destination department can only be recorded for a stock issue.',
      },
      immutable: true,
    },
    reason: { type: String, required: true, trim: true, maxlength: 500, cast: false, immutable: true },
    referenceNumber: { type: String, trim: true, maxlength: 120, cast: false, immutable: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    recordedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      cast: false,
      immutable: true,
      validate: {
        validator: (date) => Number.isFinite(date.getTime()),
        message: 'Recording time must be a valid date.',
      },
    },
    operationId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
      match: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
      cast: false,
      immutable: true,
    },
  },
  { timestamps: true }
);

// One logical operation can affect multiple batches, with one movement per batch.
stockMovementSchema.index({ operationId: 1, batch: 1 }, { unique: true });
stockMovementSchema.index({ item: 1, recordedAt: -1, _id: -1 });
stockMovementSchema.index({ batch: 1, recordedAt: -1, _id: -1 });
stockMovementSchema.index({ recordedAt: -1, _id: -1 });

module.exports = mongoose.model('StockMovement', stockMovementSchema);
