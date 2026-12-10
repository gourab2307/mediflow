const mongoose = require('mongoose');
const { issuerSnapshotSchema } = require('../settings/hospitalIssuer');

const safeIntegerPaise = {
  validator: Number.isSafeInteger,
  message: 'Amount must be a safe integer in paise.',
};

const invoiceLineItemSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['Consultation', 'Additional Service'],
      required: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: safeIntegerPaise,
    },
  },
  { _id: false }
);

const invoiceSnapshotSchema = new mongoose.Schema(
  {
    patientName: {
      type: String,
      required: true,
      trim: true,
    },
    doctorName: {
      type: String,
      required: true,
      trim: true,
    },
    departmentName: {
      type: String,
      required: true,
      trim: true,
    },
    appointmentDate: {
      type: Date,
      required: true,
    },
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    appointment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Appointment',
      required: true,
    },
    patient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },
    doctor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      required: true,
    },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
    },
    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    issuedByName: { type: String, trim: true, maxlength: 120, immutable: true },
    issuerSnapshot: { type: issuerSnapshotSchema, immutable: true },
    snapshot: {
      type: invoiceSnapshotSchema,
      required: true,
    },
    lineItems: {
      type: [invoiceLineItemSchema],
      required: true,
      validate: {
        validator: function (items) {
          return items.every((item) => item != null) &&
            items.some((item) => item.type === 'Consultation');
        },
        message: 'Include a consultation and provide a valid entry for every charge.',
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
    totalAmountPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: [
        safeIntegerPaise,
        {
          validator: function (value) {
            return value === this.lineItems?.reduce(
              (total, item) => total + item?.amountPaise,
              0
            );
          },
          message: 'Invoice total must equal the sum of its line items.',
        },
      ],
    },
    issuedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    status: {
      type: String,
      enum: ['Issued', 'Void'],
      required: true,
      default: 'Issued',
    },
    paymentVersion: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Payment version must be a safe integer.',
      },
    },
  },
  { timestamps: true }
);

invoiceSchema.index({ appointment: 1 }, { unique: true });

module.exports = mongoose.model('Invoice', invoiceSchema);
