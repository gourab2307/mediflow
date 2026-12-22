import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/patient/profile';
const GENDERS = ['Male', 'Female', 'Other'];
import { INDIAN_MOBILE_HELP, normalizeIndianMobile } from '../../utils/indianMobile.js';
const hasControls = (value) => [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
export class PatientSettingsError extends Error {
  constructor(message, status = 0, uncertain = false) { super(message); this.status = status; this.uncertain = uncertain; }
}
export function mapPatientProfile(body) {
  const row = body?.data;
  if (body?.success !== true || typeof row?.id !== 'string' || typeof row.name !== 'string' ||
    typeof row.phone !== 'string' || !Number.isSafeInteger(row.age) || row.age < 0 || row.age > 150 ||
    !GENDERS.includes(row.gender) || typeof row.email !== 'string' || row.role !== 'patient') {
    throw new PatientSettingsError('Patient profile is incomplete. Retry.');
  }
  return { id: row.id, name: row.name, phone: row.phone, age: row.age,
    gender: row.gender, email: row.email, role: row.role };
}
export function profileForm(profile) {
  return { name: profile.name, phone: profile.phone, age: String(profile.age), gender: profile.gender };
}
export function profileValidation(form, current) {
  const name = form.name.trim();
  const phone = form.phone.trim();
  if (!name || name.length > 120 || hasControls(name)) return 'Name must be 1–120 characters without control characters.';
  if ((!current || phone !== current.phone) && !normalizeIndianMobile(phone)) return INDIAN_MOBILE_HELP;
  if (!/^(0|[1-9]\d*)$/.test(form.age) || Number(form.age) > 150) return 'Age must be a whole number from 0 to 150.';
  if (!GENDERS.includes(form.gender)) return 'Choose a valid gender.';
  return '';
}
export function profilePayload(form, current) {
  const error = profileValidation(form, current);
  if (error) throw new PatientSettingsError(error, 400);
  const values = { name: form.name.trim(), phone: form.phone.trim(), age: Number(form.age), gender: form.gender };
  const changed = current ? Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== current[key])) : values;
  if (changed.phone !== undefined) changed.phone = normalizeIndianMobile(changed.phone);
  return changed;
}
export function profileDirty(form, profile) {
  if (!form || !profile) return false;
  return form.name !== profile.name || form.phone !== profile.phone ||
    form.age !== String(profile.age) || form.gender !== profile.gender;
}
export function profileMatches(profile, payload) {
  return profile && Object.entries(payload).every(([field, value]) => profile[field] === value);
}
export function patientIdentityUpdate(profile) {
  return { name: profile.name, email: profile.email };
}
export function selectPatientTheme(value, setTheme) {
  if (value !== 'light' && value !== 'dark') return false;
  setTheme(value);
  return true;
}
async function profileRequest(token, signal, method, body) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(ROOT, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientSettingsError(timeout.aborted ? 'Profile request timed out.' : 'Could not connect to profile settings.', 0, method === 'PUT');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Check the profile fields and try again.', 401: 'Your session expired. Sign in again.',
      403: 'Patient access is unavailable.', 409: 'Profile changed. Review your edits and reload before retrying.',
      503: 'Profile service timed out. Verify the saved profile before retrying.' };
    throw new PatientSettingsError(messages[response.status] ?? 'Profile settings are unavailable. Retry.', response.status,
      method === 'PUT' && response.status >= 500);
  }
  let responseBody;
  try { responseBody = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientSettingsError('Profile response could not be read. Verify the saved profile before retrying.', 0, method === 'PUT');
  }
  signal.throwIfAborted();
  try { return mapPatientProfile(responseBody); } catch (error) {
    if (method === 'PUT') throw new PatientSettingsError(error.message, 0, true);
    throw error;
  }
}
export const patientProfileRead = (token, signal) => profileRequest(token, signal, 'GET');
export const patientProfileSave = (token, form, signal, current) => profileRequest(token, signal, 'PUT', profilePayload(form, current));

export const blankPatientPassword = () => ({ currentPassword: '', newPassword: '', confirmPassword: '' });
export function patientPasswordValidation(form) {
  if (typeof form?.currentPassword !== 'string' || !form.currentPassword) return 'Enter your current password.';
  if (typeof form.newPassword !== 'string' || Array.from(form.newPassword).length < 8 ||
    new TextEncoder().encode(form.newPassword).length > 72) {
    return 'Use a new password of at least 8 characters and at most 72 UTF-8 bytes.';
  }
  if (form.currentPassword === form.newPassword) return 'Choose a different password.';
  if (form.confirmPassword !== form.newPassword) return 'New passwords do not match.';
  return '';
}
export function patientPasswordPayload(form) {
  const issue = patientPasswordValidation(form);
  if (issue) throw new PatientSettingsError(issue, 400);
  return { currentPassword: form.currentPassword, newPassword: form.newPassword };
}
export function passwordChangeGate() {
  let busy = false;
  return { get busy() { return busy; }, async run(operation) {
    if (busy) return null;
    busy = true;
    try { return await operation(); } finally { busy = false; }
  } };
}
export async function patientPasswordChange(token, form, signal) {
  const payload = patientPasswordPayload(form);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(API_BASE_URL + '/api/patient/settings/password', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store',
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PatientSettingsError('Password change outcome is unknown. Sign out and verify which password works.', 0, true);
  }
  signal.throwIfAborted();
  let body;
  try { body = await response.json(); } catch {
    signal.throwIfAborted();
    throw new PatientSettingsError('Password response was unreadable. Sign out and verify which password works.', response.status, true);
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the new password requirements.', 401: 'Your session expired. Sign in again.',
      403: 'Current password is incorrect or patient access is unavailable.',
      409: 'Account changed. Sign in again before another password change.',
      503: 'Password change outcome is unknown. Sign out and verify which password works.' };
    throw new PatientSettingsError(messages[response.status] ?? 'Password change failed. Sign out and verify which password works.',
      response.status, response.status >= 500);
  }
  if (body?.success !== true || typeof body.message !== 'string') {
    throw new PatientSettingsError('Password response was incomplete. Sign out and verify which password works.', 0, true);
  }
  return body.message;
}
export async function changePatientPasswordAndLogout(token, form, signal, onConfirmed) {
  const message = await patientPasswordChange(token, form, signal);
  signal.throwIfAborted();
  onConfirmed();
  return message;
}
