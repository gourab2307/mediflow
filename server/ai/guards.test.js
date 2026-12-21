const test = require('node:test');
const assert = require('node:assert/strict');
const { createGuards } = require('./requestGuards');
const { screenInput, screenOutput, toolArgsSafe } = require('./privacySafety');

test('per-IP rate limit expires and concurrency releases exactly once', () => {
  let time = 0;
  const guards = createGuards({ now: () => time });
  const request = { ip: 'synthetic-test-client' };
  const response = { statusCode: 200, headers: {}, set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let passed = 0;
  for (let index = 0; index < 10; index++) guards.rateLimit(request, response, () => { passed++; });
  assert.equal(passed, 10);
  guards.rateLimit(request, response, () => { passed++; });
  assert.equal(response.statusCode, 429);
  assert.ok(Number(response.headers['Retry-After']) > 0);
  const release = guards.acquire(request);
  assert.equal(typeof release, 'function');
  assert.equal(guards.acquire(request), null);
  release();
  release();
  assert.equal(guards.stats().activeGlobal, 0);
  time += 15 * 60 * 1000;
  guards.rateLimit(request, response, () => { passed++; });
  assert.equal(passed, 11);
});

test('privacy and output screens preserve public guidance and block obvious sensitive content', () => {
  assert.equal(screenInput('How do I book an appointment on Tuesday?'), null);
  assert.equal(screenInput('Where is the billing page?', [{ role: 'user', content: 'My email is synthetic@example.invalid' }]).kind, 'sensitive');
  assert.equal(screenInput('I cannot breathe right now').kind, 'emergency');
  assert.equal(toolArgsSafe({ query: 'appointment booking' }), true);
  assert.equal(toolArgsSafe({ query: 'synthetic@example.invalid' }), false);
  assert.equal(screenOutput('Open the patient portal to view invoices.'), null);
  assert.equal(typeof screenOutput('You have diabetes.'), 'string');
});
