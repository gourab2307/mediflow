const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { createAuthRateLimit } = require('../middleware/authRateLimit');

function response() {
  return { statusCode: 200, headers: {}, set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function attempt(middleware, ip) {
  const res = response();
  let accepted = false;
  middleware({ ip }, res, () => { accepted = true; });
  return { accepted, res };
}

test('login and registration IP windows expire, return Retry-After, and do not share counts', () => {
  let time = 0;
  const guard = createAuthRateLimit({ now: () => time });
  for (let i = 0; i < 30; i++) assert.equal(attempt(guard.loginIp, 'ip-a').accepted, true);
  const blocked = attempt(guard.loginIp, 'ip-a');
  assert.equal(blocked.res.statusCode, 429);
  assert.equal(blocked.res.headers['Retry-After'], '900');
  assert.equal(blocked.res.body.success, false);
  for (let i = 0; i < 5; i++) assert.equal(attempt(guard.registrationIp, 'ip-a').accepted, true);
  const registration = attempt(guard.registrationIp, 'ip-a');
  assert.equal(registration.res.statusCode, 429);
  assert.equal(registration.res.headers['Retry-After'], '3600');
  assert.equal(attempt(guard.loginIp, 'ip-b').accepted, true);
  time = 15 * 60 * 1000;
  assert.equal(attempt(guard.loginIp, 'ip-a').accepted, true);
  assert.equal(attempt(guard.registrationIp, 'ip-a').res.headers['Retry-After'], '2700');
  time = 60 * 60 * 1000;
  assert.equal(attempt(guard.registrationIp, 'ip-a').accepted, true);
});

test('failed-login keys isolate accounts and IPs, block concurrency, and reset only after success', () => {
  let time = 0;
  const guard = createAuthRateLimit({ now: () => time });
  const req = (ip) => ({ ip });
  const first = guard.reserveFailure(req('ip-a'), 'one@example.test');
  assert.equal(first.ok, true);
  assert.deepEqual(guard.reserveFailure(req('ip-a'), 'one@example.test'), { ok: false, retryAfter: 1 });
  assert.equal(guard.stats().activeFailures, 1);
  first.finish('failure'); first.finish('failure');
  assert.equal(guard.stats().activeFailures, 0);
  for (let i = 0; i < 4; i++) guard.reserveFailure(req('ip-a'), 'one@example.test').finish('failure');
  assert.deepEqual(guard.reserveFailure(req('ip-a'), 'one@example.test'), { ok: false, retryAfter: 900 });
  assert.equal(guard.reserveFailure(req('ip-a'), 'two@example.test').ok, true);
  guard.reserveFailure(req('ip-b'), 'one@example.test').finish('neutral');
  time = 15 * 60 * 1000;
  const afterExpiry = guard.reserveFailure(req('ip-a'), 'one@example.test');
  assert.equal(afterExpiry.ok, true);
  afterExpiry.finish('success');
  assert.equal(guard.stats().failureKeys >= 1, true); // Other account/IP keys remain.
  const reset = guard.reserveFailure(req('ip-a'), 'one@example.test');
  assert.equal(reset.ok, true);
  reset.finish('neutral');
});

test('bounded maps reject new keys without evicting active windows and clean expired entries', () => {
  let time = 0;
  const guard = createAuthRateLimit({ now: () => time, maxIps: 2, maxFailureKeys: 2 });
  assert.equal(attempt(guard.loginIp, 'ip-a').accepted, true);
  assert.equal(attempt(guard.loginIp, 'ip-b').accepted, true);
  assert.equal(attempt(guard.loginIp, 'ip-c').res.statusCode, 429);
  assert.equal(guard.stats().loginIps, 2);
  const held = guard.reserveFailure({ ip: 'ip-a' }, 'one@example.test');
  guard.reserveFailure({ ip: 'ip-b' }, 'two@example.test').finish('failure');
  assert.equal(guard.reserveFailure({ ip: 'ip-c' }, 'three@example.test').ok, false);
  assert.equal(guard.stats().failureKeys, 2);
  time = 15 * 60 * 1000;
  assert.equal(attempt(guard.loginIp, 'ip-c').accepted, true);
  const newKey = guard.reserveFailure({ ip: 'ip-c' }, 'three@example.test');
  assert.equal(newKey.ok, true);
  assert.equal(guard.stats().failureKeys, 2); // The active expired reservation was not evicted.
  held.finish('neutral');
  assert.equal(guard.stats().activeFailures, 1);
  newKey.finish('neutral');
});

test('auth routes reject blocked work before database or bcrypt and preserve login and role behavior', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret; });

  let time = 0;
  const guardModule = require('../middleware/authRateLimit');
  const savedGuard = guardModule.authRateLimit;
  guardModule.authRateLimit = createAuthRateLimit({ now: () => time });
  const activity = require('../activity/recordMutation');
  t.mock.method(activity, 'recordMutation', async () => {});
  const authPath = require.resolve('../routes/auth');
  const savedAuth = require.cache[authPath];
  delete require.cache[authPath];
  const auth = require('../routes/auth');
  t.after(() => {
    guardModule.authRateLimit = savedGuard;
    if (savedAuth) require.cache[authPath] = savedAuth; else delete require.cache[authPath];
  });

  const User = require('../models/User');
  const Patient = require('../models/Patient');
  const adminId = new mongoose.Types.ObjectId();
  const patientId = new mongoose.Types.ObjectId();
  const accounts = new Map([['admin@example.test', { _id: adminId, name: 'Synthetic admin',
    email: 'admin@example.test', password: 'hash', role: 'admin', isActive: true }],
  ['patient@example.test', { _id: patientId, name: 'Synthetic patient',
    email: 'patient@example.test', password: 'hash', role: 'patient', isActive: true }],
  ['disabled@example.test', { _id: new mongoose.Types.ObjectId(), name: 'Synthetic disabled',
    email: 'disabled@example.test', password: 'hash', role: 'doctor', isActive: false }]]);
  let queries = 0;
  let heldEmail = null;
  let enteredLookup;
  let releaseLookup;
  let failLookupOnce = true;
  t.mock.method(User, 'findOne', ({ email }) => {
    queries++;
    const value = accounts.get(email) ?? null;
    const read = () => email === 'error@example.test' && failLookupOnce
      ? (failLookupOnce = false, Promise.reject(new Error('Synthetic lookup failure')))
      : email === heldEmail ? new Promise((resolve) => {
      releaseLookup = () => resolve(value);
      enteredLookup?.();
    }) : Promise.resolve(value);
    return { select() { return read(); }, then(resolve, reject) { return read().then(resolve, reject); } };
  });
  t.mock.method(User, 'findById', async (id) => [...accounts.values()].find((account) => String(account._id) === String(id)) ?? null);
  const compare = t.mock.method(bcrypt, 'compare', async (password) => password === 'correct');
  const hash = t.mock.method(bcrypt, 'hash', async () => 'hash');
  t.mock.method(User, 'create', async ([values]) => {
    const created = { ...values, _id: new mongoose.Types.ObjectId(), isActive: true };
    accounts.set(values.email, created);
    return [created];
  });
  t.mock.method(Patient, 'create', async ([values]) => [{ ...values, _id: new mongoose.Types.ObjectId() }]);
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }));

  const app = express();
  app.use(express.json());
  app.use('/api/auth', auth);
  const { protect, authorize } = require('../middleware/authMiddleware');
  app.get('/admin-only', protect, authorize('admin'), (req, res) => res.json({ success: true }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function post(path, body) {
    const res = await fetch(origin + '/api/auth/' + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { status: res.status, retry: res.headers.get('retry-after'), body: await res.json() };
  }
  const login = (email, password) => post('login', { email, password });
  const register = (email) => post('register', { name: 'Synthetic patient', email, password: 'safe-test-password',
    age: 28, gender: 'Other', phone: '9876543210' });

  const good = await login(' ADMIN@example.test ', 'correct');
  assert.equal(good.status, 200);
  assert.equal(jwt.verify(good.body.data.token, secret).role, 'admin');
  const protectedResponse = await fetch(origin + '/admin-only', { headers: { Authorization: 'Bearer ' + good.body.data.token } });
  assert.equal(protectedResponse.status, 200);
  assert.equal((await fetch(origin + '/admin-only')).status, 401);
  const patientLogin = await login('patient@example.test', 'correct');
  assert.equal(patientLogin.status, 200);
  assert.equal((await fetch(origin + '/admin-only', { headers: { Authorization: 'Bearer ' + patientLogin.body.data.token } })).status, 403);
  assert.equal((await login('disabled@example.test', 'correct')).status, 403);
  assert.equal((await register('new@example.test')).status, 201);
  assert.equal(hash.mock.callCount(), 1);

  const badExisting = await login('admin@example.test', 'wrong');
  const badMissing = await login('missing@example.test', 'wrong');
  assert.equal(badExisting.status, 401);
  assert.equal(badMissing.status, 401);
  assert.deepEqual(badExisting.body, badMissing.body);
  for (let i = 0; i < 4; i++) assert.equal((await login('admin@example.test', 'wrong')).status, 401);
  const beforeBlocked = { queries, compares: compare.mock.callCount() };
  const blocked = await login('admin@example.test', 'wrong');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.retry) > 0);
  assert.deepEqual({ queries, compares: compare.mock.callCount() }, beforeBlocked);

  // Other identifiers are isolated, and a successful login clears only that failure key.
  for (let i = 0; i < 4; i++) assert.equal((await login('missing@example.test', 'wrong')).status, 401);
  const missingBlocked = await login('missing@example.test', 'wrong');
  assert.equal(missingBlocked.status, 429);
  time = 15 * 60 * 1000;
  for (let i = 0; i < 4; i++) assert.equal((await login('admin@example.test', 'wrong')).status, 401);
  assert.equal((await login('admin@example.test', 'correct')).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await login('admin@example.test', 'wrong')).status, 401);
  assert.equal((await login('admin@example.test', 'wrong')).status, 429);

  for (let i = 0; i < 4; i++) assert.equal((await register('new-' + i + '@example.test')).status, 201);
  const beforeRegistrationBlock = { queries, hashes: hash.mock.callCount() };
  const registrationBlocked = await register('extra@example.test');
  assert.equal(registrationBlocked.status, 429);
  assert.ok(Number(registrationBlocked.retry) > 0);
  assert.deepEqual({ queries, hashes: hash.mock.callCount() }, beforeRegistrationBlock);

  // Malformed login requests still consume the IP budget, before any database work.
  let ipBlocked = false;
  for (let i = 0; i < 30; i++) {
    const attempt = await login('', '');
    if (attempt.status === 429) { ipBlocked = true; break; }
    assert.equal(attempt.status, 400);
  }
  assert.equal(ipBlocked, true);
  const beforeIpBlock = { queries, compares: compare.mock.callCount() };
  const blockedByIp = await login('other@example.test', 'wrong');
  assert.equal(blockedByIp.status, 429);
  assert.deepEqual({ queries, compares: compare.mock.callCount() }, beforeIpBlock);

  time = 30 * 60 * 1000;
  heldEmail = 'slow@example.test';
  const entered = new Promise((resolve) => { enteredLookup = resolve; });
  const firstSlow = login(heldEmail, 'wrong');
  await entered;
  const beforeConcurrent = queries;
  const concurrent = await login(heldEmail, 'wrong');
  assert.equal(concurrent.status, 429);
  assert.equal(concurrent.retry, '1');
  assert.equal(queries, beforeConcurrent);
  releaseLookup();
  assert.equal((await firstSlow).status, 401);
  heldEmail = null;
  assert.equal((await login('slow@example.test', 'wrong')).status, 401);

  const priorError = console.error;
  console.error = () => {};
  try { assert.equal((await login('error@example.test', 'wrong')).status, 500); }
  finally { console.error = priorError; }
  assert.equal((await login('error@example.test', 'wrong')).status, 401,
    'a database error must release the account reservation');
});
