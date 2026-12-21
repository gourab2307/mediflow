import { API_BASE_URL } from '../../api/config.js';
const DAY_MS = 86_400_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export class PatientSlotsError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export function utcDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}
export function bookingWindow(now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { first: today.toISOString().slice(0, 10), last: new Date(today.getTime() + 90 * DAY_MS).toISOString().slice(0, 10) };
}
export function dateInWindow(value, window) {
  return Boolean(utcDay(value) && value >= window.first && value <= window.last);
}
export function calendarMonth(month) {
  const first = utcDay(month + '-01');
  if (!first) return { offset: 0, dates: [] };
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return { offset: first.getUTCDay(), dates: Array.from({ length: count }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, '0')}`) };
}
export function shiftMonth(month, offset) {
  const date = utcDay(month + '-01');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
}
export function slotKey(slot) { return slot ? `${slot.startTime}-${slot.endTime}` : null; }
export function retainAvailableSlot(selected, data) {
  return data?.configured && selected && data.slots.find((slot) => slotKey(slot) === slotKey(selected)) || null;
}
export function slotPeriod(startTime) {
  const hour = Number(startTime.slice(0, 2));
  return hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
}
export function validSlots(data, date) {
  return data?.success === true && data.date === date && data.timezone === 'UTC'
    && typeof data.configured === 'boolean' && Number.isSafeInteger(data.total)
    && data.total >= 0 && (data.configured
      ? Number.isSafeInteger(data.slotDurationMinutes) && data.slotDurationMinutes >= 5
        && data.slotDurationMinutes <= 120 : data.slotDurationMinutes === null)
    && Array.isArray(data.slots) && data.slots.length === data.total
    && (!data.configured ? data.total === 0 : data.slots.every((slot) => HHMM.test(slot.startTime)
      && HHMM.test(slot.endTime) && slot.startTime < slot.endTime));
}
export async function availableSlotsRequest(doctorId, date, token, signal) {
  if (!dateInWindow(date, bookingWindow())) throw new PatientSlotsError('Choose a UTC date within the next 90 days.');
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/doctors/${encodeURIComponent(doctorId)}/available-slots?date=${date}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientSlotsError(timeout.aborted ? 'Slot request timed out. Retry.' : 'Could not reach available slots. Retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) throw new PatientSlotsError(response.status === 401 ? 'Your session expired. Sign in again.'
    : response.status === 403 ? 'Patient access is unavailable.'
      : response.status === 409 ? 'This doctor is unavailable for new bookings.'
        : response.status === 404 ? 'Doctor is no longer available.' : 'Could not load slots. Retry.', response.status);
  let data;
  try { data = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientSlotsError('Slot response could not be read. Retry.');
  }
  signal.throwIfAborted();
  if (!validSlots(data, date)) throw new PatientSlotsError('Slot information is incomplete. Retry.');
  return data;
}
