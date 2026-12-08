const mongoose = require('mongoose');

const inventoryItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160, cast: false },
    sku: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
      uppercase: true,
      maxlength: 64,
      match: /^[A-Z0-9][A-Z0-9._-]*$/,
      cast: false,
    },
    category: {
      type: String,
      required: true,
      enum: ['Medicine', 'Medical Equipment', 'Consumable', 'Other'],
      cast: false,
    },
    stockUnit: { type: String, required: true, trim: true, maxlength: 40, cast: false },
    description: { type: String, trim: true, maxlength: 1000, cast: false },
    manufacturer: { type: String, trim: true, maxlength: 160, cast: false },
    reorderLevel: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: { validator: Number.isSafeInteger, message: 'Reorder level must be a safe integer.' },
    },
    tracksExpiry: { type: Boolean, required: true, default: false, cast: false },
    isArchived: {
      type: Boolean,
      required: true,
      default: false,
      cast: false,
      validate: {
        validator: function (archived) {
          return archived || (this.archivedAt == null && this.archivedBy == null);
        },
        message: 'Active inventory items cannot have archive metadata.',
      },
    },
    archivedAt: {
      type: Date,
      cast: false,
      required: function () { return this.isArchived; },
      validate: {
        validator: (date) => date == null || Number.isFinite(date.getTime()),
        message: 'Archive time must be a valid date.',
      },
    },
    archivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: function () { return this.isArchived; },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    stockVersion: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: { validator: Number.isSafeInteger, message: 'Stock version must be a safe integer.' },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('InventoryItem', inventoryItemSchema);
