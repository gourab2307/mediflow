const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateBackendConfig, corsOrigins } = require('../config/deployment');
const { securityHeaders, privateApiCache } = require('../middleware/securityHeaders');
const { createPublicRateLimit } = require('../middleware/publicRateLimit');

function response() {
  return {
    headers: {}, statusCode: 200,
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('production requires a long JWT secret while development remains compatible', () => {
  const base = { MONGODB_URI: 'mongodb://example.invalid/test', CORS_ORIGINS: 'https://app.example.com' };
  assert.throws(() => validateBackendConfig({ ...base, NODE_ENV: 'production', JWT_SECRET: 'short' }), /32 UTF-8 bytes/);
  assert.equal(validateBackendConfig({ ...base, NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32) }).port, 5001);
  assert.equal(validateBackendConfig({ ...base, NODE_ENV: 'development', JWT_SECRET: 'short' }).port, 5001);
  assert.deepEqual(corsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.com' }), ['https://app.example.com']);
  assert.throws(() => corsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '*' }));
});

test('security headers and private API caching contain no credentials', () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const res = response();
    let count = 0;
    securityHeaders({}, res, () => { count += 1; });
    privateApiCache({}, res, () => { count += 1; });
    assert.equal(count, 2);
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(res.headers['X-Frame-Options'], 'DENY');
    assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
    assert.equal(res.headers['Strict-Transport-Security'], 'max-age=31536000');
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('public directory limiter bounds requests, storage, and retry windows', () => {
  let time = 0;
  const limit = createPublicRateLimit({ now: () => time, limit: 2, maxIps: 2 });
  const attempt = (ip, forwarded) => {
    const res = response();
    let accepted = false;
    limit({ ip, headers: { 'x-forwarded-for': forwarded } }, res, () => { accepted = true; });
    return { accepted, res };
  };
  assert.equal(attempt('ip-a').accepted, true);
  assert.equal(attempt('ip-a', 'forged').accepted, true);
  const blocked = attempt('ip-a', 'different-forged');
  assert.equal(blocked.res.statusCode, 429);
  assert.equal(blocked.res.headers['Retry-After'], '900');
  assert.equal(blocked.res.headers['Cache-Control'], 'private, no-store');
  assert.equal(attempt('ip-b').accepted, true);
  assert.equal(attempt('ip-c').res.statusCode, 429);
  assert.equal(limit.stats(), 2);
  time = 15 * 60 * 1000;
  assert.equal(attempt('ip-c').accepted, true);
  assert.equal(limit.stats() <= 2, true);
});
