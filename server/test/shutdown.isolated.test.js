const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createShutdown, logShutdown, DEFAULT_SHUTDOWN_MS } = require('../lifecycle/shutdown');

test('normal shutdown drains HTTP before disconnecting and exits once', async () => {
  const events = [];
  let closeHttp;
  const shutdown = createShutdown({
    server: { close(callback) { events.push('stop_http'); closeHttp = callback; } },
    disconnect: async () => { events.push('disconnect_database'); },
    exit: (code) => events.push('exit_' + code),
    log: (event) => events.push(event),
  });
  assert.equal(DEFAULT_SHUTDOWN_MS, 10_000);
  const first = shutdown();
  assert.strictEqual(shutdown(), first);
  assert.deepEqual(events, ['shutdown_started', 'stop_http']);
  closeHttp();
  assert.equal(await first, 0);
  assert.deepEqual(events, ['shutdown_started', 'stop_http', 'disconnect_database', 'shutdown_finished', 'exit_0']);
});

test('server-close and database-close failures still terminate safely', async () => {
  for (const failure of ['server', 'database']) {
    const events = [];
    const shutdown = createShutdown({
      server: { close(callback) { if (failure === 'server') callback(new Error('PRIVATE_URI')); else callback(); } },
      disconnect: async () => { events.push('disconnect'); if (failure === 'database') throw new Error('PRIVATE_URI'); },
      exit: (code) => events.push(code),
      log: (event, category) => events.push(event + ':' + category),
    });
    assert.equal(await shutdown(), 1);
    assert.deepEqual(events, ['shutdown_started:normal', 'disconnect', 'shutdown_finished:close_failed', 1]);
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE/);
  }
});

test('deadline forces bounded termination when HTTP close never settles', async () => {
  const events = [];
  let expire;
  const shutdown = createShutdown({
    server: { close() { events.push('stop_http'); }, closeAllConnections() { events.push('force_connections'); } },
    disconnect: async () => { events.push('disconnect'); },
    exit: (code) => events.push('exit_' + code),
    log: (event, category) => events.push(event + ':' + category),
    deadlineMs: 20,
    setTimer: (callback, ms) => { assert.equal(ms, 20); expire = callback; return 1; },
    clearTimer: (id) => { assert.equal(id, 1); events.push('clear_timer'); },
  });
  const pending = shutdown();
  assert.strictEqual(shutdown(), pending);
  expire();
  assert.equal(await pending, 1);
  assert.deepEqual(events, ['shutdown_started:normal', 'stop_http', 'force_connections', 'clear_timer', 'shutdown_finished:deadline', 'exit_1']);
});

test('structured lifecycle logs contain only fixed event metadata', (t) => {
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(line));
  logShutdown('shutdown_finished', 'close_failed');
  const row = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(row), ['timestamp', 'level', 'event', 'category']);
  assert.equal(row.level, 'error');
  assert.doesNotMatch(lines[0], /URI|password|token|patient/i);
});
