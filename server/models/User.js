
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['patient', 'doctor', 'admin'],
      default: 'patient',
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    patientArchiveSuspended: {
      type: Boolean,
      required: true,
      default: false,
    },
    patientTokenVersion: {
      type: Number,
      required: true,
      default: 0,
      cast: false,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Patient token version must be a safe integer.',
      },
    },
    authTokenVersion: {
      type: Number, required: true, default: 0, cast: false, min: 0,
      validate: { validator: Number.isSafeInteger, message: 'Authentication token version must be a safe integer.' },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('User', userSchema);
