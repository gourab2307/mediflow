const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');

test('HTTP logout revokes all account tokens once and preserves login, role and patient checks', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret; });

  const accounts = new Map();
  for (const role of ['admin', 'doctor', 'patient']) {
    const account = { _id: new mongoose.Types.ObjectId(), email: `${role}@example.test`,
      name: `Synthetic ${role}`, password: 'synthetic-hash', role, isActive: true,
      patientArchiveSuspended: false, authTokenVersion: 0, patientTokenVersion: 0 };
    accounts.set(String(account._id), account);
  }
  const byRole = (role) => [...accounts.values()].find((account) => account.role === role);
  const token = (account, options = {}) => jwt.sign({ sub: String(account._id), role: account.role,
    ...(account.authTokenVersion === undefined ? {} : { authTokenVersion: account.authTokenVersion }),
    ...(account.role === 'patient' ? { patientTokenVersion: account.patientTokenVersion } : {}) }, secret,
  { expiresIn: options.expiresIn ?? '1h', ...(options.jwtid ? { jwtid: options.jwtid } : {}) });

  t.mock.method(User, 'findById', async (id) => {
    const account = accounts.get(String(id));
    return account ? { ...account } : null;
  });
  t.mock.method(User, 'findOne', ({ email }) => ({ select: async () => {
    const account = [...accounts.values()].find((candidate) => candidate.email === email);
    return account ? { ...account } : null;
  } }));
  t.mock.method(bcrypt, 'compare', async (password) => password === 'synthetic-password');
  const activity = require('../activity/recordMutation');
  t.mock.method(activity, 'recordMutation', async () => {});
  let failWrite = false;
  let writeCalls = 0;
  let holdConcurrentWrites = false;
  const waitingWrites = [];
  const update = t.mock.method(User, 'updateOne', async (filter, change) => {
    writeCalls++;
    if (failWrite) throw new Error('Synthetic database outage');
    if (holdConcurrentWrites) {
      await new Promise((resolve) => {
        waitingWrites.push(resolve);
        if (waitingWrites.length === 2) waitingWrites.splice(0).forEach((release) => release());
      });
    }
    const account = accounts.get(String(filter._id));
    const expectedVersion = filter.authTokenVersion ?? (filter.$or ? 0 : undefined);
    const actualVersion = account?.authTokenVersion ?? 0;
    if (!account || filter.role !== account.role || account.isActive !== true ||
      account.role === 'patient' && account.patientArchiveSuspended || actualVersion !== expectedVersion ||
      change.$inc?.authTokenVersion !== 1) return { matchedCount: 0, modifiedCount: 0 };
    account.authTokenVersion = actualVersion + 1;
    return { matchedCount: 1, modifiedCount: 1 };
  });
  const authPath = require.resolve('../routes/auth');
  const previousAuth = require.cache[authPath];
  delete require.cache[authPath];
  const router = require('../routes/auth');
  t.after(() => { if (previousAuth) require.cache[authPath] = previousAuth; else delete require.cache[authPath]; });
  const { protect } = require('../middleware/authMiddleware');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', router);
  app.get('/probe', protect, (req, res) => res.json({ success: true, role: req.user.role }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, bearer, body) {
    const response = await fetch(origin + path, { method: path === '/probe' ? 'GET' : 'POST',
      headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const logout = (bearer, body) => request('/api/auth/logout', bearer, body);
  const probe = (bearer) => request('/probe', bearer);

  assert.equal((await logout()).status, 401);
  assert.equal((await logout('malformed-token')).status, 401);
  assert.equal((await logout(token(byRole('admin'), { expiresIn: -1 }))).status, 401);
  assert.equal(writeCalls, 0);

  const unrelatedPatientToken = token(byRole('patient'));
  for (const role of ['admin', 'doctor', 'patient']) {
    const account = byRole(role);
    const firstDevice = token(account);
    const secondDevice = token(account, { jwtid: `second-${role}` });
    assert.notEqual(firstDevice, secondDevice);
    assert.equal((await probe(firstDevice)).status, 200);
    const result = await logout(firstDevice, { userId: String(byRole('admin')._id), authTokenVersion: 100 });
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(account.authTokenVersion, 1);
    assert.equal((await probe(firstDevice)).status, 401);
    assert.equal((await probe(secondDevice)).status, 401);
    if (role === 'admin') assert.equal((await probe(unrelatedPatientToken)).status, 200);
    assert.equal((await logout(firstDevice)).status, 401);
    assert.equal(account.authTokenVersion, 1);
    assert.equal((await probe(token(account))).status, 200);
  }
  assert.equal(byRole('admin').authTokenVersion, 1, 'other accounts are unaffected by patient logout');
  assert.equal(update.mock.callCount(), 3);

  const admin = byRole('admin');
  const beforeConcurrent = token(admin);
  const beforeConcurrentWrites = writeCalls;
  holdConcurrentWrites = true;
  const concurrent = await Promise.all([logout(beforeConcurrent), logout(beforeConcurrent)]);
  holdConcurrentWrites = false;
  assert.equal(writeCalls - beforeConcurrentWrites, 2, 'both requests reached the atomic update');
  assert.deepEqual(concurrent.map((item) => item.status).sort(), [200, 401]);
  assert.equal(admin.authTokenVersion, 2);
  assert.equal((await probe(token(admin))).status, 200);

  const prior = token(admin);
  admin.authTokenVersion++; // Existing password-change paths perform the same increment.
  assert.equal((await probe(prior)).status, 401);
  assert.equal((await logout(prior)).status, 401);
  assert.equal((await probe(token(admin))).status, 200);

  const patient = byRole('patient');
  const beforeArchive = token(patient);
  patient.patientTokenVersion++;
  assert.equal((await probe(beforeArchive)).status, 401);
  assert.equal((await logout(beforeArchive)).status, 401);
  assert.equal((await probe(token(patient))).status, 200);

  const doctor = byRole('doctor');
  const beforeOutage = token(doctor);
  failWrite = true;
  assert.equal((await logout(beforeOutage)).status, 503);
  assert.equal((await probe(beforeOutage)).status, 200);
  failWrite = false;
  assert.equal((await logout(beforeOutage)).status, 200);

  const login = await request('/api/auth/login', null, { email: doctor.email, password: 'synthetic-password' });
  assert.equal(login.status, 200);
  assert.equal(jwt.verify(login.body.data.token, secret).authTokenVersion, doctor.authTokenVersion);
  assert.equal((await probe(login.body.data.token)).status, 200);

  const legacy = byRole('admin');
  delete legacy.authTokenVersion;
  const legacyToken = token(legacy);
  assert.equal((await logout(legacyToken)).status, 200);
  assert.equal(legacy.authTokenVersion, 1);
  assert.equal((await probe(legacyToken)).status, 401);
});
