const assert = require('node:assert/strict');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');

function request(app, path, { method = 'GET', token, body } = {}) {
  const chunks = [];
  const socket = new Duplex({ read() {}, write(chunk, _, done) { chunks.push(Buffer.from(chunk)); done(); } });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = '/api/inventory' + path;
  if (token) req.headers.authorization = 'Bearer ' + token;
  if (body !== undefined) {
    const bytes = typeof body === 'string' ? body : JSON.stringify(body);
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(Buffer.byteLength(bytes));
    req.push(bytes);
  }
  req.push(null);
  req.complete = true;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Inventory request timed out.')), 3000);
    res.once('error', (error) => { clearTimeout(timeout); reject(error); });
    res.once('finish', () => {
      clearTimeout(timeout);
      try {
        const raw = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode, body: JSON.parse(raw.slice(raw.indexOf('\r\n\r\n') + 4)) });
      } catch (error) {
        reject(error);
      }
    });
    app(req, res);
  });
}

function expect(response, status) {
  assert.equal(response.status, status, response.body.message);
  assert.equal(response.body.success, status < 400);
  return response.body;
}

module.exports = { request, expect };
