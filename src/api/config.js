const configured = import.meta.env.VITE_API_BASE_URL?.trim();
const fallback = import.meta.env.DEV ? 'http://localhost:5001' : null;
const value = configured || fallback;
if (!value) throw new Error('VITE_API_BASE_URL is required for production builds.');
let parsed;
try { parsed = new URL(value); } catch { throw new Error('VITE_API_BASE_URL must be an absolute HTTP(S) URL.'); }
if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
  throw new Error('VITE_API_BASE_URL must be a clean HTTP(S) URL.');
}
if (import.meta.env.PROD && parsed.protocol !== 'https:') {
  throw new Error('VITE_API_BASE_URL must use HTTPS in production.');
}
export const API_BASE_URL = parsed.origin;
