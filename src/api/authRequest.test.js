import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_TIMEOUT_MS, AuthRequestError, submitAuth } from './authRequest.js';

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const signal = () => new AbortController().signal;

test('successful login and registration preserve request body and result', async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    return response(200, { success: true, data: { token: 'synthetic-token', user: { role: 'patient' } } });
  };
  const login = await submitAuth('login', { email: 'synthetic@example.test', password: 'synthetic-password' }, signal(), { request });
  assert.equal(login.data.user.role, 'patient');
  assert.equal(calls[0].url, 'http://localhost:5001/api/auth/login');
  assert.equal(JSON.parse(calls[0].options.body).email, 'synthetic@example.test');
  assert.equal(calls[0].options.method, 'POST');
  const registered = await submitAuth('register', {}, signal(), { request: async () => response(201, { success: true }) });
  assert.equal(registered.success, true);
  assert.equal(AUTH_TIMEOUT_MS, 12000);
});

test('known authentication errors remain useful while 503 never requests local logout', async () => {
  for (const [status, message, expected] of [
    [401, 'Invalid email or password.', /Invalid email or password/],
    [429, 'Too many attempts. Try again later.', /Too many attempts/],
    [503, 'PRIVATE_DATABASE_DETAILS', /temporarily unavailable/],
  ]) {
    await assert.rejects(submitAuth('login', {}, signal(), { request: async () => response(status, { success: false, message }) }),
      (error) => error instanceof AuthRequestError && expected.test(error.message) && !error.message.includes('PRIVATE'));
  }
});

test('network, timeout, non-JSON and malformed success responses are safe', async () => {
  await assert.rejects(submitAuth('login', {}, signal(), { request: async () => { throw new Error('PRIVATE_URL'); } }),
    (error) => error instanceof AuthRequestError && /connect/.test(error.message) && !error.message.includes('PRIVATE'));
  const deadline = new AbortController();
  deadline.abort();
  await assert.rejects(submitAuth('login', {}, signal(), { timeout: deadline.signal, request: async () => { throw new Error('PRIVATE_TIMEOUT'); } }),
    (error) => error instanceof AuthRequestError && /timed out/.test(error.message));
  await assert.rejects(submitAuth('login', {}, signal(), { request: async () => ({ ok: true, json: async () => { throw new SyntaxError('PRIVATE_HTML'); } }) }),
    (error) => error instanceof AuthRequestError && /unreadable response/.test(error.message));
  await assert.rejects(submitAuth('login', {}, signal(), { request: async () => response(200, { success: true, data: {} }) }),
    (error) => error instanceof AuthRequestError && /unexpected response/.test(error.message));
});

test('aborted authentication responses cannot become a successful login', async () => {
  const controller = new AbortController();
  let finish;
  const pending = submitAuth('login', {}, controller.signal, { request: () => new Promise((resolve) => { finish = resolve; }) });
  controller.abort();
  finish(response(200, { success: true, data: { token: 'synthetic', user: { role: 'admin' } } }));
  await assert.rejects(pending, (error) => error.name === 'AbortError');
});
