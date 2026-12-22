const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const { test } = require('node:test');
const { brotliCompressSync, deflateSync, gzipSync, zstdCompressSync } = require('node:zlib');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { loadApp } = require('./helpers/start-integration-app');

function sendJson(app, { path, body, token, encoding }) {
  const bytes = Buffer.from(body);
  const chunks = [];
  // Run the real Express stack over an in-memory socket.
  const socket = new Duplex({
    read() {},
    write(chunk, _, done) { chunks.push(Buffer.from(chunk)); done(); },
  });
  const req = new IncomingMessage(socket);
  req.method = 'POST';
  req.url = path;
  req.headers['content-type'] = 'application/json';
  req.headers['content-length'] = String(bytes.length);
  if (token) req.headers.authorization = 'Bearer ' + token;
  if (encoding) req.headers['content-encoding'] = encoding;
  req.push(bytes);
  req.push(null);
  req.complete = true;

  const res = new ServerResponse(req);
  res.assignSocket(socket);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('The JSON parser request timed out.')), 3000);
    res.once('error', (error) => { clearTimeout(timeout); reject(error); });
    res.once('finish', () => {
      clearTimeout(timeout);
      const response = Buffer.concat(chunks).toString();
      const output = response.slice(response.indexOf('\r\n\r\n') + 4);
      const contentType = res.getHeader('content-type');
      try {
        resolve({
          status: res.statusCode,
          contentType,
          body: contentType?.startsWith('application/json') ? JSON.parse(output) : output,
        });
      } catch (error) {
        reject(error);
      }
    });
    app(req, res);
  });
}

test('JSON parsing through the MediFlow Express application', async (t) => {
  const activity = require('../activity/recordMutation');
  t.mock.method(activity, 'recordMutation', async () => {});
  t.mock.method(mongoose.connection, 'transaction', async (work) => work({}));
  const app = loadApp();
  app.set('env', 'test');
  const { Patient, User } = mongoose.models;
  const secret = randomBytes(32).toString('hex');
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const users = ['admin', 'doctor', 'inactive'].map((role) => ({
    _id: new mongoose.Types.ObjectId(),
    role: role === 'inactive' ? 'admin' : role,
    isActive: role !== 'inactive',
  }));
  const [admin, doctor, inactive] = users.map(({ _id }) => jwt.sign({ sub: String(_id) }, secret));
  t.mock.method(User, 'findById', async (id) => users.find(({ _id }) => _id.equals(id)));
  const create = t.mock.method(Patient, 'create', async (patient) => patient);

  const patient = { name: 'Dummy parser patient', age: 31, gender: 'Other', phone: '9000000000' };
  const validJson = JSON.stringify(patient);
  const request = (options) => sendJson(app, {
    path: '/api/patients', body: validJson, token: admin, ...options,
  });
  const supportedEncodings = [
    {}, { body: gzipSync(validJson), encoding: 'gzip' },
    { body: deflateSync(validJson), encoding: 'deflate' },
    { body: brotliCompressSync(validJson), encoding: 'br' },
  ];
  if (zstdCompressSync) supportedEncodings.push({ body: zstdCompressSync(validJson), encoding: 'zstd' });

  await t.test('accepts ordinary JSON and supported compressed JSON', async () => {
    for (const options of supportedEncodings) {
      const response = await request(options);
      assert.equal(response.status, 201);
      assert.deepEqual(response.body.data, patient);
    }
    assert.equal(create.mock.callCount(), supportedEncodings.length);
  });

  await t.test('returns parser errors for invalid JSON and unsupported encoding', async () => {
    for (const options of [{ body: '{"name":' }, { body: gzipSync('{"name":'), encoding: 'gzip' }]) {
      const response = await request(options);
      assert.equal(response.status, 400);
      assert.match(response.contentType, /^application\/json/);
      assert.deepEqual(response.body, { success: false, message: 'Provide a valid JSON request body.' });
    }
    const unsupported = await request({ encoding: 'unknown-encoding' });
    assert.equal(unsupported.status, 415);
    assert.match(unsupported.contentType, /^application\/json/);
    assert.deepEqual(unsupported.body, { success: false, message: 'Request encoding is not supported.' });
    assert.equal(create.mock.callCount(), supportedEncodings.length);
  });

  await t.test('enforces the global size limit on both plain and inflated JSON', async () => {
    const large = JSON.stringify({ ...patient, name: 'A'.repeat(103 * 1024) });
    const compressed = gzipSync(large);
    assert(compressed.length < 102400);
    for (const options of [{ body: large }, { body: compressed, encoding: 'gzip' }]) {
      const response = await request(options);
      assert.equal(response.status, 413);
      assert.match(response.contentType, /^application\/json/);
      assert.deepEqual(response.body, { success: false, message: 'Request body is too large.' });
    }
    assert.equal(create.mock.callCount(), supportedEncodings.length);
  });

  await t.test('preserves authorization checks for valid compressed requests', async () => {
    for (const [token, status] of [[undefined, 401], [doctor, 403], [inactive, 403]]) {
      const response = await request({ token, body: gzipSync(validJson), encoding: 'gzip' });
      assert.equal(response.status, status);
      assert.equal(response.body.success, false);
    }
    assert.equal(create.mock.callCount(), supportedEncodings.length);
  });

  await t.test('preserves the billing parser size limit and its JSON error format', async () => {
    const billing = (options) => request({ path: '/api/billing/invoices', ...options });
    for (const [options, status, message] of [
      [{ body: gzipSync('{}'), encoding: 'gzip' }, 415, /encoding is not supported/],
      [{ body: '{"appointmentId":' }, 400, /valid JSON billing request/],
      [{ body: JSON.stringify({ data: 'A'.repeat(17 * 1024) }) }, 413, /16 KB/],
    ]) {
      const response = await billing(options);
      assert.equal(response.status, status);
      assert.equal(response.body.success, false);
      assert.match(response.body.message, message);
    }
  });
});
