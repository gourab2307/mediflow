import test from 'node:test';
import assert from 'node:assert/strict';
import { activityActions, activityRequest, validActivityPage, utcDateError } from './activityApi.js';

const row = { id: 'activityLog:507f1f77bcf86cd799439011', source: 'activityLog', module: 'Patient', action: 'Create',
  summary: 'Patient profile created', timestamp: '2026-01-02T12:00:00.000Z',
  actor: { id: '507f1f77bcf86cd799439012', name: 'Admin', role: 'admin' } };
const page = { success: true, count: 1, data: [row], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } };

test('UTC date range validates calendar days and order', () => {
  assert.equal(utcDateError('2026-02-28', '2026-03-01'), '');
  assert.match(utcDateError('2026-02-30', ''), /real UTC dates/);
  assert.match(utcDateError('2026-03-01', '2026-02-28'), /on or before/);
});

test('Settings audit actions remain inspectable in the existing Activity Logs feed', () => {
  for (const action of ['ProfileUpdate', 'PasswordChange', 'HospitalSettingsUpdate']) {
    assert.equal(validActivityPage({ ...page, data: [{ ...row, module: 'Administration', action,
      summary: 'Administrator settings changed' }] }), true);
  }
});

test('doctor settings actions are filterable and accepted in the Activity Logs feed', () => {
  for (const [module, action] of [['Clinical', 'DoctorSelfProfileUpdate'],
    ['Clinical', 'DoctorSelfAvailabilityChange'], ['Authentication', 'DoctorPasswordChange']]) {
    assert.ok(activityActions[module].includes(action));
    assert.equal(validActivityPage({ ...page, data: [{ ...row, module, action,
      summary: 'Doctor settings changed', actor: { ...row.actor, role: 'doctor' } }] }), true);
  }
});

test('authenticated read sends only server filters and accepts safe merged records', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/activity-logs');
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams), { page: '1', limit: '10', module: 'Patient', from: '2026-01-01' });
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'GET');
    assert(options.signal instanceof AbortSignal);
    return Response.json(page);
  });
  assert.deepEqual(await activityRequest('test-token', { page: 1, limit: 10, module: 'Patient', from: '2026-01-01', search: '' }, new AbortController().signal), page);
});

test('invalid and incomplete responses are rejected without exposing server diagnostics', async (t) => {
  assert.equal(validActivityPage({ ...page, data: [{ ...row, actor: { ...row.actor, role: 'visitor' } }] }), false);
  assert.equal(validActivityPage({ ...page, pagination: { ...page.pagination, totalPages: 2 } }), false);
  for (const [response, expected] of [[Response.json({ message: 'PRIVATE' }, { status: 403 }), 403],
    [Response.json({ success: true }), undefined]]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(activityRequest('token', {}, new AbortController().signal), (error) =>
      error.status === expected && !error.message.includes('PRIVATE'));
    fetch.mock.restore();
  }
});

test('cancelled requests cannot return an obsolete page', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const pending = activityRequest('token', {}, controller.signal);
  controller.abort();
  release(Response.json(page));
  await assert.rejects(pending, { name: 'AbortError' });
});
