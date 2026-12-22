import { API_BASE_URL } from './config.js';

export const AUTH_TIMEOUT_MS = 12000;

export class AuthRequestError extends Error {}

export async function submitAuth(mode, body, signal, { request = fetch, timeout = AbortSignal.timeout(AUTH_TIMEOUT_MS) } = {}) {
  const combined = AbortSignal.any([signal, timeout]);
  let response;
  try {
    response = await request(`${API_BASE_URL}/api/auth/${mode}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: combined,
    });
  } catch {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    throw new AuthRequestError(timeout.aborted ? 'The request timed out. Please try again.' : 'Unable to connect to the server. Please try again.');
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  let result;
  try { result = await response.json(); } catch {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    throw new AuthRequestError(timeout.aborted ? 'The request timed out. Please try again.' : 'The server returned an unreadable response. Please try again.');
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (timeout.aborted) throw new AuthRequestError('The request timed out. Please try again.');
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new AuthRequestError('The server returned an unexpected response. Please try again.');
  if (!response.ok) {
    const safeStatus = [400, 401, 403, 409, 429].includes(response.status);
    const message = safeStatus && typeof result.message === 'string' && result.message.length <= 200 && result.message.trim()
      ? result.message : response.status === 503 ? 'Authentication is temporarily unavailable. Please try again.'
        : 'Unable to complete the request. Please try again.';
    throw new AuthRequestError(message);
  }
  if (result.success !== true || mode === 'login' &&
      (typeof result.data?.token !== 'string' || !result.data.token ||
       !['admin', 'doctor', 'patient'].includes(result.data?.user?.role))) {
    throw new AuthRequestError('The server returned an unexpected response. Please try again.');
  }
  return result;
}
