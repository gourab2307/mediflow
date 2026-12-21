const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

test('public AI route validates JSON, screens private input and returns safe source metadata', async () => {
  const servicePath = require.resolve('./conciergeService');
  const routePath = require.resolve('../routes/ai');
  const savedService = require.cache[servicePath];
  const savedRoute = require.cache[routePath];
  let calls = 0;
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true,
    exports: { getConciergeReply: async () => {
      calls++;
      return { reply: 'Use the patient portal.', sources: [{ documentId: 'appointment-booking', title: 'Booking an appointment' }] };
    } } };
  delete require.cache[routePath];
  const app = express();
  app.use('/api/ai', require('../routes/ai'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/ai/chat`;
  const post = (body, contentType = 'application/json') => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': contentType }, body,
  });
  try {
    const wrongType = await post('message=hello', 'text/plain');
    assert.equal(wrongType.status, 415);
    const invalid = await post(JSON.stringify({ message: 7 }));
    assert.equal(invalid.status, 400);
    const sensitive = await post(JSON.stringify({ message: 'My email is synthetic@example.invalid' }));
    assert.equal(sensitive.status, 200);
    assert.match((await sensitive.json()).reply, /remove personal identifiers/i);
    assert.equal(calls, 0);
    const normal = await post(JSON.stringify({ message: 'How do I book?' }));
    assert.equal(normal.status, 200);
    assert.deepEqual(await normal.json(), { success: true, reply: 'Use the patient portal.',
      sources: [{ documentId: 'appointment-booking', title: 'Booking an appointment' }] });
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (savedService) require.cache[servicePath] = savedService; else delete require.cache[servicePath];
    if (savedRoute) require.cache[routePath] = savedRoute; else delete require.cache[routePath];
  }
});
