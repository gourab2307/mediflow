const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const Appointment = require('../models/Appointment');
const DoctorAvailability = require('../models/DoctorAvailability');
const DoctorScheduleException = require('../models/DoctorScheduleException');
const { ScheduleError, utcDate } = require('./scheduling');

const DAY_MS = 86_400_000;
const MAX_APPOINTMENTS = 1000;
class AvailableSlotsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const hhmm = (value) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
const overlaps = (a, b) => a.startTime < b.endTime && a.endTime > b.startTime;
const blockedByException = (slot, exception) => Boolean(exception?.fullDay ||
  exception?.blockedIntervals?.some((blocked) => overlaps(slot, blocked)));

// Adjacent intervals are allowed because ends are exclusive.
function slotAllowed(slot, { exception, appointments = [], now, date }) {
  if (blockedByException(slot, exception)) return false;
  if (appointments.some((appointment) => overlaps(slot, appointment))) return false;
  const instant = new Date(date.getTime() + minutes(slot.startTime) * 60_000);
  return instant > now;
}

function generateSlots(schedule, date, context) {
  if (!schedule) return [];
  if (schedule.timezone !== 'UTC' || !Number.isSafeInteger(schedule.slotDurationMinutes) ||
    schedule.slotDurationMinutes < 5 || schedule.slotDurationMinutes > 120 ||
    !Array.isArray(schedule.weeklyHours) || schedule.weeklyHours.length !== 7) {
    throw new AvailableSlotsError(503, 'Doctor availability is invalid.');
  }
  const intervals = schedule.weeklyHours[date.getUTCDay()]?.intervals;
  if (!Array.isArray(intervals) || intervals.length > 8) throw new AvailableSlotsError(503, 'Doctor availability is invalid.');
  const slots = [];
  for (const interval of intervals) {
    const start = minutes(interval.startTime);
    const end = minutes(interval.endTime);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
      throw new AvailableSlotsError(503, 'Doctor availability is invalid.');
    }
    for (let at = start; at + schedule.slotDurationMinutes <= end; at += schedule.slotDurationMinutes) {
      const slot = { startTime: hhmm(at), endTime: hhmm(at + schedule.slotDurationMinutes) };
      if (slotAllowed(slot, { ...context, date })) slots.push(slot);
    }
  }
  return slots;
}

// Future booking validation can call this under Doctor.bookingLock in its transaction.
// An appointment must match one whole generated slot; arbitrary partial times fail.
function isBookableSlot(schedule, date, slot, context) {
  if (!slot || typeof slot.startTime !== 'string' || typeof slot.endTime !== 'string') return false;
  return generateSlots(schedule, date, context).some((available) =>
    available.startTime === slot.startTime && available.endTime === slot.endTime);
}

function validateSlotDate(value, now = new Date()) {
  let date;
  try {
    date = utcDate(value);
  } catch (error) {
    if (error instanceof ScheduleError) throw new AvailableSlotsError(error.status, error.message);
    throw error;
  }
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (date < today) throw new AvailableSlotsError(400, 'Past UTC dates are unavailable.');
  if (date.getTime() - today.getTime() > 90 * DAY_MS) {
    throw new AvailableSlotsError(400, 'Date exceeds the 90-day booking horizon.');
  }
  return date;
}

async function availableSlots(doctorId, date, session, now = new Date()) {
  const doctor = await Doctor.findById(doctorId).select('_id department isActive availabilityStatus')
    .session(session).maxTimeMS(5000).lean();
  if (!doctor || doctor.isActive !== true) throw new AvailableSlotsError(404, 'Active doctor not found.');
  if (doctor.availabilityStatus !== 'Available' || !doctor.department ||
    !await Department.exists({ _id: doctor.department, isActive: true }).session(session).maxTimeMS(5000)) {
    throw new AvailableSlotsError(409, 'Doctor or department is unavailable.');
  }
  const schedule = await DoctorAvailability.findOne({ doctor: doctorId })
    .select('timezone weeklyHours slotDurationMinutes').session(session).maxTimeMS(5000).lean();
  const base = { date: date.toISOString().slice(0, 10), timezone: 'UTC', configured: Boolean(schedule),
    slotDurationMinutes: schedule?.slotDurationMinutes ?? null };
  if (!schedule) return { ...base, slots: [], total: 0 };
  const exception = await DoctorScheduleException.findOne({ doctor: doctorId, date })
    .select('fullDay blockedIntervals').session(session).maxTimeMS(5000).lean();
  if (exception?.fullDay) return { ...base, slots: [], total: 0 };
  const appointments = await Appointment.find({ doctor: doctorId, appointmentDate: date,
    status: { $in: ['Pending', 'Confirmed'] } }).select('startTime endTime')
    .sort({ startTime: 1, _id: 1 }).limit(MAX_APPOINTMENTS + 1).session(session).maxTimeMS(5000).lean();
  if (appointments.length > MAX_APPOINTMENTS) throw new AvailableSlotsError(503, 'Too many appointments to calculate slots.');
  const slots = generateSlots(schedule, date, { exception, appointments, now });
  return { ...base, slots, total: slots.length };
}

module.exports = { AvailableSlotsError, validateSlotDate, blockedByException, slotAllowed, generateSlots, isBookableSlot, availableSlots };
