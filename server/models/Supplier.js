const mongoose = require('mongoose');

const supplierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160, cast: false },
    code: {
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
    contactPerson: { type: String, trim: true, maxlength: 160, cast: false },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      cast: false,
    },
    phone: { type: String, trim: true, maxlength: 40, cast: false },
    address: { type: String, trim: true, maxlength: 500, cast: false },
    notes: { type: String, trim: true, maxlength: 1000, cast: false },
    isArchived: {
      type: Boolean,
      required: true,
      default: false,
      cast: false,
      validate: {
        validator: function (archived) {
          return archived || (this.archivedAt == null && this.archivedBy == null);
        },
        message: 'Active suppliers cannot have archive metadata.',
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
    lifecycleVersion: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: { validator: Number.isSafeInteger, message: 'Lifecycle version must be a safe integer.' },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Supplier', supplierSchema);
