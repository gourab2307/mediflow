const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const express = require('express');
const { loadApp } = require('./helpers/start-integration-app');
const { trackRequest, apiErrorHandler, classifyError } = require('../middleware/operationalErrors');

test('known database errors use safe categories and unexpected errors stay generic', () => {
  assert.deepEqual(classifyError({ code: 11000, message: 'PRIVATE_EMAIL' }),
    { status: 409, message: 'A record with these details already exists.', category: 'conflict' });
  assert.deepEqual(classifyError({ name: 'ValidationError', message: 'PRIVATE_PATIENT' }),
    { status: 400, message: 'Invalid request data.', category: 'validation' });
  assert.deepEqual(classifyError({ name: 'MongoNetworkError', message: 'PRIVATE_URI' }),
    { status: 503, message: 'Service temporarily unavailable. Please try again.', category: 'database_unavailable' });
  assert.deepEqual(classifyError(new Error('PRIVATE_SECRET')),
    { status: 500, message: 'Unable to complete the request.', category: 'unexpected' });
});
const User = require('../models/User');
const Department = require('../models/Department');
const Doctor = require('../models/Doctor');

test('API errors, authentication and request tracking stay safe over HTTP', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const user = { _id: new mongoose.Types.ObjectId(), role: 'admin', isActive: true };
  const token = jwt.sign({ sub: String(user._id) }, secret, { expiresIn: '1h' });
  const logs = [];
  t.mock.method(console, 'error', (line) => logs.push(String(line)));
  const findUser = t.mock.method(User, 'findById', async () => user);
  const app = loadApp();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const send = async (path, options = {}) => {
    const response = await fetch(base + path, options);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const auth = { Authorization: 'Bearer ' + token };

  const missing = await send('/api/unknown-path');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { success: false, message: 'API endpoint not found.' });
  assert.match(missing.headers.get('x-request-id'), /^[\da-f-]{36}$/i);
  const other = await send('/api/another-unknown-path');
  assert.notEqual(other.headers.get('x-request-id'), missing.headers.get('x-request-id'));
  const cors = await send('/api/health', { headers: { Origin: 'http://localhost:5173', 'X-Request-ID': 'attacker-value' } });
  assert.equal(cors.headers.get('x-request-id') === 'attacker-value', false);
  assert.match(cors.headers.get('access-control-expose-headers'), /X-Request-ID/i);

  const malformed = await send('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { success: false, message: 'Provide a valid JSON request body.' });
  const oversized = await send('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(110000) }) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.body.success, false);

  assert.equal((await send('/api/departments', { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  assert.equal(findUser.mock.callCount(), 0);
  findUser.mock.mockImplementation(async () => { throw new Error('PRIVATE_DATABASE_URI'); });
  const unavailable = await send('/api/departments', { headers: auth });
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(JSON.stringify(unavailable.body), /PRIVATE/);
  findUser.mock.mockImplementation(async () => user);
  findUser.mock.mockImplementation(async () => ({ ...user, isActive: false }));
  assert.equal((await send('/api/departments', { headers: auth })).status, 403);
  findUser.mock.mockImplementation(async () => ({ ...user, role: 'patient' }));
  assert.equal((await send('/api/departments', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  findUser.mock.mockImplementation(async () => user);
  const invalidDepartment = await send('/api/departments', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(invalidDepartment.status, 400);
  assert.equal(invalidDepartment.body.message, 'Department name is required');
  const invalidDoctor = await send('/api/doctors', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(invalidDoctor.status, 400);
  assert.equal(invalidDoctor.body.message, 'Please provide all required doctor details.');

  t.mock.method(Department, 'find', () => ({ populate() { return this; }, sort() { throw new Error('PRIVATE_DATABASE_URI'); } }));
  const failedList = await send('/api/departments', { headers: auth });
  assert.equal(failedList.status, 500);
  assert.doesNotMatch(JSON.stringify(failedList.body), /PRIVATE/);
  t.mock.method(Doctor, 'findById', () => ({ populate() { throw new Error('PRIVATE_PATIENT_RECORD'); } }));
  const failedDoctor = await send('/api/doctors/' + new mongoose.Types.ObjectId(), { headers: auth });
  assert.equal(failedDoctor.status, 500);
  assert.doesNotMatch(JSON.stringify(failedDoctor.body), /PRIVATE/);
  assert.equal((await send('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hello' })).status, 415);
  assert.equal((await send('/api/billing/invoices', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: 'hello' })).status, 415);
  assert.equal((await send('/api/inventory/items', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: 'hello' })).status, 415);
  assert(logs.length > 0);
  assert(logs.every((line) => !/PRIVATE|Bearer|\/api\/|password|patient record/i.test(line)));
  const parsed = JSON.parse(logs[0]);
  assert.equal(typeof parsed.requestId, 'string');
  assert.equal(parsed.level, 'error');
  assert.equal(typeof parsed.durationMs, 'number');
});

test('final middleware handles propagated errors and avoids duplicate responses', async (t) => {
  const app = express();
  app.use(trackRequest);
  app.get('/failure', () => { throw new Error('PRIVATE_CONNECTION_STRING'); });
  app.use(apiErrorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  t.mock.method(console, 'error', () => {});
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/failure');
  const body = await response.json();
  assert.equal(response.status, 500);
  assert.deepEqual(body, { success: false, message: 'Unable to complete the request.' });
  assert(response.headers.get('x-request-id'));
});
