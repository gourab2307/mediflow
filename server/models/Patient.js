
const mongoose = require('mongoose');

const patientSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      unique: true,
      sparse: true,
      
    },
    
    name: {
      type: String,
      required: true,
      trim: true,
    },
    age: {
      type: Number,
      required: true,
      min: 0,
    },
    gender: {
      type: String,
      enum: ['Male', 'Female', 'Other'],
      required: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    isArchived: {
      type: Boolean,
      required: true,
      default: false,
    },
    archivedAt: {
      type: Date,
    },
    archivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    bookingVersion: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Booking version must be a safe integer.',
      },
    },
  },
  {
    timestamps: true,
  }
);

patientSchema.index({ createdAt: -1, _id: -1 });

module.exports = mongoose.model('Patient', patientSchema);
