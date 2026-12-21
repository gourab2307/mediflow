import { API_BASE_URL } from '../../api/config.js';
import { DoctorAvailabilityError } from './doctorAvailabilityApi.js';

const ROOT = API_BASE_URL + '/api/doctor/availability/exceptions';
const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const utcDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
  && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

export function monthRange(month) {
  if (!/^\d{4}-\d{2}$/.test(month) || !utcDate(`${month}-01`)) throw new DoctorAvailabilityError('Invalid UTC calendar month.', 400);
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function emptyException() { return { fullDay: true, blockedIntervals: [], reason: '' }; }
export function exceptionForm(record) {
  return record ? { fullDay: record.fullDay, blockedIntervals: record.blockedIntervals.map(({ startTime, endTime }) => ({ startTime, endTime })),
    reason: record.reason ?? '' } : emptyException();
}
export function validateException(form) {
  if (!object(form) || typeof form.fullDay !== 'boolean' || !Array.isArray(form.blockedIntervals)) return 'Choose full-day or partial-day leave.';
  if (typeof form.reason !== 'string' || form.reason.trim().length > 500) return 'Reason must be at most 500 characters.';
  if (form.blockedIntervals.length > 16) return 'Use at most 16 blocked intervals.';
  if (form.fullDay && form.blockedIntervals.length) return 'Full-day leave cannot include blocked intervals.';
  if (!form.fullDay && !form.blockedIntervals.length) return 'Add at least one blocked interval.';
  let previousEnd = null;
  for (const interval of form.blockedIntervals) {
    if (!object(interval) || !time.test(interval.startTime) || !time.test(interval.endTime)) return 'Blocked times must use HH:mm in UTC.';
    if (interval.startTime >= interval.endTime) return 'Blocked interval end must be after its start.';
    if (previousEnd !== null && interval.startTime < previousEnd) return 'Blocked intervals must be in order and cannot overlap.';
    previousEnd = interval.endTime;
  }
  return '';
}
export function exceptionPayload(form, revision) {
  const problem = validateException(form);
  if (problem) throw new DoctorAvailabilityError(problem, 400);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new DoctorAvailabilityError('Exception revision is invalid.', 400);
  return { expectedRevision: revision, fullDay: form.fullDay, blockedIntervals: form.blockedIntervals.map(({ startTime, endTime }) => ({ startTime, endTime })), reason: form.reason };
}
export function validException(record) {
  return object(record) && utcDate(record.date) && Number.isSafeInteger(record.revision) && record.revision >= 0
    && validateException(record) === '';
}

async function request(url, token, signal, init = {}) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorAvailabilityError(timeout.aborted ? 'Leave request timed out. Try again.' : 'Could not reach leave calendar. Check your connection and retry.');
  }
  signal.throwIfAborted();
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted(); throw new DoctorAvailabilityError('Leave calendar returned an unreadable response.', response.status);
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the leave date and blocked times.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 404: 'This leave record is no longer available.',
      409: 'Leave changed or conflicts with an existing appointment.', 503: 'Leave calendar is busy. Retry shortly.' };
    const conflict = object(body?.conflict) && utcDate(body.conflict.date) && time.test(body.conflict.startTime)
      && time.test(body.conflict.endTime) ? { date: body.conflict.date, startTime: body.conflict.startTime,
        endTime: body.conflict.endTime } : null;
    throw new DoctorAvailabilityError(messages[response.status] ?? 'Leave request failed. Try again.', response.status, conflict);
  }
  if (body?.success !== true) throw new DoctorAvailabilityError('Leave calendar returned incomplete data.');
  return body;
}

export async function doctorExceptionList(token, month, signal) {
  const { from, to } = monthRange(month);
  const body = await request(`${ROOT}?from=${from}&to=${to}`, token, signal);
  if (body.timezone !== 'UTC' || body.from !== from || body.to !== to || !Array.isArray(body.data)
    || body.data.length > 366 || !body.data.every(validException)) throw new DoctorAvailabilityError('Leave calendar returned incomplete data.');
  return body.data;
}
export async function doctorExceptionSave(token, date, form, revision, signal) {
  if (!utcDate(date)) throw new DoctorAvailabilityError('Choose a valid UTC date.', 400);
  const body = await request(`${ROOT}/${date}`, token, signal, { method: 'PUT', body: JSON.stringify(exceptionPayload(form, revision)) });
  if (!validException(body.data) || body.data.date !== date || body.data.revision !== revision + 1) {
    throw new DoctorAvailabilityError('Leave save returned an unexpected revision. Reload before saving again.');
  }
  return body.data;
}
export async function doctorExceptionDelete(token, date, revision, signal) {
  if (!utcDate(date) || !Number.isSafeInteger(revision) || revision < 0) throw new DoctorAvailabilityError('Invalid leave record.', 400);
  const body = await request(`${ROOT}/${date}?expectedRevision=${revision}`, token, signal, { method: 'DELETE' });
  if (body.data?.date !== date || body.data?.deleted !== true) throw new DoctorAvailabilityError('Leave deletion returned incomplete data.');
  return body.data;
}
