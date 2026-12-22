import { API_BASE_URL } from '../../api/config.js';
const API_URL = API_BASE_URL + '/api/settings';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string';

export class SettingsRequestError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function validProfile(value) {
  return object(value) && /^[a-f\d]{24}$/i.test(value.id) && text(value.name) && text(value.email) &&
    value.role === 'admin' && text(value.updatedAt) && Number.isFinite(Date.parse(value.updatedAt));
}

export function validHospital(value) {
  return object(value) && ['name', 'address', 'phone', 'email'].every((key) => text(value[key])) &&
    (value.updatedAt === null || text(value.updatedAt) && Number.isFinite(Date.parse(value.updatedAt)));
}

export function profileError(value) {
  if (!value.name.trim() || value.name.trim().length > 120) return 'Enter a name of 1 to 120 characters.';
  const email = value.email.trim();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
  return '';
}

export function hospitalError(value) {
  if (!value.name.trim() || value.name.trim().length > 160) return 'Enter a hospital name of 1 to 160 characters.';
  if (value.address.trim().length > 500) return 'Address must be at most 500 characters.';
  const phone = value.phone.trim();
  if (phone.length > 40 || phone && !/^[+\d][\d\s()+.-]*$/.test(phone)) return 'Enter a valid phone number of at most 40 characters.';
  const email = value.email.trim();
  if (email.length > 254 || email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid hospital email address.';
  return '';
}

export function passwordError(value) {
  if (!value.currentPassword) return 'Enter your current password.';
  if (Array.from(value.newPassword).length < 8 || new TextEncoder().encode(value.newPassword).length > 72) return 'Use a new password of at least 8 characters and at most 72 UTF-8 bytes.';
  if (value.newPassword === value.currentPassword) return 'Choose a different password.';
  if (value.confirmPassword !== value.newPassword) return 'New passwords do not match.';
  return '';
}

export async function settingsRequest(token, resource, { method = 'GET', body, signal } = {}) {
  const timeout = AbortSignal.timeout(20000);
  let response;
  let result;
  try {
    response = await fetch(API_URL + '/' + resource, { method,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    result = await response.json().catch(() => null);
    signal?.throwIfAborted();
    timeout.throwIfAborted();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SettingsRequestError(timeout.aborted ? 'Settings took too long to respond. Try again.' :
      method === 'GET' ? 'Could not load Settings. Check your connection and try again.' :
        'Could not confirm the settings change. Refresh before retrying.');
  }
  if (!response.ok) {
    const messages = { 400: 'Review the entered values and try again.',
      401: 'Your session expired. Sign in again.',
      403: resource === 'password' ? 'Current password is incorrect, or administrator access is unavailable.' : 'Only active administrators can use Settings.',
      409: resource === 'profile' ? 'That email is already in use.' : 'Settings changed. Refresh and try again.' };
    throw new SettingsRequestError(messages[response.status] ?? 'Settings could not be updated. Try again.', response.status);
  }
  const valid = result?.success === true && (resource === 'profile' ? validProfile(result.data) :
    resource === 'hospital' ? validHospital(result.data) : resource === 'password' && text(result.message));
  if (!valid) throw new SettingsRequestError('Settings returned an incomplete response.');
  return result;
}
