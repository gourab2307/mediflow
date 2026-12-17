const mongoose = require('mongoose');

const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
const safeInteger = (value) => Number.isSafeInteger(value);
const intervalSchema = new mongoose.Schema({
  startTime: { type: String, required: true, cast: false, match: hhmm },
  endTime: { type: String, required: true, cast: false, match: hhmm },
}, { _id: false, strict: 'throw' });

intervalSchema.path('endTime').validate(function (end) {
  return !hhmm.test(this.startTime ?? '') || !hhmm.test(end ?? '') || this.startTime < end;
}, 'End time must be after start time.');

function orderedIntervals(intervals) {
  if (!Array.isArray(intervals)) return false;
  let previousEnd = null;
  for (const interval of intervals) {
    if (!interval || !hhmm.test(interval.startTime ?? '') || !hhmm.test(interval.endTime ?? '') ||
      interval.startTime >= interval.endTime || (previousEnd !== null && interval.startTime < previousEnd)) return false;
    previousEnd = interval.endTime;
  }
  return true;
}

module.exports = { intervalSchema, orderedIntervals, safeInteger };
