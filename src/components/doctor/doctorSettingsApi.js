import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/doctor/settings/';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const controls = (value) => [...value].some((character) => {
  const code = character.charCodeAt(0);
  return code <= 8 || code >= 11 && code <= 31 || code === 127;
});
import { INDIAN_MOBILE_HELP, normalizeIndianMobile } from '../../utils/indianMobile.js';
export const blankPassword = () => ({ currentPassword: '', newPassword: '', confirmPassword: '' });

export class DoctorSettingsError extends Error {
  constructor(message, status = 0, uncertain = false) { super(message); this.status = status; this.uncertain = uncertain; }
}

export function profileForm(data) {
  return { name: data.doctor.name ?? '', phone: data.doctor.phone ?? '', bio: data.doctor.bio ?? '' };
}
export function profileValidation(form, current) {
  if (!object(form) || typeof form.name !== 'string' || typeof form.phone !== 'string' || typeof form.bio !== 'string') return 'Review profile fields.';
  const name = form.name.trim(); const number = form.phone.trim(); const bio = form.bio.trim();
  if (!name || name.length > 120 || controls(name)) return 'Name must be 1 to 120 characters without control characters.';
  if ((!current || number !== current.phone) && !normalizeIndianMobile(number)) return INDIAN_MOBILE_HELP;
  if (bio.length > 2000 || controls(bio)) return 'Bio must be at most 2,000 characters without control characters.';
  return '';
}
export function profilePayload(form, current) {
  const problem = profileValidation(form, current);
  if (problem) throw new DoctorSettingsError(problem, 400);
  const values = { name: form.name.trim(), phone: form.phone.trim(), bio: form.bio.trim() };
  const changed = current ? Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== current[key])) : values;
  if (changed.phone !== undefined) changed.phone = normalizeIndianMobile(changed.phone);
  return changed;
}
export function passwordValidation(form) {
  if (!form?.currentPassword) return 'Enter your current password.';
  if (typeof form.newPassword !== 'string' || Array.from(form.newPassword).length < 8 || new TextEncoder().encode(form.newPassword).length > 72) {
    return 'Use a new password of at least 8 characters and at most 72 UTF-8 bytes.';
  }
  if (form.currentPassword === form.newPassword) return 'Choose a different password.';
  if (form.confirmPassword !== form.newPassword) return 'New passwords do not match.';
  return '';
}
export function validProfile(data) {
  const doctor = data?.doctor; const account = data?.account;
  return object(doctor) && object(account) && account.role === 'doctor'
    && ['name', 'phone', 'bio', 'specialization', 'qualification'].every((field) => typeof doctor[field] === 'string')
    && typeof account.name === 'string' && typeof account.email === 'string'
    && ['Available', 'Unavailable'].includes(doctor.availabilityStatus)
    && typeof doctor.experience === 'number' && Number.isFinite(doctor.experience)
    && typeof doctor.consultationFee === 'number' && Number.isFinite(doctor.consultationFee)
    && (doctor.department === null || object(doctor.department) && typeof doctor.department.name === 'string');
}

async function request(resource, token, signal, init = {}) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT + resource, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DoctorSettingsError(timeout.aborted ? 'Request timed out. Check the saved state before trying again.'
      : 'Connection failed. Check the saved state before trying again.', 0, init.method !== undefined);
  }
  signal.throwIfAborted();
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DoctorSettingsError('Settings returned an unreadable response. Check the saved state before trying again.', response.status, init.method !== undefined);
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the entered values.', 401: 'Your session expired. Sign in again.',
      403: resource === 'password' ? 'Current password is incorrect or doctor access is unavailable.' : 'Doctor access is unavailable.',
      404: 'Doctor profile was not found.', 409: 'Account or profile changed. Refresh before trying again.',
      503: 'Settings are busy. Retry shortly.' };
    throw new DoctorSettingsError(messages[response.status] ?? 'Settings request failed. Try again.', response.status);
  }
  return body;
}

export async function doctorProfileRead(token, signal) {
  const body = await request('profile', token, signal);
  if (body?.success !== true || !validProfile(body.data)) throw new DoctorSettingsError('Settings returned incomplete profile data.');
  return body.data;
}
export async function doctorProfileSave(token, form, signal, current) {
  const body = await request('profile', token, signal, { method: 'PUT', body: JSON.stringify(profilePayload(form, current)) });
  if (body?.success !== true || !validProfile(body.data)) throw new DoctorSettingsError('Profile save returned incomplete data. Refresh to check the saved state.', 0, true);
  return body.data;
}
export async function doctorPasswordChange(token, form, signal) {
  const problem = passwordValidation(form);
  if (problem) throw new DoctorSettingsError(problem, 400);
  const body = await request('password', token, signal, { method: 'POST', body: JSON.stringify({ currentPassword: form.currentPassword,
    newPassword: form.newPassword }) });
  if (body?.success !== true || typeof body.message !== 'string') throw new DoctorSettingsError('Password response was incomplete. Sign out and verify which password is active.', 0, true);
  return body.message;
}
