const mongoose = require('mongoose');
const { issuerSnapshotSchema } = require('../settings/hospitalIssuer');

const paymentSchema = new mongoose.Schema(
  {
    invoice: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
    },
    receiptNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    amountPaise: {
      type: Number,
      required: true,
      cast: false,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Payment amount must be a safe integer in paise.',
      },
    },
    currency: {
      type: String,
      enum: ['INR'],
      required: true,
      default: 'INR',
      trim: true,
      uppercase: true,
    },
    method: {
      type: String,
      enum: ['Cash', 'UPI', 'Card', 'Bank Transfer'],
      required: true,
    },
    status: {
      type: String,
      enum: ['Successful'],
      required: true,
      default: 'Successful',
    },
    transactionReference: {
      type: String,
      trim: true,
    },
    paymentDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    recordedByName: { type: String, trim: true, maxlength: 120, immutable: true },
    issuerSnapshot: { type: issuerSnapshotSchema, immutable: true },
    remarks: {
      type: String,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { timestamps: true }
);

paymentSchema.index({ invoice: 1, idempotencyKey: 1 }, { unique: true });

module.exports = mongoose.model('Payment', paymentSchema);
