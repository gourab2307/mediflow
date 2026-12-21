import { API_BASE_URL } from '../../api/config.js';
import { bookingWindow, dateInWindow } from './patientSlotsApi.js';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[a-f\d]{24}$/i;
export class PatientBookingError extends Error {
  constructor(message, status = 0, uncertain = false) { super(message); this.status = status; this.uncertain = uncertain; }
}

export function bookingPayload(confirmation, type, reason, now = new Date()) {
  const doctor = confirmation?.doctor;
  const slot = confirmation?.slot;
  if (!ID.test(doctor?.id ?? '') || doctor.availabilityStatus !== 'Available' ||
      !dateInWindow(confirmation?.date, bookingWindow(now)) ||
      !TIME.test(slot?.startTime ?? '') || !TIME.test(slot?.endTime ?? '') ||
      slot.startTime >= slot.endTime) {
    throw new PatientBookingError('Choose an available doctor, UTC date and slot again.');
  }
  if (!['In-Person', 'Teleconsultation'].includes(type)) {
    throw new PatientBookingError('Choose an appointment type.');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
    throw new PatientBookingError('Reason must be 1 to 500 characters.');
  }
  return { doctor: doctor.id, appointmentDate: confirmation.date,
    startTime: slot.startTime, endTime: slot.endTime, type, reason: reason.trim() };
}

export function createSubmissionGate() {
  let pending = false;
  return {
    get pending() { return pending; },
    async run(operation) {
      if (pending) return null;
      pending = true;
      try { return await operation(); } finally { pending = false; }
    },
  };
}

export async function submitPatientBooking(payload, token) {
  let response;
  try {
    response = await fetch(API_BASE_URL + '/api/patient/appointments', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(payload),
    });
  } catch {
    throw new PatientBookingError('The request outcome is unknown. Check My Appointments before trying again.', 0, true);
  }
  if (!response.ok) {
    if (response.status === 409) throw new PatientBookingError('That slot is no longer available. Choose a current slot.', 409);
    if (response.status === 401) throw new PatientBookingError('Your session expired. Sign in again.', 401);
    if (response.status === 403) throw new PatientBookingError('Patient booking access is unavailable.', 403);
    if (response.status === 400) throw new PatientBookingError('Booking details were rejected. Review them and try again.', 400);
    throw new PatientBookingError('The request outcome is unknown. Check My Appointments before trying again.', response.status, true);
  }
  let body;
  try { body = await response.json(); } catch {
    throw new PatientBookingError('The request outcome is unknown. Check My Appointments before trying again.', 0, true);
  }
  const row = body?.appointment;
  if (response.status !== 201 || body.success !== true || !ID.test(row?._id ?? '') ||
      row.status !== 'Pending' || row.appointmentDate?.slice(0, 10) !== payload.appointmentDate ||
      row.startTime !== payload.startTime || row.endTime !== payload.endTime || row.type !== payload.type ||
      row.doctor?._id !== payload.doctor) {
    throw new PatientBookingError('The request outcome is unknown. Check My Appointments before trying again.', 0, true);
  }
  return row;
}
