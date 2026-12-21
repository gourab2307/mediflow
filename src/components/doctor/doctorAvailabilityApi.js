import { API_BASE_URL } from '../../api/config.js';
const URL = API_BASE_URL + '/api/doctor/availability';
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class DoctorAvailabilityError extends Error {
  constructor(message, status = 0, conflict = null) { super(message); this.status = status; this.conflict = conflict; }
}

export function emptyWeek() {
  return WEEKDAYS.map((_, weekday) => ({ weekday, intervals: [] }));
}

export function formFromAvailability(data) {
  return { slotDurationMinutes: data.configured ? data.slotDurationMinutes : 30,
    weeklyHours: data.configured ? data.weeklyHours.map((day) => ({ weekday: day.weekday,
      intervals: day.intervals.map(({ startTime, endTime }) => ({ startTime, endTime })) })) : emptyWeek() };
}

export function validateAvailability(form) {
  const duration = Number(form?.slotDurationMinutes);
  if (!Number.isSafeInteger(duration) || duration < 5 || duration > 120 || String(duration) !== String(form.slotDurationMinutes)) {
    return 'Slot duration must be a whole number from 5 to 120 minutes.';
  }
  if (!Array.isArray(form.weeklyHours) || form.weeklyHours.length !== 7) return 'Include all seven weekdays.';
  for (let weekday = 0; weekday < 7; weekday++) {
    const day = form.weeklyHours[weekday];
    if (!day || day.weekday !== weekday || !Array.isArray(day.intervals) || day.intervals.length > 8) {
      return `${WEEKDAYS[weekday]} must contain no more than eight intervals.`;
    }
    let previousEnd = null;
    for (const interval of day.intervals) {
      if (!object(interval) || !hhmm.test(interval.startTime) || !hhmm.test(interval.endTime)) {
        return `${WEEKDAYS[weekday]} times must use HH:mm in UTC.`;
      }
      if (interval.startTime >= interval.endTime) return `${WEEKDAYS[weekday]} end time must be after start time.`;
      if (previousEnd !== null && interval.startTime < previousEnd) {
        return `${WEEKDAYS[weekday]} intervals must be in order and cannot overlap.`;
      }
      previousEnd = interval.endTime;
    }
  }
  return '';
}

export function availabilityPayload(form, revision) {
  const error = validateAvailability(form);
  if (error) throw new DoctorAvailabilityError(error, 400);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw new DoctorAvailabilityError('Availability revision is invalid.', 400);
  }
  return { expectedRevision: revision, timezone: 'UTC', slotDurationMinutes: Number(form.slotDurationMinutes),
    weeklyHours: form.weeklyHours.map((day) => ({ weekday: day.weekday,
      intervals: day.intervals.map(({ startTime, endTime }) => ({ startTime, endTime })) })) };
}

export function validAvailability(data) {
  if (!object(data) || typeof data.configured !== 'boolean' || data.timezone !== 'UTC'
    || !Number.isSafeInteger(data.revision) || data.revision < 0) return false;
  if (!data.configured) return data.revision === 0 && data.slotDurationMinutes === null && data.weeklyHours === null;
  return typeof data.slotDurationMinutes === 'number' && Array.isArray(data.weeklyHours)
    && validateAvailability({ slotDurationMinutes: data.slotDurationMinutes, weeklyHours: data.weeklyHours }) === '';
}

async function request(token, signal, init = {}) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(URL, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorAvailabilityError(timeout.aborted ? 'Availability request timed out. Try again.' : 'Could not reach availability. Check your connection and retry.');
  }
  signal.throwIfAborted();
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorAvailabilityError('Availability returned an unreadable response.', response.status);
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the weekly hours and slot duration.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 409: 'Availability changed or conflicts with an appointment.',
      503: 'Availability is busy. Retry shortly.' };
    const safeConflict = object(body?.conflict) && typeof body.conflict.date === 'string'
      && hhmm.test(body.conflict.startTime) && hhmm.test(body.conflict.endTime) ? body.conflict : null;
    throw new DoctorAvailabilityError(messages[response.status] ?? 'Availability request failed. Try again.', response.status, safeConflict);
  }
  if (body?.success !== true || !validAvailability(body.data)) throw new DoctorAvailabilityError('Availability returned incomplete data.');
  return body.data;
}

export const doctorAvailabilityRead = (token, signal) => request(token, signal);
export async function doctorAvailabilitySave(token, form, revision, signal) {
  const data = await request(token, signal, { method: 'PUT', body: JSON.stringify(availabilityPayload(form, revision)) });
  if (!data.configured || data.revision !== revision + 1) throw new DoctorAvailabilityError('Availability save returned an unexpected revision. Refresh before saving again.');
  return data;
}
