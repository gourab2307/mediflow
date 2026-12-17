const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const DoctorAvailability = require('../models/DoctorAvailability');
const DoctorScheduleException = require('../models/DoctorScheduleException');
const { activeDoctor } = require('./appointments');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');

const DAY_MS = 86_400_000;
const MAX_VALIDATION_APPOINTMENTS = 1000;
class ScheduleError extends Error {
  constructor(status, message, conflict) { super(message); this.status = status; this.conflict = conflict; }
}
const plain = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) && Object.keys(value).every((key) => keys.includes(key));
function utcDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ScheduleError(400, 'Date must be YYYY-MM-DD in UTC.');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ScheduleError(400, 'Date must be a real UTC calendar date.');
  }
  return date;
}
function dateKey(date) { return date.toISOString().slice(0, 10); }
function futureMatch(doctorId, now, date) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const time = now.toISOString().slice(11, 16);
  if (date) {
    if (date < today) return null;
    return { doctor: doctorId, status: { $in: ['Pending', 'Confirmed'] }, appointmentDate: date,
      ...(date.getTime() === today.getTime() ? { startTime: { $gte: time } } : {}) };
  }
  return { doctor: doctorId, status: { $in: ['Pending', 'Confirmed'] }, $or: [
    { appointmentDate: { $gte: tomorrow } },
    { appointmentDate: { $gte: today, $lt: tomorrow }, startTime: { $gte: time } },
  ] };
}
async function futureAppointments(doctorId, session, now, date) {
  const match = futureMatch(doctorId, now, date);
  if (!match) return [];
  const rows = await Appointment.find(match).select('_id appointmentDate startTime endTime')
    .sort({ appointmentDate: 1, startTime: 1, _id: 1 }).limit(MAX_VALIDATION_APPOINTMENTS + 1)
    .session(session).maxTimeMS(5000).lean();
  if (rows.length > MAX_VALIDATION_APPOINTMENTS) throw new ScheduleError(409, 'Too many future appointments to validate safely.');
  return rows;
}
function conflict(row) {
  return { appointmentId: row._id, date: dateKey(row.appointmentDate), startTime: row.startTime, endTime: row.endTime };
}
function conflictsWithIntervals(row, intervals) {
  return intervals.some(({ startTime, endTime }) => row.startTime < endTime && row.endTime > startTime);
}
function validateScheduleBody(body) {
  if (!plain(body, ['expectedRevision', 'weeklyHours', 'slotDurationMinutes', 'timezone']) ||
    !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 || body.expectedRevision >= Number.MAX_SAFE_INTEGER ||
    body.weeklyHours === undefined || body.slotDurationMinutes === undefined ||
    (body.timezone !== undefined && body.timezone !== 'UTC')) throw new ScheduleError(400, 'Invalid availability request.');
  const document = new DoctorAvailability({ doctor: new mongoose.Types.ObjectId(), weeklyHours: body.weeklyHours,
    slotDurationMinutes: body.slotDurationMinutes, timezone: 'UTC', revision: body.expectedRevision + 1 });
  return document;
}
function validRevision(value) { return Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER; }
function validateExceptionBody(body, doctorId, date) {
  if (!plain(body, ['expectedRevision', 'fullDay', 'blockedIntervals', 'reason']) ||
    !validRevision(body.expectedRevision) || typeof body.fullDay !== 'boolean' ||
    (body.reason !== undefined && typeof body.reason !== 'string')) throw new ScheduleError(400, 'Invalid schedule exception request.');
  return new DoctorScheduleException({ doctor: doctorId, date, fullDay: body.fullDay,
    blockedIntervals: body.blockedIntervals ?? [], reason: body.reason ?? '' });
}
async function validateDocument(document) {
  try { await document.validate(); } catch { throw new ScheduleError(400, 'Invalid doctor schedule data.'); }
}
function availabilityResponse(document) {
  return document ? { configured: true, timezone: 'UTC', revision: document.revision,
    slotDurationMinutes: document.slotDurationMinutes, weeklyHours: document.weeklyHours,
    updatedAt: document.updatedAt } : { configured: false, timezone: 'UTC', revision: 0,
    slotDurationMinutes: null, weeklyHours: null, updatedAt: null };
}
function exceptionResponse(document) {
  return { date: dateKey(document.date), revision: document.revision ?? 0, fullDay: document.fullDay, blockedIntervals: document.blockedIntervals,
    reason: document.reason ?? '', createdAt: document.createdAt, updatedAt: document.updatedAt };
}
async function readAvailability(userId, session) {
  const doctorId = await activeDoctor(userId, session);
  const document = await DoctorAvailability.findOne({ doctor: doctorId })
    .select('weeklyHours slotDurationMinutes timezone revision updatedAt').session(session).maxTimeMS(5000).lean();
  return availabilityResponse(document);
}
async function writeAvailability(user, body, session, now = new Date()) {
  const proposal = validateScheduleBody(body);
  await validateDocument(proposal);
  const doctorId = await activeDoctor(user._id, session);
  await lockActiveDoctor(user._id, doctorId, session);
  const existing = await DoctorAvailability.findOne({ doctor: doctorId }).select('_id revision').session(session).lean();
  if (existing ? existing.revision !== body.expectedRevision : body.expectedRevision !== 0) {
    throw new ScheduleError(409, 'Availability revision is stale.');
  }
  const appointments = await futureAppointments(doctorId, session, now);
  const { isBookableSlot } = require('./availableSlots');
  for (const row of appointments) {
    const weekday = row.appointmentDate.getUTCDay();
    const intervals = proposal.weeklyHours[weekday].intervals;
    if (!intervals.some(({ startTime, endTime }) => startTime <= row.startTime && endTime >= row.endTime) ||
      !isBookableSlot(proposal, row.appointmentDate, row, { appointments: [], now: new Date(0) })) {
      throw new ScheduleError(409, 'Availability would conflict with a future appointment.', conflict(row));
    }
  }
  let document;
  if (existing) {
    document = await DoctorAvailability.findOneAndUpdate({ _id: existing._id, doctor: doctorId, revision: body.expectedRevision },
      { $set: { weeklyHours: proposal.weeklyHours, slotDurationMinutes: proposal.slotDurationMinutes }, $inc: { revision: 1 } },
      { returnDocument: 'after', runValidators: true, session });
    if (!document) throw new ScheduleError(409, 'Availability revision is stale.');
  } else {
    proposal.doctor = doctorId;
    await proposal.save({ session });
    document = proposal;
  }
  await recordMutation(user, 'Clinical', 'AvailabilityUpdate', 'DoctorAvailability', document._id, session);
  return availabilityResponse(document);
}
function exceptionRange(query, now = new Date()) {
  if (!plain(query, ['from', 'to']) || Object.values(query).some((value) => typeof value !== 'string')) {
    throw new ScheduleError(400, 'Unsupported exception query parameters.');
  }
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = query.from ? utcDate(query.from) : today;
  const to = query.to ? utcDate(query.to) : new Date(from.getTime() + 89 * DAY_MS);
  if (to < from || (to.getTime() - from.getTime()) / DAY_MS > 365) {
    throw new ScheduleError(400, 'Exception range must span at most 366 inclusive UTC days.');
  }
  return { from, to };
}
async function listExceptions(userId, range, session) {
  const doctorId = await activeDoctor(userId, session);
  const rows = await DoctorScheduleException.find({ doctor: doctorId, date: { $gte: range.from,
    $lt: new Date(range.to.getTime() + DAY_MS) } })
    .select('date revision fullDay blockedIntervals reason createdAt updatedAt').sort({ date: 1, _id: 1 })
    .limit(366).session(session).maxTimeMS(5000).lean();
  return { timezone: 'UTC', from: dateKey(range.from), to: dateKey(range.to), data: rows.map(exceptionResponse) };
}
async function putException(user, date, body, session, now = new Date()) {
  const doctorId = await activeDoctor(user._id, session);
  const proposal = validateExceptionBody(body, doctorId, date);
  await validateDocument(proposal);
  await lockActiveDoctor(user._id, doctorId, session);
  if (proposal.fullDay || proposal.blockedIntervals.length) {
    const appointments = await futureAppointments(doctorId, session, now, date);
    const conflicting = appointments.find((row) => proposal.fullDay || conflictsWithIntervals(row, proposal.blockedIntervals));
    if (conflicting) throw new ScheduleError(409, 'Schedule exception would conflict with a future appointment.', conflict(conflicting));
  }
  const existing = await DoctorScheduleException.findOne({ doctor: doctorId, date })
    .select('_id revision').session(session).lean();
  if ((existing?.revision ?? 0) !== body.expectedRevision) throw new ScheduleError(409, 'Schedule exception revision is stale.');
  let document;
  if (existing) {
    document = await DoctorScheduleException.findOneAndUpdate({ _id: existing._id, doctor: doctorId, date,
      ...(existing.revision === undefined ? { revision: { $exists: false } } : { revision: body.expectedRevision }) },
    { $set: { fullDay: proposal.fullDay, blockedIntervals: proposal.blockedIntervals, reason: proposal.reason },
      $inc: { revision: 1 } }, { returnDocument: 'after', runValidators: true, session });
    if (!document) throw new ScheduleError(409, 'Schedule exception revision is stale.');
  } else {
    if (body.expectedRevision !== 0) throw new ScheduleError(409, 'Schedule exception revision is stale.');
    proposal.revision = 1;
    await proposal.save({ session });
    document = proposal;
  }
  await recordMutation(user, 'Clinical', 'ScheduleExceptionUpsert', 'DoctorScheduleException', document._id, session);
  return exceptionResponse(document);
}
async function deleteException(user, date, expectedRevision, session) {
  if (!validRevision(expectedRevision)) throw new ScheduleError(400, 'Provide a valid expectedRevision.');
  const doctorId = await activeDoctor(user._id, session);
  await lockActiveDoctor(user._id, doctorId, session);
  const existing = await DoctorScheduleException.findOne({ doctor: doctorId, date })
    .select('_id revision').session(session).lean();
  if (!existing) throw new ScheduleError(404, 'Schedule exception not found.');
  if ((existing.revision ?? 0) !== expectedRevision) throw new ScheduleError(409, 'Schedule exception revision is stale.');
  const document = await DoctorScheduleException.findOneAndDelete({ _id: existing._id, doctor: doctorId, date,
    ...(existing.revision === undefined ? { revision: { $exists: false } } : { revision: expectedRevision }) }, { session });
  if (!document) throw new ScheduleError(409, 'Schedule exception revision is stale.');
  await recordMutation(user, 'Clinical', 'ScheduleExceptionDelete', 'DoctorScheduleException', document._id, session);
  return { date: dateKey(date), deleted: true };
}
module.exports = { ScheduleError, utcDate, exceptionRange, readAvailability, writeAvailability, listExceptions, putException, deleteException };
