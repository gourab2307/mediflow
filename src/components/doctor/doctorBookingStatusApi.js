import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/doctor/settings';
const statuses = ['Available', 'Unavailable'];

export class DoctorBookingStatusError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export function validStatusProfile(body) {
  return body?.success === true && body.data?.doctor && statuses.includes(body.data.doctor.availabilityStatus)
    && typeof body.data.doctor.name === 'string';
}

async function request(path, token, signal, init = {}) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + path, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorBookingStatusError(timeout.aborted ? 'Status request timed out. Refresh to check the current status.'
      : 'Could not reach booking status. Check your connection and refresh.');
  }
  signal.throwIfAborted();
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted(); throw new DoctorBookingStatusError('Booking status returned an unreadable response.', response.status);
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Invalid availability status.', 401: 'Your session expired. Sign in again.',
      403: 'Doctor access is unavailable.', 404: 'Doctor profile was not found.',
      409: 'Booking status changed. Refresh before trying again.', 503: 'Booking status is busy. Retry shortly.' };
    throw new DoctorBookingStatusError(messages[response.status] ?? 'Booking status request failed. Try again.', response.status);
  }
  if (!validStatusProfile(body)) throw new DoctorBookingStatusError('Booking status returned incomplete data.');
  return body.data.doctor.availabilityStatus;
}

export const doctorBookingStatusRead = (token, signal) => request('/profile', token, signal);
export function doctorBookingStatusChange(token, next, signal) {
  if (!statuses.includes(next)) throw new DoctorBookingStatusError('Invalid availability status.', 400);
  return request('/availability-status', token, signal,
    { method: 'PATCH', body: JSON.stringify({ availabilityStatus: next }) }).then((confirmed) => {
    if (confirmed !== next) throw new DoctorBookingStatusError('Status response did not confirm the change. Refresh to check the current status.');
    return confirmed;
  });
}
