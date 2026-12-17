const mongoose = require('mongoose');
const { intervalSchema, orderedIntervals, safeInteger } = require('./doctorScheduleFields');

function utcMidnight(value) {
  return value instanceof Date && Number.isFinite(value.getTime()) &&
    value.getUTCHours() === 0 && value.getUTCMinutes() === 0 &&
    value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
}

const doctorScheduleExceptionSchema = new mongoose.Schema({
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, immutable: true },
  date: { type: Date, required: true, cast: false, immutable: true,
    validate: { validator: utcMidnight, message: 'Date must be a UTC calendar day at 00:00:00.000Z.' } },
  fullDay: { type: Boolean, required: true, default: false, cast: false },
  blockedIntervals: { type: [intervalSchema], required: true, default: [], castNonArrays: false,
    validate: { validator: (values) => Array.isArray(values) && values.length <= 16 && orderedIntervals(values),
      message: 'Blocked intervals must be ordered, non-overlapping and at most sixteen.' } },
  reason: { type: String, trim: true, default: '', maxlength: 500, cast: false },
  revision: { type: Number, required: true, default: 0, cast: false, min: 0,
    validate: { validator: safeInteger, message: 'Revision must be a non-negative safe integer.' } },
}, { timestamps: true, strict: 'throw' });

doctorScheduleExceptionSchema.pre('validate', function validateException() {
  if (this.fullDay === true && this.blockedIntervals?.length) {
    this.invalidate('blockedIntervals', 'Full-day leave cannot also have blocked intervals.');
  } else if (this.fullDay === false && !this.blockedIntervals?.length) {
    this.invalidate('blockedIntervals', 'Provide at least one blocked interval or mark the whole day unavailable.');
  }
});

doctorScheduleExceptionSchema.index({ doctor: 1, date: 1 }, { unique: true });
doctorScheduleExceptionSchema.index({ date: 1, doctor: 1 });

module.exports = mongoose.model('DoctorScheduleException', doctorScheduleExceptionSchema);
