const mongoose = require('mongoose');
const { intervalSchema, orderedIntervals, safeInteger } = require('./doctorScheduleFields');

const weekdaySchema = new mongoose.Schema({
  weekday: { type: Number, required: true, cast: false, min: 0, max: 6, validate: { validator: safeInteger,
    message: 'Weekday must be an integer from 0 (Sunday) through 6 (Saturday).' } },
  intervals: { type: [intervalSchema], required: true, default: [], castNonArrays: false,
    validate: { validator: (values) => Array.isArray(values) && values.length <= 8 && orderedIntervals(values),
      message: 'Each weekday accepts at most eight ordered, non-overlapping intervals.' } },
}, { _id: false, strict: 'throw' });

const doctorAvailabilitySchema = new mongoose.Schema({
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, immutable: true },
  timezone: { type: String, required: true, enum: ['UTC'], default: 'UTC', cast: false, immutable: true },
  weeklyHours: { type: [weekdaySchema], required: true, castNonArrays: false,
    validate: { validator: (days) => Array.isArray(days) && days.length === 7 &&
      new Set(days.map((day) => day?.weekday)).size === 7 && days.every((day, index) => day?.weekday === index),
    message: 'Weekly hours must include Sunday (0) through Saturday (6) in order.' } },
  slotDurationMinutes: { type: Number, required: true, default: 30, cast: false, min: 5, max: 120,
    validate: { validator: safeInteger, message: 'Slot duration must be a safe integer in minutes.' } },
  revision: { type: Number, required: true, default: 0, cast: false, min: 0,
    validate: { validator: safeInteger, message: 'Revision must be a non-negative safe integer.' } },
}, { timestamps: true, strict: 'throw' });

doctorAvailabilitySchema.index({ doctor: 1 }, { unique: true });

module.exports = mongoose.model('DoctorAvailability', doctorAvailabilitySchema);
