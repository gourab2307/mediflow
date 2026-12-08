const mongoose = require('mongoose');

const safeInteger = {
  validator: Number.isSafeInteger,
  message: '{PATH} must be a safe integer.',
};

function isUtcDay(date) {
  return date == null || date.getTime() % 86_400_000 === 0;
}

function fitsPaise(quantity, cost) {
  // Leave ill-typed or negative values to the validators on their own paths.
  return !Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(cost) || cost < 0 ||
    BigInt(quantity) * BigInt(cost) <= BigInt(Number.MAX_SAFE_INTEGER);
}

const inventoryBatchSchema = new mongoose.Schema(
  {
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true, immutable: true },
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true, immutable: true },
    batchNumber: {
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
    manufacturerLotNumber: { type: String, trim: true, maxlength: 120, cast: false },
    manufacturedOn: {
      type: Date,
      cast: false,
      validate: [
        { validator: isUtcDay, message: 'Manufacturing date must be midnight UTC.' },
        {
          validator: function (date) {
            return date == null || this.receivedAt == null || date <= this.receivedAt;
          },
          message: 'Manufacturing date cannot be after the receipt date.',
        },
      ],
    },
    expiresOn: {
      type: Date,
      cast: false,
      validate: [
        { validator: isUtcDay, message: 'Expiry date must be midnight UTC.' },
        {
          validator: function (date) {
            return date == null || this.manufacturedOn == null || date >= this.manufacturedOn;
          },
          message: 'Expiry date cannot be before the manufacturing date.',
        },
      ],
    },
    receivedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      cast: false,
      immutable: true,
      validate: {
        validator: (date) => Number.isFinite(date.getTime()),
        message: 'Receipt time must be a valid date.',
      },
    },
    receivedQuantity: {
      type: Number,
      required: true,
      cast: false,
      min: 1,
      validate: safeInteger,
      immutable: true,
    },
    onHandQuantity: {
      type: Number,
      required: true,
      cast: false,
      min: 0,
      validate: [
        safeInteger,
        {
          validator: function (quantity) { return fitsPaise(quantity, this.unitCostPaise); },
          message: 'On-hand batch value exceeds the safe integer limit in paise.',
        },
      ],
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
            return fitsPaise(this.receivedQuantity, cost);
          },
          message: 'Received batch value exceeds the safe integer limit in paise.',
        },
      ],
      immutable: true,
    },
    currency: { type: String, enum: ['INR'], required: true, default: 'INR', cast: false, immutable: true },
    isQuarantined: {
      type: Boolean,
      required: true,
      default: false,
      cast: false,
      validate: {
        validator: function (quarantined) {
          return quarantined || (this.quarantinedAt == null && this.quarantinedBy == null && this.quarantineReason == null);
        },
        message: 'Released batches cannot have current quarantine metadata.',
      },
    },
    quarantinedAt: {
      type: Date,
      cast: false,
      required: function () { return this.isQuarantined; },
      validate: {
        validator: (date) => date == null || Number.isFinite(date.getTime()),
        message: 'Quarantine time must be a valid date.',
      },
    },
    quarantinedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: function () { return this.isQuarantined; },
    },
    quarantineReason: {
      type: String,
      trim: true,
      maxlength: 500,
      cast: false,
      required: function () { return this.isQuarantined; },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  },
  { timestamps: true }
);

// Expiry is inclusive through the UTC calendar day. Availability queries compare
// expiresOn with today's UTC midnight. Quarantine never changes physical stock.
inventoryBatchSchema.index({ item: 1, isQuarantined: 1, expiresOn: 1, receivedAt: 1, _id: 1 });
inventoryBatchSchema.index({ supplier: 1, receivedAt: -1, _id: -1 });

module.exports = mongoose.model('InventoryBatch', inventoryBatchSchema);
